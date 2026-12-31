use super::{as_sqlite_integer, bool_field, integer, integer_field, string_field, text, DashboardStore};
use libsql::Value;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Clone, Debug)]
pub struct CookieConsentRecord {
    pub remember_server: bool,
    pub share_performance_metrics: bool,
    pub consent_version: String,
    pub decided_at: u64,
    pub expires_at: u64,
}

impl DashboardStore {
    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "cookie_consent.get"))]
    pub async fn get_cookie_consent(
        &self,
        consent_id: &str,
        now: u64,
    ) -> Result<Option<CookieConsentRecord>, String> {
        let now = as_sqlite_integer(now);
        self.database.query(
            "DELETE FROM dashboard_cookie_consents WHERE expires_at <= ?1",
            vec![integer(now)],
        ).await?;
        let result = self.database.query(
            "SELECT remember_server, share_performance_metrics, consent_version, decided_at, expires_at
             FROM dashboard_cookie_consents
             WHERE consent_id = ?1 AND expires_at > ?2",
            vec![text(consent_id), integer(now)],
        ).await?;
        let Some(row) = result.rows.first() else {
            return Ok(None);
        };
        Ok(Some(CookieConsentRecord {
            remember_server: bool_field(row, "remember_server")?,
            share_performance_metrics: bool_field(row, "share_performance_metrics")?,
            consent_version: string_field(row, "consent_version")?,
            decided_at: integer_field(row, "decided_at")?.max(0) as u64,
            expires_at: integer_field(row, "expires_at")?.max(0) as u64,
        }))
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "cookie_consent.save"))]
    pub async fn save_cookie_consent(
        &self,
        consent_id: &str,
        remember_server: bool,
        share_performance_metrics: bool,
        consent_version: &str,
        now: u64,
        ttl: u64,
    ) -> Result<(), String> {
        let decided_at = as_sqlite_integer(now);
        let expires_at = as_sqlite_integer(now.saturating_add(ttl));
        let transaction = self.database.begin().await?;
        transaction.query(
            "DELETE FROM dashboard_cookie_consents WHERE expires_at <= ?1",
            vec![integer(decided_at)],
        ).await?;
        transaction.query(
            "INSERT INTO dashboard_cookie_consents
             (consent_id, remember_server, share_performance_metrics, consent_version, decided_at, expires_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(consent_id) DO UPDATE SET
                remember_server = excluded.remember_server,
                share_performance_metrics = excluded.share_performance_metrics,
                consent_version = excluded.consent_version,
                decided_at = excluded.decided_at,
                expires_at = excluded.expires_at",
            vec![
                text(consent_id),
                Value::Integer(if remember_server { 1 } else { 0 }),
                Value::Integer(if share_performance_metrics { 1 } else { 0 }),
                text(consent_version),
                integer(decided_at),
                integer(expires_at),
            ],
        ).await?;
        transaction.commit().await?;
        Ok(())
    }
}


#[derive(Clone, Debug, Serialize)]
pub struct WebVitalsSummary {
    pub route_group: String,
    pub metric_name: String,
    pub sample_count: u64,
    pub p75: f64,
}

impl DashboardStore {
    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "web_vitals.record"))]
    pub async fn record_web_vital_buckets(
        &self,
        day: u64,
        route_group: &str,
        buckets: &[(String, i64, u64)],
    ) -> Result<(), String> {
        if !matches!(route_group, "dashboard" | "admin") {
            return Err("The Web Vitals route group is not supported.".to_string());
        }
        if buckets.is_empty() || buckets.len() > 4 {
            return Err("A Web Vitals batch must contain between one and four metrics.".to_string());
        }

        let day = as_sqlite_integer(day);
        let cutoff = as_sqlite_integer(day.max(0) as u64).saturating_sub(89);
        let transaction = self.database.begin().await?;
        transaction.query(
            "DELETE FROM dashboard_web_vitals_daily WHERE day < ?1",
            vec![integer(cutoff)],
        ).await?;

        for (metric_name, bucket, sample_count) in buckets {
            if !matches!(metric_name.as_str(), "TTFB" | "FCP" | "LCP" | "CLS")
                || *bucket < 0 || *sample_count == 0 {
                return Err("A Web Vitals bucket contains an invalid metric.".to_string());
            }
            transaction.query(
                "INSERT INTO dashboard_web_vitals_daily (day, route_group, metric_name, bucket, sample_count)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(day, route_group, metric_name, bucket) DO UPDATE SET
                    sample_count = sample_count + excluded.sample_count",
                vec![
                    integer(day),
                    text(route_group),
                    text(metric_name),
                    integer(*bucket),
                    integer(i64::try_from(*sample_count).unwrap_or(i64::MAX)),
                ],
            ).await?;
        }
        transaction.commit().await?;
        Ok(())
    }

    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "web_vitals.summary"))]
    #[tracing::instrument(skip_all, fields(db_system = "libsql", db_operation = "web_vitals.retention"))]
    pub async fn purge_expired_web_vitals(&self, before_day: u64) -> Result<(), String> {
        self.database.query(
            "DELETE FROM dashboard_web_vitals_daily WHERE day < ?1",
            vec![integer(as_sqlite_integer(before_day))],
        ).await?;
        Ok(())
    }

    pub async fn web_vitals_summary(&self, since_day: u64) -> Result<Vec<WebVitalsSummary>, String> {
        let result = self.database.query(
            "SELECT route_group, metric_name, bucket, SUM(sample_count) AS sample_count
             FROM dashboard_web_vitals_daily
             WHERE day >= ?1
             GROUP BY route_group, metric_name, bucket
             ORDER BY route_group, metric_name, bucket",
            vec![integer(as_sqlite_integer(since_day))],
        ).await?;

        let mut distributions = BTreeMap::<(String, String), Vec<(i64, u64)>>::new();
        for row in result.rows {
            let route_group = string_field(&row, "route_group")?;
            let metric_name = string_field(&row, "metric_name")?;
            let bucket = integer_field(&row, "bucket")?;
            let sample_count = integer_field(&row, "sample_count")?.max(0) as u64;
            if sample_count > 0 {
                distributions.entry((route_group, metric_name)).or_default().push((bucket, sample_count));
            }
        }

        let mut summary = Vec::with_capacity(distributions.len());
        for ((route_group, metric_name), distribution) in distributions {
            let sample_count: u64 = distribution.iter().map(|(_, count)| *count).sum();
            let target = sample_count.saturating_mul(75).saturating_add(99) / 100;
            let mut observed = 0_u64;
            let mut p75_bucket = 0_i64;
            for (bucket, count) in distribution {
                observed = observed.saturating_add(count);
                p75_bucket = bucket;
                if observed >= target {
                    break;
                }
            }
            let bucket_width = if metric_name == "CLS" { 0.001 } else { 50.0 };
            summary.push(WebVitalsSummary {
                route_group,
                metric_name,
                sample_count,
                p75: p75_bucket as f64 * bucket_width,
            });
        }
        Ok(summary)
    }
}
