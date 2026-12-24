//! Herald native voice glue for the Companion mobile apps.
//!
//! * `set_media_session { active }` - while on, an earbud / headset play-pause
//!   press is sent to the web layer as a `media` plugin event
//!   `{ action: "toggle" }` (the same action a remote trigger uses).
//! * `set_audio_focus { active }` - Herald is about to speak (true) or is done
//!   (false). Android requests transient focus that lets other audio duck; iOS
//!   activates / releases its audio session so other audio ducks.
//!
//! Both are no-ops on desktop: desktop Herald uses global shortcuts and the tray
//! (see `desktop::herald` in the app crate).
//!
//! Audio (Herald's echo cancellation / Bluetooth handling, see
//! web/src/services/voice/nativeAudio.ts):
//! * `get_audio_route` - current output / input ports. Mobile: AVAudioSession /
//!   AudioManager (route changes arrive as `audioRoute` plugin events). Desktop:
//!   macOS / Linux from the system (route.rs); Windows: null.
//! * `start_capture { aec, avoidBluetooth, onAudio }` / `stop_capture` - Android
//!   only: the built-in mic captured natively (16 kHz PCM16 chunks on the
//!   `onAudio` channel), so Bluetooth earbuds stay in A2DP.
//! * `set_prefer_builtin_mic { on }` - iOS: keep A2DP output and listen on the
//!   built-in mic (no HFP); Android: capture preference; desktop: no-op.
//!
//! Android sideload updater (ApkUpdater.kt; elsewhere these reject; iOS has
//! `app_update_info` (CFBundleVersion) and `app_update_fetch_feed` for the
//! "new build on TestFlight" banner):
//! * `app_update_info` - installed versionCode / versionName, `canInstall`
//!   ("Install unknown apps" granted).
//! * `app_update_fetch_feed { url }` - `{ body }` of the feed entry (HTTPS).
//! * `app_update_install { url, sha256, versionCode, onProgress }` - download,
//!   verify sha256 + package + versionCode + same signing certificate, then open
//!   the system installer (the user confirms). Error codes: install_permission,
//!   verify_failed, download_failed, bad_url.
//! * `app_update_open_settings` - "Install unknown apps" for this app.
//!
//! Pairing:
//! * `discover_daemons { timeoutMs }` - browse `_companion._tcp` for that long;
//!   `{ daemons: [{ name, host, addresses, port, txt }] }`. Android NsdManager,
//!   iOS NWBrowser, desktop mdns-sd (discover.rs).
//! * `take_pending_link` - the `companion://` link that launched the app
//!   (`{ url }`, once). Later links arrive live: Android as the plugin event
//!   `deepLink { url }`, iOS / macOS as the app event `companion-deep-link`.
//!
//! Secure storage (paired-device tokens; mobile only, desktop rejects so the
//! web layer keeps its own storage):
//! * `secure_get { key }` - `{ value }` (absent when none / unreadable).
//! * `secure_set { key, value }` / `secure_delete { key }`.
//!   Android: AES-256-GCM under an Android Keystore key, ciphertext in private
//!   SharedPreferences (SecureStore.kt). iOS: Keychain generic passwords,
//!   kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly (SecureStore.swift).
//!
//! Back button (web/src/services/backStack.ts):
//! * `move_to_background` - Android: leave the app like Home does (the task goes
//!   to the back, nothing is closed). Elsewhere it rejects.
use std::sync::Mutex;

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

pub mod discover;
#[cfg(mobile)]
mod mobile;
#[cfg(desktop)]
pub mod route;

/// The deep link that arrived before the page listened (iOS / macOS).
#[derive(Default)]
pub struct PendingLink(pub Mutex<Option<String>>);

pub const DEEP_LINK_EVENT: &str = "companion-deep-link";

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("herald-native")
        .setup(|app, api| {
            {
                use tauri::Manager;
                app.manage(PendingLink::default());
            }
            #[cfg(mobile)]
            {
                use tauri::Manager;
                app.manage(mobile::init(app, api)?);
            }
            #[cfg(not(mobile))]
            {
                let _ = (app, api);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::set_media_session,
            commands::set_audio_focus,
            commands::get_audio_route,
            commands::start_capture,
            commands::stop_capture,
            commands::set_prefer_builtin_mic,
            commands::app_update_info,
            commands::app_update_fetch_feed,
            commands::app_update_install,
            commands::app_update_open_settings,
            commands::discover_daemons,
            commands::take_pending_link,
            commands::secure_get,
            commands::secure_set,
            commands::secure_delete,
            commands::move_to_background,
        ])
        .on_event(|_app, _event| {
            // iOS / macOS: companion:// links (Android: HeraldNativePlugin.kt).
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = _event {
                use tauri::{Emitter, Manager};
                for url in urls.iter().filter(|u| u.scheme() == "companion") {
                    if let Some(p) = _app.try_state::<PendingLink>() {
                        *p.0.lock().unwrap() = Some(url.to_string());
                    }
                    let _ = _app.emit(DEEP_LINK_EVENT, url.to_string());
                }
            }
        })
        .build()
}

mod commands {
    use tauri::{command, ipc::Channel, AppHandle, Runtime};

    /// Browse mDNS for Companion daemons for `timeout_ms`.
    #[command]
    pub async fn discover_daemons<R: Runtime>(
        app: AppHandle<R>,
        timeout_ms: Option<u64>,
    ) -> Result<serde_json::Value, String> {
        let timeout = timeout_ms.unwrap_or(3000).clamp(500, 10_000);
        #[cfg(mobile)]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .run("discoverDaemons", serde_json::json!({ "timeoutMs": timeout }))
        }
        #[cfg(desktop)]
        {
            let _ = app;
            let daemons = tauri::async_runtime::spawn_blocking(move || super::discover::browse(timeout))
                .await
                .map_err(|e| e.to_string())??;
            Ok(serde_json::json!({ "daemons": daemons }))
        }
    }

    /// The `companion://` link that launched the app, once.
    #[command]
    pub async fn take_pending_link<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value, String> {
        #[cfg(target_os = "android")]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .run("takePendingLink", serde_json::json!({}))
        }
        #[cfg(not(target_os = "android"))]
        {
            use tauri::Manager;
            let url = app
                .try_state::<super::PendingLink>()
                .and_then(|p| p.0.lock().ok().and_then(|mut g| g.take()));
            Ok(serde_json::json!({ "url": url }))
        }
    }

    #[allow(dead_code)]
    const MOBILE_ONLY: &str = "secure storage is only used on Android and iOS";

    /// Mobile: a secret from the Keystore / Keychain (`{ value }`, absent when none).
    #[command]
    pub async fn secure_get<R: Runtime>(app: AppHandle<R>, key: String) -> Result<serde_json::Value, String> {
        #[cfg(mobile)]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .run("secureGet", serde_json::json!({ "key": key }))
        }
        #[cfg(not(mobile))]
        {
            let _ = (app, key);
            Err(MOBILE_ONLY.into())
        }
    }

    /// Mobile: store a secret in the Keystore / Keychain.
    #[command]
    pub async fn secure_set<R: Runtime>(app: AppHandle<R>, key: String, value: String) -> Result<(), String> {
        #[cfg(mobile)]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .run("secureSet", serde_json::json!({ "key": key, "value": value }))
                .map(|_| ())
        }
        #[cfg(not(mobile))]
        {
            let _ = (app, key, value);
            Err(MOBILE_ONLY.into())
        }
    }

    /// Mobile: remove a secret.
    #[command]
    pub async fn secure_delete<R: Runtime>(app: AppHandle<R>, key: String) -> Result<(), String> {
        #[cfg(mobile)]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .run("secureDelete", serde_json::json!({ "key": key }))
                .map(|_| ())
        }
        #[cfg(not(mobile))]
        {
            let _ = (app, key);
            Err(MOBILE_ONLY.into())
        }
    }

    /// Android: send the app to the background, like the Home button.
    #[command]
    pub async fn move_to_background<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            android(&app, "moveToBackground", serde_json::json!({})).map(|_| ())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = app;
            Err("only Android has a back button to leave the app with".into())
        }
    }

    /// The current audio route (see route.rs / the mobile plugins); null when unknown.
    #[command]
    pub async fn get_audio_route<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value, String> {
        #[cfg(mobile)]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .run("getAudioRoute", serde_json::json!({}))
        }
        #[cfg(desktop)]
        {
            let _ = app;
            // system_profiler takes ~0.5 s: keep it off the async runtime's workers.
            let route = tauri::async_runtime::spawn_blocking(super::route::current)
                .await
                .map_err(|e| e.to_string())?;
            Ok(route.map(|r| serde_json::to_value(r).unwrap_or_default()).unwrap_or(serde_json::Value::Null))
        }
    }

    /// Android: capture the mic natively and stream it to the page.
    #[command]
    pub async fn start_capture<R: Runtime>(
        app: AppHandle<R>,
        aec: bool,
        avoid_bluetooth: bool,
        on_audio: Channel<serde_json::Value>,
    ) -> Result<serde_json::Value, String> {
        #[cfg(target_os = "android")]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>().run(
                "startCapture",
                serde_json::json!({ "aec": aec, "avoidBluetooth": avoid_bluetooth, "onAudio": on_audio }),
            )
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (app, aec, avoid_bluetooth, on_audio);
            Err("native capture is only used on Android".into())
        }
    }

    #[command]
    pub async fn stop_capture<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .run("stopCapture", serde_json::json!({}))
                .map(|_| ())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = app;
            Ok(())
        }
    }

    /// Runs a mobile plugin method (named for its first users, the Android updater).
    #[cfg(mobile)]
    fn android<R: Runtime>(app: &AppHandle<R>, method: &str, payload: serde_json::Value) -> Result<serde_json::Value, String> {
        use tauri::Manager;
        app.state::<super::mobile::HeraldNative<R>>().run(method, payload)
    }

    #[allow(dead_code)]
    const ANDROID_ONLY: &str = "the sideload updater is Android only";

    /// Android: installed version + whether "Install unknown apps" is granted.
    /// iOS: `versionCode` = CFBundleVersion (the CI run number), versionName =
    /// CFBundleShortVersionString, `canInstall` false (TestFlight installs).
    #[command]
    pub async fn app_update_info<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value, String> {
        #[cfg(mobile)]
        {
            android(&app, "appUpdateInfo", serde_json::json!({}))
        }
        #[cfg(not(mobile))]
        {
            let _ = app;
            Err(ANDROID_ONLY.into())
        }
    }

    /// Mobile: the update feed entry (android.json / ios.json), fetched
    /// natively (no WebView CORS).
    #[command]
    pub async fn app_update_fetch_feed<R: Runtime>(app: AppHandle<R>, url: String) -> Result<serde_json::Value, String> {
        #[cfg(mobile)]
        {
            android(&app, "appUpdateFetchFeed", serde_json::json!({ "url": url }))
        }
        #[cfg(not(mobile))]
        {
            let _ = (app, url);
            Err(ANDROID_ONLY.into())
        }
    }

    /// Android: download, verify (sha256 + signing certificate) and open the installer.
    #[command]
    pub async fn app_update_install<R: Runtime>(
        app: AppHandle<R>,
        url: String,
        sha256: String,
        version_code: i64,
        on_progress: Channel<serde_json::Value>,
    ) -> Result<serde_json::Value, String> {
        #[cfg(target_os = "android")]
        {
            android(
                &app,
                "appUpdateInstall",
                serde_json::json!({ "url": url, "sha256": sha256, "versionCode": version_code, "onProgress": on_progress }),
            )
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (app, url, sha256, version_code, on_progress);
            Err(ANDROID_ONLY.into())
        }
    }

    /// Android: open "Install unknown apps" for Companion.
    #[command]
    pub async fn app_update_open_settings<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            android(&app, "appUpdateOpenSettings", serde_json::json!({})).map(|_| ())
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = app;
            Err(ANDROID_ONLY.into())
        }
    }

    /// iOS: listen on the built-in mic while Bluetooth headphones play (A2DP).
    #[command]
    pub async fn set_prefer_builtin_mic<R: Runtime>(app: AppHandle<R>, on: bool) -> Result<(), String> {
        #[cfg(target_os = "ios")]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .run("setPreferBuiltInMic", serde_json::json!({ "on": on }))
                .map(|_| ())
        }
        #[cfg(not(target_os = "ios"))]
        {
            let _ = (app, on);
            Ok(())
        }
    }

    #[command]
    pub async fn set_media_session<R: Runtime>(
        app: AppHandle<R>,
        active: bool,
    ) -> Result<(), String> {
        #[cfg(mobile)]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .call("setMediaSession", active)
        }
        #[cfg(not(mobile))]
        {
            let _ = (app, active);
            Ok(())
        }
    }

    #[command]
    pub async fn set_audio_focus<R: Runtime>(
        app: AppHandle<R>,
        active: bool,
    ) -> Result<(), String> {
        #[cfg(mobile)]
        {
            use tauri::Manager;
            app.state::<super::mobile::HeraldNative<R>>()
                .call("setAudioFocus", active)
        }
        #[cfg(not(mobile))]
        {
            let _ = (app, active);
            Ok(())
        }
    }
}
