use actix_web::{
    body::{EitherBody, MessageBody},
    dev::{Service as _, ServiceRequest, ServiceResponse},
    middleware::Next,
    web, Error, HttpMessage, HttpResponse,
};
use http::{header, HeaderMap, HeaderValue, Method, StatusCode};

use crate::{rate_limit::{check_request, RateLimitError}, state::{bridge_json, new_token, session_from_headers, token_response_cookie, AppState}};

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

pub(crate) fn add_nonce_to_elements(html: &str, nonce: &str) -> String {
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

#[derive(Clone)]
fn policy_consent_exempt(path: &str) -> bool {
    matches!(
        path,
        "/api/bootstrap"
            | "/api/admin/bootstrap"
            | "/api/consent"
            | "/api/cookies"
            | "/api/logout"
            | "/api/security/cap"
    )
}

pub(crate) struct CspNonce(pub String);

pub async fn security_headers<B>(
    mut request: ServiceRequest,
    next: Next<B>,
) -> Result<ServiceResponse<EitherBody<B>>, Error>
where
    B: MessageBody + 'static,
{
    let state = request
        .app_data::<web::Data<AppState>>()
        .cloned()
        .ok_or_else(|| actix_web::error::ErrorInternalServerError("Dashboard application state is unavailable."))?;

    let is_picker = request.path().starts_with("/custom-roles");
    let is_login = request.path() == "/login";
    let path = request.path().to_string();
    let method = request.method().clone();
    let correlation_id = new_token();
    let nonce = new_token();

    if let Ok(value) = HeaderValue::from_str(&correlation_id) {
        request.headers_mut().insert("x-correlation-id", value);
    }
    request.request().extensions_mut().insert(CspNonce(nonce.clone()));

    let headers_in = request.headers().clone();
    let peer = request.peer_addr().map(|value| value.ip());

    let consent_required = (path.starts_with("/api/") && !policy_consent_exempt(&path))
        || path.starts_with("/custom-roles/api/");

    let writes = !matches!(method.as_str(), "GET" | "HEAD" | "OPTIONS");
    let origin = headers_in.get(header::ORIGIN).and_then(|value| value.to_str().ok()).unwrap_or("");
    let origin_blocked = writes
        && (path.starts_with("/api/") || path.starts_with("/custom-roles/api/") || path == "/oauth/start")
        && origin.trim_end_matches('/') != state.config.public_origin;
    let oversized = headers_in.get(header::CONTENT_LENGTH).and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok()).is_some_and(|length| length > 12 * 1024 * 1024);

    let mut early_response = if oversized {
        Some(HttpResponse::build(StatusCode::PAYLOAD_TOO_LARGE).json(serde_json::json!({"error":"The request body is too large."})))
    } else if origin_blocked {
        let event = crate::state::security_audit_event(
            &headers_in, "network.origin.rejected", "warning", "denied", None, None,
            Some("http-request".to_string()), Some(path.clone()),
        );
        if let Err(error) = state.store.append_security_audit_event(&event).await {
            tracing::error!("Could not record a rejected request origin in the security audit ledger: {}", error);
        }
        Some(HttpResponse::build(StatusCode::FORBIDDEN).json(serde_json::json!({"error":"The request origin is not trusted."})))
    } else {
        None
    };

    if early_response.is_none() {
        match check_request(state.get_ref(), &path, &method, &headers_in, peer).await {
            Err(RateLimitError::Unavailable) => {
                let event = crate::state::security_audit_event(
                    &headers_in, "network.rate_limit.unavailable", "error", "failure", None, None,
                    Some("http-rate-limit".to_string()), Some(path.clone()),
                );
                if let Err(error) = state.store.append_security_audit_event(&event).await {
                    tracing::error!("Could not record a rate-limit service failure in the security audit ledger: {}", error);
                }
                early_response = Some(HttpResponse::build(StatusCode::SERVICE_UNAVAILABLE)
                    .json(serde_json::json!({"error":"Rate limiting is temporarily unavailable."})));
            }
            Err(RateLimitError::Limited) => {
                early_response = Some(HttpResponse::build(StatusCode::TOO_MANY_REQUESTS)
                    .insert_header((header::RETRY_AFTER, "60"))
                    .json(serde_json::json!({"error":"Too many requests. Wait a minute and try again."})));
            }
            Ok(()) if consent_required => {
                match session_from_headers(state.get_ref(), &headers_in).await {
                    Err(_) => {}
                    Ok((_, session)) => {
                        match bridge_json(
                            state.get_ref(),
                            Method::GET,
                            &format!("/users/{}/consent", session.user.id),
                            None,
                        ).await {
                            Ok(consent) if consent.get("accepted").and_then(serde_json::Value::as_bool) == Some(true) => {}
                            Ok(_) => {
                                early_response = Some(HttpResponse::build(StatusCode::PRECONDITION_REQUIRED)
                                    .json(serde_json::json!({"error":"Review and accept the current Terms of Service, Privacy Policy and Community Guidelines before using the dashboard."})));
                            }
                            Err(_) => {
                                early_response = Some(HttpResponse::ServiceUnavailable()
                                    .json(serde_json::json!({"error":"The current policy agreement could not be verified. Dashboard access is locked until verification is available."})));
                            }
                        }
                    }
                }
            }
            Ok(()) => {}
        }
    }

    let mut response = match early_response {
        Some(response) => request.into_response(response).map_into_right_body(),
        None => next.call(request).await?.map_into_left_body(),
    };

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
            &headers_in, "network.rate_limit.exceeded", "warning", "denied", None, None,
            Some("http-request".to_string()), Some(path.clone()),
        );
        if let Err(error) = state.store.append_security_audit_event(&event).await {
            tracing::error!("Could not record a rate-limit event in the security audit ledger: {}", error);
        }
    }

    let refreshed_session = session_from_headers(state.get_ref(), &headers_in).await.ok();
    let headers = response.response_mut().headers_mut();
    if let Some((session_id, _)) = refreshed_session {
        refresh_session_cookie(headers, &session_id, state.get_ref());
    }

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

    Ok(response)
}

fn refresh_session_cookie(headers: &mut HeaderMap, session_id: &str, state: &AppState) {
    let name = if state.config.secure_cookie {
        "__Host-lemegeton_session"
    } else {
        "lemegeton_session"
    };
    let prefix = format!("{name}=");
    let already_set = headers.get_all(header::SET_COOKIE).iter().any(|value| {
        value.to_str().ok().is_some_and(|cookie| cookie.starts_with(&prefix))
    });
    if already_set {
        return;
    }

    if let Ok(cookie) = HeaderValue::from_str(&token_response_cookie(session_id, state)) {
        headers.append(header::SET_COOKIE, cookie);
    }
}



#[cfg(test)]
mod tests {
    use super::policy_consent_exempt;

    #[test]
    fn admin_bootstrap_can_load_the_policy_acceptance_gate() {
        assert!(policy_consent_exempt("/api/bootstrap"));
        assert!(policy_consent_exempt("/api/admin/bootstrap"));
        assert!(!policy_consent_exempt("/api/admin/overview"));
        assert!(!policy_consent_exempt("/api/admin/2fa/enroll"));
    }
}
