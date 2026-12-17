// iOS half of the fcm plugin: native APNs (no Firebase on iOS).
//
// The daemon talks to APNs directly, so all this does is ask for
// permission, register with APNs, and hand the device token (hex) plus
// the APNs environment ("production" / "sandbox") to the web layer.
//
// Tauri/tao own the UIApplicationDelegate, so the two token callbacks
// (didRegister / didFailToRegister) are added to its class at runtime.
// An existing implementation is chained, never replaced.

import ObjectiveC
import SwiftRs
import Tauri
import UIKit
import UserNotifications
import WebKit

struct PushTokenResult: Encodable {
  let token: String?
  let type: String
  let env: String
  let error: String?
}

struct TokenOnlyResult: Encodable {
  let token: String?
}

struct GrantedResult: Encodable {
  let granted: Bool
}

struct TokenEvent: Encodable {
  let token: String
  let type: String
  let env: String
}

struct NotificationEvent: Encodable {
  let title: String
  let body: String
  let sessionId: String?
  let type: String?
}

/// Adds the APNs registration callbacks to whatever class the app
/// delegate is. Installed once per process.
enum AppDelegateHook {
  static var installed = false
  // UIApplication.delegate is weak; keep the delegate alive across the
  // nil/re-assign below.
  static var retainedDelegate: UIApplicationDelegate?
  static var onToken: ((Data) -> Void)?
  static var onError: ((Error) -> Void)?

  typealias TokenFn = @convention(c) (AnyObject, Selector, UIApplication, NSData) -> Void
  typealias ErrorFn = @convention(c) (AnyObject, Selector, UIApplication, NSError) -> Void

  static func install() {
    if installed { return }
    guard let delegate = UIApplication.shared.delegate else {
      Logger.error("[push] no UIApplication delegate, cannot receive APNs token")
      return
    }
    installed = true
    let cls: AnyClass = object_getClass(delegate) ?? type(of: delegate)

    let tokenSel = NSSelectorFromString(
      "application:didRegisterForRemoteNotificationsWithDeviceToken:")
    var prevToken: IMP? = class_getInstanceMethod(cls, tokenSel).map(method_getImplementation)
    let tokenBlock: @convention(block) (AnyObject, UIApplication, NSData) -> Void = {
      obj, app, data in
      if let prev = prevToken {
        unsafeBitCast(prev, to: TokenFn.self)(obj, tokenSel, app, data)
      }
      AppDelegateHook.onToken?(data as Data)
    }
    let tokenImp = imp_implementationWithBlock(tokenBlock)
    if !class_addMethod(cls, tokenSel, tokenImp, "v@:@@"),
      let m = class_getInstanceMethod(cls, tokenSel)
    {
      prevToken = method_setImplementation(m, tokenImp)
    }

    let errorSel = NSSelectorFromString(
      "application:didFailToRegisterForRemoteNotificationsWithError:")
    var prevError: IMP? = class_getInstanceMethod(cls, errorSel).map(method_getImplementation)
    let errorBlock: @convention(block) (AnyObject, UIApplication, NSError) -> Void = {
      obj, app, err in
      if let prev = prevError {
        unsafeBitCast(prev, to: ErrorFn.self)(obj, errorSel, app, err)
      }
      AppDelegateHook.onError?(err as Error)
    }
    let errorImp = imp_implementationWithBlock(errorBlock)
    if !class_addMethod(cls, errorSel, errorImp, "v@:@@"),
      let m = class_getInstanceMethod(cls, errorSel)
    {
      prevError = method_setImplementation(m, errorImp)
    }

    // UIKit caches which optional delegate methods exist when the
    // delegate is set; re-assign so it sees the ones just added.
    retainedDelegate = delegate
    UIApplication.shared.delegate = nil
    UIApplication.shared.delegate = delegate
  }
}

class PushPlugin: Plugin, UNUserNotificationCenterDelegate {
  private var token: String?
  private var lastError: String?
  private var pending: [(Invoke, Bool)] = []  // (invoke, wantsFullResult)
  private var registering = false
  private static let tokenTimeout: TimeInterval = 15

  /// "sandbox" for development-signed builds and the simulator,
  /// "production" for TestFlight / App Store (no embedded profile).
  private lazy var apnsEnv: String = PushPlugin.detectApnsEnv()

  @objc public override func load(webview: WKWebView) {
    onMain {
      AppDelegateHook.onToken = { [weak self] data in self?.gotToken(data) }
      AppDelegateHook.onError = { [weak self] err in self?.gotError(err) }
      AppDelegateHook.install()
      UNUserNotificationCenter.current().delegate = self
    }
    // Already allowed earlier: refresh the token in the background so a
    // rotated token reaches the web layer via tokenRefresh.
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      if PushPlugin.isAllowed(settings.authorizationStatus) {
        self.onMain { self.register() }
      }
    }
  }

  // MARK: commands

  @objc public func requestPermission(_ invoke: Invoke) throws {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) {
      granted, error in
      if let error = error {
        Logger.error("[push] requestAuthorization failed: \(error.localizedDescription)")
      }
      if granted {
        self.onMain { self.register() }
      }
      invoke.resolve(GrantedResult(granted: granted))
    }
  }

  @objc public func isPermissionGranted(_ invoke: Invoke) throws {
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      invoke.resolve(GrantedResult(granted: PushPlugin.isAllowed(settings.authorizationStatus)))
    }
  }

  /// { token, type: "apns", env, error? }; token is null when not allowed,
  /// registration failed, or APNs did not answer within 15 s.
  @objc public func getPushToken(_ invoke: Invoke) throws {
    queueTokenRequest(invoke, full: true)
  }

  /// Legacy shape { token } for older web code.
  @objc public func getToken(_ invoke: Invoke) throws {
    queueTokenRequest(invoke, full: false)
  }

  // MARK: token flow

  private func queueTokenRequest(_ invoke: Invoke, full: Bool) {
    onMain {
      if self.token != nil {
        self.resolve(invoke, full: full)
        return
      }
      UNUserNotificationCenter.current().getNotificationSettings { settings in
        self.onMain {
          guard PushPlugin.isAllowed(settings.authorizationStatus) else {
            self.lastError = "notifications not allowed"
            self.resolve(invoke, full: full)
            return
          }
          if self.token != nil {
            self.resolve(invoke, full: full)
            return
          }
          self.pending.append((invoke, full))
          self.register()
          DispatchQueue.main.asyncAfter(deadline: .now() + PushPlugin.tokenTimeout) {
            if self.token == nil && !self.pending.isEmpty {
              self.lastError = "timed out waiting for APNs registration"
              Logger.error("[push] \(self.lastError!)")
              self.flushPending()
            }
          }
        }
      }
    }
  }

  private func register() {
    if registering && token == nil { return }
    registering = true
    UIApplication.shared.registerForRemoteNotifications()
  }

  private func gotToken(_ data: Data) {
    let hex = data.map { String(format: "%02x", $0) }.joined()
    registering = false
    lastError = nil
    let changed = hex != token
    token = hex
    flushPending()
    if changed {
      try? trigger("tokenRefresh", data: TokenEvent(token: hex, type: "apns", env: apnsEnv))
    }
  }

  private func gotError(_ err: Error) {
    registering = false
    lastError = err.localizedDescription
    Logger.error("[push] APNs registration failed: \(err.localizedDescription)")
    flushPending()
  }

  private func flushPending() {
    let waiting = pending
    pending.removeAll()
    for (invoke, full) in waiting {
      resolve(invoke, full: full)
    }
  }

  private func resolve(_ invoke: Invoke, full: Bool) {
    if full {
      invoke.resolve(
        PushTokenResult(
          token: token, type: "apns", env: apnsEnv, error: token == nil ? lastError : nil))
    } else {
      invoke.resolve(TokenOnlyResult(token: token))
    }
  }

  // MARK: UNUserNotificationCenterDelegate

  // Foreground: still show the banner (the app may be open on another
  // screen), and tell the web layer.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler:
      @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    try? trigger("notificationReceived", data: PushPlugin.event(notification))
    if #available(iOS 14.0, *) {
      completionHandler([.banner, .list, .sound])
    } else {
      completionHandler([.alert, .sound])
    }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    try? trigger("notificationTapped", data: PushPlugin.event(response.notification))
    completionHandler()
  }

  // MARK: helpers

  private func onMain(_ fn: @escaping () -> Void) {
    if Thread.isMainThread { fn() } else { DispatchQueue.main.async(execute: fn) }
  }

  private static func isAllowed(_ status: UNAuthorizationStatus) -> Bool {
    switch status {
    case .authorized, .provisional:
      return true
    default:
      if #available(iOS 14.0, *), status == .ephemeral { return true }
      return false
    }
  }

  private static func event(_ n: UNNotification) -> NotificationEvent {
    let c = n.request.content
    return NotificationEvent(
      title: c.title, body: c.body,
      sessionId: c.userInfo["sessionId"] as? String,
      type: c.userInfo["type"] as? String)
  }

  static func detectApnsEnv() -> String {
    #if targetEnvironment(simulator)
      return "sandbox"
    #else
      guard let path = Bundle.main.path(forResource: "embedded", ofType: "mobileprovision"),
        let raw = try? Data(contentsOf: URL(fileURLWithPath: path)),
        let text = String(data: raw, encoding: .isoLatin1),
        let start = text.range(of: "<?xml"),
        let end = text.range(of: "</plist>", range: start.upperBound..<text.endIndex),
        let xml = text[start.lowerBound..<end.upperBound].data(using: .isoLatin1),
        let plist = try? PropertyListSerialization.propertyList(from: xml, format: nil)
          as? [String: Any],
        let ents = plist["Entitlements"] as? [String: Any],
        let aps = ents["aps-environment"] as? String
      else {
        // No embedded profile = App Store / TestFlight = production.
        return "production"
      }
      return aps == "development" ? "sandbox" : "production"
    #endif
  }
}

@_cdecl("init_plugin_fcm")
func initPlugin() -> Plugin {
  return PushPlugin()
}
