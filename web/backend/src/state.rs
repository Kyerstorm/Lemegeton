use axum::http::{header, HeaderMap, Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{sync::Arc, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
pub use crate::config::AppConfig;
pub use crate::errors::{ApiError, ApiResult};
pub use crate::guilds::{authorized_guild, manageable_guilds};
use subtle::ConstantTimeEq;
use tokio::sync::Mutex;
use crate::store::DashboardStore;
use crate::cap::CapConfig;
use lemegeton_cache_node::{CacheConfig, CacheManager};
use uuid::Uuid;

pub const DISCORD_API: &str = "https://discord.com/api/v10";
pub const MANAGE_GUILD: u64 = 1 << 5;
pub const ADMINISTRATOR: u64 = 1 << 3;
pub const COOKIE_CONSENT_TTL: u64 = 180 * 24 * 60 * 60;
pub const COOKIE_CONSENT_VERSION: &str = "v1";

#[derive(Clone, Serialize, Deserialize)]
pub struct DashboardUser { pub id: String, pub username: String, pub global_name: Option<String>, pub avatar: Option<String> }
#[derive(Clone, Serialize, Deserialize)]
pub struct Session {
    pub user: DashboardUser, pub access_token: String, pub refresh_token: Option<String>,
    pub access_expires_at: u64, pub expires_at: u64, pub csrf: String,
}
#[derive(Clone, Serialize)]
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
#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub client: reqwest::Client,
    pub discord_api_base: String,
    pub store: DashboardStore,
    pub cache: Arc<CacheManager>,
    pub last_status: Arc<Mutex<Option<Value>>>,
    pub public_status_cache: Arc<Mutex<Option<(Instant, Value)>>>,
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
        let client = reqwest::Client::builder().timeout(Duration::from_secs(12)).connect_timeout(Duration::from_secs(4))
            .redirect(reqwest::redirect::Policy::none()).user_agent("Lemegeton-Dashboard/2.0").build()
            .map_err(|error| format!("Could not configure dashboard HTTP client: {error}"))?;
        Ok(Self { config: Arc::new(config), client, discord_api_base: DISCORD_API.to_string(), store, cache: Arc::new(cache),
            last_status: Arc::new(Mutex::new(None)), public_status_cache: Arc::new(Mutex::new(None)), cap })
    }
    #[cfg(test)]
    pub fn new(config: AppConfig) -> Self {
        Self::try_new(config).expect("dashboard state and SQLite session store must initialize")
    }
}
pub fn now_secs() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() }
pub fn new_token() -> String { format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()) }
pub fn is_owner(state: &AppState, user_id: &str) -> bool { state.config.owner_ids.contains(user_id) }
pub async fn is_bot_moderator(state: &AppState, user_id: &str) -> ApiResult<bool> {
    if !(17..=20).contains(&user_id.len()) || !user_id.bytes().all(|byte| byte.is_ascii_digit()) {
        return Ok(false);
    }
    let result = bridge_json(state, Method::GET, &format!("/moderators/{user_id}"), None).await?;
    Ok(result.get("moderator").and_then(Value::as_bool).unwrap_or(false))
}
pub fn can_manage_guild(permissions: u64) -> bool { permissions & (MANAGE_GUILD | ADMINISTRATOR) != 0 }
pub fn protected_command(name: &str) -> bool { matches!(name, "help" | "feedback" | "dashboard" | "privacy" | "language") }

pub fn cookie_value(headers: &HeaderMap, key: &str) -> Option<String> {
    headers.get(header::COOKIE)?.to_str().ok()?.split(';').find_map(|pair| {
        let (name, value) = pair.trim().split_once('=')?;
        (name == key && !value.is_empty()).then(|| value.to_string())
    })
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
    if origin.trim_end_matches('/') != state.config.public_origin { return Err(ApiError::forbidden("The request origin is not trusted.")); }
    let supplied = headers.get("x-csrf-token").and_then(|v| v.to_str().ok()).unwrap_or("");
    if supplied.is_empty() || supplied.as_bytes().ct_eq(session.csrf.as_bytes()).unwrap_u8() != 1 {
        return Err(ApiError::forbidden("The security token is missing or expired. Refresh the dashboard and try again."));
    }
    let allowed = state.store.allow_rate_event("write", &id, now_secs(), 60, 30).await
        .map_err(|_| ApiError::unavailable())?;
    if !allowed { return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Too many changes were submitted. Wait a minute and try again.")); }
    Ok((id, session))
}
pub async fn discord_json(state: &AppState, path: &str, token: &str) -> ApiResult<Value> {
    let response = state.client.get(format!("{}{path}", state.discord_api_base.trim_end_matches('/'))).bearer_auth(token).send().await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Discord could not be reached. Please retry shortly."))?;
    if !response.status().is_success() { return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Discord authorization expired. Please sign in again.")); }
    response.json::<Value>().await.map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Discord returned an invalid response."))
}
pub async fn access_token(state: &AppState, session_id: &str) -> ApiResult<String> {
    const REFRESH_LEASE_SECONDS: u64 = 30;
    const MAX_WAIT_ATTEMPTS: usize = 50;
    for attempt in 0..=MAX_WAIT_ATTEMPTS {
        let now = now_secs();
        let snapshot = state.store.get_session(session_id, now, state.config.session_ttl).await
            .map_err(|_| ApiError::unavailable())?
            .ok_or_else(ApiError::unauthorized)?;
        if snapshot.access_expires_at > now.saturating_add(15) {
            return Ok(snapshot.access_token);
        }
        let claim = state.store.claim_session_refresh(session_id, now, REFRESH_LEASE_SECONDS).await
            .map_err(|_| ApiError::unavailable())?;
        let Some((snapshot, lease_until)) = claim else {
            if attempt == MAX_WAIT_ATTEMPTS {
                return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Discord authorization is being refreshed by another dashboard instance. Retry shortly."));
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let Some(refresh) = snapshot.refresh_token.clone() else {
            state.store.invalidate_refreshed_tokens(session_id, lease_until).await
                .map_err(|_| ApiError::unavailable())?;
            return Err(ApiError::unauthorized());
        };
        if !state.config.oauth_ready() {
            state.store.release_session_refresh(session_id, lease_until).await
                .map_err(|_| ApiError::unavailable())?;
            return Err(ApiError::unauthorized());
        }
        let response = match state.client.post(format!("{DISCORD_API}/oauth2/token"))
            .form(&[("client_id", state.config.client_id.as_str()), ("client_secret", state.config.client_secret.as_str()),
                ("grant_type", "refresh_token"), ("refresh_token", refresh.as_str())])
            .send().await {
                Ok(response) => response,
                Err(_) => {
                    state.store.release_session_refresh(session_id, lease_until).await
                        .map_err(|_| ApiError::unavailable())?;
                    return Err(ApiError::new(StatusCode::BAD_GATEWAY, "Discord authorization refresh failed."));
                }
            };
        let status = response.status();
        let data = response.json::<Value>().await.unwrap_or(Value::Null);
        let token = data.get("access_token").and_then(Value::as_str).filter(|value| !value.is_empty()).map(ToOwned::to_owned);
        if !status.is_success() || token.is_none() {
            state.store.invalidate_refreshed_tokens(session_id, lease_until).await
                .map_err(|_| ApiError::unavailable())?;
            return Err(ApiError::unauthorized());
        }
        let token = token.unwrap_or_default();
        let new_refresh = data.get("refresh_token").and_then(Value::as_str).filter(|value| !value.is_empty())
            .map(ToOwned::to_owned).or(snapshot.refresh_token);
        let expiry = data.get("expires_in").and_then(Value::as_u64).unwrap_or(3600);
        let saved = state.store.save_refreshed_tokens(
            session_id, lease_until, token.clone(), new_refresh,
            now_secs().saturating_add(expiry.saturating_sub(45).max(30)), now_secs(),
        ).await.map_err(|_| ApiError::unavailable())?;
        return if saved { Ok(token) } else { Err(ApiError::unauthorized()) };
    }
    Err(ApiError::unavailable())
}

pub async fn allow_oauth_start(state: &AppState) -> Result<bool, String> {
    state.store.allow_rate_event("oauth", "global", now_secs(), 60, 60).await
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
    if state.config.bridge_secret.len() < 32 { return Err(ApiError::unavailable()); }
    if !path.starts_with('/') || path.contains("..") { return Err(ApiError::bad_request("Invalid management operation.")); }
    let mut request = state.client.request(method, format!("{base_url}{path}"))
        .header(header::AUTHORIZATION, format!("Bearer {}", state.config.bridge_secret));
    if let Some(data) = body { request = request.json(&data); }
    let response = request.send().await.map_err(|_| ApiError::unavailable())?;
    let status = response.status();
    let data = response.json::<Value>().await.map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "The bot returned an invalid response."))?;
    if !status.is_success() {
        let safe_status = match status.as_u16() {
            400 => StatusCode::BAD_REQUEST, 401 => StatusCode::SERVICE_UNAVAILABLE, 403 => StatusCode::FORBIDDEN,
            404 => StatusCode::NOT_FOUND, 409 => StatusCode::CONFLICT, 429 => StatusCode::TOO_MANY_REQUESTS,
            502 => StatusCode::BAD_GATEWAY, _ => StatusCode::SERVICE_UNAVAILABLE,
        };
        // Bridge error bodies are untrusted: never forward database or runtime diagnostics to browsers.
        let message = safe_bridge_error_message(safe_status, data.get("error").and_then(Value::as_str));
        return Err(ApiError::new(safe_status, message));
    }
    Ok(data)
}
#[derive(Deserialize)]
pub struct DiscordTokenResponse { pub access_token: Option<String>, pub refresh_token: Option<String>, pub expires_in: Option<u64> }
#[derive(Deserialize)]
pub struct DiscordUserResponse { pub id: String, pub username: String, pub global_name: Option<String>, pub avatar: Option<String> }
#[derive(Deserialize)]
pub struct OAuthCallback { pub code: Option<String>, pub state: Option<String>, pub error: Option<String> }
pub fn oauth_state_cookie_name(state: &AppState) -> &'static str {
    if state.config.secure_cookie { "__Host-lemegeton_oauth_state" } else { "lemegeton_oauth_state" }
}
pub fn cookie_consent_cookie_name(state: &AppState) -> &'static str {
    if state.config.secure_cookie { "__Host-lemegeton_cookie_consent" } else { "lemegeton_cookie_consent" }
}
pub fn oauth_state_cookie(nonce: &str, state: &AppState) -> String {
    let secure = if state.config.secure_cookie { "; Secure" } else { "" };
    let name = oauth_state_cookie_name(state);
    format!("{name}={nonce}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600{secure}")
}
pub fn expired_oauth_state_cookie(state: &AppState) -> String {
    let secure = if state.config.secure_cookie { "; Secure" } else { "" };
    let name = oauth_state_cookie_name(state);
    format!("{name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}")
}
pub fn expired_legacy_oauth_state_cookie(state: &AppState) -> String {
    let secure = if state.config.secure_cookie { "; Secure" } else { "" };
    format!("lemegeton_oauth_state=; Path=/oauth/callback; HttpOnly; SameSite=Lax; Max-Age=0{secure}")
}
pub fn token_response_cookie(session_id: &str, state: &AppState) -> String {
    let secure = if state.config.secure_cookie { "; Secure" } else { "" };
    let name = if state.config.secure_cookie { "__Host-lemegeton_session" } else { "lemegeton_session" };
    format!("{name}={session_id}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}{}", state.config.session_ttl, secure)
}
pub fn expired_cookie(state: &AppState) -> String {
    let secure = if state.config.secure_cookie { "; Secure" } else { "" };
    let name = if state.config.secure_cookie { "__Host-lemegeton_session" } else { "lemegeton_session" };
    format!("{name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{}", secure)
}
pub fn expired_legacy_session_cookie(state: &AppState) -> String {
    let secure = if state.config.secure_cookie { "; Secure" } else { "" };
    format!("lemegeton_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}")
}
pub fn expired_legacy_cookie_consent(state: &AppState) -> String {
    let secure = if state.config.secure_cookie { "; Secure" } else { "" };
    format!("lemegeton_cookie_consent=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}")
}
pub fn cookie_consent_cookie(consent_id: &str, state: &AppState) -> String {
    let secure = if state.config.secure_cookie { "; Secure" } else { "" };
    let name = cookie_consent_cookie_name(state);
    format!("{name}={consent_id}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}{}", COOKIE_CONSENT_TTL, secure)
}
#[cfg(test)]
mod tests;
