mod mfa;
mod overview;
mod principals;

use crate::auth::admin::{require_admin, AdminRole};
use crate::state::{now_secs, ApiError, ApiResult, AppState};
use crate::web_types::{Headers, Json, State};
use serde_json::{json, Value};

pub use mfa::{totp_confirm, totp_disable, totp_enroll, totp_recover, totp_status, totp_verify};
pub use overview::{create_checkpoint, guilds, overview, runtime, security, settings, storage};
pub use principals::{add_principal, principals, remove_principal};

pub async fn bootstrap(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (session_id, session, role) = require_admin(&state, &headers, false, false).await?;
    let mfa_enabled = state.store.admin_totp_enabled(&session.user.id).await
        .map_err(|_| ApiError::unavailable())?;
    let mfa_verified = state.store.admin_mfa_verified(
        &session_id,
        &session.user.id,
        now_secs(),
    ).await.map_err(|_| ApiError::unavailable())?;

    Ok(Json(json!({
        "user": session.user,
        "role": role.as_str(),
        "csrf_token": session.csrf,
        "mfa": {
            "enabled": mfa_enabled,
            "verified": mfa_verified,
            "required": true,
        },
        "permissions": {
            "manage_developers": matches!(role, AdminRole::Owner),
            "manage_administrators": role.can_manage_administrators(),
            "view_operations": true,
            "manage_security": matches!(role, AdminRole::Owner | AdminRole::Developer),
        },
        "session_expires_at": session.expires_at,
    })))
}
