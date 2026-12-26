use actix_web::{web::Payload, HttpRequest, HttpResponse};
use bytes::BytesMut;
use futures_util::StreamExt;
use http::{header, HeaderMap, Method, StatusCode};
use std::time::Duration;

use crate::{
    state::{ApiError, AppState},
    web_types::{IntoResponse, State, Response},
};

const MAX_PICKER_REQUEST_BYTES: usize = 12 * 1024 * 1024;
const MAX_PICKER_RESPONSE_BYTES: usize = 12 * 1024 * 1024;

fn picker_forward_headers(incoming: &HeaderMap) -> HeaderMap {
    let mut outgoing = HeaderMap::new();
    for name in ["authorization", "content-type", "accept", "origin"] {
        if let Some(value) = incoming.get(name) {
            outgoing.insert(http::header::HeaderName::from_static(name), value.clone());
        }
    }
    outgoing
}

pub async fn custom_roles_proxy(
    State(state): State<AppState>,
    request: HttpRequest,
    mut payload: Payload,
) -> Response {
    let request_path = request.path();
    let path = request.uri().path_and_query().map(|value| value.as_str()).unwrap_or("/custom-roles");
    let method = request.method().clone();

    if method == Method::GET && (request_path == "/custom-roles" || request_path == "/custom-roles/") {
        return crate::ui::custom_roles_html(request).await;
    }
    if !request_path.starts_with("/custom-roles/api/") || path.contains("..") {
        return ApiError::new(StatusCode::NOT_FOUND, "Route not found.").into_response();
    }
    if method != Method::GET && method != Method::HEAD {
        let content_type = request.headers().get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok()).unwrap_or("").to_ascii_lowercase();
        if !content_type.starts_with("application/json") && !content_type.starts_with("multipart/form-data") {
            return ApiError::new(StatusCode::UNSUPPORTED_MEDIA_TYPE, "The picker accepts JSON and multipart form requests only.").into_response();
        }
    }

    let mut body = BytesMut::new();
    while let Some(chunk) = payload.next().await {
        let chunk = match chunk {
            Ok(chunk) => chunk,
            Err(_) => return ApiError::new(StatusCode::BAD_REQUEST, "The uploaded request could not be read.").into_response(),
        };
        if body.len().saturating_add(chunk.len()) > MAX_PICKER_REQUEST_BYTES {
            return ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "The uploaded request is too large.").into_response();
        }
        body.extend_from_slice(&chunk);
    }

    let url = format!("{}{}", state.config.picker_url, path);
    let headers = picker_forward_headers(request.headers());
    let outgoing = match state.client.request_with_body(method, &url, headers, body.freeze()) {
        Ok(request) => request,
        Err(_) => return ApiError::unavailable().into_response(),
    };
    let upstream = match state.client.send(outgoing, MAX_PICKER_RESPONSE_BYTES, Duration::from_secs(20)).await {
        Ok(response) => response,
        Err(_) => return ApiError::new(StatusCode::BAD_GATEWAY, "The picker response could not be read.").into_response(),
    };

    let mut response = HttpResponse::build(upstream.status());
    for name in [
        "content-type", "cache-control", "content-disposition", "content-security-policy",
        "referrer-policy", "x-frame-options", "x-content-type-options", "permissions-policy",
    ] {
        if let Some(value) = upstream.headers().get(name) {
            response.insert_header((name, value.clone()));
        }
    }
    response.body(upstream.body().clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use http::header;

    #[test]
    fn picker_proxy_forwards_only_required_headers() {
        let mut incoming = HeaderMap::new();
        incoming.insert(header::AUTHORIZATION, "Bearer picker-token".parse().unwrap());
        incoming.insert(header::CONTENT_TYPE, "application/json".parse().unwrap());
        incoming.insert(header::COOKIE, "lemegeton_session=secret".parse().unwrap());
        incoming.insert(header::HOST, "attacker.example".parse().unwrap());
        incoming.insert(header::CONNECTION, "keep-alive".parse().unwrap());
        incoming.insert("x-forwarded-host", "attacker.example".parse().unwrap());
        incoming.insert("x-forwarded-for", "198.51.100.4".parse().unwrap());
        incoming.insert("x-real-ip", "198.51.100.5".parse().unwrap());

        let filtered = picker_forward_headers(&incoming);
        assert_eq!(filtered.get(header::AUTHORIZATION).unwrap(), "Bearer picker-token");
        assert_eq!(filtered.get(header::CONTENT_TYPE).unwrap(), "application/json");
        assert!(!filtered.contains_key("x-forwarded-for"));
        assert!(!filtered.contains_key("x-real-ip"));
        assert!(!filtered.contains_key(header::COOKIE));
        assert!(!filtered.contains_key(header::HOST));
        assert!(!filtered.contains_key(header::CONNECTION));
        assert!(!filtered.contains_key("x-forwarded-host"));
    }
}
