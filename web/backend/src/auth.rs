pub mod admin;
use actix_web::HttpRequest;
use http::{header, HeaderValue, Method, StatusCode};
use crate::{redirect::Redirect, web_types::{Form, FormRejection, Headers, IntoResponse, Json, Path, Query, Response, State}};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use sha2::{Digest, Sha256};
use serde::Deserialize;
use serde_json::{json, Value};
use secrecy::ExposeSecret;
use crate::ui;
use crate::security::is_discord_snowflake;
use crate::cap::verify_token;
use crate::state::{access_token, allow_oauth_start, authorized_guild, bridge_json, cookie_value, is_bot_administrator, is_bot_moderator, is_owner, manageable_guilds, new_token, now_secs, session_from_headers, security_audit_event, token_response_cookie,
    expired_cookie, expired_legacy_oauth_state_cookie, expired_legacy_session_cookie, oauth_state_cookie_name, oauth_state_cookie, expired_oauth_state_cookie, oauth_return_cookie, expired_oauth_return_cookie, bounded_json, valid_discord_token_response, ApiError, ApiResult, AppState, DashboardUser, DiscordTokenResponse, DiscordUserResponse, OAuthCallback, OAuthState, Session};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;
use std::time::Duration;

fn pkce_code_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn valid_pkce_verifier(verifier: &str) -> bool {
    (43..=128).contains(&verifier.len())
        && verifier.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~')
        })
}

fn clear_oauth_state_cookie(mut response: Response, state: &AppState) -> Response {
    for value in [expired_oauth_state_cookie(state), expired_oauth_return_cookie(state)] {
        if let Ok(cookie) = HeaderValue::from_str(&value) {
            response.headers_mut().append(header::SET_COOKIE, cookie);
        }
    }
    if state.config.secure_cookie {
        if let Ok(cookie) = HeaderValue::from_str(&expired_legacy_oauth_state_cookie(state)) {
            response.headers_mut().append(header::SET_COOKIE, cookie);
        }
    }
    response
}

pub async fn home(request: HttpRequest) -> Response {
    ui::home_html(request).await
}

pub async fn dashboard_page(State(state): State<AppState>, headers: Headers, request: HttpRequest) -> Response {
    if session_from_headers(&state, &headers).await.is_ok() {
        return ui::dashboard_html(request).await;
    }
    Redirect::to(&login_redirect_target(&request)).into_response()
}

pub async fn invite_bot(State(state): State<AppState>) -> Response {
    let Some(url) = crate::guilds::bot_global_invite_url(&state.config.client_id) else {
        return ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "The Discord bot invite is not configured.").into_response();
    };
    Redirect::to(&url).into_response()
}

pub async fn login_page(request: HttpRequest) -> Response {
    ui::login_html(request).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OAuthStartRequest {
    #[serde(rename = "cap-token")]
    cap_token: String,
    #[serde(default)]
    return_to: Option<String>,
}

pub async fn oauth_start(
    State(state): State<AppState>,
    headers: Headers,
    form: Result<Form<OAuthStartRequest>, FormRejection>,
) -> Response {
    #[cfg(bla_shield)]
    let _ = std::hint::black_box(crate::bla_shield::enclave_tarpit_0(headers.len() as u32, 0));
    #[cfg(not(bla_shield))]
    crate::touch_bla_shield(headers.len() as u32);
    let origin = headers.get(header::ORIGIN).and_then(|value| value.to_str().ok()).unwrap_or("");
    if origin.trim_end_matches('/') != state.config.public_origin {
        return ApiError::forbidden("The sign-in request origin is not trusted.").into_response();
    }
    if !state.config.oauth_ready() {
        return ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Discord OAuth is not configured. Set DASHBOARD_CLIENT_ID, DASHBOARD_CLIENT_SECRET, and DASHBOARD_REDIRECT_URI.").into_response();
    }
    match allow_oauth_start(&state).await {
        Ok(true) => {}
        Ok(false) => return ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Too many sign-in attempts. Wait a minute and try again.").into_response(),
        Err(_) => return ApiError::unavailable().into_response(),
    }
    if !state.cap.is_enabled() {
        return ApiError::unavailable().into_response();
    }
    let (cap_token, requested_return_to) = match form {
        Ok(Form(body)) => (body.cap_token, body.return_to.unwrap_or_default()),
        Err(_) => return ApiError::forbidden("Complete sign-in verification before continuing.").into_response(),
    };
    let return_to = if valid_dashboard_return_path(&requested_return_to) {
        requested_return_to
    } else {
        "/dashboard".to_string()
    };
    if cap_token.is_empty() || cap_token.len() > 4_096 || cap_token.bytes().any(|byte| byte.is_ascii_control()) {
        return ApiError::forbidden("Complete sign-in verification before continuing.").into_response();
    }
    match verify_token(&state.client, &state.cap, &cap_token).await {
        Ok(true) => {}
        Ok(false) => return ApiError::forbidden("Complete sign-in verification before continuing.").into_response(),
        Err(error) => return error.into_response(),
    }

    let state_token = Zeroizing::new(new_token());
    let browser_nonce = Zeroizing::new(new_token());
    let code_verifier = new_token();
    let code_challenge = pkce_code_challenge(&code_verifier);
    let oauth_state = OAuthState {
        expires_at: now_secs().saturating_add(600),
        browser_nonce: browser_nonce.to_string(),
        code_verifier,
    };
    match state.store.insert_oauth_state(state_token.as_str(), &oauth_state, now_secs(), 5_000).await {
        Ok(true) => {}
        Ok(false) => return ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Too many sign-in attempts are pending. Try again shortly.").into_response(),
        Err(_) => return ApiError::unavailable().into_response(),
    }
    let event = security_audit_event(&headers, "auth.oauth.started", "info", "success", None, None,
        Some("oauth-flow".to_string()), None);
    if state.store.append_security_audit_event(&event).await.is_err() {
        let _ = state.store.remove_oauth_state(state_token.as_str()).await;
        return ApiError::unavailable().into_response();
    }
    let url = format!("https://discord.com/oauth2/authorize?client_id={}&redirect_uri={}&response_type=code&scope=identify%20guilds&state={}&code_challenge={}&code_challenge_method=S256",
        urlencoding::encode(&state.config.client_id), urlencoding::encode(&state.config.redirect_uri),
        urlencoding::encode(state_token.as_str()), code_challenge);
    let mut response = Redirect::to(&url).into_response();
    match HeaderValue::from_str(&oauth_state_cookie(browser_nonce.as_str(), &state)) {
        Ok(cookie) => { response.headers_mut().insert(header::SET_COOKIE, cookie); }
        Err(_) => {
            let _ = state.store.remove_oauth_state(state_token.as_str()).await;
            return ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Could not create a sign-in state cookie.").into_response();
        },
    }
    let encoded_return_to = URL_SAFE_NO_PAD.encode(return_to.as_bytes());
    match HeaderValue::from_str(&oauth_return_cookie(&encoded_return_to, &state)) {
        Ok(cookie) => { response.headers_mut().append(header::SET_COOKIE, cookie); }
        Err(_) => {
            let _ = state.store.remove_oauth_state(state_token.as_str()).await;
            return ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Could not create a sign-in return cookie.").into_response();
        },
    }
    response
}
pub async fn oauth_callback(State(state): State<AppState>, headers: Headers, Query(query): Query<OAuthCallback>) -> Response {
    let shield_seed = (headers.len() as u32)
        .wrapping_add(query.state.as_deref().map_or(0, |value| value.len() as u32))
        .wrapping_add(query.code.as_deref().map_or(0, |value| value.len() as u32));
    #[cfg(bla_shield)]
    let _ = std::hint::black_box(crate::bla_shield::enclave_tarpit_0(shield_seed, 0));
    #[cfg(not(bla_shield))]
    crate::touch_bla_shield(shield_seed);
    let return_to = cookie_value(&headers, "lemegeton_oauth_return")
        .and_then(|value| URL_SAFE_NO_PAD.decode(value.as_bytes()).ok())
        .and_then(|value| String::from_utf8(value).ok())
        .filter(|value| valid_dashboard_return_path(value))
        .unwrap_or_else(|| "/dashboard".to_string());
    if headers.get(header::ORIGIN).is_some_and(|origin| {
        origin.to_str().map_or(true, |value| value.trim_end_matches('/') != state.config.public_origin)
    }) {
        return clear_oauth_state_cookie(ApiError::forbidden("The sign-in response origin is not trusted.").into_response(), &state);
    }
    if query.error.is_some() {
        if let Some(value) = query.state.as_deref() {
            if state.store.remove_oauth_state(value).await.is_err() { return clear_oauth_state_cookie(ApiError::unavailable().into_response(), &state); }
        }
        let target = format!("/login?error=cancelled&return_to={}", urlencoding::encode(&return_to));
        return clear_oauth_state_cookie(Redirect::to(&target).into_response(), &state);
    }
    let code = Zeroizing::new(match query.code { Some(code) if !code.is_empty() && code.len() <= 2_048 => code,
        _ => return clear_oauth_state_cookie(ApiError::new(StatusCode::BAD_REQUEST, "Discord sign-in response is invalid. Start sign-in again.").into_response(), &state) });
    let state_value = Zeroizing::new(match query.state { Some(value) if !value.is_empty() && value.len() <= 256 => value,
        _ => return clear_oauth_state_cookie(ApiError::new(StatusCode::BAD_REQUEST, "Sign-in state is missing. Start sign-in again.").into_response(), &state) });
    let saved = match state.store.take_oauth_state(state_value.as_str(), now_secs()).await {
        Ok(saved) => saved,
        Err(_) => return clear_oauth_state_cookie(ApiError::unavailable().into_response(), &state),
    };
    let browser_nonce = Zeroizing::new(cookie_value(&headers, oauth_state_cookie_name(&state))
        .unwrap_or_default());
    let state_matches_browser = saved.as_ref().is_some_and(|saved| {
        saved.expires_at > now_secs()
            && !browser_nonce.is_empty()
            && browser_nonce.as_bytes().ct_eq(saved.browser_nonce.as_bytes()).unwrap_u8() == 1
            && valid_pkce_verifier(&saved.code_verifier)
    });
    if !state_matches_browser {
        return clear_oauth_state_cookie(ApiError::new(StatusCode::BAD_REQUEST, "Sign-in state expired, belongs to another browser session, or was already used. Start sign-in again.").into_response(), &state);
    }
    let code_verifier = saved.as_ref().map(|value| value.code_verifier.as_str()).unwrap_or_default();
    let request = match state.client.form_request(
        &format!("{}/oauth2/token", state.discord_api_base.trim_end_matches('/')),
        &[
            ("client_id", state.config.client_id.as_str()),
            ("client_secret", state.config.client_secret.expose_secret()),
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", state.config.redirect_uri.as_str()),
            ("code_verifier", code_verifier),
        ],
    ) {
        Ok(request) => request,
        Err(_) => return clear_oauth_state_cookie(ApiError::new(StatusCode::BAD_GATEWAY, "Discord sign-in could not be completed. Try again.").into_response(), &state),
    };
    let response = match state.client.send(request, 16 * 1024, Duration::from_secs(12)).await {
        Ok(value) => value,
        Err(_) => return clear_oauth_state_cookie(ApiError::new(StatusCode::BAD_GATEWAY, "Discord sign-in could not be completed. Try again.").into_response(), &state),
    };
    let status = response.status();
    let mut tokens = match bounded_json::<DiscordTokenResponse>(&response, 16 * 1024) {
        Ok(tokens) if status.is_success() && valid_discord_token_response(&tokens) => tokens,
        _ => return clear_oauth_state_cookie(ApiError::new(StatusCode::UNAUTHORIZED, "Discord sign-in failed. Try again.").into_response(), &state),
    };
    let access = Zeroizing::new(tokens.access_token.take().unwrap_or_default());
    let refresh_token = Zeroizing::new(tokens.refresh_token.take().unwrap_or_default());
    let expires_in = tokens.expires_in.unwrap_or_default();
    let mut request = match state.client.empty_request(
        Method::GET,
        &format!("{}/users/@me", state.discord_api_base.trim_end_matches('/')),
    ) {
        Ok(request) => request,
        Err(_) => return clear_oauth_state_cookie(ApiError::new(StatusCode::UNAUTHORIZED, "Discord could not verify this account. Try again.").into_response(), &state),
    };
    request.headers_mut().insert(header::AUTHORIZATION, match HeaderValue::from_str(&format!("Bearer {}", access.as_str())) {
        Ok(value) => value,
        Err(_) => return clear_oauth_state_cookie(ApiError::new(StatusCode::UNAUTHORIZED, "Discord could not verify this account. Try again.").into_response(), &state),
    });
    let response = match state.client.send(request, 16 * 1024, Duration::from_secs(12)).await {
        Ok(value) if value.status().is_success() => value,
        _ => return clear_oauth_state_cookie(ApiError::new(StatusCode::UNAUTHORIZED, "Discord could not verify this account. Try again.").into_response(), &state),
    };
    let user = match bounded_json::<DiscordUserResponse>(&response, 16 * 1024) {
        Ok(user) if is_discord_snowflake(&user.id) && (2..=32).contains(&user.username.len())
            && !user.username.chars().any(char::is_control) => user,
        _ => return clear_oauth_state_cookie(ApiError::new(StatusCode::BAD_GATEWAY, "Discord returned an invalid account response.").into_response(), &state),
    };
    let session_id = Zeroizing::new(new_token());
    let session = Session { user: DashboardUser { id: user.id, username: user.username, global_name: user.global_name, avatar: user.avatar },
        access_token: access.to_string(), refresh_token: Some(refresh_token.to_string()),
        access_expires_at: now_secs().saturating_add(expires_in.saturating_sub(45).max(30)),
        expires_at: now_secs().saturating_add(state.config.session_ttl), csrf: new_token() };
    match state.store.insert_session(session_id.as_str(), &session, now_secs(), 5_000).await {
        Ok(true) => {}
        Ok(false) => return clear_oauth_state_cookie(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Too many active dashboard sessions. Try again later.").into_response(), &state),
        Err(_) => return clear_oauth_state_cookie(ApiError::unavailable().into_response(), &state),
    }
    let guilds = match manageable_guilds(&state, session_id.as_str(), &session).await {
        Ok(guilds) => guilds,
        Err(error) => { let _ = state.store.remove_session(session_id.as_str()).await; return clear_oauth_state_cookie(error.into_response(), &state); }
    };
    let bot_moderator = match is_bot_moderator(&state, &session.user.id).await {
        Ok(value) => value,
        Err(error) => { let _ = state.store.remove_session(session_id.as_str()).await; return clear_oauth_state_cookie(error.into_response(), &state); }
    };
    let bot_administrator = match is_bot_administrator(&state, &session.user.id).await {
        Ok(value) => value,
        Err(error) => { let _ = state.store.remove_session(session_id.as_str()).await; return clear_oauth_state_cookie(error.into_response(), &state); }
    };
    if guilds.is_empty() && !is_owner(&state, &session.user.id) && !bot_moderator && !bot_administrator {
        let _ = state.store.remove_session(session_id.as_str()).await;
        return clear_oauth_state_cookie(ApiError::new(StatusCode::FORBIDDEN, "No Discord servers were found where your account has Manage Server or Administrator permission, and this account is not a registered bot moderator.").into_response(), &state);
    }
    let consent_path = format!("/users/{}/consent", session.user.id);
    let consent = match bridge_json(&state, Method::GET, &consent_path, None).await {
        Ok(value) => value,
        Err(error) => { let _ = state.store.remove_session(session_id.as_str()).await; return clear_oauth_state_cookie(error.into_response(), &state); }
    };
    if consent.get("accepted").and_then(Value::as_bool) != Some(true) {
        if let Err(error) = bridge_json(&state, Method::POST, &consent_path, Some(json!({"accepted": true}))).await {
            let _ = state.store.remove_session(session_id.as_str()).await;
            return clear_oauth_state_cookie(error.into_response(), &state);
        }
    }
    let session_cookie = match HeaderValue::from_str(&token_response_cookie(session_id.as_str(), &state)) {
        Ok(value) => value,
        Err(_) => {
            let _ = state.store.remove_session(session_id.as_str()).await;
            return clear_oauth_state_cookie(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Could not create a secure session.").into_response(), &state);
        },
    };
    let audit_event = security_audit_event(&headers, "auth.session.created", "info", "success",
        Some(session.user.id.clone()), None, Some("dashboard-session".to_string()), None);
    if state.store.append_security_audit_event(&audit_event).await.is_err() {
        let _ = state.store.remove_session(session_id.as_str()).await;
        return clear_oauth_state_cookie(ApiError::unavailable().into_response(), &state);
    }
    let mut response = Redirect::to(&return_to).into_response();
    response.headers_mut().insert(header::SET_COOKIE, session_cookie);
    response = clear_oauth_state_cookie(response, &state);
    if state.config.secure_cookie {
        if let Ok(cookie) = HeaderValue::from_str(&expired_legacy_session_cookie(&state)) {
            response.headers_mut().append(header::SET_COOKIE, cookie);
        }
    }
    response
}

fn valid_dashboard_section(section: &str) -> bool {
    matches!(section, "overview" | "commands" | "archive" | "settings" | "atlas"
        | "registry" | "audit" | "diagnostics" | "logs" | "integrations" | "database")
}

fn valid_dashboard_return_path(value: &str) -> bool {
    if value.is_empty() || value.len() > 2_048 || !value.starts_with('/')
        || value.starts_with("//")
        || value.bytes().any(|byte| byte < 0x20 || byte == 0x7f || byte == b'\\' || byte == b'#')
    {
        return false;
    }

    let lower = value.to_ascii_lowercase();
    if lower.contains("%2f") || lower.contains("%5c") {
        return false;
    }

    let (raw_path, query) = value.split_once('?').unwrap_or((value, ""));
    if raw_path.contains("//") {
        return false;
    }
    let path = raw_path.trim_end_matches('/');
    if path == "/admin" {
        if !query.is_empty() { return false; }
    } else if path != "/dashboard" {
        let segments = path.trim_start_matches('/').split('/').collect::<Vec<_>>();
        let offset = if segments.first() == Some(&"dashboard") { 1 } else { 0 };
        let remaining = &segments[offset..];
        if !(remaining.len() == 2 || remaining.len() == 3)
            || !is_discord_snowflake(remaining[0])
            || !is_discord_snowflake(remaining[1])
            || (remaining.len() == 3 && !valid_dashboard_section(remaining[2]))
        {
            return false;
        }
    }

    if query.is_empty() {
        return true;
    }
    for pair in query.split('&') {
        if pair.is_empty() {
            return false;
        }
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let (Ok(key), Ok(value)) = (urlencoding::decode(key), urlencoding::decode(value)) else {
            return false;
        };
        if !matches!(key.as_ref(), "atlas_title" | "atlas_guild_id" | "atlas_category" | "atlas_url")
            || value.len() > 1_000
            || (key == "atlas_guild_id" && !value.is_empty() && !is_discord_snowflake(&value))
        {
            return false;
        }
    }
    true
}

fn login_redirect_target(request: &HttpRequest) -> String {
    let return_to = request.uri().path_and_query().map(|value| value.as_str()).unwrap_or("/dashboard");
    let return_to = if valid_dashboard_return_path(return_to) { return_to } else { "/dashboard" };
    format!("/login?return_to={}", urlencoding::encode(return_to))
}

pub async fn admin_page(State(state): State<AppState>, headers: Headers, request: HttpRequest) -> Response {
    let (_, session) = match session_from_headers(&state, &headers).await {
        Ok(session) => session,
        Err(_) => return Redirect::to(&login_redirect_target(&request)).into_response(),
    };
    let developer = match is_bot_moderator(&state, &session.user.id).await {
        Ok(value) => value,
        Err(error) => return error.into_response(),
    };
    let administrator = match is_bot_administrator(&state, &session.user.id).await {
        Ok(value) => value,
        Err(error) => return error.into_response(),
    };
    if !is_owner(&state, &session.user.id) && !developer && !administrator {
        return ui::not_found_html(request).await;
    }
    ui::admin_html(request).await
}

pub async fn guild_section_page(
    State(state): State<AppState>,
    headers: Headers,
    request: HttpRequest,
    Path((user_id, guild_id, section)): Path<(String, String, String)>,
) -> Response {
    if !is_discord_snowflake(&user_id) || !is_discord_snowflake(&guild_id) || !valid_dashboard_section(&section) {
        return ui::not_found_html(request).await;
    }
    let (_, session) = match session_from_headers(&state, &headers).await {
        Ok(session) => session,
        Err(_) => return Redirect::to(&login_redirect_target(&request)).into_response(),
    };
    if session.user.id != user_id {
        return Redirect::to("/dashboard").into_response();
    }
    match authorized_guild(&state, &headers, &guild_id).await {
        Ok(_) if request.path().starts_with("/dashboard/") => ui::dashboard_html(request).await,
        Ok(_) => Redirect::permanent(&format!("/dashboard/{}/{}/{}", user_id, guild_id, section)).into_response(),
        Err(error) if error.status == StatusCode::FORBIDDEN => Redirect::to("/dashboard").into_response(),
        Err(error) => error.into_response(),
    }
}
pub async fn guild_page(
    State(state): State<AppState>,
    headers: Headers,
    request: HttpRequest,
    Path((user_id, guild_id)): Path<(String, String)>,
) -> Response {
    if !is_discord_snowflake(&user_id) || !is_discord_snowflake(&guild_id) {
        return ui::not_found_html(request).await;
    }
    let (_, session) = match session_from_headers(&state, &headers).await {
        Ok(session) => session,
        Err(_) => return Redirect::to(&login_redirect_target(&request)).into_response(),
    };
    if session.user.id != user_id {
        return Redirect::to("/dashboard").into_response();
    }
    match authorized_guild(&state, &headers, &guild_id).await {
        Ok(_) => Redirect::permanent(&format!("/dashboard/{}/{}/overview", user_id, guild_id)).into_response(),
        Err(error) if error.status == StatusCode::FORBIDDEN => Redirect::to("/dashboard").into_response(),
        Err(error) => error.into_response(),
    }
}

pub async fn bootstrap(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (session_id, session) = session_from_headers(&state, &headers).await?;
    access_token(&state, &session_id).await?;
    let guilds = manageable_guilds(&state, session_id.as_str(), &session).await?;
    let bot_moderator = is_bot_moderator(&state, &session.user.id).await?;
    let bot_administrator = is_bot_administrator(&state, &session.user.id).await?;
    let admin_role = if is_owner(&state, &session.user.id) { Some("owner") }
        else if bot_moderator { Some("developer") }
        else if bot_administrator { Some("administrator") } else { None };
    let selected = guilds.iter().find(|guild| guild.bot_installed).map(|guild| guild.id.clone());
    Ok(Json(json!({"user":session.user,"guilds":guilds,"selected_guild_id":selected,"csrf_token":session.csrf,"bot_moderator":bot_moderator,"admin_role":admin_role})))
}
pub async fn logout(State(state): State<AppState>, headers: Headers) -> ApiResult<Response> {
    let (session_id, session) = crate::state::write_session(&state, &headers).await?;
    state.store.remove_session(session_id.as_str()).await.map_err(|_| ApiError::unavailable())?;
    let audit_event = security_audit_event(&headers, "auth.session.revoked", "info", "success",
        Some(session.user.id.clone()), None, Some("dashboard-session".to_string()), None);
    if let Err(error) = state.store.append_security_audit_event(&audit_event).await {
        tracing::error!("The dashboard session was revoked but its audit event could not be persisted: {}", error);
    }

     
     
    let revoke_token = session.refresh_token.as_deref().filter(|value| !value.is_empty())
        .unwrap_or(session.access_token.as_str());
    if state.config.oauth_ready() && !revoke_token.is_empty() {
        let revoke = state.client.form_request(
            &format!("{}/oauth2/token/revoke", state.discord_api_base.trim_end_matches('/')),
            &[
                ("client_id", state.config.client_id.as_str()),
                ("client_secret", state.config.client_secret.expose_secret()),
                ("token", revoke_token),
            ],
        );
        match revoke {
            Ok(request) => match state.client.send(request, 4 * 1024, Duration::from_secs(3)).await {
                Ok(response) if response.status().is_success() => {}
                _ => tracing::warn!("Discord token revocation failed during dashboard logout; the local session was still invalidated."),
            },
            Err(_) => tracing::warn!("Discord token revocation request could not be constructed; the local session was still invalidated."),
        }
    }

    let mut response = Json(json!({"ok":true})).into_response();
    let cookie = HeaderValue::from_str(&expired_cookie(&state))
        .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Could not clear the session cookie."))?;
    response.headers_mut().insert(header::SET_COOKIE, cookie);
    if state.config.secure_cookie {
        let legacy = HeaderValue::from_str(&expired_legacy_session_cookie(&state))
            .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Could not clear the legacy session cookie."))?;
        response.headers_mut().append(header::SET_COOKIE, legacy);
    }
    Ok(response)
}

#[cfg(test)]
mod tests;
