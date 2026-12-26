use http::{header, HeaderValue, Method, StatusCode};
use crate::http_client::HttpClient;
use serde_json::Value;
use std::time::Duration;

use crate::{
    cap::CapConfig,
    state::{ApiError, ApiResult},
};

const VERIFY_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_TOKEN_BYTES: usize = 8 * 1024;
const MAX_RESPONSE_BYTES: usize = 16 * 1024;

pub(crate) async fn verify_token(
    client: &HttpClient,
    config: &CapConfig,
    token: &str,
) -> ApiResult<bool> {
    let Some(endpoint) = config.siteverify_endpoint() else {
        return Err(ApiError::unavailable());
    };
    let Some(secret) = config.secret() else {
        return Err(ApiError::unavailable());
    };

    if token.trim().is_empty()
        || token.len() > MAX_TOKEN_BYTES
        || token.bytes().any(|byte| byte.is_ascii_control())
    {
        return Ok(false);
    }

    let mut request = client.json_request(
        Method::POST,
        endpoint.as_str(),
        &serde_json::json!({ "secret": secret, "response": token }),
    ).map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Sign-in verification is temporarily unavailable. Try again."))?;
    request.headers_mut().insert(header::ACCEPT, HeaderValue::from_static("application/json"));
    let response = client.send(request, MAX_RESPONSE_BYTES, VERIFY_TIMEOUT).await
        .map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Sign-in verification is temporarily unavailable. Try again."))?;

    let status = response.status();
    if status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
        return Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "Sign-in verification is temporarily unavailable. Try again.",
        ));
    }
    if !status.is_success() {
        return Ok(false);
    }
    let result: Value = serde_json::from_slice(response.body()).map_err(|_| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "Sign-in verification returned an invalid response.",
        )
    })?;
    Ok(result.get("success").and_then(Value::as_bool) == Some(true))
}
