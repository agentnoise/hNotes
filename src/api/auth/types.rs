// Request / response types for the auth endpoints, plus `AuthInfo`
// carried in request extensions by the middleware.

use crate::auth::Permission;
use serde::{Deserialize, Serialize};

#[derive(Clone)]
pub struct AuthInfo {
    pub permissions: Vec<Permission>,
}

#[derive(Deserialize)]
pub struct SetupPincodeRequest {
    pub pin: String,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    pub pin: String,
    #[serde(default)]
    pub remember: bool,
}

#[derive(Deserialize)]
pub struct ChangePincodeRequest {
    pub current_pin: String,
    pub new_pin: String,
}

#[derive(Serialize)]
pub struct AuthStatusResponse {
    pub pincode_set: bool,
    /// Whether the request carried a valid session cookie. Lets the frontend
    /// decide on mount whether to load the app or show the lock screen,
    /// without probing an authenticated endpoint (which races with login).
    pub authenticated: bool,
}

#[derive(Serialize)]
pub struct LoginResponse {
    pub ok: bool,
}
