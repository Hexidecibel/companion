#!/bin/bash
# Setup Android project after `cargo tauri android init`
#
# This script patches the generated Android project to:
# 1. Add Firebase/Google Services plugin
# 2. Write google-services.json from GOOGLE_SERVICES_JSON_B64
# 3. Add usesCleartextTraffic for dev builds
# 4. Declare the microphone permissions Herald voice needs
# 5. Sideload updater: REQUEST_INSTALL_PACKAGES + a FileProvider that can share
#    the verified APK in cache/updates with the system installer
#
# Usage: cd desktop && bash scripts/setup-android.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
GEN_ANDROID="$PROJECT_DIR/src-tauri/gen/android"

if [ ! -d "$GEN_ANDROID" ]; then
  echo "ERROR: Android project not found at $GEN_ANDROID"
  echo "Run 'cargo tauri android init' first."
  exit 1
fi

echo "=== Patching Android project for FCM ==="

# 1. Add Google Services classpath to root build.gradle.kts
ROOT_GRADLE="$GEN_ANDROID/build.gradle.kts"
if ! grep -q "google-services" "$ROOT_GRADLE"; then
  echo "Adding Google Services plugin to root build.gradle.kts..."
  sed -i '/classpath("org.jetbrains.kotlin:kotlin-gradle-plugin/a\        classpath("com.google.gms:google-services:4.4.2")' "$ROOT_GRADLE"
else
  echo "Google Services plugin already in root build.gradle.kts"
fi

# 2. Add Google Services plugin to app build.gradle.kts
APP_GRADLE="$GEN_ANDROID/app/build.gradle.kts"
if ! grep -q "google-services" "$APP_GRADLE"; then
  echo "Adding Google Services plugin to app build.gradle.kts..."
  sed -i '/id("rust")/a\    id("com.google.gms.google-services")' "$APP_GRADLE"
else
  echo "Google Services plugin already in app build.gradle.kts"
fi

# 3. Add Firebase BOM + messaging dependency to app
if ! grep -q "firebase-bom" "$APP_GRADLE"; then
  echo "Adding Firebase dependencies to app build.gradle.kts..."
  sed -i '/implementation("com.google.android.material/a\    implementation(platform("com.google.firebase:firebase-bom:33.8.0"))\n    implementation("com.google.firebase:firebase-messaging-ktx")' "$APP_GRADLE"
else
  echo "Firebase dependencies already in app build.gradle.kts"
fi

# 4. google-services.json (FCM). Not kept in the repo or in desktop/: it comes
#    from the GOOGLE_SERVICES_JSON_B64 secret (inf://prod/companion/...), the
#    same one bin/release.d/android.sh and CI use. Once written to gen/ it stays.
GOOGLE_SERVICES_DST="$GEN_ANDROID/app/google-services.json"
if [ -n "${GOOGLE_SERVICES_JSON_B64:-}" ] && [ ! -f "$GOOGLE_SERVICES_DST" ]; then
  echo "Writing google-services.json from GOOGLE_SERVICES_JSON_B64..."
  printf '%s' "$GOOGLE_SERVICES_JSON_B64" | base64 --decode > "$GOOGLE_SERVICES_DST"
elif [ -f "$GOOGLE_SERVICES_DST" ]; then
  echo "google-services.json already present"
else
  echo "WARNING: google-services.json missing at $GOOGLE_SERVICES_DST (no push in this build)"
  echo "  Re-run with the secret loaded (from the repo root):"
  echo "    (ROOT=\$PWD RELEASE_D=\$PWD/bin/release.d; . bin/release.d/secrets.sh; secrets_load; cd desktop && bash scripts/setup-android.sh)"
  echo "  or place the file there by hand (Firebase Console > Project Settings > Android app)."
fi

# 4b. Ensure google-services.json has the right package name
if [ -f "$GOOGLE_SERVICES_DST" ]; then
  if ! grep -q "com.hexidecibel.companion" "$GOOGLE_SERVICES_DST"; then
    echo "WARNING: google-services.json does not contain package 'com.hexidecibel.companion'"
    echo "  Add a new Android app in Firebase Console with package name: com.hexidecibel.companion"
    echo "  Or download an updated google-services.json that includes this package"
  fi
fi

# 5. Enable cleartext traffic for release builds (WS connections to local servers)
if grep -q 'manifestPlaceholders\["usesCleartextTraffic"\] = "false"' "$APP_GRADLE"; then
  echo "Enabling cleartext traffic for release builds..."
  sed -i 's/manifestPlaceholders\["usesCleartextTraffic"\] = "false"/manifestPlaceholders["usesCleartextTraffic"] = "true"/' "$APP_GRADLE"
else
  echo "Cleartext traffic already enabled for release builds"
fi

# 6. Ensure AndroidManifest has required permissions
MANIFEST="$GEN_ANDROID/app/src/main/AndroidManifest.xml"
if ! grep -q "POST_NOTIFICATIONS" "$MANIFEST"; then
  echo "Adding POST_NOTIFICATIONS permission to AndroidManifest.xml..."
  sed -i '/<uses-permission android:name="android.permission.INTERNET"/a\    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />' "$MANIFEST"
else
  echo "POST_NOTIFICATIONS permission already in manifest"
fi

# 7. Back button: leave it to Tauri's AppPlugin, which sends it to the page
#    (web/src/services/backStack.ts) once the page listens, and until then does
#    WebView goBack / exit. wry's own handler is added after AppPlugin's, so with
#    `true` it would win and the page would never see a press. Also flips the
#    `true` that older versions of this script wrote into an existing gen/.
MAIN_ACTIVITY=$(find "$GEN_ANDROID/app/src/main/java" -name 'MainActivity.kt' | head -1)
if [ ! -f "$MAIN_ACTIVITY" ]; then
  echo "WARNING: MainActivity.kt not found; back button handling not configured"
elif grep -q "handleBackNavigation" "$MAIN_ACTIVITY"; then
  sed -i 's/\(override val handleBackNavigation: Boolean = \)true/\1false/' "$MAIN_ACTIVITY"
  echo "Back button in MainActivity: handled by Tauri"
else
  sed -i 's/class MainActivity : TauriActivity() {/class MainActivity : TauriActivity() {\n  override val handleBackNavigation: Boolean = false\n/' "$MAIN_ACTIVITY"
  echo "Back button in MainActivity: handled by Tauri"
fi

# 8. Set windowSoftInputMode=adjustResize so keyboard shrinks WebView
if ! grep -q "windowSoftInputMode" "$MANIFEST"; then
  echo "Adding windowSoftInputMode=adjustResize to activity..."
  sed -i 's/android:name=".MainActivity"/android:name=".MainActivity"\n            android:windowSoftInputMode="adjustResize"/' "$MANIFEST"
else
  echo "windowSoftInputMode already set in manifest"
fi

# 9. Copy custom Android icons (overwrite Tauri auto-generated ones)
CUSTOM_ICONS="$PROJECT_DIR/src-tauri/icons/android"
RES_DIR="$GEN_ANDROID/app/src/main/res"
if [ -d "$CUSTOM_ICONS" ]; then
  echo "Copying custom Android icons..."
  for dir in "$CUSTOM_ICONS"/mipmap-*; do
    [ -d "$dir" ] && cp -r "$dir" "$RES_DIR/"
  done
  # Copy adaptive icon XML
  if [ -d "$CUSTOM_ICONS/mipmap-anydpi-v26" ]; then
    mkdir -p "$RES_DIR/mipmap-anydpi-v26"
    cp "$CUSTOM_ICONS/mipmap-anydpi-v26/"* "$RES_DIR/mipmap-anydpi-v26/"
  fi
  # Copy icon background color
  if [ -f "$CUSTOM_ICONS/values/ic_launcher_background.xml" ]; then
    mkdir -p "$RES_DIR/values"
    cp "$CUSTOM_ICONS/values/ic_launcher_background.xml" "$RES_DIR/values/"
  fi
  echo "Custom icons installed"
else
  echo "WARNING: No custom Android icons found at $CUSTOM_ICONS"
fi

# 10. Remove Tauri vector icon that overrides PNG mipmap icons on API 24+
VECTOR_ICON="$RES_DIR/drawable-v24/ic_launcher_foreground.xml"
if [ -f "$VECTOR_ICON" ]; then
  echo "Removing Tauri vector icon (would override PNG icons on API 24+)..."
  rm "$VECTOR_ICON"
  rmdir "$RES_DIR/drawable-v24" 2>/dev/null || true
else
  echo "Tauri vector icon already removed"
fi

# 11. Herald voice: microphone for the WebView's getUserMedia. wry's
#     RustWebChromeClient requests these at runtime when the page asks for
#     RESOURCE_AUDIO_CAPTURE, then grants it; undeclared, the request is denied.
#     (tauri-plugin-herald-native's manifest declares them too; this keeps the
#     app manifest explicit.)
for PERM in RECORD_AUDIO MODIFY_AUDIO_SETTINGS; do
  if ! grep -q "android.permission.$PERM" "$MANIFEST"; then
    echo "Adding $PERM permission to AndroidManifest.xml..."
    sed -i "/<uses-permission android:name=\"android.permission.INTERNET\"/a\\    <uses-permission android:name=\"android.permission.$PERM\" />" "$MANIFEST"
  else
    echo "$PERM permission already in manifest"
  fi
done

# 12. Sideload updater (tauri-plugin-herald-native ApkUpdater.kt): permission to
#     open the system installer (the user still confirms every install), and a
#     FileProvider at ${applicationId}.fileprovider whose paths cover
#     cache/updates/ (where the verified APK is stored).
if ! grep -q "android.permission.REQUEST_INSTALL_PACKAGES" "$MANIFEST"; then
  echo "Adding REQUEST_INSTALL_PACKAGES permission to AndroidManifest.xml..."
  sed -i '/<uses-permission android:name="android.permission.INTERNET"/a\    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />' "$MANIFEST"
else
  echo "REQUEST_INSTALL_PACKAGES permission already in manifest"
fi
if ! grep -q "androidx.core.content.FileProvider" "$MANIFEST"; then
  echo "Adding FileProvider to AndroidManifest.xml..."
  sed -i 's|</application>|        <provider\n          android:name="androidx.core.content.FileProvider"\n          android:authorities="${applicationId}.fileprovider"\n          android:exported="false"\n          android:grantUriPermissions="true">\n          <meta-data\n            android:name="android.support.FILE_PROVIDER_PATHS"\n            android:resource="@xml/file_paths" />\n        </provider>\n    </application>|' "$MANIFEST"
else
  echo "FileProvider already in manifest"
fi
FILE_PATHS="$RES_DIR/xml/file_paths.xml"
if [ ! -f "$FILE_PATHS" ]; then
  echo "Creating res/xml/file_paths.xml..."
  mkdir -p "$RES_DIR/xml"
  cat > "$FILE_PATHS" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
  <cache-path name="apk_updates" path="updates/" />
</paths>
XML
elif ! grep -q 'name="apk_updates"' "$FILE_PATHS"; then
  echo "Adding apk_updates cache path to file_paths.xml..."
  sed -i 's|</paths>|  <cache-path name="apk_updates" path="updates/" />\n</paths>|' "$FILE_PATHS"
else
  echo "apk_updates cache path already in file_paths.xml"
fi

# 13. Pairing: companion://pair links open the app (HeraldNativePlugin.kt reads
#     them; MainActivity is singleTask, so a link while running is onNewIntent).
if ! grep -q 'android:scheme="companion"' "$MANIFEST"; then
  echo "Adding companion://pair intent filter to MainActivity..."
  sed -i '0,/<\/intent-filter>/s||</intent-filter>\n            <intent-filter>\n                <action android:name="android.intent.action.VIEW" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <category android:name="android.intent.category.BROWSABLE" />\n                <data android:scheme="companion" android:host="pair" />\n            </intent-filter>|' "$MANIFEST"
else
  echo "companion:// intent filter already in manifest"
fi

# 14. Cap Gradle workers so parallel builds on a shared box do not thrash it.
GRADLE_PROPS="$GEN_ANDROID/gradle.properties"
if [ -f "$GRADLE_PROPS" ] && ! grep -q '^org.gradle.workers.max=' "$GRADLE_PROPS"; then
  echo "Adding org.gradle.workers.max=4 to gradle.properties..."
  printf '\norg.gradle.workers.max=4\n' >> "$GRADLE_PROPS"
fi

echo ""
echo "=== Android FCM setup complete ==="
echo ""
echo "Next steps:"
echo "  1. Ensure google-services.json is at: $GOOGLE_SERVICES_DST"
echo "  2. Build: cargo tauri android build"
echo "  3. Dev:   cargo tauri android dev"
