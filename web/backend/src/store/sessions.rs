use super::{integer, string_field, text, DashboardStore};
use crate::state::Session;

const MAX_SESSION_LIFETIME_SECONDS: u64 = 30 * 24 * 60 * 60;

impl DashboardStore {
    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "session.insert"))]
    pub async fn insert_session(
        &self,
        session_id: &str,
        session: &Session,
        now: u64,
        maximum: usize,
    ) -> Result<bool, String> {
        let session_key = super::session_storage_key(session_id);
        let payload = self.encode_session(&session_key, session)?;
        let absolute_expires_at = super::as_sqlite_integer(now.saturating_add(MAX_SESSION_LIFETIME_SECONDS));
        let expires_at = super::as_sqlite_integer(
            session.expires_at.min(now.saturating_add(MAX_SESSION_LIFETIME_SECONDS)),
        );
        let access_expires_at = super::as_sqlite_integer(session.access_expires_at);
        let now = super::as_sqlite_integer(now);
        let transaction = self.database.begin().await?;
        transaction.query(
            "DELETE FROM dashboard_sessions
             WHERE expires_at <= ?1 OR (absolute_expires_at > 0 AND absolute_expires_at <= ?1)",
            vec![integer(now)],
        ).await?;
        let existing = transaction.query(
            "SELECT 1 FROM dashboard_sessions WHERE session_id = ?1",
            vec![text(session_key.clone())],
        ).await?;
        if existing.rows.is_empty() {
            let count = transaction.query(
                "SELECT COUNT(*) AS count FROM dashboard_sessions",
                Vec::new(),
            ).await?;
            let current = count.rows.first().and_then(|row| row.get("count"))
                .and_then(serde_json::Value::as_i64).unwrap_or(0);
            if current >= maximum as i64 {
                transaction.commit().await?;
                return Ok(false);
            }
        }
        transaction.query(
            "INSERT INTO dashboard_sessions
             (session_id,payload,expires_at,access_expires_at,refresh_lease_until,absolute_expires_at)
             VALUES (?1,?2,?3,?4,NULL,?5)
             ON CONFLICT(session_id) DO UPDATE SET payload=excluded.payload, expires_at=excluded.expires_at,
               access_expires_at=excluded.access_expires_at, refresh_lease_until=NULL,
               absolute_expires_at=excluded.absolute_expires_at",
            vec![text(session_key), text(payload), integer(expires_at), integer(access_expires_at), integer(absolute_expires_at)],
        ).await?;
        transaction.commit().await?;
        Ok(true)
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "session.get"))]
    pub async fn get_session(&self, session_id: &str, now: u64, ttl: u64) -> Result<Option<Session>, String> {
        let session_key = super::session_storage_key(session_id);
        let now_i64 = super::as_sqlite_integer(now);
        let transaction = self.database.begin().await?;
        let result = transaction.query(
            "SELECT payload,absolute_expires_at
             FROM dashboard_sessions
             WHERE session_id = ?1 AND expires_at > ?2",
            vec![text(session_key.clone()), integer(now_i64)],
        ).await?;
        let Some(row) = result.rows.first() else {
            transaction.query(
                "DELETE FROM dashboard_sessions
                 WHERE session_id = ?1 AND (expires_at <= ?2 OR absolute_expires_at <= ?2)",
                vec![text(session_key.clone()), integer(now_i64)],
            ).await?;
            transaction.commit().await?;
            return Ok(None);
        };

        let stored_absolute_expiry = row.get("absolute_expires_at")
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(0)
            .max(0) as u64;
        let absolute_expires_at = if stored_absolute_expiry == 0 {
            now.saturating_add(MAX_SESSION_LIFETIME_SECONDS)
        } else {
            stored_absolute_expiry
        };
        if absolute_expires_at <= now {
            transaction.query(
                "DELETE FROM dashboard_sessions WHERE session_id = ?1",
                vec![text(session_key)],
            ).await?;
            transaction.commit().await?;
            return Ok(None);
        }

        let payload = string_field(row, "payload")?;
        let mut session: Session = self.decode_session(&session_key, &payload)?;
        let next_expiry = now.saturating_add(ttl).min(absolute_expires_at);
        session.expires_at = next_expiry;
        let updated = self.encode_session(&session_key, &session)?;
        transaction.query(
            "UPDATE dashboard_sessions
             SET expires_at = ?1, payload = ?2, absolute_expires_at = ?3
             WHERE session_id = ?4 AND expires_at > ?5",
            vec![
                integer(super::as_sqlite_integer(next_expiry)),
                text(updated),
                integer(super::as_sqlite_integer(absolute_expires_at)),
                text(session_key),
                integer(now_i64),
            ],
        ).await?;
        transaction.commit().await?;
        Ok(Some(session))
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "session.delete"))]
    pub async fn remove_session(&self, session_id: &str) -> Result<(), String> {
        let session_key = super::session_storage_key(session_id);
        let transaction = self.database.begin().await?;
        transaction.query(
            "DELETE FROM dashboard_sessions WHERE session_id = ?1",
            vec![text(session_key.clone())],
        ).await?;
        transaction.query(
            "DELETE FROM dashboard_rate_events WHERE scope = 'write' AND subject = ?1",
            vec![text(session_key)],
        ).await?;
        transaction.query(
            "DELETE FROM dashboard_admin_sessions WHERE session_id = ?1",
            vec![text(super::session_storage_key(session_id))],
        ).await?;
        transaction.commit().await?;
        Ok(())
    }
}
