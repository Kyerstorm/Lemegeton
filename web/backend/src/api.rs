use http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use crate::web_types::{Headers, IntoResponse, Json, Path, Query, Response, State};
use garde::Validate;
use serde::Deserialize;
use serde_json::{json, Value};
use crate::security::is_discord_snowflake;
use std::{collections::{HashMap, HashSet}, time::Instant};
use crate::state::{authorized_guild, authorize_setup_guild, bridge_json, cookie_consent_cookie, cookie_consent_cookie_name, cookie_value, expired_legacy_cookie_consent, is_bot_moderator, new_token, now_secs, session_from_headers, write_session, ApiError, ApiResult, AppState, COOKIE_CONSENT_TTL, COOKIE_CONSENT_VERSION};

pub mod admin;
mod atlas;
mod commands;
mod picker;

pub use atlas::atlas;
pub use commands::*;
pub use picker::custom_roles_proxy;

pub async fn cap_config(State(state): State<AppState>) -> Response {
    let Some(api_endpoint) = state.cap.widget_endpoint() else {
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "enabled": false }))).into_response();
    };

    let mut response = Json(json!({
        "enabled": true,
        "apiEndpoint": api_endpoint,
    })).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CookiePreferenceRequest {
    remember_server: bool,
    #[serde(default)]
    share_performance_metrics: bool,
}

fn cookie_consent_id(headers: &HeaderMap, state: &AppState) -> Option<String> {
    let value = cookie_value(headers, cookie_consent_cookie_name(state))?;
    (value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())).then_some(value)
}

pub async fn cookie_consent(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let consent_id = cookie_consent_id(&headers, &state).unwrap_or_default();
    let record = state.store.get_cookie_consent(&consent_id, now_secs()).await
        .map_err(|_| ApiError::unavailable())?;
    let current = record.filter(|value| value.consent_version.as_str() == COOKIE_CONSENT_VERSION);
    Ok(Json(json!({
        "saved": current.is_some(),
        "remember_server": current.as_ref().is_some_and(|value| value.remember_server),
        "share_performance_metrics": current.as_ref().is_some_and(|value| value.share_performance_metrics),
        "consent_version": COOKIE_CONSENT_VERSION,
        "decided_at": current.as_ref().map(|value| value.decided_at),
        "expires_at": current.as_ref().map(|value| value.expires_at)
    })))
}

pub async fn save_cookie_preferences(
    State(state): State<AppState>,
    headers: Headers,
    Json(body): Json<CookiePreferenceRequest>,
) -> ApiResult<Response> {
    let origin = headers.get(header::ORIGIN).and_then(|value| value.to_str().ok()).unwrap_or("");
    if origin.trim_end_matches('/') != state.config.public_origin {
        return Err(ApiError::forbidden("The cookie preference request origin is not trusted."));
    }

    let now = now_secs();
    let consent_id = cookie_consent_id(&headers, &state).unwrap_or_else(new_token);
    state.store.save_cookie_consent(
        &consent_id,
        body.remember_server,
        body.share_performance_metrics,
        COOKIE_CONSENT_VERSION,
        now,
        COOKIE_CONSENT_TTL,
    ).await.map_err(|_| ApiError::unavailable())?;

    let cookie = HeaderValue::from_str(&cookie_consent_cookie(&consent_id, &state))
        .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Could not create a cookie preference record."))?;
    let mut response = Json(json!({
        "saved": true,
        "remember_server": body.remember_server,
        "share_performance_metrics": body.share_performance_metrics,
        "consent_version": COOKIE_CONSENT_VERSION,
        "decided_at": now,
        "expires_at": now.saturating_add(COOKIE_CONSENT_TTL)
    })).into_response();
    response.headers_mut().insert(header::SET_COOKIE, cookie);
    if state.config.secure_cookie {
        let legacy = HeaderValue::from_str(&expired_legacy_cookie_consent(&state))
            .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Could not clear the legacy cookie preference."))?;
        response.headers_mut().append(header::SET_COOKIE, legacy);
    }
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WebVitalsMeasurement {
    name: String,
    value: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WebVitalsRequest {
    route_group: String,
    metrics: Vec<WebVitalsMeasurement>,
}

pub async fn record_web_vitals(
    State(state): State<AppState>,
    headers: Headers,
    Json(body): Json<WebVitalsRequest>,
) -> ApiResult<Response> {
    let (_, session) = write_session(&state, &headers).await?;
    if !matches!(body.route_group.as_str(), "dashboard" | "admin")
        || body.metrics.is_empty() || body.metrics.len() > 4 {
        return Err(ApiError::bad_request("The anonymous performance report is invalid."));
    }
    if body.route_group == "admin" {
        let _ = crate::auth::admin::require_admin(&state, &headers, false, true).await?;
    }

    let consent_id = cookie_consent_id(&headers, &state).ok_or_else(|| ApiError::forbidden("A current performance consent is required."))?;
    let consent = state.store.get_cookie_consent(&consent_id, now_secs()).await
        .map_err(|_| ApiError::unavailable())?;
    if !consent.as_ref().is_some_and(|value|
        value.consent_version == COOKIE_CONSENT_VERSION && value.share_performance_metrics
    ) {
        return Err(ApiError::forbidden("Anonymous performance reporting has not been enabled."));
    }

    let mut seen = HashSet::new();
    let mut buckets = Vec::with_capacity(body.metrics.len());
    for metric in body.metrics {
        if !seen.insert(metric.name.clone()) || !metric.value.is_finite() {
            return Err(ApiError::bad_request("The anonymous performance report contains duplicate or invalid metrics."));
        }
        let bucket = match metric.name.as_str() {
            "TTFB" | "FCP" | "LCP" if metric.value > 0.0 && metric.value <= 60_000.0 =>
                (metric.value / 50.0).round() as i64,
            "CLS" if metric.value >= 0.0 && metric.value <= 5.0 =>
                (metric.value / 0.001).round() as i64,
            _ => return Err(ApiError::bad_request("The anonymous performance report contains an unsupported metric value.")),
        };
        buckets.push((metric.name, bucket, 1_u64));
    }

    state.store.record_web_vital_buckets(now_secs() / 86_400, &body.route_group, &buckets)
        .await.map_err(|_| ApiError::unavailable())?;
    let mut response = Json(json!({ "accepted": true })).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

#[derive(Deserialize)]
pub struct ConsentAcceptance { accepted: bool }

pub async fn policy_consent(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, session) = session_from_headers(&state, &headers).await?;
    Ok(Json(bridge_json(
        &state,
        Method::GET,
        &format!("/users/{}/consent", session.user.id),
        None,
    ).await?))
}

pub async fn accept_policy_consent(
    State(state): State<AppState>,
    headers: Headers,
    Json(body): Json<ConsentAcceptance>,
) -> ApiResult<Json<Value>> {
    let (_, session) = write_session(&state, &headers).await?;
    if !body.accepted {
        return Err(ApiError::bad_request("Explicit acceptance of all current policies is required."));
    }
    Ok(Json(bridge_json(
        &state,
        Method::POST,
        &format!("/users/{}/consent", session.user.id),
        Some(json!({"accepted": true})),
    ).await?))
}

pub async fn system(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, session) = session_from_headers(&state, &headers).await?;
    if !is_bot_moderator(&state, &session.user.id).await? {
        return Err(ApiError::forbidden("Only registered bot moderators can view runtime and storage diagnostics."));
    }
    let web_vitals = match state.store.web_vitals_summary(now_secs() / 86_400 - 29).await {
        Ok(summary) => summary,
        Err(error) => {
            tracing::warn!("Anonymous Web Vitals summary is unavailable: {error}");
            Vec::new()
        }
    };
    match bridge_json(&state, Method::GET, "/health", None).await {
        Ok(mut current) => {
            current["observed_at"] = json!(crate::state::now_secs());
            current["web_vitals"] = json!(web_vitals);
            state.last_status.store(Some(std::sync::Arc::new(current.clone())));
            Ok(Json(current))
        }
        Err(_) => {
            let cached = state.last_status.load_full().map(|value| (*value).clone());
            Ok(Json(json!({"status":"unknown","ready":false,"reason":"The bot status bridge is unreachable.",
                "observed_at":crate::state::now_secs(),"last_known":cached,"web_vitals":web_vitals})))
        }
    }
}

pub async fn integrations(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, session) = session_from_headers(&state, &headers).await?;
    if !is_bot_moderator(&state, &session.user.id).await? {
        return Err(ApiError::forbidden("Only registered bot moderators can view bot-wide integration status."));
    }
    Ok(Json(bridge_json(&state, Method::GET, "/integrations", None).await?))
}

pub async fn overview(State(state): State<AppState>, headers: Headers, Path(guild_id): Path<String>) -> ApiResult<Json<Value>> {
    let _ = authorized_guild(&state, &headers, &guild_id).await?;
    Ok(Json(bridge_json(&state, Method::GET, &format!("/guilds/{guild_id}/overview"), None).await?))
}

pub async fn database_search(
    State(state): State<AppState>,
    headers: Headers,
    Path(guild_id): Path<String>,
    Query(parameters): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let _ = authorized_guild(&state, &headers, &guild_id).await?;
    let query_text = parameters.get("q").map(String::as_str).unwrap_or("").trim();
    if query_text.is_empty() || query_text.len() > 160 {
        return Err(ApiError::bad_request("Enter a search query between 1 and 160 characters."));
    }
    let limit = parameters.get("limit").map(|value| value.parse::<u8>())
        .transpose().map_err(|_| ApiError::bad_request("Search limit must be a number."))?
        .unwrap_or(15);
    if !(1..=30).contains(&limit) {
        return Err(ApiError::bad_request("Search limit must be between 1 and 30."));
    }
    let kinds = parameters.get("kinds").map(String::as_str).unwrap_or("archive,media,workshop,community");
    let allowed = ["archive", "media", "workshop", "community"];
    let selected: Vec<&str> = kinds.split(',').filter(|value| !value.is_empty()).collect();
    if selected.is_empty() || selected.iter().any(|value| !allowed.contains(value)) {
        return Err(ApiError::bad_request("Choose supported database search categories."));
    }
    let path = format!(
        "/guilds/{guild_id}/search?q={}&kinds={}&limit={limit}",
        urlencoding::encode(query_text),
        urlencoding::encode(&selected.join(",")),
    );
    Ok(Json(bridge_json(&state, Method::GET, &path, None).await?))
}

pub async fn server_settings(
    State(state): State<AppState>,
    headers: Headers,
    Path(guild_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let (session_id, session) = session_from_headers(&state, &headers).await?;
    authorize_setup_guild(&state, &session_id, &session, &guild_id).await?;
    let path = format!("/guilds/{guild_id}/settings?actor_id={}", urlencoding::encode(&session.user.id));
    Ok(Json(bridge_json(&state, Method::GET, &path, None).await?))
}

pub async fn save_server_settings(
    State(state): State<AppState>,
    headers: Headers,
    Path(guild_id): Path<String>,
    Json(mut body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let (session_id, session) = write_session(&state, &headers).await?;
    authorize_setup_guild(&state, &session_id, &session, &guild_id).await?;
    let object = body.as_object_mut().ok_or_else(|| ApiError::bad_request("Server settings must be a JSON object."))?;
    object.insert("actor_id".to_string(), json!(session.user.id));
    Ok(Json(bridge_json(
        &state,
        Method::PUT,
        &format!("/guilds/{guild_id}/settings"),
        Some(body),
    ).await?))
}

pub async fn archive_settings(
    State(state): State<AppState>,
    headers: Headers,
    Path(guild_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let _ = authorized_guild(&state, &headers, &guild_id).await?;
    Ok(Json(bridge_json(&state, Method::GET, &format!("/guilds/{guild_id}/archive-settings"), None).await?))
}

pub async fn save_archive_settings(
    State(state): State<AppState>,
    headers: Headers,
    Path(guild_id): Path<String>,
    Json(mut body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let (_, session) = write_session(&state, &headers).await?;
    let _ = authorized_guild(&state, &headers, &guild_id).await?;
    let object = body.as_object_mut().ok_or_else(|| ApiError::bad_request("Archive settings must be a JSON object."))?;
    object.insert("actor_id".to_string(), json!(session.user.id));
    Ok(Json(bridge_json(
        &state,
        Method::PUT,
        &format!("/guilds/{guild_id}/archive-settings"),
        Some(body),
    ).await?))
}

fn validate_dashboard_component(value: &str, _: &()) -> garde::Result {
    if !value.is_empty()
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        Ok(())
    } else {
        Err(garde::Error::new("contains invalid component characters"))
    }
}

fn validate_dashboard_path(value: &str, _: &()) -> garde::Result {
    if value.len() <= 512 && value.starts_with('/') && !value.contains('?') && !value.contains('#') {
        Ok(())
    } else {
        Err(garde::Error::new("must be an absolute path without a query or fragment"))
    }
}

fn validate_non_blank(value: &str, _: &()) -> garde::Result {
    if value.len() <= 2_000 && !value.trim().is_empty() {
        Ok(())
    } else {
        Err(garde::Error::new("must not be blank"))
    }
}

fn validate_stack(value: &Option<String>, _: &()) -> garde::Result {
    match value {
        None => Ok(()),
        Some(value) if value.len() <= 12_000 => Ok(()),
        Some(_) => Err(garde::Error::new("must not exceed 12000 bytes")),
    }
}

#[derive(Deserialize, Validate)]
#[serde(deny_unknown_fields)]
pub struct DashboardIssueRequest {
    #[garde(length(min = 1, max = 80), custom(validate_dashboard_component))]
    component: String,
    #[garde(length(min = 1, max = 512), custom(validate_dashboard_path))]
    path: String,
    #[garde(length(min = 1, max = 2_000), custom(validate_non_blank))]
    message: String,
    #[garde(custom(validate_stack))]
    stack: Option<String>,
}

pub async fn report_issue(
    State(state): State<AppState>,
    headers: Headers,
    Path(guild_id): Path<String>,
    Json(body): Json<DashboardIssueRequest>,
) -> ApiResult<Json<Value>> {
    let (_, session) = write_session(&state, &headers).await?;
    let _ = authorized_guild(&state, &headers, &guild_id).await?;

    if body.validate().is_err() {
        return Err(ApiError::bad_request("The diagnostic report contains invalid fields."));
    }

    let result = bridge_json(
        &state,
        Method::POST,
        "/issues",
        Some(json!({
            "guild_id": guild_id,
            "user_id": session.user.id,
            "username": session.user.global_name.as_deref().unwrap_or(&session.user.username),
            "component": body.component,
            "path": body.path,
            "message": body.message,
            "stack": body.stack,
        })),
    ).await?;
    let reference = result.get("issue_reference")
        .and_then(Value::as_str)
        .filter(|value| value.len() == 40 && value.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or_else(ApiError::unavailable)?;
    Ok(Json(json!({ "issue_reference": reference })))
}

pub async fn logs(State(state): State<AppState>, headers: Headers, Query(query): Query<HashMap<String, String>>) -> ApiResult<Json<Value>> {
    let (_, session) = session_from_headers(&state, &headers).await?;
    if !is_bot_moderator(&state, &session.user.id).await? {
        return Err(ApiError::forbidden("Runtime logs are restricted to registered bot moderators."));
    }
    let filename = query.get("file").map(String::as_str).unwrap_or("bot.log");
    if !matches!(filename, "bot.log" | "dashboard.log") { return Err(ApiError::bad_request("That log file is not available.")); }
    Ok(Json(bridge_json(&state, Method::GET, &format!("/logs?file={}", utf8_percent_encode(filename, NON_ALPHANUMERIC)), None).await?))
}


pub async fn audit_integrity(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, session) = session_from_headers(&state, &headers).await?;
    if !is_bot_moderator(&state, &session.user.id).await? {
        return Err(ApiError::forbidden("Security audit diagnostics are restricted to registered bot moderators."));
    }
    let status = state.store.verify_security_audit_ledger().await.map_err(|_| ApiError::unavailable())?;
    if !status.valid {
        tracing::error!("Security audit ledger verification failed: {:?}", status.failure);
    }
    Ok(Json(serde_json::to_value(status).map_err(|_| ApiError::unavailable())?))
}

pub async fn create_audit_checkpoint(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, session) = write_session(&state, &headers).await?;
    if !is_bot_moderator(&state, &session.user.id).await? {
        return Err(ApiError::forbidden("Security audit checkpoint creation is restricted to registered bot moderators."));
    }
    let verification = state.store.verify_security_audit_ledger().await.map_err(|_| ApiError::unavailable())?;
    if !verification.valid {
        tracing::error!("Refused to checkpoint an invalid security audit ledger: {:?}", verification.failure);
        return Err(ApiError::unavailable());
    }
    let checkpoint = state.store.create_security_audit_checkpoint().await.map_err(|_| ApiError::unavailable())?;
    Ok(Json(serde_json::to_value(checkpoint).map_err(|_| ApiError::unavailable())?))
}

pub async fn public_status(State(state): State<AppState>) -> Response {
     
    let cache = state.public_status_cache.load_full();
    if let Some(cached) = cache.as_ref() {
        let (updated_at, snapshot) = cached.as_ref();
        if updated_at.elapsed() < std::time::Duration::from_secs(10) {
            let mut response = Json(snapshot.clone()).into_response();
            response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            return response;
        }
    }

    if let Some(snapshot) = state.cache.get_json::<Value>("dashboard-status", "public").await {
        state.public_status_cache.store(Some(std::sync::Arc::new((Instant::now(), snapshot.clone()))));
        let mut response = Json(snapshot).into_response();
        response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        return response;
    }

    let (dashboard_store_health, bot_health) = tokio::join!(
        state.store.health(),
        bridge_json(&state, Method::GET, "/health", None),
    );
    let dashboard_store_ready = dashboard_store_health.is_ok();
    let bot_health = bot_health.ok();
    let runtime_status = bot_health.as_ref()
        .and_then(|health| health.get("status"))
        .and_then(Value::as_str);
    let bot_ready = bot_health.as_ref()
        .and_then(|health| health.get("ready"))
        .and_then(Value::as_bool);
    let gateway_latency = bot_health.as_ref()
        .and_then(|health| health.get("latency_ms"))
        .and_then(Value::as_u64);
    let bot_database_status = bot_health.as_ref()
        .and_then(|health| health.get("database"))
        .and_then(|database| database.get("status"))
        .and_then(Value::as_str);
    let bot_database_latency = bot_health.as_ref()
        .and_then(|health| health.get("database"))
        .and_then(|database| database.get("latency_ms"))
        .and_then(Value::as_u64);

    let bot_status = match (runtime_status, bot_ready) {
        (Some("online"), Some(true)) => "operational",
        (Some("offline"), _) => "major_outage",
        (Some("online" | "degraded" | "connecting"), _) => "degraded",
        _ => "unknown",
    };
    let gateway_status = match (bot_ready, runtime_status, gateway_latency) {
        (Some(true), _, Some(latency)) if latency >= 500 => "degraded",
        (Some(true), _, _) => "operational",
        (Some(false), Some("offline"), _) => "major_outage",
        (Some(false), Some(_), _) => "degraded",
        _ => "unknown",
    };
    let database_status = if !dashboard_store_ready || bot_database_status == Some("offline") {
        "major_outage"
    } else if dashboard_store_ready {
        "operational"
    } else {
        "unknown"
    };

    let component_statuses = [bot_status, gateway_status, database_status];
    let overall_status = if component_statuses.contains(&"major_outage") {
        "major_outage"
    } else if component_statuses.contains(&"degraded") {
        "degraded"
    } else if component_statuses.contains(&"unknown") {
        "unknown"
    } else {
        "operational"
    };

    let bot_detail = if bot_health.is_some() {
        "The bot health bridge responded."
    } else {
        "The bot health bridge could not be reached."
    };
    let gateway_detail = if bot_ready == Some(true) {
        "The Discord gateway connection is active."
    } else {
        "The Discord gateway connection has not been confirmed."
    };
    let database_detail = if database_status == "operational" {
        if bot_database_latency.is_some() {
            "Shared data-store health checks passed."
        } else {
            "Dashboard data-store health check passed."
        }
    } else {
        "A shared data-store health check failed."
    };

    let snapshot = json!({
        "status": overall_status,
        "observed_at": now_secs(),
        "components": [
            {
                "id": "dashboard",
                "name": "Dashboard API",
                "status": "operational",
                "detail": "The public status service is responding."
            },
            {
                "id": "bot",
                "name": "Bot runtime",
                "status": bot_status,
                "detail": bot_detail
            },
            {
                "id": "gateway",
                "name": "Discord gateway",
                "status": gateway_status,
                "detail": gateway_detail,
                "latency_ms": gateway_latency
            },
            {
                "id": "database",
                "name": "Shared data store",
                "status": database_status,
                "detail": database_detail,
                "latency_ms": bot_database_latency
            }
        ]
    });
    *cache = Some((Instant::now(), snapshot.clone()));
    state.cache.set_json("dashboard-status", "public", &snapshot, Some(10)).await;
    let mut response = Json(snapshot).into_response();
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[cfg(test)]
mod tests;
