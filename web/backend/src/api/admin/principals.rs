use crate::auth::admin::{require_admin, require_admin_write};
use crate::state::{bridge_json, security_audit_event, ApiError, ApiResult, AppState};
use crate::web_types::{Headers, Json, State};
use http::Method;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "lowercase")]
pub enum PrincipalRole {
    Developer,
    Administrator,
}

impl PrincipalRole {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Developer => "developer",
            Self::Administrator => "administrator",
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrincipalChangeRequest {
    user_id: String,
    role: PrincipalRole,
}

async fn record_principal_change(
    state: &AppState,
    headers: &Headers,
    actor_id: &str,
    target_id: &str,
    role: &str,
    action: &str,
    changed: bool,
) {
    let event = security_audit_event(
        headers,
        if action == "add" { "admin.principal.added" } else { "admin.principal.removed" },
        "info",
        if changed { "success" } else { "unknown" },
        Some(actor_id.to_string()),
        None,
        Some(format!("bot-{role}")),
        Some(target_id.to_string()),
    );
    if let Err(error) = state.store.append_security_audit_event(&event).await {
        tracing::error!("Could not persist an administrator registry audit event: {}", error);
    }
}

pub async fn principals(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, session, _) = require_admin(&state, &headers, true, true).await?;
    let path = format!(
        "/admin/principals?actor_id={}",
        urlencoding::encode(&session.user.id),
    );
    Ok(Json(bridge_json(&state, Method::GET, &path, None).await?))
}

async fn change_principal(
    state: &AppState,
    headers: &Headers,
    body: PrincipalChangeRequest,
    action: &str,
) -> ApiResult<Json<Value>> {
    let (_, session, _) = require_admin_write(state, headers, true, true).await?;
    if body.user_id.len() < 17 || body.user_id.len() > 20
        || !body.user_id.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err(ApiError::bad_request("Enter a valid Discord account ID."));
    }
    let target_id = body.user_id;
    let role = body.role.as_str();
    if action == "remove" {
        state.store.revoke_admin_mfa_sessions(&target_id).await
            .map_err(|_| ApiError::unavailable())?;
    }
    let result = bridge_json(
        state,
        if action == "add" { Method::POST } else { Method::DELETE },
        "/admin/principals",
        Some(json!({
            "actor_id": session.user.id,
            "user_id": target_id,
            "role": role,
        })),
    ).await?;
    let changed = result.get("changed").and_then(Value::as_bool).unwrap_or(false);
    record_principal_change(state, headers, &session.user.id, &target_id, role, action, changed).await;
    Ok(Json(result))
}

pub async fn add_principal(
    State(state): State<AppState>,
    headers: Headers,
    Json(body): Json<PrincipalChangeRequest>,
) -> ApiResult<Json<Value>> {
    change_principal(&state, &headers, body, "add").await
}

pub async fn remove_principal(
    State(state): State<AppState>,
    headers: Headers,
    Json(body): Json<PrincipalChangeRequest>,
) -> ApiResult<Json<Value>> {
    change_principal(&state, &headers, body, "remove").await
}
