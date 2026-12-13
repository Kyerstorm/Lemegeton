use axum::http::StatusCode;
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
    client: &reqwest::Client,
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

    let mut response = client
        .post(endpoint)
        .timeout(VERIFY_TIMEOUT)
        .header(axum::http::header::ACCEPT, "application/json")
        .json(&serde_json::json!({
            "secret": secret,
            "response": token,
        }))
        .send()
        .await
        .map_err(|_| ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "Sign-in verification is temporarily unavailable. Try again.",
        ))?;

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
    if response.content_length().is_some_and(|length| length > MAX_RESPONSE_BYTES as u64) {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "Sign-in verification returned an invalid response.",
        ));
    }

    let mut body = Vec::with_capacity(response.content_length().unwrap_or(0) as usize);
    while let Some(chunk) = response.chunk().await.map_err(|_| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "Sign-in verification returned an invalid response.",
        )
    })? {
        if body.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
            return Err(ApiError::new(
                StatusCode::BAD_GATEWAY,
                "Sign-in verification returned an invalid response.",
            ));
        }
        body.extend_from_slice(&chunk);
    }

    let result: Value = serde_json::from_slice(&body).map_err(|_| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "Sign-in verification returned an invalid response.",
        )
    })?;
    Ok(result.get("success").and_then(Value::as_bool) == Some(true))
}
