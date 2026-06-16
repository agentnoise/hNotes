// Permission check used by middleware + API-key creation flow.

use crate::auth::Permission;

pub fn require_permission(permissions: &[Permission], required: Permission) -> bool {
    permissions.contains(&required) || permissions.contains(&Permission::Admin)
}
