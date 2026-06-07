// Small permission / extension-lookup helpers shared by middleware and
// callers that read AuthInfo out of request extensions.

use super::types::AuthInfo;
use crate::auth::Permission;

#[allow(dead_code)]
pub fn require_permission(permissions: &[Permission], required: Permission) -> bool {
    permissions.contains(&required) || permissions.contains(&Permission::Admin)
}

#[allow(dead_code)]
pub fn has_any_auth(extensions: &axum::http::Extensions) -> bool {
    extensions.get::<AuthInfo>().is_some()
}

#[allow(dead_code)]
pub fn get_auth_info(extensions: &axum::http::Extensions) -> Option<&AuthInfo> {
    extensions.get::<AuthInfo>()
}
