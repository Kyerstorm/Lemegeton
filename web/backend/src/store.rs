use lemegeton_storage::{AuditAppendResult, AuditCheckpoint, AuditIntegrityKeys, AuditVerification, SecurityAuditEvent, LibSqlStore, StorageCipher};
use sha2::{Digest, Sha256};
use libsql::Value;
use serde_json::Value as JsonValue;
use std::{path::Path, sync::Arc};

#[derive(Clone)]
pub struct DashboardStore {
    database: Arc<LibSqlStore>,
    cipher: StorageCipher,
}

impl DashboardStore {
    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "audit.append"))]
    pub async fn append_security_audit_event(&self, event: &SecurityAuditEvent) -> Result<AuditAppendResult, String> {
        let keys = AuditIntegrityKeys::from_env()?;
        self.database.append_security_audit_event(&keys, event).await
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "audit.key.latest"))]
    pub async fn latest_security_audit_key_id(&self) -> Result<Option<String>, String> {
        self.database.latest_security_audit_key_id().await
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "audit.verify"))]
    pub async fn verify_security_audit_ledger(&self) -> Result<AuditVerification, String> {
        let keys = AuditIntegrityKeys::from_env()?;
        self.database.verify_security_audit_ledger(&keys).await
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "audit.checkpoint"))]
    pub async fn create_security_audit_checkpoint(&self) -> Result<Option<AuditCheckpoint>, String> {
        let keys = AuditIntegrityKeys::from_env()?;
        self.database.create_security_audit_checkpoint(&keys).await
    }

    pub fn open(path: &str, legacy_path: Option<&str>) -> Result<Self, String> {
        if path.trim().is_empty() || path.contains("://") {
            return Err("LIBSQL_PATH must be a non-empty local database file path.".to_string());
        }

        let cipher = match StorageCipher::from_env() {
            Ok(cipher) => cipher,
            Err(error) => {
                #[cfg(test)]
                { let _ = error; StorageCipher::from_single_key("test-only", [42_u8; 32])? }
                #[cfg(not(test))]
                { return Err(error); }
            }
        };
        let worker_cipher = cipher.clone();
        let path = path.to_string();
        let legacy_path = legacy_path
            .map(str::trim)
            .filter(|legacy| !legacy.is_empty() && *legacy != path)
            .map(ToOwned::to_owned);

        let database = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|error| format!("Could not initialize the dashboard libSQL runtime: {error}"))?;
            runtime.block_on(async move {
                let database = LibSqlStore::open(&path).await?;
                database.initialize_audit_schema().await?;
                database.execute_batch(
                    "CREATE TABLE IF NOT EXISTS dashboard_sessions (
                        session_id TEXT PRIMARY KEY,
                        payload TEXT NOT NULL,
                        expires_at INTEGER NOT NULL,
                        access_expires_at INTEGER NOT NULL,
                        refresh_lease_until INTEGER,
                        refresh_lease_token TEXT,
                        token_generation INTEGER NOT NULL DEFAULT 0,
                        absolute_expires_at INTEGER NOT NULL DEFAULT 0
                    );
                    CREATE INDEX IF NOT EXISTS dashboard_sessions_expiry_idx
                        ON dashboard_sessions (expires_at);
                    CREATE TABLE IF NOT EXISTS dashboard_oauth_states (
                        state_token TEXT PRIMARY KEY,
                        browser_nonce TEXT NOT NULL,
                        expires_at INTEGER NOT NULL,
                        code_verifier TEXT NOT NULL DEFAULT ''
                    );
                    CREATE INDEX IF NOT EXISTS dashboard_oauth_states_expiry_idx
                        ON dashboard_oauth_states (expires_at);
                    CREATE TABLE IF NOT EXISTS dashboard_rate_events (
                        scope TEXT NOT NULL,
                        subject TEXT NOT NULL,
                        occurred_at INTEGER NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS dashboard_rate_events_lookup_idx
                        ON dashboard_rate_events (scope, subject, occurred_at);
                    CREATE TABLE IF NOT EXISTS dashboard_cookie_consents (
                        consent_id TEXT PRIMARY KEY,
                        remember_server INTEGER NOT NULL CHECK (remember_server IN (0, 1)),
                        share_performance_metrics INTEGER NOT NULL DEFAULT 0 CHECK (share_performance_metrics IN (0, 1)),
                        consent_version TEXT NOT NULL,
                        decided_at INTEGER NOT NULL,
                        expires_at INTEGER NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS dashboard_cookie_consents_expiry_idx
                        ON dashboard_cookie_consents (expires_at);
                    CREATE TABLE IF NOT EXISTS dashboard_web_vitals_daily (
                        day INTEGER NOT NULL,
                        route_group TEXT NOT NULL CHECK (route_group IN ('dashboard', 'admin')),
                        metric_name TEXT NOT NULL CHECK (metric_name IN ('TTFB', 'FCP', 'LCP', 'CLS')),
                        bucket INTEGER NOT NULL CHECK (bucket >= 0),
                        sample_count INTEGER NOT NULL CHECK (sample_count > 0),
                        PRIMARY KEY (day, route_group, metric_name, bucket)
                    );
                    CREATE TABLE IF NOT EXISTS dashboard_storage_migrations (
                        source_path TEXT PRIMARY KEY,
                        migrated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                    );
                    CREATE TABLE IF NOT EXISTS dashboard_schema_migrations (
                        version INTEGER PRIMARY KEY,
                        name TEXT NOT NULL,
                        checksum TEXT NOT NULL,
                        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                    );
                    CREATE TABLE IF NOT EXISTS dashboard_admin_totp (
                        discord_id TEXT PRIMARY KEY,
                        encrypted_secret TEXT NOT NULL,
                        enabled_at INTEGER NOT NULL,
                        last_counter INTEGER NOT NULL DEFAULT -1
                    );
                    CREATE TABLE IF NOT EXISTS dashboard_admin_totp_pending (
                        discord_id TEXT PRIMARY KEY,
                        encrypted_secret TEXT NOT NULL,
                        expires_at INTEGER NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS dashboard_admin_totp_pending_expiry_idx
                        ON dashboard_admin_totp_pending (expires_at);
                    CREATE TABLE IF NOT EXISTS dashboard_admin_recovery_codes (
                        discord_id TEXT NOT NULL,
                        code_hash TEXT NOT NULL,
                        created_at INTEGER NOT NULL,
                        PRIMARY KEY (discord_id,code_hash)
                    );
                    CREATE TABLE IF NOT EXISTS dashboard_admin_sessions (
                        session_id TEXT PRIMARY KEY,
                        discord_id TEXT NOT NULL,
                        verified_until INTEGER NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS dashboard_admin_sessions_expiry_idx
                        ON dashboard_admin_sessions (verified_until);"
                ).await?;

                 
                let oauth_columns = database.query("PRAGMA table_info(dashboard_oauth_states)", Vec::new()).await?;
                let has_code_verifier = oauth_columns.rows.iter().any(|row| {
                    row.get("name").and_then(JsonValue::as_str) == Some("code_verifier")
                });
                if !has_code_verifier {
                    database.execute_batch(
                        "ALTER TABLE dashboard_oauth_states ADD COLUMN code_verifier TEXT NOT NULL DEFAULT ''"
                    ).await?;
                }

                let session_columns = database.query("PRAGMA table_info(dashboard_sessions)", Vec::new()).await?;
                let has_absolute_expiry = session_columns.rows.iter().any(|row| {
                    row.get("name").and_then(JsonValue::as_str) == Some("absolute_expires_at")
                });
                if !has_absolute_expiry {
                    database.execute_batch(
                        "ALTER TABLE dashboard_sessions ADD COLUMN absolute_expires_at INTEGER NOT NULL DEFAULT 0"
                    ).await?;
                }

                let cookie_columns = database.query("PRAGMA table_info(dashboard_cookie_consents)", Vec::new()).await?;
                let has_performance_choice = cookie_columns.rows.iter().any(|row| {
                    row.get("name").and_then(JsonValue::as_str) == Some("share_performance_metrics")
                });
                if !has_performance_choice {
                    database.execute_batch(
                        "ALTER TABLE dashboard_cookie_consents ADD COLUMN share_performance_metrics INTEGER NOT NULL DEFAULT 0 CHECK (share_performance_metrics IN (0, 1))"
                    ).await?;
                }

                let baseline = database.query(
                    "SELECT checksum FROM dashboard_schema_migrations WHERE version = 1",
                    Vec::new(),
                ).await?;
                if let Some(row) = baseline.rows.first() {
                    if row.get("checksum").and_then(JsonValue::as_str) != Some("dashboard-schema-v1") {
                        return Err("The dashboard schema migration checksum does not match this release.".to_string());
                    }
                } else {
                    let transaction = database.begin().await?;
                    transaction.query(
                        "INSERT INTO dashboard_schema_migrations (version,name,checksum) VALUES (1,'shared-libsql-baseline','dashboard-schema-v1')",
                        Vec::new(),
                    ).await?;
                    transaction.commit().await?;
                }

                if let Some(old_path) = legacy_path.filter(|candidate| Path::new(candidate).is_file()) {
                    migrate_legacy_database(&database, &old_path).await?;
                }

                migrate_dashboard_secrets(&database, &worker_cipher).await?;
                migrate_dashboard_refresh_leases(&database).await?;

                let integrity = database.integrity_check().await?;
                if integrity != "ok" {
                    return Err(format!("Dashboard libSQL integrity check failed: {integrity}"));
                }
                Ok(database)
            })
        })
        .join()
        .map_err(|_| "The dashboard libSQL initialization worker panicked.".to_string())??;

        Ok(Self { database: Arc::new(database), cipher })
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "health.check"))]
    pub async fn health(&self) -> Result<(), String> {
        let result = self.database.query("SELECT 1 AS healthy", Vec::new()).await?;
        if result.rows.first().and_then(|row| row.get("healthy")).and_then(JsonValue::as_i64) == Some(1) {
            Ok(())
        } else {
            Err("Dashboard libSQL health check returned an unexpected result.".to_string())
        }
    }
}

async fn migrate_legacy_database(database: &LibSqlStore, legacy_path: &str) -> Result<(), String> {
    let migrated = database.query(
        "SELECT source_path FROM dashboard_storage_migrations WHERE source_path = ?1",
        vec![Value::Text(legacy_path.to_string())],
    ).await?;
    if !migrated.rows.is_empty() {
        return Ok(());
    }

    let legacy = LibSqlStore::open(legacy_path).await?;
    let tables = [
        ("dashboard_sessions", "session_id,payload,expires_at,access_expires_at,refresh_lease_until"),
        ("dashboard_rate_events", "scope,subject,occurred_at"),
        ("dashboard_cookie_consents", "consent_id,remember_server,consent_version,decided_at,expires_at"),
    ];
    let transaction = database.begin().await?;
    for (table, columns) in tables {
        let exists = legacy.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?1",
            vec![Value::Text(table.to_string())],
        ).await?;
        if exists.rows.is_empty() {
            continue;
        }

        let rows = legacy.query(&format!("SELECT {columns} FROM {table}"), Vec::new()).await?;
        let column_names: Vec<&str> = columns.split(',').collect();
        let placeholders = (1..=column_names.len())
            .map(|index| format!("?{index}"))
            .collect::<Vec<_>>()
            .join(",");
        let insert = format!("INSERT OR IGNORE INTO {table} ({columns}) VALUES ({placeholders})");
        for row in rows.rows {
            let parameters = column_names.iter()
                .map(|column| json_to_value(row.get(*column).unwrap_or(&JsonValue::Null)))
                .collect();
            transaction.query(&insert, parameters).await?;
        }
    }
    let oauth_exists = legacy.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'dashboard_oauth_states'",
        Vec::new(),
    ).await?;
    if !oauth_exists.rows.is_empty() {
        let columns = legacy.query("PRAGMA table_info(dashboard_oauth_states)", Vec::new()).await?;
        let has_verifier = columns.rows.iter().any(|row| row.get("name").and_then(JsonValue::as_str) == Some("code_verifier"));
        let select = if has_verifier {
            "SELECT state_token,browser_nonce,expires_at,code_verifier FROM dashboard_oauth_states"
        } else {
            "SELECT state_token,browser_nonce,expires_at,'' AS code_verifier FROM dashboard_oauth_states"
        };
        let rows = legacy.query(select, Vec::new()).await?;
        for row in rows.rows {
            transaction.query(
                "INSERT OR IGNORE INTO dashboard_oauth_states (state_token,browser_nonce,expires_at,code_verifier) VALUES (?1,?2,?3,?4)",
                vec![
                    json_to_value(row.get("state_token").unwrap_or(&JsonValue::Null)),
                    json_to_value(row.get("browser_nonce").unwrap_or(&JsonValue::Null)),
                    json_to_value(row.get("expires_at").unwrap_or(&JsonValue::Null)),
                    json_to_value(row.get("code_verifier").unwrap_or(&JsonValue::Null)),
                ],
            ).await?;
        }
    }
    transaction.query(
        "INSERT OR IGNORE INTO dashboard_storage_migrations (source_path) VALUES (?1)",
        vec![Value::Text(legacy_path.to_string())],
    ).await?;
    transaction.commit().await?;
    Ok(())
}

fn json_to_value(value: &JsonValue) -> Value {
    match value {
        JsonValue::Null => Value::Null,
        JsonValue::Bool(value) => Value::Integer(if *value { 1 } else { 0 }),
        JsonValue::Number(value) => value.as_i64().map(Value::Integer)
            .or_else(|| value.as_f64().map(Value::Real)).unwrap_or(Value::Null),
        JsonValue::String(value) => Value::Text(value.clone()),
        JsonValue::Array(_) | JsonValue::Object(_) => {
            Value::Text(serde_json::to_string(value).unwrap_or_default())
        }
    }
}


pub(super) fn session_storage_key(session_id: &str) -> String {
    format!("h1:{}", digest_hex(session_id))
}

fn oauth_storage_key(state_token: &str) -> String {
    format!("h1:{}", digest_hex(state_token))
}

fn digest_hex(value: &str) -> String {
    Sha256::digest(value.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
}

impl DashboardStore {
    pub(super) fn encode_session(&self, session_id: &str, session: &crate::state::Session) -> Result<String, String> {
        let payload = serde_json::to_string(session).map_err(|_| "Could not encode dashboard session.".to_string())?;
        self.cipher.encrypt(&format!("dashboard-session:{session_id}"), &payload)
    }

    pub(super) fn decode_session(&self, session_id: &str, payload: &str) -> Result<crate::state::Session, String> {
        if !payload.starts_with("pqc2.") {
            return Err("Stored dashboard session is not protected by a PQC2 envelope.".to_string());
        }
        let plaintext = self.cipher.decrypt(&format!("dashboard-session:{session_id}"), payload)?;
        let mut deserializer = serde_json::Deserializer::from_str(&plaintext);
        serde_path_to_error::deserialize(&mut deserializer)
            .map_err(|error| format!("Stored dashboard session is invalid at {}.", error.path()))
    }

    pub(super) fn encode_oauth_field(&self, state_key: &str, field: &str, value: &str) -> Result<String, String> {
        self.cipher.encrypt(&format!("dashboard-oauth:{state_key}:{field}"), value)
    }

    pub(super) fn decode_oauth_field(&self, state_key: &str, field: &str, value: &str) -> Result<String, String> {
        if !value.starts_with("pqc2.") {
            return Err("Stored dashboard OAuth state is not protected by a PQC2 envelope.".to_string());
        }
        self.cipher.decrypt(&format!("dashboard-oauth:{state_key}:{field}"), value)
    }

    pub(super) fn oauth_storage_key(state_token: &str) -> String {
        oauth_storage_key(state_token)
    }
}

async fn migrate_dashboard_refresh_leases(database: &LibSqlStore) -> Result<(), String> {
    const CHECKSUM: &str = "dashboard-refresh-lease-generation-v4";
    let recorded = database.query(
        "SELECT checksum FROM dashboard_schema_migrations WHERE version = 4",
        Vec::new(),
    ).await?;
    if let Some(row) = recorded.rows.first() {
        if row.get("checksum").and_then(JsonValue::as_str) != Some(CHECKSUM) {
            return Err("The dashboard refresh-lease migration checksum does not match this release.".to_string());
        }
        return Ok(());
    }

    let transaction = database.begin().await?;
    let recorded = transaction.query(
        "SELECT checksum FROM dashboard_schema_migrations WHERE version = 4",
        Vec::new(),
    ).await?;
    if let Some(row) = recorded.rows.first() {
        if row.get("checksum").and_then(JsonValue::as_str) != Some(CHECKSUM) {
            return Err("The dashboard refresh-lease migration checksum does not match this release.".to_string());
        }
        transaction.commit().await?;
        return Ok(());
    }
    let columns = transaction.query("PRAGMA table_info(dashboard_sessions)", Vec::new()).await?;
    let has_lease_token = columns.rows.iter().any(|row| row.get("name").and_then(JsonValue::as_str) == Some("refresh_lease_token"));
    let has_generation = columns.rows.iter().any(|row| row.get("name").and_then(JsonValue::as_str) == Some("token_generation"));
    if !has_lease_token {
        transaction.query("ALTER TABLE dashboard_sessions ADD COLUMN refresh_lease_token TEXT", Vec::new()).await?;
    }
    if !has_generation {
        transaction.query("ALTER TABLE dashboard_sessions ADD COLUMN token_generation INTEGER NOT NULL DEFAULT 0", Vec::new()).await?;
    }
    transaction.query(
        "INSERT INTO dashboard_schema_migrations (version,name,checksum) VALUES (4,'dashboard-refresh-lease-generation',?1)",
        vec![text(CHECKSUM)],
    ).await?;
    transaction.commit().await?;
    Ok(())
}

async fn migrate_dashboard_secrets(database: &LibSqlStore, cipher: &StorageCipher) -> Result<(), String> {
    let migration = database.query(
        "SELECT checksum FROM dashboard_schema_migrations WHERE version = 3",
        Vec::new(),
    ).await?;
    if migration.rows.first().and_then(|row| row.get("checksum")).and_then(JsonValue::as_str)
        == Some("dashboard-pqc-envelope-v3") {
        return Ok(());
    }

    let transaction = database.begin().await?;
    let sessions = transaction.query(
        "SELECT session_id,payload,expires_at,access_expires_at,refresh_lease_until FROM dashboard_sessions",
        Vec::new(),
    ).await?;
    for row in sessions.rows {
        let raw_id = string_field(&row, "session_id")?;
        let key = if raw_id.starts_with("h1:") { raw_id.clone() } else { session_storage_key(&raw_id) };
        let old_payload = string_field(&row, "payload")?;
        let context = format!("dashboard-session:{key}");
        let plaintext = if old_payload.starts_with("v1.") || old_payload.starts_with("pqc2.") {
            cipher.decrypt(&context, &old_payload)?
        } else {
            old_payload
        };
        let mut session: crate::state::Session = serde_json::from_str(&plaintext)
            .map_err(|_| "A legacy dashboard session could not be decoded; restore the configured encryption key or a verified backup.".to_string())?;
        session.expires_at = integer_field(&row, "expires_at")?.max(0) as u64;
        session.access_expires_at = integer_field(&row, "access_expires_at")?.max(0) as u64;
        let encoded_payload = serde_json::to_string(&session).map_err(|_| "Could not encode dashboard session.".to_string())?;
        let encrypted = cipher.encrypt(&format!("dashboard-session:{key}"), &encoded_payload)?;
        let lease = row.get("refresh_lease_until").cloned().unwrap_or(JsonValue::Null);
        transaction.query(
            "INSERT OR REPLACE INTO dashboard_sessions (session_id,payload,expires_at,access_expires_at,refresh_lease_until) VALUES (?1,?2,?3,?4,?5)",
            vec![
                text(key.clone()),
                text(encrypted),
                integer(integer_field(&row, "expires_at")?),
                integer(integer_field(&row, "access_expires_at")?),
                json_to_value(&lease),
            ],
        ).await?;
        if raw_id != key {
            transaction.query("DELETE FROM dashboard_sessions WHERE session_id = ?1", vec![text(raw_id)]).await?;
        }
    }

    let oauth_rows = transaction.query(
        "SELECT state_token,browser_nonce,expires_at,code_verifier FROM dashboard_oauth_states",
        Vec::new(),
    ).await?;
    for row in oauth_rows.rows {
        let raw_state = string_field(&row, "state_token")?;
        let state_key = if raw_state.starts_with("h1:") { raw_state.clone() } else { oauth_storage_key(&raw_state) };
        let nonce = string_field(&row, "browser_nonce")?;
        let verifier = string_field(&row, "code_verifier")?;
        let plain_nonce = if nonce.starts_with("v1.") || nonce.starts_with("pqc2.") {
            cipher.decrypt(&format!("dashboard-oauth:{raw_state}:nonce"), &nonce)?
        } else { nonce };
        let plain_verifier = if verifier.starts_with("v1.") || verifier.starts_with("pqc2.") {
            cipher.decrypt(&format!("dashboard-oauth:{raw_state}:verifier"), &verifier)?
        } else { verifier };
        let encrypted_nonce = cipher.encrypt(&format!("dashboard-oauth:{state_key}:nonce"), &plain_nonce)?;
        let encrypted_verifier = cipher.encrypt(&format!("dashboard-oauth:{state_key}:verifier"), &plain_verifier)?;
        transaction.query(
            "INSERT OR REPLACE INTO dashboard_oauth_states (state_token,browser_nonce,expires_at,code_verifier) VALUES (?1,?2,?3,?4)",
            vec![text(state_key.clone()), text(encrypted_nonce), integer(integer_field(&row, "expires_at")?), text(encrypted_verifier)],
        ).await?;
        if raw_state != state_key {
            transaction.query("DELETE FROM dashboard_oauth_states WHERE state_token = ?1", vec![text(raw_state)]).await?;
        }
    }

    let rate_events = transaction.query(
        "SELECT rowid,subject FROM dashboard_rate_events WHERE scope = 'write' AND subject NOT LIKE 'h1:%'",
        Vec::new(),
    ).await?;
    for row in rate_events.rows {
        let rowid = integer_field(&row, "rowid")?;
        let subject = string_field(&row, "subject")?;
        transaction.query(
            "UPDATE dashboard_rate_events SET subject = ?1 WHERE rowid = ?2",
            vec![text(session_storage_key(&subject)), integer(rowid)],
        ).await?;
    }

    transaction.query(
        "INSERT INTO dashboard_schema_migrations (version,name,checksum) VALUES (3,'post-quantum-session-and-oauth-encryption','dashboard-pqc-envelope-v3')",
        Vec::new(),
    ).await?;
    transaction.commit().await?;
    Ok(())
}

pub(super) fn as_sqlite_integer(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

pub(super) fn text(value: impl Into<String>) -> Value {
    Value::Text(value.into())
}

pub(super) fn integer(value: i64) -> Value {
    Value::Integer(value)
}

pub(super) fn bool_field(row: &serde_json::Map<String, JsonValue>, name: &str) -> Result<bool, String> {
    match row.get(name) {
        Some(JsonValue::Bool(value)) => Ok(*value),
        Some(JsonValue::Number(value)) => value.as_i64().map(|value| value != 0)
            .ok_or_else(|| format!("Dashboard libSQL result is missing boolean column '{name}'.")),
        _ => Err(format!("Dashboard libSQL result is missing boolean column '{name}'.")),
    }
}

pub(super) fn string_field(row: &serde_json::Map<String, JsonValue>, name: &str) -> Result<String, String> {
    let value = row.get(name)
        .ok_or_else(|| format!("Dashboard libSQL result is missing column '{name}'."))?;
    match value {
        JsonValue::String(value) => Ok(value.clone()),
        JsonValue::Object(_) | JsonValue::Array(_) => serde_json::to_string(value)
            .map_err(|error| format!("Could not serialize dashboard column '{name}': {error}")),
        _ => Err(format!("Dashboard libSQL result column '{name}' is not text.")),
    }
}

pub(super) fn integer_field(row: &serde_json::Map<String, JsonValue>, name: &str) -> Result<i64, String> {
    row.get(name).and_then(JsonValue::as_i64)
        .ok_or_else(|| format!("Dashboard libSQL result is missing integer column '{name}'."))
}

mod admin_audit;
mod admin_mfa;
mod cookies;
mod oauth;
mod rate_limit;
mod refresh;
mod sessions;
pub use cookies::WebVitalsSummary;
#[cfg(test)]
mod tests;

#[cfg(test)]
pub(crate) fn temporary_database_path() -> String {
    std::env::temp_dir()
        .join(format!("lemegeton-dashboard-test-{}", uuid::Uuid::new_v4()))
        .join("dashboard.sqlite")
        .to_string_lossy()
        .into_owned()
}
