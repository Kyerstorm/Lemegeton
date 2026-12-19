use axum::{
    body::{to_bytes, Body},
    extract::{ConnectInfo, State},
    http::{header, HeaderValue, Method, Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use std::net::SocketAddr;

use crate::{rate_limit::{check_request, RateLimitError}, state::{bridge_json, new_token, session_from_headers, token_response_cookie, AppState}};

const MAX_HTML_BODY_BYTES: usize = 5 * 1024 * 1024;

pub(crate) fn is_discord_snowflake(value: &str) -> bool {
    (17..=20).contains(&value.len()) && value.bytes().all(|byte| byte.is_ascii_digit())
}

fn html_tag_end(html: &str, start: usize) -> Option<usize> {
    let mut quote = None;
    for (index, byte) in html.as_bytes().iter().enumerate().skip(start) {
        match quote {
            Some(active) if active == *byte => quote = None,
            None if *byte == 39 || *byte == b'"' => quote = Some(*byte),
            None if *byte == b'>' => return Some(index),
            _ => {}
        }
    }
    None
}

fn find_raw_text_close(lowered: &str, tag: &str, from: usize) -> Option<usize> {
    let closing = format!("</{tag}");
    let mut cursor = from;
    while let Some(offset) = lowered[cursor..].find(&closing) {
        let start = cursor + offset;
        let after_name = start + closing.len();
        let boundary = lowered.as_bytes().get(after_name).copied();
        if boundary == Some(b'>') || boundary.is_some_and(|byte| byte.is_ascii_whitespace()) {
            return Some(start);
        }
        cursor = start + 1;
    }
    None
}

fn add_nonce_to_elements(html: &str, nonce: &str) -> String {
    let lowered = html.to_ascii_lowercase();
    let mut output = String::with_capacity(html.len() + 256);
    let mut cursor = 0;

    while cursor < html.len() {
        let next = [("<script", "script"), ("<style", "style"), ("<!--", "comment")]
            .iter()
            .filter_map(|(needle, kind)| {
                lowered[cursor..].find(*needle).map(|offset| (cursor + offset, *kind))
            })
            .min_by_key(|(position, _)| *position);

        let Some((start, kind)) = next else {
            output.push_str(&html[cursor..]);
            break;
        };

        if kind == "comment" {
            let Some(end) = html[start + 4..].find("-->") else {
                output.push_str(&html[cursor..]);
                break;
            };
            let end = start + 4 + end + 3;
            output.push_str(&html[cursor..end]);
            cursor = end;
            continue;
        }

        let tag_end_name = start + kind.len() + 1;
        let boundary = html.as_bytes().get(tag_end_name).copied();
        let valid_boundary = matches!(boundary, Some(b'>') | Some(b'/'))
            || boundary.is_some_and(|byte| byte.is_ascii_whitespace());
        if !valid_boundary {
            output.push_str(&html[cursor..start + 1]);
            cursor = start + 1;
            continue;
        }

        let Some(end) = html_tag_end(html, tag_end_name) else {
            output.push_str(&html[cursor..]);
            break;
        };
        output.push_str(&html[cursor..start]);
        let opening = &html[start..=end];
        let opening_lower = opening.to_ascii_lowercase();
        let has_nonce = opening_lower.split_ascii_whitespace().any(|attribute| {
            attribute == "nonce" || attribute.starts_with("nonce=")
        });

        if has_nonce {
            output.push_str(opening);
        } else {
            output.push_str(&html[start..tag_end_name]);
            output.push_str(" nonce=\"");
            output.push_str(nonce);
            output.push('"');
            output.push_str(&html[tag_end_name..=end]);
        }

        cursor = end + 1;
        if let Some(closing) = find_raw_text_close(&lowered, kind, cursor) {
            cursor = closing;
        } else {
            output.push_str(&html[cursor..]);
            break;
        }
    }

    output
}

async fn nonce_html_response(response: Response, nonce: &str) -> Response {
    let (mut parts, body) = response.into_parts();
    let bytes = match to_bytes(body, MAX_HTML_BODY_BYTES).await {
        Ok(bytes) => bytes,
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "Could not secure the dashboard document.").into_response(),
    };
    let html = match String::from_utf8(bytes.to_vec()) {
        Ok(html) => html,
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "Could not secure the dashboard document.").into_response(),
    };

    parts.headers.remove(header::CONTENT_LENGTH);
    Response::from_parts(parts, Body::from(add_nonce_to_elements(&html, nonce)))
}

fn content_security_policy(nonce: &str, is_picker: bool, is_login: bool, cap_origin: Option<&str>) -> String {
    if is_picker {
        format!(
            "default-src 'none'; script-src 'self' 'nonce-{nonce}'; style-src 'self' 'nonce-{nonce}'; style-src-attr 'none'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        )
    } else if is_login {
        let cap_origin = cap_origin.unwrap_or("");
        format!(
            "default-src 'self'; script-src 'self' 'nonce-{nonce}' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; style-src 'self' 'nonce-{nonce}'; style-src-attr 'none'; img-src 'self' data: https://cdn.discordapp.com; font-src 'self'; connect-src 'self' https://cdn.jsdelivr.net {cap_origin}; worker-src blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
    } else {
        format!(
            "default-src 'self'; script-src 'self' 'nonce-{nonce}'; style-src 'self' 'nonce-{nonce}'; style-src-attr 'none'; img-src 'self' data: https://cdn.discordapp.com; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
    }
}

pub async fn security_headers(
    State(state): State<AppState>,
    mut request: Request<Body>,
    next: Next,
) -> Response {
    let is_picker = request.uri().path().starts_with("/custom-roles");
    let is_login = request.uri().path() == "/login";
    let path = request.uri().path().to_string();
    let method = request.method().clone();
    let correlation_id = new_token();
    if let Ok(value) = HeaderValue::from_str(&correlation_id) {
        request.headers_mut().insert("x-correlation-id", value);
    }
    let headers_in = request.headers().clone();
    let peer = request.extensions().get::<ConnectInfo<SocketAddr>>().map(|value| value.0.ip());

    let consent_exempt = matches!(path.as_str(), "/api/bootstrap" | "/api/consent" | "/api/cookies" | "/api/logout" | "/api/security/cap");
    let consent_required = (path.starts_with("/api/") && !consent_exempt)
        || path.starts_with("/custom-roles/api/");

    let writes = !matches!(method.as_str(), "GET" | "HEAD" | "OPTIONS");
    let origin = headers_in.get(header::ORIGIN).and_then(|value| value.to_str().ok()).unwrap_or("");
    let origin_blocked = writes
        && (path.starts_with("/api/") || path.starts_with("/custom-roles/api/") || path == "/oauth/start")
        && origin.trim_end_matches('/') != state.config.public_origin;
    let oversized = headers_in.get(header::CONTENT_LENGTH).and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok()).is_some_and(|length| length > 12 * 1024 * 1024);
    let mut response = if oversized {
        (StatusCode::PAYLOAD_TOO_LARGE, Json(serde_json::json!({"error":"The request body is too large."}))).into_response()
    } else if origin_blocked {
        let event = crate::state::security_audit_event(
            &headers_in, "network.origin.rejected", "warning", "denied", None, None, Some("http-request".to_string()), Some(path.clone()),
        );
        if let Err(error) = state.store.append_security_audit_event(&event).await {
            tracing::error!("Could not record a rejected request origin in the security audit ledger: {}", error);
        }
        (StatusCode::FORBIDDEN, Json(serde_json::json!({"error":"The request origin is not trusted."}))).into_response()
    } else { match check_request(&state, &path, &method, &headers_in, peer).await {
        Err(RateLimitError::Unavailable) => {
            let event = crate::state::security_audit_event(
                &headers_in, "network.rate_limit.unavailable", "error", "failure", None, None,
                Some("http-rate-limit".to_string()), Some(path.clone()),
            );
            if let Err(error) = state.store.append_security_audit_event(&event).await {
                tracing::error!("Could not record a rate-limit service failure in the security audit ledger: {}", error);
            }
            (StatusCode::SERVICE_UNAVAILABLE,
                Json(serde_json::json!({"error":"Rate limiting is temporarily unavailable."}))).into_response()
        },
        Err(RateLimitError::Limited) => {
            let mut response = (
                StatusCode::TOO_MANY_REQUESTS,
                Json(serde_json::json!({"error":"Too many requests. Wait a minute and try again."})),
            ).into_response();
            response.headers_mut().insert(header::RETRY_AFTER, "60".parse().unwrap());
            response
        }
        Ok(()) if consent_required => {
            match session_from_headers(&state, &headers_in).await {
                Err(_) => next.run(request).await,
                Ok((_, session)) => {
                    match bridge_json(
                        &state,
                        Method::GET,
                        &format!("/users/{}/consent", session.user.id),
                        None,
                    ).await {
                        Ok(consent) if consent.get("accepted").and_then(serde_json::Value::as_bool) == Some(true) => next.run(request).await,
                        Ok(_) => (
                            StatusCode::PRECONDITION_REQUIRED,
                            Json(serde_json::json!({"error":"Review and accept the current Terms of Service, Privacy Policy and Community Guidelines before using the dashboard."})),
                        ).into_response(),
                        Err(_) => (
                            StatusCode::SERVICE_UNAVAILABLE,
                            Json(serde_json::json!({"error":"The current policy agreement could not be verified. Dashboard access is locked until verification is available."})),
                        ).into_response(),
                    }
                }
            }
        }
        Ok(()) => next.run(request).await,
    }};

    if path == "/oauth/callback" && (response.status().is_client_error() || response.status().is_server_error()) {
        let event = crate::state::security_audit_event(
            &headers_in, "auth.oauth.failed", "warning", "failure", None, None,
            Some("oauth-flow".to_string()), None,
        );
        if let Err(error) = state.store.append_security_audit_event(&event).await {
            tracing::error!("Could not record a failed OAuth callback in the security audit ledger: {}", error);
        }
    }

    if response.status() == StatusCode::TOO_MANY_REQUESTS {
        let event = crate::state::security_audit_event(
            &headers_in, "network.rate_limit.exceeded", "warning", "denied", None, None, Some("http-request".to_string()), Some(path.clone()),
        );
        if let Err(error) = state.store.append_security_audit_event(&event).await {
            tracing::error!("Could not record a rate-limit event in the security audit ledger: {}", error);
        }
    }

    let html_response = response.headers().get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.to_ascii_lowercase().starts_with("text/html"));
    let nonce = new_token();
    if html_response && !response.headers().contains_key("content-security-policy") {
        response = nonce_html_response(response, &nonce).await;
    }

    if let Ok((session_id, _)) = session_from_headers(&state, &headers_in).await {
        refresh_session_cookie(&mut response, &session_id, &state);
    }

    let headers = response.headers_mut();
    headers.insert("x-content-type-options", "nosniff".parse().unwrap());
    headers.insert("x-frame-options", "DENY".parse().unwrap());
    if !headers.contains_key("referrer-policy") {
        headers.insert("referrer-policy", "no-referrer".parse().unwrap());
    }
    headers.insert("permissions-policy", "camera=(), microphone=(), geolocation=()".parse().unwrap());
    headers.insert("x-permitted-cross-domain-policies", "none".parse().unwrap());
    headers.insert("cross-origin-opener-policy", "same-origin".parse().unwrap());
    headers.insert("cross-origin-resource-policy", "same-origin".parse().unwrap());
    if state.config.secure_cookie {
        headers.insert("strict-transport-security", "max-age=31536000".parse().unwrap());
    }
    if !headers.contains_key("content-security-policy") {
        let policy = content_security_policy(&nonce, is_picker, is_login, state.cap.origin());
        headers.insert("content-security-policy", policy.parse().unwrap());
    }
    headers.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    if let Ok(value) = HeaderValue::from_str(&correlation_id) {
        headers.insert("x-correlation-id", value);
    }
    response
}


fn refresh_session_cookie(response: &mut Response, session_id: &str, state: &AppState) {
    let name = if state.config.secure_cookie {
        "__Host-lemegeton_session"
    } else {
        "lemegeton_session"
    };
    let prefix = format!("{name}=");
    let already_set = response.headers().get_all(header::SET_COOKIE).iter().any(|value| {
        value.to_str().ok().is_some_and(|cookie| cookie.starts_with(&prefix))
    });
    if already_set {
        return;
    }

    if let Ok(cookie) = HeaderValue::from_str(&token_response_cookie(session_id, state)) {
        response.headers_mut().append(header::SET_COOKIE, cookie);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::AppConfig;
    use std::collections::HashSet;

    fn test_state() -> AppState {
        AppState::new(AppConfig {
            client_id: "client".to_string(),
            client_secret: "secret".to_string(),
            redirect_uri: "https://dashboard.example/oauth/callback".to_string(),
            public_origin: "https://dashboard.example".to_string(),
            bridge_url: "http://127.0.0.1:8091".to_string(),
            atlas_bridge_url: "http://127.0.0.1:8093".to_string(),
            bridge_secret: "bridge".to_string(),
            picker_url: "http://127.0.0.1:8092".to_string(),
            bind_host: "127.0.0.1".to_string(),
            port: 8080,
            secure_cookie: true,
            session_ttl: 3600,
            owner_ids: HashSet::new(),
            session_db_path: ":memory:".to_string(),
            legacy_session_db_path: None,
            trusted_proxy_ips: HashSet::new(),
        })
    }

    #[test]
    fn discord_snowflakes_require_17_to_20_ascii_digits() {
        assert!(is_discord_snowflake("12345678901234567"));
        assert!(is_discord_snowflake("12345678901234567890"));
        assert!(!is_discord_snowflake(""));
        assert!(!is_discord_snowflake("1234567890123456"));
        assert!(!is_discord_snowflake("123456789012345678901"));
        assert!(!is_discord_snowflake("1234567890123456x"));
        assert!(!is_discord_snowflake("１２３４５６７８９０１２３４５６７"));
    }

    #[test]
    fn html_nonce_is_added_to_script_and_style_elements_without_rewriting_script_text() {
        let html = r#"<script src="/app.js"></script><script>const text = "<script></scriptish><style>";</script><style data-theme="dark">body{color:white}</style><script nonce="existing">ready()</script><!-- <script>ignored()</script> -->"#;
        let secured = add_nonce_to_elements(html, "per-response-nonce");

        assert!(secured.contains(r#"<script nonce="per-response-nonce" src="/app.js">"#));
        assert!(secured.contains(r#"<script nonce="per-response-nonce">const text = "<script>";</script>"#));
        assert!(secured.contains(r#"<style nonce="per-response-nonce" data-theme="dark">"#));
        assert!(secured.contains(r#"<script nonce="existing">ready()</script>"#));
        assert!(secured.contains(r#"<!-- <script>ignored()</script> -->"#));
    }

    #[test]
    fn content_security_policy_uses_nonces_and_denies_inline_style_attributes() {
        let policy = content_security_policy("random-nonce", false, false, None);
        assert!(policy.contains("script-src 'self' 'nonce-random-nonce'"));
        assert!(policy.contains("style-src 'self' 'nonce-random-nonce'"));
        assert!(policy.contains("style-src-attr 'none'"));
        assert!(!policy.contains("script-src 'self' 'unsafe-inline'"));
        assert!(!policy.contains("style-src 'self' 'unsafe-inline'"));

        let picker = content_security_policy("picker-nonce", true, false, None);
        assert!(picker.starts_with("default-src 'none';"));
        assert!(picker.contains("form-action 'none'"));
        assert!(picker.contains("style-src-attr 'none'"));

        let login = content_security_policy("login-nonce", false, true, Some("https://cap.example.com"));
        assert!(login.contains("'wasm-unsafe-eval'"));
        assert!(login.contains("https://cdn.jsdelivr.net"));
        assert!(login.contains("https://cap.example.com"));
        assert!(login.contains("style-src-attr 'none'"));
        assert!(login.contains("worker-src blob:"));
        assert!(!login.contains("script-src 'self' 'unsafe-inline'"));
        assert!(!login.contains("style-src 'self' 'unsafe-inline'"));
        assert!(!content_security_policy("normal-nonce", false, false, None).contains("cdn.jsdelivr.net"));
    }

    #[test]
    fn authenticated_session_cookie_refresh_uses_the_configured_security_attributes() {
        let state = test_state();
        let mut response = Response::new(Body::empty());

        refresh_session_cookie(&mut response, "session-id", &state);

        let cookie = response.headers().get(header::SET_COOKIE).unwrap().to_str().unwrap();
        assert!(cookie.starts_with("__Host-lemegeton_session=session-id;"));
        assert!(cookie.contains("HttpOnly"));
        assert!(cookie.contains("Secure"));
        assert!(cookie.contains("SameSite=Lax"));
        assert!(cookie.contains("Max-Age=3600"));
    }

    #[test]
    fn session_refresh_does_not_overwrite_an_explicit_session_cookie() {
        let state = test_state();
        let mut response = Response::new(Body::empty());
        response.headers_mut().append(
            header::SET_COOKIE,
            HeaderValue::from_static("__Host-lemegeton_session=; Path=/; HttpOnly; Secure; Max-Age=0"),
        );

        refresh_session_cookie(&mut response, "session-id", &state);

        let cookies = response.headers().get_all(header::SET_COOKIE).iter().collect::<Vec<_>>();
        assert_eq!(cookies.len(), 1);
        assert!(cookies[0].to_str().unwrap().contains("Max-Age=0"));
    }
}
