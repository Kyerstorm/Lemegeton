use crate::auth::admin::{require_admin, require_admin_write};
use crate::state::{now_secs, security_audit_event, ApiError, ApiResult, AppState};
use crate::web_types::{Headers, Json, State};
use hmac::{Hmac, Mac};
use http::StatusCode;
use serde::Deserialize;
use serde_json::{json, Value};
use sha1::Sha1;
use subtle::ConstantTimeEq;
use uuid::Uuid;
use zeroize::{Zeroize, Zeroizing};

type HmacSha1 = Hmac<Sha1>;

const TOTP_PERIOD: u64 = 30;
const PENDING_TTL: u64 = 10 * 60;
const MFA_SESSION_TTL: u64 = 8 * 60 * 60;
const BASE32_ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CodeRequest {
    code: String,
}
impl Drop for CodeRequest {
    fn drop(&mut self) {
        self.code.zeroize();
    }
}


async fn audit_admin_event(
    state: &AppState,
    headers: &Headers,
    actor_id: &str,
    event_type: &str,
    outcome: &str,
) {
    let event = security_audit_event(
        headers,
        event_type,
        if outcome == "denied" { "warning" } else { "info" },
        outcome,
        Some(actor_id.to_string()),
        None,
        Some("administrator-mfa".to_string()),
        Some(actor_id.to_string()),
    );
    if let Err(error) = state.store.append_security_audit_event(&event).await {
        tracing::error!("Could not persist an administrator MFA audit event: {}", error);
    }
}

async fn rate_limit_mfa(state: &AppState, user_id: &str, maximum: usize) -> ApiResult<()> {
    let allowed = state.store.allow_rate_event(
        "admin-mfa",
        user_id,
        now_secs(),
        60,
        maximum,
    ).await.map_err(|_| ApiError::unavailable())?;
    if allowed {
        Ok(())
    } else {
        Err(ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many two-factor attempts. Wait a minute before trying again.",
        ))
    }
}

fn base32_encode(bytes: &[u8]) -> String {
    let mut output = String::with_capacity((bytes.len() * 8 + 4) / 5);
    let mut buffer = 0_u32;
    let mut bits = 0_u8;
    for byte in bytes {
        buffer = (buffer << 8) | u32::from(*byte);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            output.push(BASE32_ALPHABET[((buffer >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        output.push(BASE32_ALPHABET[((buffer << (5 - bits)) & 31) as usize] as char);
    }
    output
}

fn base32_decode(value: &str) -> Result<Vec<u8>, ()> {
    let mut output = Vec::with_capacity(value.len() * 5 / 8);
    let mut buffer = 0_u32;
    let mut bits = 0_u8;
    for byte in value.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'2'..=b'7' => byte - b'2' + 26,
            _ => return Err(()),
        };
        buffer = (buffer << 5) | u32::from(value);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            output.push((buffer >> bits) as u8);
        }
    }
    if bits > 0 && (buffer & ((1_u32 << bits) - 1)) != 0 {
        return Err(());
    }
    Ok(output)
}

fn create_totp_secret() -> String {
    let first = Uuid::new_v4();
    let second = Uuid::new_v4();
    let mut bytes = [0_u8; 20];
    bytes[..16].copy_from_slice(first.as_bytes());
    bytes[16..].copy_from_slice(&second.as_bytes()[..4]);
    base32_encode(&bytes)
}

fn totp_value(secret: &[u8], counter: u64, digits: u32) -> Result<u32, ()> {
    let mut mac = HmacSha1::new_from_slice(secret).map_err(|_| ())?;
    mac.update(&counter.to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let offset = usize::from(digest[digest.len() - 1] & 0x0f);
    let binary = (u32::from(digest[offset] & 0x7f) << 24)
        | (u32::from(digest[offset + 1]) << 16)
        | (u32::from(digest[offset + 2]) << 8)
        | u32::from(digest[offset + 3]);
    Ok(binary % 10_u32.pow(digits))
}

fn matching_totp_counter(
    secret: &str,
    supplied_code: &str,
    now: u64,
    last_counter: i64,
) -> Result<Option<u64>, ()> {
    let raw_code = supplied_code.trim();
    if raw_code.len() > 16
        || !raw_code.bytes().all(|byte| byte.is_ascii_digit() || byte == b'-' || byte.is_ascii_whitespace()) {
        return Ok(None);
    }
    let code = raw_code.bytes().filter(|byte| byte.is_ascii_digit()).collect::<Vec<_>>();
    if code.len() != 6 {
        return Ok(None);
    }
    let supplied = code.as_slice();
    let secret = Zeroizing::new(base32_decode(secret)?);
    if secret.is_empty() {
        return Err(());
    }
    let current = now / TOTP_PERIOD;
    let first = current.saturating_sub(1);
    let last = current.saturating_add(1);

    for counter in (first..=last).rev() {
        if last_counter >= 0 && counter <= last_counter as u64 {
            continue;
        }
        let candidate = Zeroizing::new(format!("{:06}", totp_value(secret.as_slice(), counter, 6)?));
        if candidate.as_bytes().ct_eq(supplied).unwrap_u8() == 1 {
            return Ok(Some(counter));
        }
    }
    Ok(None)
}

fn recovery_code_batch() -> (Vec<String>, Vec<String>) {
    let mut stored = Vec::with_capacity(10);
    let mut displayed = Vec::with_capacity(10);
    for _ in 0..10 {
        let code = Uuid::new_v4().simple().to_string();
        let formatted = format!(
            "{}-{}-{}-{}",
            &code[0..8], &code[8..16], &code[16..24], &code[24..32],
        );
        stored.push(code);
        displayed.push(formatted);
    }
    (stored, displayed)
}

fn normalize_recovery_code(value: &str) -> Option<String> {
    if value.len() > 64 || !value.bytes().all(|byte| {
        byte.is_ascii_hexdigit() || byte == b'-' || byte.is_ascii_whitespace()
    }) {
        return None;
    }
    let normalized = value.bytes()
        .filter(|byte| byte.is_ascii_hexdigit())
        .map(|byte| byte.to_ascii_lowercase() as char)
        .collect::<String>();
    (normalized.len() == 32).then_some(normalized)
}

fn verified_admin_session_until(session_expires_at: u64) -> ApiResult<u64> {
    let now = now_secs();
    let verified_until = now.saturating_add(MFA_SESSION_TTL).min(session_expires_at);
    if verified_until <= now {
        return Err(ApiError::unauthorized());
    }
    Ok(verified_until)
}

pub async fn totp_status(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (session_id, session, role) = require_admin(&state, &headers, false, false).await?;
    let enabled = state.store.admin_totp_enabled(&session.user.id).await
        .map_err(|_| ApiError::unavailable())?;
    let verified = state.store.admin_mfa_verified(&session_id, &session.user.id, now_secs()).await
        .map_err(|_| ApiError::unavailable())?;
    let recovery_codes_remaining = state.store.admin_recovery_code_count(&session.user.id).await
        .map_err(|_| ApiError::unavailable())?;
    Ok(Json(json!({
        "enabled": enabled,
        "verified": verified,
        "recovery_codes_remaining": recovery_codes_remaining,
        "role": role.as_str(),
    })))
}

pub async fn totp_enroll(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (session_id, session, _) = require_admin_write(&state, &headers, false, false).await?;
    rate_limit_mfa(&state, &session.user.id, 3).await?;

    if state.store.admin_totp_enabled(&session.user.id).await.map_err(|_| ApiError::unavailable())?
        && !state.store.admin_mfa_verified(&session_id, &session.user.id, now_secs()).await
            .map_err(|_| ApiError::unavailable())?
    {
        return Err(ApiError::forbidden("Verify your current authenticator before replacing it."));
    }

    let secret = Zeroizing::new(create_totp_secret());
    state.store.save_pending_admin_totp(
        &session.user.id,
        secret.as_str(),
        now_secs().saturating_add(PENDING_TTL),
    ).await.map_err(|_| ApiError::unavailable())?;

    let account = session.user.global_name.as_deref().unwrap_or(&session.user.username);
    let label = urlencoding::encode(&format!("Lemegeton:{account}"));
    let uri = Zeroizing::new(format!(
        "otpauth://totp/{label}?secret={}&issuer=Lemegeton&algorithm=SHA1&digits=6&period=30",
        secret.as_str(),
    ));
    audit_admin_event(&state, &headers, &session.user.id, "admin.mfa.enrollment.started", "success").await;
    Ok(Json(json!({
        "secret": secret.as_str(),
        "otpauth_uri": uri.as_str(),
        "expires_in_seconds": PENDING_TTL,
        "algorithm": "SHA1",
        "digits": 6,
        "period_seconds": TOTP_PERIOD,
    })))
}

pub async fn totp_confirm(
    State(state): State<AppState>,
    headers: Headers,
    Json(body): Json<CodeRequest>,
) -> ApiResult<Json<Value>> {
    let (session_id, session, _) = require_admin_write(&state, &headers, false, false).await?;
    rate_limit_mfa(&state, &session.user.id, 6).await?;

    if state.store.admin_totp_enabled(&session.user.id).await.map_err(|_| ApiError::unavailable())?
        && !state.store.admin_mfa_verified(&session_id, &session.user.id, now_secs()).await
            .map_err(|_| ApiError::unavailable())?
    {
        return Err(ApiError::forbidden("Verify your current authenticator before replacing it."));
    }

    let now = now_secs();
    let secret = Zeroizing::new(state.store.pending_admin_totp(&session.user.id, now).await
        .map_err(|_| ApiError::unavailable())?
        .ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "Start a new authenticator enrollment before confirming it."))?);
    let counter = matching_totp_counter(secret.as_str(), &body.code, now, -1)
        .map_err(|_| ApiError::unavailable())?
        .ok_or_else(|| ApiError::forbidden("That authenticator code is invalid or expired."))?;

    let (stored_codes, displayed_codes) = recovery_code_batch();
    let stored_codes = Zeroizing::new(stored_codes);
    let displayed_codes = Zeroizing::new(displayed_codes);
    let verified_until = verified_admin_session_until(session.expires_at)?;
    let activated = state.store.activate_admin_totp(
        &session.user.id,
        secret.as_str(),
        counter,
        stored_codes.as_slice(),
        &session_id,
        verified_until,
        now,
    ).await.map_err(|_| ApiError::unavailable())?;
    if !activated {
        return Err(ApiError::new(StatusCode::CONFLICT, "That authenticator enrollment has expired or was already confirmed. Start a new enrollment."));
    }
    audit_admin_event(&state, &headers, &session.user.id, "admin.mfa.enabled", "success").await;

    Ok(Json(json!({
        "enabled": true,
        "verified": true,
        "verified_until": verified_until,
        "recovery_codes": displayed_codes.as_slice(),
        "recovery_codes_remaining": stored_codes.len(),
    })))
}

pub async fn totp_verify(
    State(state): State<AppState>,
    headers: Headers,
    Json(body): Json<CodeRequest>,
) -> ApiResult<Json<Value>> {
    let (session_id, session, _) = require_admin_write(&state, &headers, false, false).await?;
    rate_limit_mfa(&state, &session.user.id, 6).await?;

    let (secret, last_counter) = state.store.active_admin_totp(&session.user.id).await
        .map_err(|_| ApiError::unavailable())?
        .ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "Set up an authenticator before verifying a code."))?;
    let secret = Zeroizing::new(secret);
    let now = now_secs();
    let counter = matching_totp_counter(secret.as_str(), &body.code, now, last_counter)
        .map_err(|_| ApiError::unavailable())?
        .ok_or_else(|| ApiError::forbidden("That authenticator code is invalid, expired or already used."))?;
    let verified_until = verified_admin_session_until(session.expires_at)?;
    if !state.store.consume_admin_totp_counter(
        &session.user.id,
        counter,
        &session_id,
        verified_until,
    ).await.map_err(|_| ApiError::unavailable())? {
        return Err(ApiError::forbidden("That authenticator code has already been used."));
    }
    audit_admin_event(&state, &headers, &session.user.id, "admin.mfa.verified", "success").await;
    Ok(Json(json!({ "verified": true, "verified_until": verified_until })))
}

pub async fn totp_recover(
    State(state): State<AppState>,
    headers: Headers,
    Json(body): Json<CodeRequest>,
) -> ApiResult<Json<Value>> {
    let (session_id, session, _) = require_admin_write(&state, &headers, false, false).await?;
    rate_limit_mfa(&state, &session.user.id, 4).await?;
    let code = Zeroizing::new(normalize_recovery_code(&body.code)
        .ok_or_else(|| ApiError::bad_request("Enter a valid recovery code."))?);
    let verified_until = verified_admin_session_until(session.expires_at)?;
    if !state.store.consume_admin_recovery_code(
        &session.user.id,
        code.as_str(),
        &session_id,
        verified_until,
    ).await.map_err(|_| ApiError::unavailable())? {
        audit_admin_event(&state, &headers, &session.user.id, "admin.mfa.recovery.denied", "denied").await;
        return Err(ApiError::forbidden("That recovery code is invalid or has already been used."));
    }

    audit_admin_event(&state, &headers, &session.user.id, "admin.mfa.recovery.used", "success").await;
    Ok(Json(json!({
        "verified": true,
        "verified_until": verified_until,
        "recovery_codes_remaining": state.store.admin_recovery_code_count(&session.user.id).await
            .map_err(|_| ApiError::unavailable())?,
    })))
}

pub async fn totp_disable(State(state): State<AppState>, headers: Headers) -> ApiResult<Json<Value>> {
    let (_, session, _) = require_admin_write(&state, &headers, false, true).await?;
    state.store.clear_admin_totp(&session.user.id).await.map_err(|_| ApiError::unavailable())?;
    audit_admin_event(&state, &headers, &session.user.id, "admin.mfa.disabled", "success").await;
    Ok(Json(json!({ "enabled": false, "verified": false })))
}

#[cfg(test)]
mod tests {
    use super::{base32_decode, base32_encode, matching_totp_counter, totp_value};

    #[test]
    fn base32_round_trips_authenticator_secrets() {
        let secret = b"correct horse battery staple";
        let encoded = base32_encode(secret);
        assert_eq!(base32_decode(&encoded).unwrap(), secret);
    }

    #[test]
    fn totp_matches_rfc_6238_sha1_vector() {
        let secret = b"12345678901234567890";
        assert_eq!(totp_value(secret, 1, 8).unwrap(), 94_287_082);
    }

    #[test]
    fn totp_rejects_replayed_counters_and_accepts_pasted_separators() {
        let raw_secret = b"12345678901234567890";
        let secret = base32_encode(raw_secret);
        let code = format!("{:06}", totp_value(raw_secret, 10, 6).unwrap());
        let pasted = format!("{}-{}", &code[..3], &code[3..]);

        assert_eq!(matching_totp_counter(&secret, &code, 300, 10).unwrap(), None);
        assert_eq!(matching_totp_counter(&secret, &code, 300, 9).unwrap(), Some(10));
        assert_eq!(matching_totp_counter(&secret, &pasted, 300, 9).unwrap(), Some(10));
        assert_eq!(matching_totp_counter(&secret, &"1".repeat(17), 300, 9).unwrap(), None);
    }
}
