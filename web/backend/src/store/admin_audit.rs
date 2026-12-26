use super::{integer, DashboardStore};
use serde_json::Value;

impl DashboardStore {
    pub async fn list_security_audit_events(&self, limit: usize) -> Result<Vec<Value>, String> {
        let bounded = limit.clamp(1, 200) as i64;
        let result = self.database.query(
            "SELECT sequence,event_json
             FROM security_audit_events ORDER BY sequence DESC LIMIT ?1",
            vec![integer(bounded)],
        ).await?;
        let mut events = Vec::with_capacity(result.rows.len());
        for row in result.rows {
            let sequence = row.get("sequence")
                .and_then(Value::as_i64)
                .ok_or_else(|| "A security audit event has an invalid sequence.".to_string())?;
            let encoded = row.get("event_json")
                .and_then(Value::as_str)
                .ok_or_else(|| "A security audit event has no payload.".to_string())?;
            let mut event: Value = serde_json::from_str(encoded)
                .map_err(|_| "A security audit event payload could not be decoded.".to_string())?;
            event["sequence"] = Value::from(sequence);
            events.push(event);
        }
        Ok(events)
    }
}
