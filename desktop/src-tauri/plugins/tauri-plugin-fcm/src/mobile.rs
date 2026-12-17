use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

use crate::{Error, PushToken};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_fcm);

/// Manages the mobile FCM plugin handle.
pub struct Fcm<R: Runtime>(Option<PluginHandle<R>>);

/// Initializes the mobile FCM plugin.
pub fn init<R: Runtime>(
    app: &AppHandle<R>,
    api: PluginApi<R, ()>,
) -> crate::Result<Fcm<R>> {
    #[cfg(target_os = "android")]
    {
        let handle = api.register_android_plugin("com.hexidecibel.companion.fcm", "FcmPlugin")?;
        let _ = app;
        Ok(Fcm(Some(handle)))
    }
    #[cfg(target_os = "ios")]
    {
        let handle = api.register_ios_plugin(init_plugin_fcm)?;
        let _ = app;
        Ok(Fcm(Some(handle)))
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = (app, api);
        Ok(Fcm(None))
    }
}

impl<R: Runtime> Fcm<R> {
    /// Get the current FCM token, if available.
    pub fn get_token(&self) -> crate::Result<Option<String>> {
        let Some(handle) = &self.0 else {
            return Ok(None);
        };

        #[derive(serde::Deserialize)]
        struct TokenResponse {
            token: Option<String>,
        }

        let result: TokenResponse = handle
            .run_mobile_plugin("getToken", ())
            .map_err(|e| Error::PluginInvoke(e.to_string()))?;
        Ok(result.token)
    }

    /// Get the push token with its type (and APNs environment on iOS).
    pub fn get_push_token(&self) -> crate::Result<Option<PushToken>> {
        let Some(handle) = &self.0 else {
            return Ok(None);
        };

        #[cfg(target_os = "ios")]
        {
            #[derive(serde::Deserialize)]
            struct PushResponse {
                token: Option<String>,
                env: Option<String>,
            }

            let result: PushResponse = handle
                .run_mobile_plugin("getPushToken", ())
                .map_err(|e| Error::PluginInvoke(e.to_string()))?;
            Ok(result.token.map(|token| PushToken {
                token,
                kind: "apns".into(),
                env: Some(result.env.unwrap_or_else(|| "production".into())),
                platform: "ios".into(),
            }))
        }
        #[cfg(not(target_os = "ios"))]
        {
            let _ = handle;
            Ok(self.get_token()?.map(|token| PushToken {
                token,
                kind: "fcm".into(),
                env: None,
                platform: "android".into(),
            }))
        }
    }

    /// Request notification permission (Android 13+, iOS always).
    pub fn request_permission(&self) -> crate::Result<bool> {
        let Some(handle) = &self.0 else {
            return Ok(true);
        };

        #[derive(serde::Deserialize)]
        struct PermResponse {
            granted: bool,
        }

        let result: PermResponse = handle
            .run_mobile_plugin("requestPermission", ())
            .map_err(|e| Error::PluginInvoke(e.to_string()))?;
        Ok(result.granted)
    }

    /// Check if notification permission is already granted.
    pub fn is_permission_granted(&self) -> crate::Result<bool> {
        let Some(handle) = &self.0 else {
            return Ok(true);
        };

        #[derive(serde::Deserialize)]
        struct PermResponse {
            granted: bool,
        }

        let result: PermResponse = handle
            .run_mobile_plugin("isPermissionGranted", ())
            .map_err(|e| Error::PluginInvoke(e.to_string()))?;
        Ok(result.granted)
    }
}
