#!/bin/bash
# Setup iOS project after `cargo tauri ios init`
#
# This script patches the generated iOS project to:
# 1. Copy custom app icons into the Xcode asset catalog
# 2. Raise IPHONEOS_DEPLOYMENT_TARGET to 17.0 so Xcode 26 / iOS 26 SDK
#    doesn't auto-link missing Swift compatibility shims
#    (swiftCompatibility56, swiftCompatibilityConcurrency,
#    swiftCompatibilityPacks) when linking libapp.a.
# 3. Add NSMicrophoneUsageDescription (Herald voice input)
# 4. Pairing: NSLocalNetworkUsageDescription, NSBonjourServices, NSCameraUsageDescription,
#    and the companion:// URL scheme
# 5. Push: aps-environment in the app's entitlements file
#    (COMPANION_APS_ENVIRONMENT=development|production, default development;
#    bin/release.d/ios.sh passes production)
#
# Usage: cd desktop && bash scripts/setup-ios.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
GEN_APPLE="$PROJECT_DIR/src-tauri/gen/apple"

if [ ! -d "$GEN_APPLE" ]; then
  echo "ERROR: iOS project not found at $GEN_APPLE"
  echo "Run 'cargo tauri ios init' first."
  exit 1
fi

echo "=== Patching iOS project ==="

# 1. Copy custom iOS icons into the asset catalog
CUSTOM_ICONS="$PROJECT_DIR/src-tauri/icons/ios"
APPICONSET="$GEN_APPLE/Assets.xcassets/AppIcon.appiconset"

if [ -d "$CUSTOM_ICONS" ] && [ -d "$APPICONSET" ]; then
  echo "Copying custom iOS icons..."
  cp "$CUSTOM_ICONS"/AppIcon-*.png "$APPICONSET/"

  # Write Contents.json mapping icons to device sizes
  cat > "$APPICONSET/Contents.json" << 'ICONJSON'
{
  "images": [
    { "size": "20x20", "idiom": "iphone", "filename": "AppIcon-20x20@2x.png", "scale": "2x" },
    { "size": "20x20", "idiom": "iphone", "filename": "AppIcon-20x20@3x.png", "scale": "3x" },
    { "size": "29x29", "idiom": "iphone", "filename": "AppIcon-29x29@2x.png", "scale": "2x" },
    { "size": "29x29", "idiom": "iphone", "filename": "AppIcon-29x29@3x.png", "scale": "3x" },
    { "size": "40x40", "idiom": "iphone", "filename": "AppIcon-40x40@2x.png", "scale": "2x" },
    { "size": "40x40", "idiom": "iphone", "filename": "AppIcon-40x40@3x.png", "scale": "3x" },
    { "size": "60x60", "idiom": "iphone", "filename": "AppIcon-60x60@2x.png", "scale": "2x" },
    { "size": "60x60", "idiom": "iphone", "filename": "AppIcon-60x60@3x.png", "scale": "3x" },
    { "size": "20x20", "idiom": "ipad", "filename": "AppIcon-20x20@1x.png", "scale": "1x" },
    { "size": "20x20", "idiom": "ipad", "filename": "AppIcon-20x20@2x-1.png", "scale": "2x" },
    { "size": "29x29", "idiom": "ipad", "filename": "AppIcon-29x29@1x.png", "scale": "1x" },
    { "size": "29x29", "idiom": "ipad", "filename": "AppIcon-29x29@2x-1.png", "scale": "2x" },
    { "size": "40x40", "idiom": "ipad", "filename": "AppIcon-40x40@1x.png", "scale": "1x" },
    { "size": "40x40", "idiom": "ipad", "filename": "AppIcon-40x40@2x-1.png", "scale": "2x" },
    { "size": "76x76", "idiom": "ipad", "filename": "AppIcon-76x76@1x.png", "scale": "1x" },
    { "size": "76x76", "idiom": "ipad", "filename": "AppIcon-76x76@2x.png", "scale": "2x" },
    { "size": "83.5x83.5", "idiom": "ipad", "filename": "AppIcon-83.5x83.5@2x.png", "scale": "2x" },
    { "size": "1024x1024", "idiom": "ios-marketing", "filename": "AppIcon-512@2x.png", "scale": "1x" }
  ],
  "info": { "version": 1, "author": "xcode" }
}
ICONJSON
  echo "Custom iOS icons installed"
else
  if [ ! -d "$CUSTOM_ICONS" ]; then
    echo "WARNING: No custom iOS icons found at $CUSTOM_ICONS"
  fi
  if [ ! -d "$APPICONSET" ]; then
    echo "WARNING: AppIcon.appiconset not found at $APPICONSET"
  fi
fi

# 2. Bump IPHONEOS_DEPLOYMENT_TARGET to 17.0 in the generated pbxproj.
#    Xcode 26 / iOS 26 SDK no longer ships the swiftCompatibility* shim
#    libraries. Tauri's libapp.a auto-links them when the deployment target
#    is too old, which causes:
#      ld: Undefined symbols: __swift_FORCE_LOAD_$_swiftCompatibility56, ...
#    Raising the target stops the auto-link and lets the iOS archive build.
PBXPROJ_GLOB="$GEN_APPLE"/*.xcodeproj/project.pbxproj
shopt -s nullglob
PBXPROJS=( $PBXPROJ_GLOB )
shopt -u nullglob
if [ ${#PBXPROJS[@]} -gt 0 ]; then
  for PBXPROJ in "${PBXPROJS[@]}"; do
    echo "Patching IPHONEOS_DEPLOYMENT_TARGET -> 17.0 in $PBXPROJ"
    # macOS sed needs a backup suffix; Linux sed is fine with empty quotes.
    if sed --version >/dev/null 2>&1; then
      sed -i 's/IPHONEOS_DEPLOYMENT_TARGET = [0-9.]*/IPHONEOS_DEPLOYMENT_TARGET = 17.0/g' "$PBXPROJ"
    else
      sed -i '' 's/IPHONEOS_DEPLOYMENT_TARGET = [0-9.]*/IPHONEOS_DEPLOYMENT_TARGET = 17.0/g' "$PBXPROJ"
    fi
  done
else
  echo "WARNING: No .xcodeproj/project.pbxproj found under $GEN_APPLE — skipping deployment target bump"
fi

# 3. Herald voice: microphone usage string. WKWebView getUserMedia (iOS 14.3+)
#    is granted by wry's WKUIDelegate; iOS then shows its own one-time prompt,
#    which needs this key (without it the app is killed on first mic use).
MIC_TEXT="Companion uses the microphone when you talk to Herald, your voice assistant."
shopt -s nullglob
IOS_PLISTS=( "$GEN_APPLE"/*_iOS/Info.plist )
shopt -u nullglob
if [ ${#IOS_PLISTS[@]} -eq 0 ]; then
  echo "WARNING: no *_iOS/Info.plist under $GEN_APPLE - skipping NSMicrophoneUsageDescription"
elif [ ! -x /usr/libexec/PlistBuddy ]; then
  echo "WARNING: PlistBuddy not available (not macOS) - skipping NSMicrophoneUsageDescription"
else
  for PLIST in "${IOS_PLISTS[@]}"; do
    echo "Setting NSMicrophoneUsageDescription in $PLIST"
    /usr/libexec/PlistBuddy -c "Add :NSMicrophoneUsageDescription string $MIC_TEXT" "$PLIST" 2>/dev/null || \
      /usr/libexec/PlistBuddy -c "Set :NSMicrophoneUsageDescription $MIC_TEXT" "$PLIST"
  done
fi

# 4. Pairing: Bonjour discovery of Companion servers (iOS asks for local network
#    access the first time; without these keys NWBrowser finds nothing), the
#    camera for scanning pairing QR codes, and companion:// links.
LAN_TEXT="Companion looks for Companion servers on your network so you can pair without typing an address."
CAM_TEXT="Companion uses the camera to scan a pairing QR code."
if [ ${#IOS_PLISTS[@]} -gt 0 ] && [ -x /usr/libexec/PlistBuddy ]; then
  for PLIST in "${IOS_PLISTS[@]}"; do
    echo "Adding pairing keys (local network, Bonjour, camera, companion://) to $PLIST"
    PB=/usr/libexec/PlistBuddy
    $PB -c "Add :NSLocalNetworkUsageDescription string $LAN_TEXT" "$PLIST" 2>/dev/null || \
      $PB -c "Set :NSLocalNetworkUsageDescription $LAN_TEXT" "$PLIST"
    $PB -c "Add :NSCameraUsageDescription string $CAM_TEXT" "$PLIST" 2>/dev/null || \
      $PB -c "Set :NSCameraUsageDescription $CAM_TEXT" "$PLIST"
    $PB -c "Delete :NSBonjourServices" "$PLIST" 2>/dev/null || true
    $PB -c "Add :NSBonjourServices array" "$PLIST"
    $PB -c "Add :NSBonjourServices:0 string _companion._tcp" "$PLIST"
    $PB -c "Delete :CFBundleURLTypes" "$PLIST" 2>/dev/null || true
    $PB -c "Add :CFBundleURLTypes array" "$PLIST"
    $PB -c "Add :CFBundleURLTypes:0 dict" "$PLIST"
    $PB -c "Add :CFBundleURLTypes:0:CFBundleURLName string com.hexidecibel.companion.pair" "$PLIST"
    $PB -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" "$PLIST"
    $PB -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string companion" "$PLIST"
  done
else
  echo "WARNING: skipping pairing Info.plist keys (no *_iOS/Info.plist or PlistBuddy)"
fi

# 5. Push notifications (APNs, sent by the daemon directly). The app needs the
#    aps-environment entitlement or registerForRemoteNotifications fails.
#    development = sandbox APNs (Xcode dev builds), production = TestFlight /
#    App Store. The release script re-signs by hand and copies this file's keys,
#    taking the value from the App Store profile.
APS_ENV="${COMPANION_APS_ENVIRONMENT:-development}"
case "$APS_ENV" in development | production) ;; *)
  echo "ERROR: COMPANION_APS_ENVIRONMENT must be development or production (got '$APS_ENV')"
  exit 1 ;;
esac
shopt -s nullglob
IOS_DIRS=( "$GEN_APPLE"/*_iOS )
shopt -u nullglob
if [ ${#IOS_DIRS[@]} -eq 0 ]; then
  echo "WARNING: no *_iOS directory under $GEN_APPLE - skipping aps-environment"
elif [ ! -x /usr/libexec/PlistBuddy ]; then
  echo "WARNING: PlistBuddy not available (not macOS) - skipping aps-environment"
else
  PB=/usr/libexec/PlistBuddy
  for DIR in "${IOS_DIRS[@]}"; do
    shopt -s nullglob
    ENTS=( "$DIR"/*.entitlements )
    shopt -u nullglob
    if [ ${#ENTS[@]} -eq 0 ]; then
      ENTS=( "$DIR/$(basename "$DIR").entitlements" )
      echo "WARNING: no entitlements file in $DIR, creating ${ENTS[0]}"
      printf '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict/></plist>\n' > "${ENTS[0]}"
    fi
    for ENT in "${ENTS[@]}"; do
      echo "Setting aps-environment=$APS_ENV in $ENT"
      $PB -c "Delete :aps-environment" "$ENT" 2>/dev/null || true
      $PB -c "Add :aps-environment string $APS_ENV" "$ENT"
    done
  done
  # Xcode-signed builds (dev /ios) only apply the file if the target points at it.
  for PBXPROJ in "$GEN_APPLE"/*.xcodeproj/project.pbxproj; do
    [ -f "$PBXPROJ" ] || continue
    if ! grep -q 'CODE_SIGN_ENTITLEMENTS' "$PBXPROJ"; then
      echo "WARNING: $PBXPROJ has no CODE_SIGN_ENTITLEMENTS: Xcode-signed builds will lack"
      echo "  aps-environment (no push). The release script signs by hand and is not affected."
    fi
  done
fi

echo ""
echo "=== iOS setup complete ==="
