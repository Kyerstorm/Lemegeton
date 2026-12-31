use crate::auth::admin::{require_admin, require_admin_write};
use crate::state::{bridge_json, now_secs, security_audit_event, ApiError, ApiResult, AppState};
use crate::web_types::{Headers, Json, State};
use http::{Method, StatusCode};
use serde_json::{json, Value};

pub async fn overview(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, session, role) = require_admin(&state, &headers, false, true).await?;
    let (runtime, guilds) = tokio::try_join!(
        bridge_json(&state, Method::GET, "/health", None),
        bridge_json(&state, Method::GET, "/guilds", None),
    )?;
    let guild_count = guilds.as_array().map_or(0, Vec::len);
    Ok(Json(json!({
        "actor": {
            "id": session.user.id,
            "username": session.user.global_name.unwrap_or(session.user.username),
            "role": role.as_str(),
        },
        "runtime": runtime,
        "guild_count": guild_count,
    })))
}

pub async fn guilds(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let _ = require_admin(&state, &headers, false, true).await?;
    Ok(Json(bridge_json(&state, Method::GET, "/guilds", None).await?))
}

pub async fn runtime(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let _ = require_admin(&state, &headers, false, true).await?;
    let mut health = bridge_json(&state, Method::GET, "/health", None).await?;
    let web_vitals = match state.store.web_vitals_summary(now_secs() / 86_400 - 29).await {
        Ok(summary) => summary,
        Err(error) => {
            tracing::warn!("Anonymous Web Vitals summary is unavailable to admin diagnostics: {}", error);
            Vec::new()
        }
    };
    health["web_vitals"] = json!(web_vitals);
    Ok(Json(health))
}

pub async fn security(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, session, role) = require_admin(&state, &headers, false, true).await?;
    let verification = state.store.verify_security_audit_ledger().await
        .map_err(|_| ApiError::unavailable())?;
    let events = state.store.list_security_audit_events(100).await
        .map_err(|_| ApiError::unavailable())?;
    let latest_key_id = state.store.latest_security_audit_key_id().await
        .map_err(|_| ApiError::unavailable())?;
    if !verification.valid {
        tracing::error!("Administrator security page detected an invalid audit ledger: {:?}", verification.failure);
    }
    Ok(Json(json!({
        "audit": serde_json::to_value(verification).map_err(|_| ApiError::unavailable())?,
        "latest_key_id": latest_key_id,
        "recent_events": events,
        "actor_role": role.as_str(),
        "checked_at": now_secs(),
        "actor_id": session.user.id,
    })))
}

pub async fn create_checkpoint(
    State(state): State<AppState>,
    headers: Headers,
) -> ApiResult<Json<Value>> {
    let (_, session, _) = require_admin_write(&state, &headers, true, true).await?;
    let verification = state.store.verify_security_audit_ledger().await
        .map_err(|_| ApiError::unavailable())?;
    if !verification.valid {
        tracing::error!("Refused an administrator audit checkpoint because ledger verification failed: {:?}", verification.failure);
        return Err(ApiError::new(StatusCode::CONFLICT, "The security audit ledger failed integrity verification; no checkpoint was created."));
    }
    let checkpoint = state.store.create_security_audit_checkpoint().await
        .map_err(|_| ApiError::unavailable())?;
    let event = security_audit_event(
        &headers,
        "admin.audit.checkpoint.created",
        "info",
        "success",
        Some(session.user.id),
        None,
        Some("security-audit".to_string()),
        None,
    );
    if let Err(error) = state.store.append_security_audit_event(&event).await {
        tracing::error!("The audit checkpoint was created but its follow-up event could not be stored: {}", error);
    }
    Ok(Json(serde_json::to_value(checkpoint).map_err(|_| ApiError::unavailable())?))
}

pub async fn storage(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let _ = require_admin(&state, &headers, false, true).await?;
    let health = bridge_json(&state, Method::GET, "/health", None).await?;
    Ok(Json(json!({
        "database": health.get("database").cloned().unwrap_or(Value::Null),
        "rocksdb": health.get("rocksdb").cloned().unwrap_or(Value::Null),
        "cache": health.get("cache").cloned().unwrap_or(Value::Null),
        "outbox": health.get("outbox").cloned().unwrap_or(Value::Null),
        "backups": health.get("backups").cloned().unwrap_or(Value::Null),
        "checked_at": health.get("checked_at").cloned().unwrap_or(Value::Null),
    })))
}

pub async fn settings(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, _, role) = require_admin(&state, &headers, false, true).await?;
    Ok(Json(json!({
        "public_origin": state.config.public_origin,
        "oauth_configured": state.config.oauth_ready(),
        "secure_cookies": state.config.secure_cookie,
        "session_ttl_seconds": state.config.session_ttl,
        "trusted_proxy_count": state.config.trusted_proxy_ips.len(),
        "role": role.as_str(),
    })))
}
