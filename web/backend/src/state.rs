use arc_swap::ArcSwapOption;
use bytes::Bytes;
use opentelemetry::{global, propagation::Injector};
use tracing_opentelemetry::OpenTelemetrySpanExt;
use http::{header, HeaderMap, HeaderValue, Method, Response as HttpResponse, StatusCode};
use crate::http_client::HttpClient;
use cookie::{time::Duration as CookieDuration, Cookie, SameSite};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use secrecy::ExposeSecret;
use std::{collections::BTreeMap, sync::Arc, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
pub use crate::config::AppConfig;
pub use crate::errors::{ApiError, ApiResult};
pub use crate::guilds::{authorized_guild, manageable_guilds};
use subtle::ConstantTimeEq;
use crate::store::DashboardStore;
use crate::security::is_discord_snowflake;
use crate::cap::CapConfig;
use lemegeton_cache_node::{CacheConfig, CacheManager};
use uuid::Uuid;
use ts_rs::TS;
use lemegeton_storage::SecurityAuditEvent;
use zeroize::{Zeroize, Zeroizing};

pub const DISCORD_API: &str = "https://discord.com/api/v10";
pub const MANAGE_GUILD: u64 = 1 << 5;
pub const ADMINISTRATOR: u64 = 1 << 3;
pub const COOKIE_CONSENT_TTL: u64 = 180 * 24 * 60 * 60;
pub const COOKIE_CONSENT_VERSION: &str = "v1";

#[derive(Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../frontend/src/types/generated/")]
pub struct DashboardUser { pub id: String, pub username: String, pub global_name: Option<String>, pub avatar: Option<String> }
#[derive(Clone, Serialize, Deserialize)]
pub struct Session {
    pub user: DashboardUser, pub access_token: String, pub refresh_token: Option<String>,
    pub access_expires_at: u64, pub expires_at: u64, pub csrf: String,
}
#[derive(Clone, Serialize, TS)]
#[ts(export, export_to = "../../frontend/src/types/generated/")]
pub struct DashboardGuild {
    pub id: String,
    pub name: String,
    pub icon: Option<String>,
    pub administrator: bool,
    pub can_manage_server: bool,
    pub member_count: Option<u64>,
    pub bot_installed: bool,
    pub invite_url: Option<String>,
}
#[derive(Clone)]
pub struct OAuthState { pub expires_at: u64, pub browser_nonce: String, pub code_verifier: String }
impl Drop for OAuthState {
    fn drop(&mut self) {
        self.browser_nonce.zeroize();
        self.code_verifier.zeroize();
    }
}
#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub client: HttpClient,
    pub discord_api_base: String,
    pub store: DashboardStore,
    pub cache: Arc<CacheManager>,
    pub last_status: Arc<ArcSwapOption<Value>>,
    pub public_status_cache: Arc<ArcSwapOption<(Instant, Value)>>,
    pub cap: CapConfig,
}
impl AppState {
    pub fn try_new(config: AppConfig) -> Result<Self, String> {
        let cap = CapConfig::from_env()?;
        let store = DashboardStore::open(&config.session_db_path, config.legacy_session_db_path.as_deref())?;
        let cache = CacheManager::new(CacheConfig {
            redis_url: std::env::var("REDIS_URL").ok(),
            default_ttl_seconds: 10,
            ..CacheConfig::default()
        }).map_err(|error| format!("Could not configure dashboard cache: {error}"))?;
        let client = HttpClient::new()
            .map_err(|error| format!("Could not configure dashboard HTTP client: {error}"))?;
        Ok(Self { config: Arc::new(config), client, discord_api_base: DISCORD_API.to_string(), store, cache: Arc::new(cache),
            last_status: Arc::new(ArcSwapOption::empty()), public_status_cache: Arc::new(ArcSwapOption::empty()), cap })
    }
    #[cfg(test)]
    pub fn new(config: AppConfig) -> Self {
        Self::try_new(config).expect("dashboard state and SQLite session store must initialize")
    }
}
pub fn security_audit_event(headers: &HeaderMap, event_type: &str, severity: &str, outcome: &str, actor_id: Option<String>, guild_id: Option<String>, resource_type: Option<String>, resource_id: Option<String>) -> SecurityAuditEvent {
    let correlation_id = headers.get("x-correlation-id").and_then(|value| value.to_str().ok())
        .filter(|value| !value.is_empty() && value.len() <= 64).map(ToOwned::to_owned).unwrap_or_else(new_token);
    SecurityAuditEvent {
        event_id: Uuid::new_v4().to_string(), occurred_at: now_secs().saturating_mul(1_000),
        event_type: event_type.to_string(), severity: severity.to_string(), actor_id, guild_id,
        resource_type, resource_id, outcome: outcome.to_string(), correlation_id, attributes: BTreeMap::new(),
    }
}

pub fn now_secs() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() }
pub fn new_token() -> String { format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()) }
pub fn is_owner(state: &AppState, user_id: &str) -> bool { state.config.owner_ids.contains(user_id) }
pub async fn is_bot_developer(state: &AppState, user_id: &str) -> ApiResult<bool> {
    if !is_discord_snowflake(user_id) {
        return Ok(false);
    }
    let result = bridge_json(state, Method::GET, &format!("/admin/access/{user_id}"), None).await?;
    Ok(result.get("developer").and_then(Value::as_bool).unwrap_or(false))
}

pub async fn is_bot_administrator(state: &AppState, user_id: &str) -> ApiResult<bool> {
    if !is_discord_snowflake(user_id) {
        return Ok(false);
    }
    let result = bridge_json(state, Method::GET, &format!("/admin/access/{user_id}"), None).await?;
    Ok(result.get("administrator").and_then(Value::as_bool).unwrap_or(false))
}

pub async fn is_bot_moderator(state: &AppState, user_id: &str) -> ApiResult<bool> {
    if is_owner(state, user_id) {
        return Ok(true);
    }
    is_bot_developer(state, user_id).await
}

pub fn can_manage_guild(permissions: u64) -> bool { permissions & (MANAGE_GUILD | ADMINISTRATOR) != 0 }
pub fn protected_command(name: &str) -> bool { matches!(name, "help" | "feedback" | "dashboard" | "privacy" | "language") }

pub fn cookie_value(headers: &HeaderMap, key: &str) -> Option<String> {
    let mut matched = None;
    for header_value in headers.get_all(header::COOKIE).iter() {
        let value = header_value.to_str().ok()?;
        for parsed in Cookie::split_parse(value) {
            let Ok(cookie) = parsed else { continue };
            if cookie.name() == key {
                if matched.is_some() {
                    return None;
                }
                matched = Some(cookie.value().to_owned());
            }
        }
    }
    matched.filter(|value: &String| !value.is_empty())
}
pub async fn session_from_headers(state: &AppState, headers: &HeaderMap) -> ApiResult<(String, Session)> {
    let current_cookie = if state.config.secure_cookie { "__Host-lemegeton_session" } else { "lemegeton_session" };
    let id = cookie_value(headers, current_cookie)
        .ok_or_else(ApiError::unauthorized)?;
    let session = state.store.get_session(&id, now_secs(), state.config.session_ttl).await
        .map_err(|_| ApiError::unavailable())?
        .ok_or_else(ApiError::unauthorized)?;
    Ok((id, session))
}
pub async fn write_session(state: &AppState, headers: &HeaderMap) -> ApiResult<(String, Session)> {
    let (id, session) = session_from_headers(state, headers).await?;
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()).unwrap_or("");
    if origin.trim_end_matches('/') != state.config.public_origin {
        let event = security_audit_event(headers, "network.origin.rejected", "warning", "denied",
            Some(session.user.id.clone()), None, Some("http-request".to_string()), None);
        if let Err(error) = state.store.append_security_audit_event(&event).await {
            tracing::error!("Could not record an origin rejection in the security audit ledger: {}", error);
        }
        return Err(ApiError::forbidden("The request origin is not trusted."));
    }
    let supplied = headers.get("x-csrf-token").and_then(|v| v.to_str().ok()).unwrap_or("");
    if supplied.is_empty() || supplied.as_bytes().ct_eq(session.csrf.as_bytes()).unwrap_u8() != 1 {
        let event = security_audit_event(headers, "authorization.denied", "warning", "denied",
            Some(session.user.id.clone()), None, Some("csrf-protected-request".to_string()), None);
        if let Err(error) = state.store.append_security_audit_event(&event).await {
            tracing::error!("Could not record a CSRF rejection in the security audit ledger: {}", error);
        }
        return Err(ApiError::forbidden("The security token is missing or expired. Refresh the dashboard and try again."));
    }
    let allowed = match state.store.allow_rate_event("write", &id, now_secs(), 60, 30).await {
        Ok(value) => value,
        Err(_) => {
            let event = security_audit_event(headers, "network.rate_limit.unavailable", "error", "failure",
                Some(session.user.id.clone()), None, Some("dashboard-write".to_string()), None);
            if let Err(error) = state.store.append_security_audit_event(&event).await {
                tracing::error!("Could not record a rate-limit storage failure in the security audit ledger: {}", error);
            }
            return Err(ApiError::unavailable());
        }
    };
    if !allowed {
        let event = security_audit_event(headers, "network.rate_limit.exceeded", "warning", "denied",
            Some(session.user.id.clone()), None, Some("dashboard-write".to_string()), None);
        if let Err(error) = state.store.append_security_audit_event(&event).await {
            tracing::error!("Could not record a write rate-limit event in the security audit ledger: {}", error);
        }
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Too many changes were submitted. Wait a minute and try again."));
    }
    Ok((id, session))
}
async fn audit_session_refresh(state: &AppState, actor_id: &str, succeeded: bool) {
    let headers = HeaderMap::new();
    let event = security_audit_event(
        &headers,
        if succeeded { "auth.session.refreshed" } else { "auth.session.refresh_failed" },
        if succeeded { "info" } else { "warning" },
        if succeeded { "success" } else { "failure" },
        Some(actor_id.to_string()), None, Some("dashboard-session".to_string()), None,
    );
    if let Err(error) = state.store.append_security_audit_event(&event).await {
        tracing::error!("Could not persist a dashboard session refresh audit event: {}", error);
    }
}

pub async fn discord_json(state: &AppState, path: &str, token: &str) -> ApiResult<Value> {
    let mut request = state.client.empty_request(
        Method::GET,
        &format!("{}{path}", state.discord_api_base.trim_end_matches('/')),
    ).map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Discord could not be reached. Please retry shortly."))?;
    request.headers_mut().insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {token}"))
            .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Discord authorization expired. Please sign in again."))?,
    );
    let response = state.client.send(request, 2 * 1024 * 1024, Duration::from_secs(12)).await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Discord could not be reached. Please retry shortly."))?;
    if !response.status().is_success() {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Discord authorization expired. Please sign in again."));
    }
    serde_json::from_slice(response.body())
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Discord returned an invalid response."))
}
pub async fn access_token(state: &AppState, session_id: &str) -> ApiResult<String> {
    const REFRESH_LEASE_SECONDS: u64 = 30;
    const MAX_WAIT_ATTEMPTS: usize = 50;
    for attempt in 0..=MAX_WAIT_ATTEMPTS {
        let now = now_secs();
        let mut snapshot = state.store.get_session(session_id, now, state.config.session_ttl).await
            .map_err(|_| ApiError::unavailable())?
            .ok_or_else(ApiError::unauthorized)?;
        if snapshot.access_expires_at > now.saturating_add(15) {
            let access = Zeroizing::new(std::mem::take(&mut snapshot.access_token));
            snapshot.csrf.zeroize();
            return Ok(access.to_string());
        }
        let claim = state.store.claim_session_refresh(session_id, now, REFRESH_LEASE_SECONDS).await
            .map_err(|_| ApiError::unavailable())?;
        let Some((mut snapshot, lease_until, lease_token, generation)) = claim else {
            if attempt == MAX_WAIT_ATTEMPTS {
                return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Discord authorization is being refreshed by another dashboard instance. Retry shortly."));
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let actor_id = snapshot.user.id.clone();
        let refresh = snapshot.refresh_token.take().map(Zeroizing::new);
        snapshot.access_token.zeroize();
        snapshot.csrf.zeroize();
        let Some(refresh) = refresh else {
            state.store.invalidate_refreshed_tokens(session_id, lease_until, &lease_token, generation, now_secs()).await
                .map_err(|_| ApiError::unavailable())?;
            audit_session_refresh(state, &actor_id, false).await;
            return Err(ApiError::unauthorized());
        };
        if !state.config.oauth_ready() {
            state.store.release_session_refresh(session_id, lease_until, &lease_token, generation).await
                .map_err(|_| ApiError::unavailable())?;
            audit_session_refresh(state, &actor_id, false).await;
            return Err(ApiError::unauthorized());
        }
        let request = state.client.form_request(
            &format!("{}/oauth2/token", state.discord_api_base.trim_end_matches('/')),
            &[
                ("client_id", state.config.client_id.as_str()),
                ("client_secret", state.config.client_secret.as_str()),
                ("grant_type", "refresh_token"),
                ("refresh_token", refresh.as_str()),
            ],
        ).map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Discord authorization refresh failed."))?;
        let response = match state.client.send(request, 16 * 1024, Duration::from_secs(12)).await {
            Ok(response) => response,
            Err(_) => {
                state.store.release_session_refresh(session_id, lease_until, &lease_token, generation).await
                    .map_err(|_| ApiError::unavailable())?;
                audit_session_refresh(state, &actor_id, false).await;
                return Err(ApiError::new(StatusCode::BAD_GATEWAY, "Discord authorization refresh failed."));
            }
        };
        let status = response.status();
        if !status.is_success() {
            if status.is_client_error() && status != StatusCode::TOO_MANY_REQUESTS {
                state.store.invalidate_refreshed_tokens(session_id, lease_until, &lease_token, generation, now_secs()).await
                    .map_err(|_| ApiError::unavailable())?;
                audit_session_refresh(state, &actor_id, false).await;
                return Err(ApiError::unauthorized());
            }
            state.store.release_session_refresh(session_id, lease_until, &lease_token, generation).await
                .map_err(|_| ApiError::unavailable())?;
            audit_session_refresh(state, &actor_id, false).await;
            return Err(ApiError::new(StatusCode::BAD_GATEWAY, "Discord authorization refresh failed."));
        }
        let mut tokens = match bounded_json::<DiscordTokenResponse>(&response, 16 * 1024) {
            Ok(tokens) if valid_discord_token_response(&tokens) => tokens,
            _ => {
                state.store.invalidate_refreshed_tokens(session_id, lease_until, &lease_token, generation, now_secs()).await
                    .map_err(|_| ApiError::unavailable())?;
                audit_session_refresh(state, &actor_id, false).await;
                return Err(ApiError::unauthorized());
            }
        };
        let token = Zeroizing::new(tokens.access_token.take().unwrap_or_default());
        let refresh_token = Zeroizing::new(tokens.refresh_token.take().unwrap_or_default());
        let expiry = tokens.expires_in.unwrap_or_default();
        let saved = match state.store.save_refreshed_tokens(
            session_id, lease_until, &lease_token, generation, token.to_string(), refresh_token.to_string(),
            now_secs().saturating_add(expiry.saturating_sub(45).max(30)), now_secs(),
        ).await {
            Ok(saved) => saved,
            Err(_) => {
                let _ = state.store.invalidate_refreshed_tokens(session_id, lease_until, &lease_token, generation, now_secs()).await;
                audit_session_refresh(state, &actor_id, false).await;
                return Err(ApiError::unavailable());
            }
        };
        if saved {
            audit_session_refresh(state, &actor_id, true).await;
            return Ok(token.to_string());
        }
        audit_session_refresh(state, &actor_id, false).await;
        return Err(ApiError::unauthorized());
    }
    Err(ApiError::unavailable())
}

pub async fn allow_oauth_start(state: &AppState) -> Result<bool, String> {
    state.store.allow_rate_event("oauth", "global", now_secs(), 60, 60).await
}

struct HeaderInjector<'a>(&'a mut HeaderMap);

impl Injector for HeaderInjector<'_> {
    fn set(&mut self, key: &str, value: String) {
        if let (Ok(name), Ok(value)) = (
            http::header::HeaderName::from_bytes(key.as_bytes()),
            HeaderValue::from_str(&value),
        ) {
            self.0.insert(name, value);
        }
    }
}

pub async fn bridge_json(state: &AppState, method: Method, path: &str, body: Option<Value>) -> ApiResult<Value> {
    bridge_json_at(state, &state.config.bridge_url, method, path, body).await
}
pub async fn atlas_bridge_json(state: &AppState, path: &str) -> ApiResult<Value> {
    bridge_json_at(state, &state.config.atlas_bridge_url, Method::GET, path, None).await
}
fn safe_bridge_error_message(status: StatusCode, raw: Option<&str>) -> String {
    if status.is_server_error() {
        return "The bot service is temporarily unavailable. Try again shortly.".to_string();
    }

    let fallback = match status {
        StatusCode::BAD_REQUEST => "The request could not be accepted.",
        StatusCode::FORBIDDEN => "You do not have permission to perform this operation.",
        StatusCode::NOT_FOUND => "The requested item was not found.",
        StatusCode::CONFLICT => "The request conflicts with current settings. Refresh and try again.",
        StatusCode::TOO_MANY_REQUESTS => "Too many requests. Try again shortly.",
        _ => "The bot could not complete this operation safely.",
    };

    let Some(message) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return fallback.to_string();
    };
    if message.len() > 240 || message.chars().any(char::is_control) {
        return fallback.to_string();
    }

    let lower = message.to_ascii_lowercase();
    let sensitive_markers = [
        "password", "passwd", "secret", "api_key", "api key", "token",
        "authorization", "bearer ", "connection string", "database_url",
        "postgres://", "postgresql://", "libsql://", "sqlite:", "stack trace",
        "stack backtrace", "traceback", "panic", "sqlx", "select ", "insert ",
        "update ", "delete ", ".env", "-----begin ",
    ];
    if sensitive_markers.iter().any(|marker| lower.contains(marker)) {
        return fallback.to_string();
    }

    message.to_string()
}

async fn bridge_json_at(
    state: &AppState,
    base_url: &str,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> ApiResult<Value> {
    if state.config.bridge_secret.expose_secret().len() < 32 { return Err(ApiError::unavailable()); }
    if !path.starts_with('/') || path.contains("..") { return Err(ApiError::bad_request("Invalid management operation.")); }
    let url = format!("{base_url}{path}");
    let mut request = match body {
        Some(data) => state.client.json_request(method, &url, &data),
        None => state.client.empty_request(method, &url),
    }.map_err(|_| ApiError::unavailable())?;
    request.headers_mut().insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {}", state.config.bridge_secret.expose_secret()))
            .map_err(|_| ApiError::unavailable())?,
    );
    let parent = tracing::Span::current().context();
    global::get_text_map_propagator(|propagator| {
        propagator.inject_context(&parent, &mut HeaderInjector(request.headers_mut()));
    });
    let response = state.client.send(request, 2 * 1024 * 1024, Duration::from_secs(12)).await
        .map_err(|_| ApiError::unavailable())?;
    let status = response.status();
    let data: Value = serde_json::from_slice(response.body())
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "The bot returned an invalid response."))?;
    if !status.is_success() {
        let safe_status = match status.as_u16() {
            400 => StatusCode::BAD_REQUEST, 401 => StatusCode::SERVICE_UNAVAILABLE, 403 => StatusCode::FORBIDDEN,
            404 => StatusCode::NOT_FOUND, 409 => StatusCode::CONFLICT, 429 => StatusCode::TOO_MANY_REQUESTS,
            502 => StatusCode::BAD_GATEWAY, _ => StatusCode::SERVICE_UNAVAILABLE,
        };
         
        let message = safe_bridge_error_message(safe_status, data.get("error").and_then(Value::as_str));
        return Err(ApiError::new(safe_status, message));
    }
    Ok(data)
}
#[derive(Clone, Deserialize)]
pub struct DiscordTokenResponse {
    pub access_token: Option<String>,
    pub refresh_token: Option<String>,
    pub token_type: Option<String>,
    pub expires_in: Option<u64>,
    pub scope: Option<String>,
}
impl Drop for DiscordTokenResponse {
    fn drop(&mut self) {
        if let Some(token) = self.access_token.as_mut() { token.zeroize(); }
        if let Some(token) = self.refresh_token.as_mut() { token.zeroize(); }
    }
}

pub fn bounded_json<T: DeserializeOwned>(response: &HttpResponse<Bytes>, maximum: usize) -> Result<T, ()> {
    if response.body().len() > maximum { return Err(()); }
    serde_json::from_slice(response.body()).map_err(|_| ())
}

fn valid_oauth_token(value: &str) -> bool {
    !value.is_empty() && value.len() <= 8_192
        && value.bytes().all(|byte| (0x21..=0x7e).contains(&byte))
}

pub fn valid_discord_token_response(tokens: &DiscordTokenResponse) -> bool {
    let scopes = tokens.scope.as_deref().unwrap_or_default();
    tokens.access_token.as_deref().is_some_and(valid_oauth_token)
        && tokens.refresh_token.as_deref().is_some_and(valid_oauth_token)
        && tokens.token_type.as_deref().is_some_and(|value| value.eq_ignore_ascii_case("Bearer"))
        && tokens.expires_in.is_some_and(|seconds| (60..=31_536_000).contains(&seconds))
        && scopes.len() <= 1_024
        && ["identify", "guilds"].iter().all(|required| scopes.split_ascii_whitespace().any(|scope| scope == *required))
}

#[derive(Deserialize)]
pub struct DiscordUserResponse { pub id: String, pub username: String, pub global_name: Option<String>, pub avatar: Option<String> }
#[derive(Deserialize)]
pub struct OAuthCallback { pub code: Option<String>, pub state: Option<String>, pub error: Option<String> }
fn build_http_only_cookie(
    name: &str,
    value: &str,
    path: &str,
    max_age_seconds: u64,
    state: &AppState,
) -> String {
    Cookie::build((name, value))
        .path(path)
        .http_only(true)
        .same_site(SameSite::Lax)
        .secure(state.config.secure_cookie)
        .max_age(CookieDuration::seconds(max_age_seconds.min(i64::MAX as u64) as i64))
        .build()
        .to_string()
}

pub fn oauth_state_cookie_name(state: &AppState) -> &'static str {
    if state.config.secure_cookie { "__Host-lemegeton_oauth_state" } else { "lemegeton_oauth_state" }
}
pub fn cookie_consent_cookie_name(state: &AppState) -> &'static str {
    if state.config.secure_cookie { "__Host-lemegeton_cookie_consent" } else { "lemegeton_cookie_consent" }
}
pub fn oauth_state_cookie(nonce: &str, state: &AppState) -> String {
    build_http_only_cookie(oauth_state_cookie_name(state), nonce, "/", 600, state)
}
pub fn expired_oauth_state_cookie(state: &AppState) -> String {
    build_http_only_cookie(oauth_state_cookie_name(state), "", "/", 0, state)
}
pub fn oauth_return_cookie(encoded_return_to: &str, state: &AppState) -> String {
    build_http_only_cookie("lemegeton_oauth_return", encoded_return_to, "/oauth/callback", 600, state)
}
pub fn expired_oauth_return_cookie(state: &AppState) -> String {
    build_http_only_cookie("lemegeton_oauth_return", "", "/oauth/callback", 0, state)
}
pub fn expired_legacy_oauth_state_cookie(state: &AppState) -> String {
    build_http_only_cookie("lemegeton_oauth_state", "", "/oauth/callback", 0, state)
}
pub fn token_response_cookie(session_id: &str, state: &AppState) -> String {
    let name = if state.config.secure_cookie { "__Host-lemegeton_session" } else { "lemegeton_session" };
    build_http_only_cookie(name, session_id, "/", state.config.session_ttl, state)
}
pub fn expired_cookie(state: &AppState) -> String {
    let name = if state.config.secure_cookie { "__Host-lemegeton_session" } else { "lemegeton_session" };
    build_http_only_cookie(name, "", "/", 0, state)
}
pub fn expired_legacy_session_cookie(state: &AppState) -> String {
    build_http_only_cookie("lemegeton_session", "", "/", 0, state)
}
pub fn expired_legacy_cookie_consent(state: &AppState) -> String {
    build_http_only_cookie("lemegeton_cookie_consent", "", "/", 0, state)
}
pub fn cookie_consent_cookie(consent_id: &str, state: &AppState) -> String {
    build_http_only_cookie(cookie_consent_cookie_name(state), consent_id, "/", COOKIE_CONSENT_TTL, state)
}
#[cfg(test)]
mod tests;
