use super::{integer, integer_field, string_field, text, DashboardStore};
use crate::state::Session;

impl DashboardStore {
    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "session_refresh.claim"))]
    pub async fn claim_session_refresh(
        &self,
        session_id: &str,
        now: u64,
        lease_seconds: u64,
    ) -> Result<Option<(Session, u64, String, u64)>, String> {
        let session_key = super::session_storage_key(session_id);
        let now = super::as_sqlite_integer(now);
        let lease_until = now.saturating_add(super::as_sqlite_integer(lease_seconds));
        let required_expiry = now.saturating_add(15);
        let lease_token = crate::state::new_token();
        let transaction = self.database.begin().await?;
        let claimed = transaction.query(
            "UPDATE dashboard_sessions SET refresh_lease_until = ?1, refresh_lease_token = ?2
             WHERE session_id = ?3 AND expires_at > ?4 AND access_expires_at <= ?5
               AND (absolute_expires_at = 0 OR absolute_expires_at > ?4)
               AND (refresh_lease_until IS NULL OR refresh_lease_until <= ?4)",
            vec![integer(lease_until), text(lease_token.clone()), text(session_key.clone()), integer(now), integer(required_expiry)],
        ).await?;
        if claimed.row_count == 0 {
            transaction.commit().await?;
            return Ok(None);
        }
        let result = transaction.query(
            "SELECT payload,token_generation FROM dashboard_sessions
             WHERE session_id = ?1 AND refresh_lease_until = ?2 AND refresh_lease_token = ?3",
            vec![text(session_key.clone()), integer(lease_until), text(lease_token.clone())],
        ).await?;
        let row = result.rows.first()
            .ok_or_else(|| "The claimed dashboard session could not be read.".to_string())?;
        let payload = string_field(row, "payload")?;
        let generation = integer_field(row, "token_generation")?.max(0) as u64;
        let session: Session = self.decode_session(&session_key, &payload)?;
        transaction.commit().await?;
        Ok(Some((session, lease_until.max(0) as u64, lease_token, generation)))
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "session_refresh.save"))]
    pub async fn save_refreshed_tokens(
        &self,
        session_id: &str,
        lease_until: u64,
        lease_token: &str,
        generation: u64,
        access_token: String,
        refresh_token: String,
        access_expires_at: u64,
        now: u64,
    ) -> Result<bool, String> {
        let session_key = super::session_storage_key(session_id);
        let lease_until = super::as_sqlite_integer(lease_until);
        let generation = super::as_sqlite_integer(generation);
        let access_expires_at = super::as_sqlite_integer(access_expires_at);
        let now = super::as_sqlite_integer(now);
        let transaction = self.database.begin().await?;
        let result = transaction.query(
            "SELECT payload FROM dashboard_sessions
             WHERE session_id = ?1 AND refresh_lease_until = ?2 AND refresh_lease_token = ?3
               AND token_generation = ?4 AND expires_at > ?5 AND refresh_lease_until > ?5
               AND (absolute_expires_at = 0 OR absolute_expires_at > ?5)",
            vec![text(session_key.clone()), integer(lease_until), text(lease_token), integer(generation), integer(now)],
        ).await?;
        let Some(row) = result.rows.first() else {
            transaction.commit().await?;
            return Ok(false);
        };
        let payload = string_field(row, "payload")?;
        let mut session: Session = self.decode_session(&session_key, &payload)?;
        session.access_token = access_token;
        session.refresh_token = Some(refresh_token);
        session.access_expires_at = access_expires_at.max(0) as u64;
        let payload = self.encode_session(&session_key, &session)?;
        let updated = transaction.query(
            "UPDATE dashboard_sessions SET payload = ?1, access_expires_at = ?2,
               refresh_lease_until = NULL, refresh_lease_token = NULL, token_generation = token_generation + 1
             WHERE session_id = ?3 AND refresh_lease_until = ?4 AND refresh_lease_token = ?5
               AND token_generation = ?6 AND expires_at > ?7 AND refresh_lease_until > ?7
               AND (absolute_expires_at = 0 OR absolute_expires_at > ?7)",
            vec![
                text(payload), integer(access_expires_at), text(session_key), integer(lease_until),
                text(lease_token), integer(generation), integer(now),
            ],
        ).await?;
        transaction.commit().await?;
        Ok(updated.row_count == 1)
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "session_refresh.invalidate"))]
    pub async fn invalidate_refreshed_tokens(
        &self,
        session_id: &str,
        lease_until: u64,
        lease_token: &str,
        generation: u64,
        now: u64,
    ) -> Result<(), String> {
        let session_key = super::session_storage_key(session_id);
        let transaction = self.database.begin().await?;
        let deleted = transaction.query(
            "DELETE FROM dashboard_sessions WHERE session_id = ?1 AND refresh_lease_until = ?2
             AND refresh_lease_token = ?3 AND token_generation = ?4 AND refresh_lease_until > ?5
             AND (absolute_expires_at = 0 OR absolute_expires_at > ?5)",
            vec![
                text(session_key.clone()),
                integer(super::as_sqlite_integer(lease_until)),
                text(lease_token),
                integer(super::as_sqlite_integer(generation)),
                integer(super::as_sqlite_integer(now)),
            ],
        ).await?;
        if deleted.row_count == 1 {
            transaction.query(
                "DELETE FROM dashboard_rate_events WHERE scope = 'write' AND subject = ?1",
                vec![text(session_key)],
            ).await?;
        }
        transaction.commit().await?;
        Ok(())
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "session_refresh.release"))]
    pub async fn release_session_refresh(
        &self,
        session_id: &str,
        lease_until: u64,
        lease_token: &str,
        generation: u64,
    ) -> Result<(), String> {
        self.database.query(
            "UPDATE dashboard_sessions SET refresh_lease_until = NULL, refresh_lease_token = NULL
             WHERE session_id = ?1 AND refresh_lease_until = ?2 AND refresh_lease_token = ?3
               AND token_generation = ?4",
            vec![
                text(super::session_storage_key(session_id)),
                integer(super::as_sqlite_integer(lease_until)),
                text(lease_token),
                integer(super::as_sqlite_integer(generation)),
            ],
        ).await?;
        Ok(())
    }
}
