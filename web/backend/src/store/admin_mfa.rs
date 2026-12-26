use super::{integer, session_storage_key, text, DashboardStore};
use sha2::{Digest, Sha256};

impl DashboardStore {
    pub async fn admin_totp_enabled(&self, discord_id: &str) -> Result<bool, String> {
        let result = self.database.query(
            "SELECT 1 AS enabled FROM dashboard_admin_totp WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        Ok(!result.rows.is_empty())
    }

    pub async fn admin_recovery_code_count(&self, discord_id: &str) -> Result<u64, String> {
        let result = self.database.query(
            "SELECT COUNT(*) AS count FROM dashboard_admin_recovery_codes WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        Ok(result.rows.first()
            .and_then(|row| row.get("count"))
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(0)
            .max(0) as u64)
    }

    pub async fn save_pending_admin_totp(
        &self,
        discord_id: &str,
        secret: &str,
        expires_at: u64,
    ) -> Result<(), String> {
        let encrypted = self.cipher.encrypt(
            &format!("dashboard-admin-totp-pending:{discord_id}"),
            secret,
        )?;
        self.database.query(
            "INSERT INTO dashboard_admin_totp_pending (discord_id,encrypted_secret,expires_at)
             VALUES (?1,?2,?3)
             ON CONFLICT(discord_id) DO UPDATE SET
               encrypted_secret=excluded.encrypted_secret, expires_at=excluded.expires_at",
            vec![
                text(discord_id),
                text(encrypted),
                integer(super::as_sqlite_integer(expires_at)),
            ],
        ).await?;
        Ok(())
    }

    pub async fn pending_admin_totp(
        &self,
        discord_id: &str,
        now: u64,
    ) -> Result<Option<String>, String> {
        let result = self.database.query(
            "SELECT encrypted_secret,expires_at
             FROM dashboard_admin_totp_pending WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        let Some(row) = result.rows.first() else {
            return Ok(None);
        };
        let expires_at = super::integer_field(row, "expires_at")?.max(0) as u64;
        if expires_at <= now {
            self.database.query(
                "DELETE FROM dashboard_admin_totp_pending WHERE discord_id = ?1",
                vec![text(discord_id)],
            ).await?;
            return Ok(None);
        }
        let encrypted = super::string_field(row, "encrypted_secret")?;
        if !encrypted.starts_with("pqc2.") {
            return Err("The pending authenticator secret is not protected by a PQC2 envelope.".to_string());
        }
        self.cipher.decrypt(
            &format!("dashboard-admin-totp-pending:{discord_id}"),
            &encrypted,
        ).map(Some)
    }

    pub async fn activate_admin_totp(
        &self,
        discord_id: &str,
        secret: &str,
        last_counter: u64,
        recovery_codes: &[String],
        now: u64,
    ) -> Result<(), String> {
        let encrypted = self.cipher.encrypt(
            &format!("dashboard-admin-totp:{discord_id}"),
            secret,
        )?;
        let transaction = self.database.begin().await?;
        transaction.query(
            "INSERT INTO dashboard_admin_totp (discord_id,encrypted_secret,enabled_at,last_counter)
             VALUES (?1,?2,?3,?4)
             ON CONFLICT(discord_id) DO UPDATE SET
               encrypted_secret=excluded.encrypted_secret,
               enabled_at=excluded.enabled_at,
               last_counter=excluded.last_counter",
            vec![
                text(discord_id),
                text(encrypted),
                integer(super::as_sqlite_integer(now)),
                integer(super::as_sqlite_integer(last_counter)),
            ],
        ).await?;
        transaction.query(
            "DELETE FROM dashboard_admin_totp_pending WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        transaction.query(
            "DELETE FROM dashboard_admin_recovery_codes WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        for code in recovery_codes {
            let hash = Sha256::digest(code.as_bytes()).iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>();
            transaction.query(
                "INSERT INTO dashboard_admin_recovery_codes (discord_id,code_hash,created_at)
                 VALUES (?1,?2,?3)",
                vec![
                    text(discord_id),
                    text(hash),
                    integer(super::as_sqlite_integer(now)),
                ],
            ).await?;
        }
        transaction.query(
            "DELETE FROM dashboard_admin_sessions WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        transaction.commit().await?;
        Ok(())
    }

    pub async fn active_admin_totp(
        &self,
        discord_id: &str,
    ) -> Result<Option<(String, i64)>, String> {
        let result = self.database.query(
            "SELECT encrypted_secret,last_counter
             FROM dashboard_admin_totp WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        let Some(row) = result.rows.first() else {
            return Ok(None);
        };
        let encrypted = super::string_field(row, "encrypted_secret")?;
        if !encrypted.starts_with("pqc2.") {
            return Err("The authenticator secret is not protected by a PQC2 envelope.".to_string());
        }
        let secret = self.cipher.decrypt(
            &format!("dashboard-admin-totp:{discord_id}"),
            &encrypted,
        )?;
        let last_counter = super::integer_field(row, "last_counter")?;
        Ok(Some((secret, last_counter)))
    }

    pub async fn consume_admin_totp_counter(
        &self,
        discord_id: &str,
        counter: u64,
    ) -> Result<bool, String> {
        let updated = self.database.query(
            "UPDATE dashboard_admin_totp SET last_counter = ?1
             WHERE discord_id = ?2 AND last_counter < ?1",
            vec![
                integer(super::as_sqlite_integer(counter)),
                text(discord_id),
            ],
        ).await?;
        Ok(updated.row_count == 1)
    }

    pub async fn consume_admin_recovery_code(
        &self,
        discord_id: &str,
        code: &str,
    ) -> Result<bool, String> {
        let hash = Sha256::digest(code.as_bytes()).iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        let deleted = self.database.query(
            "DELETE FROM dashboard_admin_recovery_codes
             WHERE discord_id = ?1 AND code_hash = ?2",
            vec![text(discord_id), text(hash)],
        ).await?;
        Ok(deleted.row_count == 1)
    }

    pub async fn set_admin_mfa_session(
        &self,
        session_id: &str,
        discord_id: &str,
        verified_until: u64,
    ) -> Result<(), String> {
        self.database.query(
            "INSERT INTO dashboard_admin_sessions (session_id,discord_id,verified_until)
             VALUES (?1,?2,?3)
             ON CONFLICT(session_id) DO UPDATE SET
               discord_id=excluded.discord_id,verified_until=excluded.verified_until",
            vec![
                text(session_storage_key(session_id)),
                text(discord_id),
                integer(super::as_sqlite_integer(verified_until)),
            ],
        ).await?;
        Ok(())
    }

    pub async fn admin_mfa_verified(
        &self,
        session_id: &str,
        discord_id: &str,
        now: u64,
    ) -> Result<bool, String> {
        let result = self.database.query(
            "SELECT 1 AS verified FROM dashboard_admin_sessions
             WHERE session_id = ?1 AND discord_id = ?2 AND verified_until > ?3",
            vec![
                text(session_storage_key(session_id)),
                text(discord_id),
                integer(super::as_sqlite_integer(now)),
            ],
        ).await?;
        Ok(!result.rows.is_empty())
    }

    pub async fn clear_admin_mfa_session(&self, session_id: &str) -> Result<(), String> {
        self.database.query(
            "DELETE FROM dashboard_admin_sessions WHERE session_id = ?1",
            vec![text(session_storage_key(session_id))],
        ).await?;
        Ok(())
    }

    pub async fn clear_admin_totp(&self, discord_id: &str) -> Result<(), String> {
        let transaction = self.database.begin().await?;
        transaction.query(
            "DELETE FROM dashboard_admin_totp WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        transaction.query(
            "DELETE FROM dashboard_admin_totp_pending WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        transaction.query(
            "DELETE FROM dashboard_admin_recovery_codes WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        transaction.query(
            "DELETE FROM dashboard_admin_sessions WHERE discord_id = ?1",
            vec![text(discord_id)],
        ).await?;
        transaction.commit().await?;
        Ok(())
    }
}
