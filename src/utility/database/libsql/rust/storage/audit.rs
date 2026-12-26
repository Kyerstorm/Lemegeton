use aws_lc_rs::hmac::{self, HMAC_SHA256};
use crate::{LibSqlStore, LibSqlTransaction};
use libsql::Value;
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashMap}, time::Instant};
use zeroize::Zeroizing;

const ZERO_MAC: &str = "0000000000000000000000000000000000000000000000000000000000000000";
const MAX_EVENT_BYTES: usize = 16 * 1024;
const MAX_ATTRIBUTES: usize = 16;
const PAGE_SIZE: i64 = 1_000;

#[derive(Clone)]
pub struct AuditIntegrityKeys {
    active_key_id: String,
    keys: HashMap<String, Zeroizing<[u8; 32]>>,
}

impl AuditIntegrityKeys {
    pub fn from_env() -> Result<Self, String> {
        let raw = Zeroizing::new(std::env::var("DASHBOARD_AUDIT_INTEGRITY_KEYS")
            .map_err(|_| "DASHBOARD_AUDIT_INTEGRITY_KEYS is required for the tamper-evident audit ledger.".to_string())?);
        let active = std::env::var("DASHBOARD_AUDIT_INTEGRITY_ACTIVE_KEY_ID")
            .map_err(|_| "DASHBOARD_AUDIT_INTEGRITY_ACTIVE_KEY_ID is required.".to_string())?;
        let mut keys = HashMap::new();
        for entry in raw.split(',').map(str::trim).filter(|entry| !entry.is_empty()) {
            let (id, encoded) = entry.split_once(':')
                .ok_or_else(|| "DASHBOARD_AUDIT_INTEGRITY_KEYS contains an invalid key entry.".to_string())?;
            if !valid_key_id(id) || encoded.len() != 64 || !encoded.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err("DASHBOARD_AUDIT_INTEGRITY_KEYS must use key IDs and 64-character hexadecimal keys.".to_string());
            }
            let mut key = Zeroizing::new([0_u8; 32]);
            for (index, byte) in key.iter_mut().enumerate() {
                *byte = u8::from_str_radix(&encoded[index * 2..index * 2 + 2], 16)
                    .map_err(|_| "DASHBOARD_AUDIT_INTEGRITY_KEYS contains a non-hexadecimal key.".to_string())?;
            }
            if keys.insert(id.to_string(), key).is_some() {
                return Err("DASHBOARD_AUDIT_INTEGRITY_KEYS contains a duplicate key ID.".to_string());
            }
            if keys.len() > 8 {
                return Err("DASHBOARD_AUDIT_INTEGRITY_KEYS may retain at most eight key IDs.".to_string());
            }
        }
        Self::new(active, keys)
    }

    fn new(active_key_id: String, keys: HashMap<String, Zeroizing<[u8; 32]>>) -> Result<Self, String> {
        if !valid_key_id(&active_key_id) || !keys.contains_key(&active_key_id) {
            return Err("The active audit-integrity key ID is missing from its retained key ring.".to_string());
        }
        if keys.is_empty() || keys.len() > 8 {
            return Err("The audit-integrity key ring must contain between one and eight keys.".to_string());
        }
        Ok(Self { active_key_id, keys })
    }

    pub fn active_key_id(&self) -> &str {
        &self.active_key_id
    }

    fn mac(&self, key_id: &str, payload: &[u8]) -> Result<String, String> {
        let material = self.keys.get(key_id)
            .ok_or_else(|| format!("The audit-integrity key '{key_id}' is unavailable."))?;
        let key = hmac::Key::new(HMAC_SHA256, &material[..]);
        Ok(encode_hex(hmac::sign(&key, payload).as_ref()))
    }

    fn verify(&self, key_id: &str, payload: &[u8], encoded_mac: &str) -> Result<bool, String> {
        let material = self.keys.get(key_id)
            .ok_or_else(|| format!("The audit-integrity key '{key_id}' is unavailable."))?;
        let supplied = match decode_hex(encoded_mac) {
            Ok(value) if value.len() == 32 => value,
            _ => return Ok(false),
        };
        let key = hmac::Key::new(HMAC_SHA256, material.as_ref());
        Ok(hmac::verify(&key, payload, &supplied).is_ok())
    }

    #[cfg(test)]
    fn test_key(key_id: &str, byte: u8) -> Self {
        let mut keys = HashMap::new();
        keys.insert(key_id.to_string(), Zeroizing::new([byte; 32]));
        Self::new(key_id.to_string(), keys).unwrap()
    }

    #[cfg(test)]
    fn test_rotation() -> Self {
        let mut keys = HashMap::new();
        keys.insert("old".to_string(), Zeroizing::new([1_u8; 32]));
        keys.insert("new".to_string(), Zeroizing::new([2_u8; 32]));
        Self::new("new".to_string(), keys).unwrap()
    }
}

fn valid_key_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 32
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct SecurityAuditEvent {
    pub event_id: String,
    pub occurred_at: u64,
    pub event_type: String,
    pub severity: String,
    pub actor_id: Option<String>,
    pub guild_id: Option<String>,
    pub resource_type: Option<String>,
    pub resource_id: Option<String>,
    pub outcome: String,
    pub correlation_id: String,
    pub attributes: BTreeMap<String, String>,
}

impl SecurityAuditEvent {
    pub fn validate(&self) -> Result<(), String> {
        if !valid_event_id(&self.event_id) || self.occurred_at == 0 {
            return Err("The security event ID or timestamp is invalid.".to_string());
        }
        if !valid_event_type(&self.event_type) {
            return Err("The security event type is not in the registered taxonomy.".to_string());
        }
        if !matches!(self.severity.as_str(), "info" | "warning" | "error" | "critical")
            || !matches!(self.outcome.as_str(), "success" | "denied" | "failure" | "unknown") {
            return Err("The security event severity or outcome is invalid.".to_string());
        }
        if !valid_context_id(&self.correlation_id, 64) {
            return Err("The security event correlation ID is invalid.".to_string());
        }
        for value in [&self.actor_id, &self.guild_id, &self.resource_id].into_iter().flatten() {
            if !valid_context_id(value, 64) {
                return Err("A security event actor, guild or resource identifier is invalid.".to_string());
            }
        }
        if let Some(resource_type) = &self.resource_type {
            if resource_type.is_empty() || resource_type.len() > 64
                || !resource_type.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.')) {
                return Err("The security event resource type is invalid.".to_string());
            }
        }
        if self.attributes.len() > MAX_ATTRIBUTES {
            return Err("The security event contains too many attributes.".to_string());
        }
        for (key, value) in &self.attributes {
            let normalized = key.to_ascii_lowercase();
            if key.is_empty() || key.len() > 48
                || !key.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
                || !["method", "route", "provider", "operation", "status_code", "reason_code", "worker",
                    "attempt", "backup_format", "duration_ms", "size_bytes", "category", "source", "http_status"]
                    .contains(&normalized.as_str()) {
                return Err("A security event attribute has an invalid or sensitive name.".to_string());
            }
            if value.len() > 256 || value.chars().any(char::is_control) {
                return Err("A security event attribute exceeds its size or character limit.".to_string());
            }
            let lower = value.to_ascii_lowercase();
            if lower.contains("bearer ") || lower.contains("access_token") || lower.contains("refresh_token")
                || lower.contains("password=") || lower.contains("authorization:")
                || lower.contains("cookie=") || lower.contains("client_secret") || lower.contains("private_key") {
                return Err("A security event attribute contains a credential-like value.".to_string());
            }
        }
        let encoded = serde_json::to_vec(self).map_err(|_| "The security event could not be encoded.".to_string())?;
        if encoded.len() > MAX_EVENT_BYTES {
            return Err("The security event exceeds the maximum encoded size.".to_string());
        }
        Ok(())
    }
}

fn valid_event_id(value: &str) -> bool {
    value.len() == 36 && value.bytes().enumerate().all(|(index, byte)| {
        if [8, 13, 18, 23].contains(&index) { byte == b'-' }
        else { byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase() }
    })
}

fn valid_context_id(value: &str, maximum: usize) -> bool {
    !value.is_empty() && value.len() <= maximum
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b':'))
}

fn valid_event_type(value: &str) -> bool {
    matches!(value,
        "auth.oauth.started" | "auth.oauth.failed" | "auth.oauth.succeeded"
        | "auth.session.created" | "auth.session.refreshed" | "auth.session.refresh_failed" | "auth.session.revoked"
        | "authorization.denied" | "tenant.boundary.denied"
        | "network.origin.rejected" | "network.ssrf.blocked" | "network.rate_limit.exceeded" | "network.rate_limit.unavailable"
        | "crypto.operation.failed" | "crypto.key.rotated"
        | "database.integrity.failed" | "database.migration.failed"
        | "worker.job.failed"
        | "backup.created" | "backup.creation.failed" | "backup.verified" | "backup.restore.rehearsed" | "backup.restore.failed"
        | "runtime.integrity.failed" | "audit.integrity.failed"
        | "discord.interaction.failed" | "discord.authorization.denied" | "discord.retention.changed"
        | "discord.command_access.denied"
        | "admin.mfa.enrollment.started" | "admin.mfa.enabled" | "admin.mfa.verified"
        | "admin.mfa.recovery.denied" | "admin.mfa.recovery.used" | "admin.mfa.disabled"
        | "admin.principal.added" | "admin.principal.removed"
        | "admin.audit.checkpoint.created"
    )
}

#[derive(Serialize)]
struct EventMacPayload<'a> {
    format_version: u32,
    key_id: &'a str,
    sequence: u64,
    previous_mac: &'a str,
    event: &'a SecurityAuditEvent,
}

#[derive(Serialize)]
struct CheckpointMacPayload<'a> {
    format_version: u32,
    key_id: &'a str,
    sequence: u64,
    integrity_mac: &'a str,
}

#[derive(Clone, Debug, Serialize)]
pub struct AuditAppendResult {
    pub sequence: u64,
    pub event_id: String,
    pub key_id: String,
    pub integrity_mac: String,
    pub idempotent: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct AuditIntegrityFailure {
    pub code: String,
    pub sequence: Option<u64>,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct AuditVerification {
    pub valid: bool,
    pub current_sequence: u64,
    pub verified_events: u64,
    pub latest_checkpoint_sequence: u64,
    pub duration_ms: u64,
    pub failure: Option<AuditIntegrityFailure>,
}

#[derive(Serialize)]
pub struct AuditCheckpoint {
    pub sequence: u64,
    pub key_id: String,
    pub integrity_mac: String,
    pub checkpoint_mac: String,
}

fn encode_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}

fn decode_hex(value: &str) -> Result<Vec<u8>, String> {
    if value.len() % 2 != 0 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("The stored audit integrity value is not valid hexadecimal.".to_string());
    }
    (0..value.len()).step_by(2).map(|index| {
        u8::from_str_radix(&value[index..index + 2], 16)
            .map_err(|_| "The stored audit integrity value is not valid hexadecimal.".to_string())
    }).collect()
}

fn text(value: impl Into<String>) -> Value {
    Value::Text(value.into())
}

fn integer(value: i64) -> Value {
    Value::Integer(value)
}

fn row_string(row: &serde_json::Map<String, serde_json::Value>, name: &str) -> Result<String, String> {
    row.get(name).and_then(serde_json::Value::as_str).map(ToOwned::to_owned)
        .ok_or_else(|| format!("The stored audit record is missing '{name}'."))
}

fn row_integer(row: &serde_json::Map<String, serde_json::Value>, name: &str) -> Result<i64, String> {
    row.get(name).and_then(serde_json::Value::as_i64)
        .ok_or_else(|| format!("The stored audit record is missing integer '{name}'."))
}

impl LibSqlStore {
    pub async fn initialize_audit_schema(&self) -> Result<(), String> {
        self.execute_batch(
            "CREATE TABLE IF NOT EXISTS security_audit_events (
                sequence INTEGER PRIMARY KEY CHECK (sequence > 0),
                event_id TEXT NOT NULL UNIQUE,
                occurred_at INTEGER NOT NULL CHECK (occurred_at > 0),
                schema_version INTEGER NOT NULL CHECK (schema_version = 1),
                event_json TEXT NOT NULL CHECK (length(event_json) <= 16384),
                key_id TEXT NOT NULL,
                previous_mac TEXT NOT NULL CHECK (length(previous_mac) = 64),
                integrity_mac TEXT NOT NULL CHECK (length(integrity_mac) = 64)
            );
            CREATE INDEX IF NOT EXISTS security_audit_events_occurred_at_idx
                ON security_audit_events (occurred_at);
            CREATE TABLE IF NOT EXISTS security_audit_checkpoints (
                sequence INTEGER PRIMARY KEY REFERENCES security_audit_events(sequence) ON DELETE RESTRICT CHECK (sequence > 0),
                key_id TEXT NOT NULL,
                integrity_mac TEXT NOT NULL CHECK (length(integrity_mac) = 64),
                checkpoint_mac TEXT NOT NULL CHECK (length(checkpoint_mac) = 64),
                created_at INTEGER NOT NULL
            );
            CREATE TRIGGER IF NOT EXISTS security_audit_events_no_update
                BEFORE UPDATE ON security_audit_events BEGIN
                    SELECT RAISE(ABORT, 'security audit history is append-only');
                END;
            CREATE TRIGGER IF NOT EXISTS security_audit_events_no_delete
                BEFORE DELETE ON security_audit_events BEGIN
                    SELECT RAISE(ABORT, 'security audit history is append-only');
                END;
            CREATE TRIGGER IF NOT EXISTS security_audit_checkpoints_no_update
                BEFORE UPDATE ON security_audit_checkpoints BEGIN
                    SELECT RAISE(ABORT, 'security audit checkpoints are append-only');
                END;
            CREATE TRIGGER IF NOT EXISTS security_audit_checkpoints_no_delete
                BEFORE DELETE ON security_audit_checkpoints BEGIN
                    SELECT RAISE(ABORT, 'security audit checkpoints are append-only');
                END;"
        ).await?;
        Ok(())
    }

    pub async fn latest_security_audit_key_id(&self) -> Result<Option<String>, String> {
        let result = self.query(
            "SELECT key_id FROM security_audit_events ORDER BY sequence DESC LIMIT 1",
            Vec::new(),
        ).await?;
        Ok(result.rows.first().and_then(|row| row.get("key_id"))
            .and_then(serde_json::Value::as_str).map(ToOwned::to_owned))
    }

    pub async fn append_security_audit_event(
        &self,
        keys: &AuditIntegrityKeys,
        event: &SecurityAuditEvent,
    ) -> Result<AuditAppendResult, String> {
        event.validate()?;
        let event_json = serde_json::to_string(event)
            .map_err(|_| "The security event could not be canonically serialized.".to_string())?;
        let key_id = keys.active_key_id().to_string();
        let transaction = self.begin().await?;

        let existing = transaction.query(
            "SELECT sequence,event_json,key_id,previous_mac,integrity_mac
             FROM security_audit_events WHERE event_id = ?1",
            vec![text(event.event_id.clone())],
        ).await?;
        if let Some(row) = existing.rows.first() {
            let sequence = row_integer(row, "sequence")?.max(0) as u64;
            let stored_event = row_string(row, "event_json")?;
            let stored_key_id = row_string(row, "key_id")?;
            let previous_mac = row_string(row, "previous_mac")?;
            let integrity_mac = row_string(row, "integrity_mac")?;
            if stored_event != event_json {
                return Err("The audit event ID was already used for different event contents.".to_string());
            }
            let payload = serde_json::to_vec(&EventMacPayload {
                format_version: 1, key_id: &stored_key_id, sequence, previous_mac: &previous_mac, event,
            }).map_err(|_| "The existing audit event could not be verified.".to_string())?;
            if !keys.verify(&stored_key_id, &payload, &integrity_mac)? {
                return Err("The existing audit event failed integrity verification.".to_string());
            }
            transaction.commit().await?;
            return Ok(AuditAppendResult {
                sequence, event_id: event.event_id.clone(), key_id: stored_key_id,
                integrity_mac, idempotent: true,
            });
        }

        let latest = transaction.query(
            "SELECT sequence,integrity_mac FROM security_audit_events ORDER BY sequence DESC LIMIT 1",
            Vec::new(),
        ).await?;
        let (sequence, previous_mac) = if let Some(row) = latest.rows.first() {
            (row_integer(row, "sequence")?.checked_add(1)
                .ok_or_else(|| "The audit sequence has reached its maximum value.".to_string())?,
             row_string(row, "integrity_mac")?)
        } else {
            (1, ZERO_MAC.to_string())
        };
        let sequence_u64 = u64::try_from(sequence).map_err(|_| "The audit sequence is invalid.".to_string())?;
        let occurred_at = i64::try_from(event.occurred_at)
            .map_err(|_| "The security event timestamp exceeds the supported range.".to_string())?;
        let payload = serde_json::to_vec(&EventMacPayload {
            format_version: 1, key_id: &key_id, sequence: sequence_u64,
            previous_mac: &previous_mac, event,
        }).map_err(|_| "The security event could not be canonically serialized.".to_string())?;
        let integrity_mac = keys.mac(&key_id, &payload)?;

        transaction.query(
            "INSERT INTO security_audit_events
             (sequence,event_id,occurred_at,schema_version,event_json,key_id,previous_mac,integrity_mac)
             VALUES (?1,?2,?3,1,?4,?5,?6,?7)",
            vec![integer(sequence), text(event.event_id.clone()), integer(occurred_at),
                text(event_json), text(key_id.clone()), text(previous_mac), text(integrity_mac.clone())],
        ).await?;

        if sequence_u64 % 100 == 0 {
            insert_checkpoint(&transaction, keys, sequence_u64, &integrity_mac, event.occurred_at).await?;
        }
        transaction.commit().await?;
        Ok(AuditAppendResult {
            sequence: sequence_u64, event_id: event.event_id.clone(), key_id, integrity_mac, idempotent: false,
        })
    }

    pub async fn create_security_audit_checkpoint(
        &self,
        keys: &AuditIntegrityKeys,
    ) -> Result<Option<AuditCheckpoint>, String> {
        let transaction = self.begin().await?;
        let latest = transaction.query(
            "SELECT sequence,integrity_mac,occurred_at FROM security_audit_events ORDER BY sequence DESC LIMIT 1",
            Vec::new(),
        ).await?;
        let Some(row) = latest.rows.first() else {
            transaction.commit().await?;
            return Ok(None);
        };
        let sequence = u64::try_from(row_integer(row, "sequence")?)
            .map_err(|_| "The current audit sequence is invalid.".to_string())?;
        let integrity_mac = row_string(row, "integrity_mac")?;
        let created_at = row_integer(row, "occurred_at")?;
        let result = insert_checkpoint(&transaction, keys, sequence, &integrity_mac, created_at.max(0) as u64).await?;
        transaction.commit().await?;
        Ok(Some(result))
    }

    pub async fn verify_security_audit_ledger(
        &self,
        keys: &AuditIntegrityKeys,
    ) -> Result<AuditVerification, String> {
        let started = Instant::now();
        let transaction = self.begin().await?;
        let checkpoint_rows = transaction.query(
            "SELECT sequence,key_id,integrity_mac,checkpoint_mac
             FROM security_audit_checkpoints ORDER BY sequence ASC",
            Vec::new(),
        ).await?;
        let mut checkpoints = BTreeMap::new();
        let mut latest_checkpoint_sequence = 0_u64;
        for row in checkpoint_rows.rows {
            let sequence = u64::try_from(row_integer(&row, "sequence")?)
                .map_err(|_| "An audit checkpoint has an invalid sequence.".to_string())?;
            let checkpoint = CheckpointRow {
                key_id: row_string(&row, "key_id")?,
                integrity_mac: row_string(&row, "integrity_mac")?,
                checkpoint_mac: row_string(&row, "checkpoint_mac")?,
            };
            latest_checkpoint_sequence = latest_checkpoint_sequence.max(sequence);
            checkpoints.insert(sequence, checkpoint);
        }

        let mut current_sequence = 0_u64;
        let mut verified_events = 0_u64;
        let mut previous_mac = ZERO_MAC.to_string();
        loop {
            let rows = transaction.query(
                "SELECT sequence,event_id,occurred_at,schema_version,event_json,key_id,previous_mac,integrity_mac
                 FROM security_audit_events WHERE sequence > ?1 ORDER BY sequence ASC LIMIT ?2",
                vec![integer(i64::try_from(current_sequence).unwrap_or(i64::MAX)), integer(PAGE_SIZE)],
            ).await?;
            if rows.rows.is_empty() { break; }

            for row in rows.rows {
                let sequence = match row_integer(&row, "sequence").ok().and_then(|value| u64::try_from(value).ok()) {
                    Some(value) => value,
                    None => return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "invalid-sequence", None, "An audit record has an invalid sequence.")),
                };
                let expected = current_sequence.saturating_add(1);
                if sequence != expected {
                    return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "sequence-gap", Some(sequence), "The audit ledger contains a missing or reordered sequence."));
                }
                let event_json = match row_string(&row, "event_json") {
                    Ok(value) => value,
                    Err(_) => return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "invalid-event", Some(sequence), "An audit record is missing its event payload.")),
                };
                let event: SecurityAuditEvent = match serde_json::from_str(&event_json) {
                    Ok(value) => value,
                    Err(_) => return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "invalid-event", Some(sequence), "An audit event cannot be decoded using its declared schema.")),
                };
                if event.validate().is_err() || serde_json::to_string(&event).ok().as_deref() != Some(event_json.as_str()) {
                    return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "noncanonical-event", Some(sequence), "An audit event is invalid or not canonically encoded."));
                }
                if row_string(&row, "event_id").ok().as_deref() != Some(event.event_id.as_str()) {
                    return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "event-id-mismatch", Some(sequence), "The stored event identifier does not match its signed payload."));
                }
                if row_integer(&row, "occurred_at").ok().and_then(|value| u64::try_from(value).ok()) != Some(event.occurred_at)
                    || row_integer(&row, "schema_version").ok() != Some(1) {
                    return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "event-metadata-mismatch", Some(sequence), "The stored event timestamp or schema version does not match the signed payload."));
                }
                let key_id = match row_string(&row, "key_id") {
                    Ok(value) => value,
                    Err(_) => return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "invalid-key-id", Some(sequence), "An audit record has no integrity key identifier.")),
                };
                let stored_previous = row_string(&row, "previous_mac").unwrap_or_default();
                if stored_previous != previous_mac {
                    return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "chain-link-mismatch", Some(sequence), "The audit record does not link to the preceding integrity value."));
                }
                let integrity_mac = match row_string(&row, "integrity_mac") {
                    Ok(value) => value,
                    Err(_) => return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "invalid-integrity-value", Some(sequence), "An audit record has no integrity value.")),
                };
                let payload = serde_json::to_vec(&EventMacPayload {
                    format_version: 1, key_id: &key_id, sequence,
                    previous_mac: &stored_previous, event: &event,
                }).map_err(|_| "An audit record could not be canonically serialized.".to_string())?;
                match keys.verify(&key_id, &payload, &integrity_mac) {
                    Ok(true) => {}
                    Ok(false) => return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "invalid-hmac", Some(sequence), "The audit event HMAC does not match its contents.")),
                    Err(_) => return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                        started, "missing-integrity-key", Some(sequence), "A historical audit-integrity key is unavailable.")),
                }

                if let Some(checkpoint) = checkpoints.remove(&sequence) {
                    let checkpoint_payload = serde_json::to_vec(&CheckpointMacPayload {
                        format_version: 1, key_id: &checkpoint.key_id, sequence,
                        integrity_mac: &checkpoint.integrity_mac,
                    }).map_err(|_| "An audit checkpoint could not be canonically serialized.".to_string())?;
                    if checkpoint.integrity_mac != integrity_mac {
                        return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                            started, "checkpoint-event-mismatch", Some(sequence), "A checkpoint does not match the event at its sequence."));
                    }
                    match keys.verify(&checkpoint.key_id, &checkpoint_payload, &checkpoint.checkpoint_mac) {
                        Ok(true) => {}
                        Ok(false) => return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                            started, "invalid-checkpoint", Some(sequence), "An audit verification checkpoint has an invalid HMAC.")),
                        Err(_) => return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                            started, "missing-checkpoint-key", Some(sequence), "A checkpoint verification key is unavailable.")),
                    }
                }
                current_sequence = sequence;
                verified_events += 1;
                previous_mac = integrity_mac;
            }
        }

        if let Some((sequence, _)) = checkpoints.into_iter().next() {
            return Ok(integrity_failure(current_sequence, verified_events, latest_checkpoint_sequence,
                started, "checkpoint-ahead-of-ledger", Some(sequence), "A persisted checkpoint references an event missing from the ledger."));
        }
        transaction.commit().await?;
        Ok(AuditVerification {
            valid: true, current_sequence, verified_events, latest_checkpoint_sequence,
            duration_ms: started.elapsed().as_millis().min(u64::MAX as u128) as u64, failure: None,
        })
    }
}

struct CheckpointRow {
    key_id: String,
    integrity_mac: String,
    checkpoint_mac: String,
}

async fn insert_checkpoint(
    transaction: &LibSqlTransaction,
    keys: &AuditIntegrityKeys,
    sequence: u64,
    integrity_mac: &str,
    created_at: u64,
) -> Result<AuditCheckpoint, String> {
    let key_id = keys.active_key_id().to_string();
    let payload = serde_json::to_vec(&CheckpointMacPayload {
        format_version: 1, key_id: &key_id, sequence, integrity_mac,
    }).map_err(|_| "The audit checkpoint could not be serialized.".to_string())?;
    let checkpoint_mac = keys.mac(&key_id, &payload)?;
    transaction.query(
        "INSERT OR IGNORE INTO security_audit_checkpoints (sequence,key_id,integrity_mac,checkpoint_mac,created_at)
         VALUES (?1,?2,?3,?4,?5)",
        vec![integer(sequence as i64), text(key_id.clone()), text(integrity_mac.to_string()),
            text(checkpoint_mac), integer(created_at as i64)],
    ).await?;
    let stored = transaction.query(
        "SELECT key_id,integrity_mac,checkpoint_mac FROM security_audit_checkpoints WHERE sequence = ?1",
        vec![integer(sequence as i64)],
    ).await?;
    let row = stored.rows.first().ok_or_else(|| "The audit checkpoint could not be read after insertion.".to_string())?;
    let stored_key_id = row_string(row, "key_id")?;
    let stored_integrity_mac = row_string(row, "integrity_mac")?;
    let stored_checkpoint_mac = row_string(row, "checkpoint_mac")?;
    let stored_payload = serde_json::to_vec(&CheckpointMacPayload {
        format_version: 1, key_id: &stored_key_id, sequence, integrity_mac: &stored_integrity_mac,
    }).map_err(|_| "The stored audit checkpoint could not be serialized.".to_string())?;
    if stored_integrity_mac != integrity_mac || !keys.verify(&stored_key_id, &stored_payload, &stored_checkpoint_mac)? {
        return Err("The existing audit checkpoint failed integrity verification.".to_string());
    }
    Ok(AuditCheckpoint {
        sequence, key_id: stored_key_id, integrity_mac: stored_integrity_mac,
        checkpoint_mac: stored_checkpoint_mac,
    })
}

fn integrity_failure(
    current_sequence: u64,
    verified_events: u64,
    latest_checkpoint_sequence: u64,
    started: Instant,
    code: &str,
    sequence: Option<u64>,
    detail: &str,
) -> AuditVerification {
    AuditVerification {
        valid: false, current_sequence, verified_events, latest_checkpoint_sequence,
        duration_ms: started.elapsed().as_millis().min(u64::MAX as u128) as u64,
        failure: Some(AuditIntegrityFailure { code: code.to_string(), sequence, detail: detail.to_string() }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{collections::BTreeMap, sync::Arc};
    use uuid::Uuid;

    fn event(id: &str) -> SecurityAuditEvent {
        SecurityAuditEvent {
            event_id: id.to_string(),
            occurred_at: 1_800_000_000_000,
            event_type: "auth.session.created".to_string(),
            severity: "info".to_string(),
            actor_id: Some("123456789012345678".to_string()),
            guild_id: Some("987654321098765432".to_string()),
            resource_type: Some("session".to_string()),
            resource_id: Some("session-123".to_string()),
            outcome: "success".to_string(),
            correlation_id: Uuid::new_v4().to_string(),
            attributes: BTreeMap::new(),
        }
    }

    async fn store() -> (Arc<LibSqlStore>, std::path::PathBuf) {
        let directory = std::env::temp_dir().join(format!("lemegeton-audit-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        let database = LibSqlStore::open(directory.join("audit.sqlite").to_str().unwrap()).await.unwrap();
        database.initialize_audit_schema().await.unwrap();
        (Arc::new(database), directory)
    }

    fn uuid() -> String { Uuid::new_v4().to_string() }

    #[test]
    fn global_administrator_events_are_registered() {
        for event_type in [
            "admin.mfa.enrollment.started",
            "admin.mfa.enabled",
            "admin.mfa.verified",
            "admin.mfa.recovery.denied",
            "admin.mfa.recovery.used",
            "admin.mfa.disabled",
            "admin.principal.added",
            "admin.principal.removed",
            "admin.audit.checkpoint.created",
        ] {
            assert!(valid_event_type(event_type), "{event_type}");
            let mut item = event(&uuid());
            item.event_type = event_type.to_string();
            assert!(item.validate().is_ok(), "{event_type}");
        }
    }

    #[tokio::test]
    async fn concurrent_writers_are_serialized_and_idempotent() {
        let (database, directory) = store().await;
        let keys = Arc::new(AuditIntegrityKeys::test_key("active", 7));
        let mut tasks = Vec::new();
        for _ in 0..24 {
            let database = database.clone();
            let keys = keys.clone();
            tasks.push(tokio::spawn(async move {
                database.append_security_audit_event(&keys, &event(&uuid())).await.unwrap()
            }));
        }
        for task in tasks { task.await.unwrap(); }
        let status = database.verify_security_audit_ledger(&keys).await.unwrap();
        assert!(status.valid);
        assert_eq!(status.current_sequence, 24);
        let repeated = event(&uuid());
        database.append_security_audit_event(&keys, &repeated).await.unwrap();
        let retry = database.append_security_audit_event(&keys, &repeated).await.unwrap();
        assert!(retry.idempotent);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[tokio::test]
    async fn event_hmac_detects_modified_records_and_rejects_secret_attributes() {
        let (database, directory) = store().await;
        let keys = AuditIntegrityKeys::test_key("active", 7);
        let item = event(&uuid());
        database.append_security_audit_event(&keys, &item).await.unwrap();
        database.execute_batch(
            "DROP TRIGGER security_audit_events_no_update;
             UPDATE security_audit_events SET event_json = replace(event_json, 'session-123', 'session-xyz') WHERE sequence = 1;"
        ).await.unwrap();
        let status = database.verify_security_audit_ledger(&keys).await.unwrap();
        assert!(!status.valid);
        assert_eq!(status.failure.unwrap().code, "invalid-hmac");
        let mut invalid = event(&uuid());
        invalid.attributes.insert("access_token".to_string(), "redacted".to_string());
        assert!(database.append_security_audit_event(&keys, &invalid).await.is_err());
        let mut credential_value = event(&uuid());
        credential_value.attributes.insert("reason_code".to_string(), "Bearer secret-value".to_string());
        assert!(database.append_security_audit_event(&keys, &credential_value).await.is_err());
        let mut invalid_correlation = event(&uuid());
        invalid_correlation.correlation_id = "attacker\nforged-entry".to_string();
        assert!(invalid_correlation.validate().is_err());
        std::fs::remove_dir_all(directory).unwrap();
    }


    #[tokio::test]
    async fn malformed_hmac_encoding_is_reported_as_an_integrity_failure() {
        let (database, directory) = store().await;
        let keys = AuditIntegrityKeys::test_key("active", 7);
        database.append_security_audit_event(&keys, &event(&uuid())).await.unwrap();
        let invalid_mac = "z".repeat(64);
        let sql = format!(
            "DROP TRIGGER security_audit_events_no_update;
             UPDATE security_audit_events SET integrity_mac = '{invalid_mac}' WHERE sequence = 1;"
        );
        database.execute_batch(&sql).await.unwrap();
        let status = database.verify_security_audit_ledger(&keys).await.unwrap();
        assert!(!status.valid);
        assert_eq!(status.failure.unwrap().code, "invalid-hmac");
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[tokio::test]
    async fn missing_and_reordered_sequences_are_detected() {
        let (database, directory) = store().await;
        let keys = AuditIntegrityKeys::test_key("active", 7);
        for _ in 0..3 {
            database.append_security_audit_event(&keys, &event(&uuid())).await.unwrap();
        }
        database.execute_batch(
            "DROP TRIGGER security_audit_events_no_delete;
             DELETE FROM security_audit_events WHERE sequence = 2;"
        ).await.unwrap();
        let status = database.verify_security_audit_ledger(&keys).await.unwrap();
        assert!(!status.valid);
        assert_eq!(status.failure.unwrap().code, "sequence-gap");
        std::fs::remove_dir_all(directory).unwrap();
    }


    #[tokio::test]
    async fn reordered_sequences_are_detected() {
        let (database, directory) = store().await;
        let keys = AuditIntegrityKeys::test_key("active", 7);
        for _ in 0..3 {
            database.append_security_audit_event(&keys, &event(&uuid())).await.unwrap();
        }
        database.execute_batch(
            "DROP TRIGGER security_audit_events_no_update;
             UPDATE security_audit_events SET sequence = 99 WHERE sequence = 1;"
        ).await.unwrap();
        let status = database.verify_security_audit_ledger(&keys).await.unwrap();
        assert!(!status.valid);
        assert!(matches!(status.failure.as_ref().map(|failure| failure.code.as_str()), Some("sequence-gap") | Some("invalid-hmac")));
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[tokio::test]
    async fn checkpoint_integrity_and_key_rotation_preserve_historical_verification() {
        let (database, directory) = store().await;
        let old_keys = AuditIntegrityKeys::test_key("old", 1);
        let item = event(&uuid());
        database.append_security_audit_event(&old_keys, &item).await.unwrap();
        database.create_security_audit_checkpoint(&old_keys).await.unwrap();
        let rotated = AuditIntegrityKeys::test_rotation();
        let next = event(&uuid());
        database.append_security_audit_event(&rotated, &next).await.unwrap();
        let status = database.verify_security_audit_ledger(&rotated).await.unwrap();
        assert!(status.valid);
        assert_eq!(status.current_sequence, 2);
        let missing = AuditIntegrityKeys::test_key("new", 2);
        let unavailable = database.verify_security_audit_ledger(&missing).await.unwrap();
        assert!(!unavailable.valid);
        assert_eq!(unavailable.failure.unwrap().code, "missing-integrity-key");
        database.execute_batch(
            "DROP TRIGGER security_audit_checkpoints_no_update;
             UPDATE security_audit_checkpoints SET checkpoint_mac = '0000000000000000000000000000000000000000000000000000000000000000' WHERE sequence = 1;"
        ).await.unwrap();
        let invalid = database.verify_security_audit_ledger(&rotated).await.unwrap();
        assert!(!invalid.valid);
        assert_eq!(invalid.failure.unwrap().code, "invalid-checkpoint");
        std::fs::remove_dir_all(directory).unwrap();
    }
}
