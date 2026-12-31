use crate::state::OAuthState;

use super::*;
    use crate::state::{DashboardUser, Session};
    use uuid::Uuid;

    fn temporary_database() -> (String, std::path::PathBuf) {
        let directory = std::env::temp_dir().join(format!("lemegeton-dashboard-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        (directory.join("sessions.sqlite").to_string_lossy().to_string(), directory)
    }

    fn session() -> Session {
        Session {
            user: DashboardUser {
                id: "123456789012345678".to_string(),
                username: "dashboard-user".to_string(),
                global_name: None,
                avatar: None,
            },
            access_token: "access-token".to_string(),
            refresh_token: Some("refresh-token".to_string()),
            access_expires_at: 101,
            expires_at: 1_000,
            csrf: "csrf-token".to_string(),
        }
    }

    #[tokio::test]
    async fn separate_dashboard_process_stores_share_sessions_oauth_state_and_rate_limits() {
        let (path, directory) = temporary_database();
        let first = DashboardStore::open(&path, None).unwrap();
        let second = DashboardStore::open(&path, None).unwrap();

        assert!(first.insert_session("session-one", &session(), 1, 5).await.unwrap());
        let stored_session = first.database.query(
            "SELECT session_id,payload FROM dashboard_sessions",
            Vec::new(),
        ).await.unwrap();
        let stored_session = stored_session.rows.first().unwrap();
        let stored_session_id = stored_session.get("session_id").and_then(JsonValue::as_str).unwrap();
        let stored_payload = stored_session.get("payload").and_then(JsonValue::as_str).unwrap();
        assert!(stored_session_id.starts_with("h1:"));
        assert!(stored_payload.starts_with("pqc2."));
        assert!(!stored_payload.contains("access-token"));
        assert!(!stored_payload.contains("refresh-token"));
        let loaded = second.get_session("session-one", 10, 300).await.unwrap().unwrap();
        assert_eq!(loaded.user.id, "123456789012345678");
        assert_eq!(loaded.expires_at, 310);

        first.database.query(
            "UPDATE dashboard_sessions SET payload = ?1 WHERE session_id = ?2",
            vec![
                text(serde_json::to_string(&session()).unwrap()),
                text(stored_session_id.to_string()),
            ],
        ).await.unwrap();
        assert!(second.get_session("session-one", 11, 300).await.is_err());

        let oauth = OAuthState {
            expires_at: 600,
            browser_nonce: "nonce".to_string(),
            code_verifier: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".to_string(),
        };
        assert!(first.insert_oauth_state("one-time-state", &oauth, 1, 5).await.unwrap());
        let stored_oauth = first.database.query(
            "SELECT state_token,browser_nonce,code_verifier FROM dashboard_oauth_states",
            Vec::new(),
        ).await.unwrap();
        let stored_oauth = stored_oauth.rows.first().unwrap();
        assert!(stored_oauth.get("state_token").and_then(JsonValue::as_str).unwrap().starts_with("h1:"));
        let stored_nonce = stored_oauth.get("browser_nonce").and_then(JsonValue::as_str).unwrap();
        let stored_verifier = stored_oauth.get("code_verifier").and_then(JsonValue::as_str).unwrap();
        assert!(stored_nonce.starts_with("pqc2."));
        assert!(stored_verifier.starts_with("pqc2."));
        assert_ne!(stored_nonce, "nonce");
        assert!(!stored_verifier.contains(&oauth.code_verifier));
        assert_eq!(second.take_oauth_state("one-time-state", 2).await.unwrap().unwrap().browser_nonce, "nonce");
        assert!(first.take_oauth_state("one-time-state", 2).await.unwrap().is_none());

        assert!(first.insert_oauth_state("plaintext-state", &oauth, 1, 5).await.unwrap());
        let plaintext_state_key = DashboardStore::oauth_storage_key("plaintext-state");
        first.database.query(
            "UPDATE dashboard_oauth_states SET browser_nonce = 'legacy-cleartext' WHERE state_token = ?1",
            vec![text(plaintext_state_key)],
        ).await.unwrap();
        assert!(second.take_oauth_state("plaintext-state", 2).await.is_err());

        for _ in 0..30 {
            assert!(first.allow_rate_event("write", "session-one", 100, 60, 30).await.unwrap());
        }
        assert!(!second.allow_rate_event("write", "session-one", 101, 60, 30).await.unwrap());
        let _ = first.remove_session("session-one").await;
        drop(first);
        drop(second);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn an_oauth_state_can_only_be_consumed_once_across_dashboard_instances() {
        let (path, directory) = temporary_database();
        let first = DashboardStore::open(&path, None).unwrap();
        let second = DashboardStore::open(&path, None).unwrap();
        let state = OAuthState {
            expires_at: 600,
            browser_nonce: "browser-bound-nonce".to_string(),
            code_verifier: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".to_string(),
        };
        assert!(first.insert_oauth_state("single-use-state", &state, 1, 5).await.unwrap());

        let (left, right) = tokio::join!(
            first.take_oauth_state("single-use-state", 2),
            second.take_oauth_state("single-use-state", 2),
        );
        let consumed = usize::from(left.unwrap().is_some()) + usize::from(right.unwrap().is_some());
        assert_eq!(consumed, 1);

        drop(first);
        drop(second);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn existing_oauth_state_tables_receive_the_pkce_verifier_column() {
        let (path, directory) = temporary_database();
        let legacy = lemegeton_storage::LibSqlStore::open(&path).await.unwrap();
        legacy.execute_batch(
            "CREATE TABLE dashboard_oauth_states (
                state_token TEXT PRIMARY KEY,
                browser_nonce TEXT NOT NULL,
                expires_at INTEGER NOT NULL
            )"
        ).await.unwrap();
        drop(legacy);

        let store = DashboardStore::open(&path, None).unwrap();
        let oauth = OAuthState {
            expires_at: 600,
            browser_nonce: "legacy-browser".to_string(),
            code_verifier: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".to_string(),
        };
        assert!(store.insert_oauth_state("pkce-state", &oauth, 1, 5).await.unwrap());
        let restored = store.take_oauth_state("pkce-state", 2).await.unwrap().unwrap();
        assert_eq!(restored.code_verifier, oauth.code_verifier);

        drop(store);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn only_one_dashboard_instance_can_claim_a_discord_token_refresh() {
        let (path, directory) = temporary_database();
        let first = DashboardStore::open(&path, None).unwrap();
        let second = DashboardStore::open(&path, None).unwrap();
        let mut expired = session();
        expired.access_expires_at = 10;
        assert!(first.insert_session("session-two", &expired, 1, 5).await.unwrap());

        let first_claim = first.claim_session_refresh("session-two", 20, 30).await.unwrap();
        assert!(first_claim.is_some());
        assert!(second.claim_session_refresh("session-two", 21, 30).await.unwrap().is_none());
        let (snapshot, lease, lease_token, generation) = first_claim.unwrap();
        assert_eq!(snapshot.access_token, "access-token");
        assert!(first.save_refreshed_tokens("session-two", lease, &lease_token, generation, "new-access".to_string(), "new-refresh".to_string(), 900, 21).await.unwrap());
        let updated = second.get_session("session-two", 22, 300).await.unwrap().unwrap();
        assert_eq!(updated.access_token, "new-access");
        assert_eq!(updated.refresh_token.as_deref(), Some("new-refresh"));
        assert!(second.claim_session_refresh("session-two", 23, 30).await.unwrap().is_none());
        drop(first);
        drop(second);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn refresh_lease_tokens_prevent_same_second_aba_and_stale_commits() {
        let (path, directory) = temporary_database();
        let first = DashboardStore::open(&path, None).unwrap();
        let second = DashboardStore::open(&path, None).unwrap();
        let mut expired = session();
        expired.access_expires_at = 10;
        assert!(first.insert_session("lease-aba", &expired, 1, 5).await.unwrap());

        let (old_snapshot, old_lease, old_token, old_generation) =
            first.claim_session_refresh("lease-aba", 20, 30).await.unwrap().unwrap();
        assert_eq!(old_snapshot.access_token, "access-token");
        first.release_session_refresh("lease-aba", old_lease, &old_token, old_generation).await.unwrap();

        let (_, new_lease, new_token, new_generation) =
            second.claim_session_refresh("lease-aba", 20, 30).await.unwrap().unwrap();
        assert_eq!(old_lease, new_lease, "the timestamp-only lease would have been reused");
        assert_ne!(old_token, new_token);
        assert!(!first.save_refreshed_tokens(
            "lease-aba", old_lease, &old_token, old_generation,
            "stale-access".to_string(), "stale-refresh".to_string(), 900, 21,
        ).await.unwrap());
        assert!(second.save_refreshed_tokens(
            "lease-aba", new_lease, &new_token, new_generation,
            "new-access".to_string(), "new-refresh".to_string(), 900, 21,
        ).await.unwrap());
        assert!(!first.save_refreshed_tokens(
            "lease-aba", old_lease, &old_token, old_generation,
            "stale-access".to_string(), "stale-refresh".to_string(), 901, 22,
        ).await.unwrap());

        drop(first);
        drop(second);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn refresh_results_cannot_commit_after_their_lease_expires() {
        let (path, directory) = temporary_database();
        let store = DashboardStore::open(&path, None).unwrap();
        let mut expired = session();
        expired.access_expires_at = 10;
        assert!(store.insert_session("refresh-expired-lease", &expired, 1, 5).await.unwrap());
        let (_, lease, lease_token, generation) =
            store.claim_session_refresh("refresh-expired-lease", 20, 30).await.unwrap().unwrap();

        assert!(!store.save_refreshed_tokens(
            "refresh-expired-lease", lease, &lease_token, generation,
            "late-access".to_string(), "late-refresh".to_string(), 900, lease + 1,
        ).await.unwrap());
        let (_, next_lease, next_token, next_generation) =
            store.claim_session_refresh("refresh-expired-lease", lease + 1, 30).await.unwrap().unwrap();
        assert_ne!(lease_token, next_token);
        assert!(next_lease > lease);
        assert_eq!(next_generation, generation);

        drop(store);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn invalid_refresh_credentials_revoke_the_session_and_reject_delayed_results() {
        let (path, directory) = temporary_database();
        let store = DashboardStore::open(&path, None).unwrap();
        let mut expired = session();
        expired.access_expires_at = 10;
        assert!(store.insert_session("refresh-revocation", &expired, 1, 5).await.unwrap());
        let (_, lease, lease_token, generation) =
            store.claim_session_refresh("refresh-revocation", 20, 30).await.unwrap().unwrap();

        store.invalidate_refreshed_tokens("refresh-revocation", lease, &lease_token, generation, 21).await.unwrap();
        assert!(store.get_session("refresh-revocation", 21, 300).await.unwrap().is_none());
        assert!(!store.save_refreshed_tokens(
            "refresh-revocation", lease, &lease_token, generation,
            "stale-access".to_string(), "stale-refresh".to_string(), 900, 22,
        ).await.unwrap());

        drop(store);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn session_idle_expiry_never_exceeds_the_absolute_lifetime() {
        let (path, directory) = temporary_database();
        let store = DashboardStore::open(&path, None).unwrap();
        let issued_at = 100_u64;
        let absolute_expiry = issued_at + 30 * 24 * 60 * 60;
        assert!(store.insert_session("absolute-session", &session(), issued_at, 5).await.unwrap());

        let first = store.get_session("absolute-session", 200, 60 * 24 * 60 * 60).await.unwrap().unwrap();
        assert_eq!(first.expires_at, absolute_expiry);

        let renewed = store.get_session("absolute-session", absolute_expiry - 10, 300).await.unwrap().unwrap();
        assert_eq!(renewed.expires_at, absolute_expiry);
        assert!(store.get_session("absolute-session", absolute_expiry, 300).await.unwrap().is_none());

        drop(store);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn existing_session_tables_receive_the_absolute_expiry_column() {
        let (path, directory) = temporary_database();
        let legacy = lemegeton_storage::LibSqlStore::open(&path).await.unwrap();
        legacy.execute_batch(
            "CREATE TABLE dashboard_sessions (
                session_id TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                access_expires_at INTEGER NOT NULL,
                refresh_lease_until INTEGER
            )"
        ).await.unwrap();
        drop(legacy);

        let store = DashboardStore::open(&path, None).unwrap();
        let columns = store.database.query("PRAGMA table_info(dashboard_sessions)", Vec::new()).await.unwrap();
        assert!(columns.rows.iter().any(|row| {
            row.get("name").and_then(JsonValue::as_str) == Some("absolute_expires_at")
        }));
        assert!(columns.rows.iter().any(|row| {
            row.get("name").and_then(JsonValue::as_str) == Some("refresh_lease_token")
        }));
        assert!(columns.rows.iter().any(|row| {
            row.get("name").and_then(JsonValue::as_str) == Some("token_generation")
        }));

        drop(store);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn session_cap_and_expired_rows_are_enforced_across_instances() {
        let (path, directory) = temporary_database();
        let first = DashboardStore::open(&path, None).unwrap();
        let second = DashboardStore::open(&path, None).unwrap();
        assert!(first.insert_session("expired", &session(), 1, 1).await.unwrap());
        assert!(!second.insert_session("new-session", &session(), 2, 1).await.unwrap());
        assert!(first.insert_session("new-session", &session(), 1_001, 1).await.unwrap());
        assert!(second.get_session("expired", 1_001, 300).await.unwrap().is_none());
        drop(first);
        drop(second);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn cookie_preferences_persist_across_dashboard_instances_and_expire() {
        let (path, directory) = temporary_database();
        let first = DashboardStore::open(&path, None).unwrap();
        let second = DashboardStore::open(&path, None).unwrap();

        assert!(first.get_cookie_consent("browser-choice", 100).await.unwrap().is_none());
        first.save_cookie_consent("browser-choice", true, true, "v1", 100, 100).await.unwrap();

        let saved = second.get_cookie_consent("browser-choice", 150).await.unwrap().unwrap();
        assert!(saved.remember_server);
        assert!(saved.share_performance_metrics);
        assert_eq!(saved.consent_version, "v1");
        assert_eq!(saved.decided_at, 100);
        assert_eq!(saved.expires_at, 200);

        assert!(first.get_cookie_consent("browser-choice", 200).await.unwrap().is_none());
        drop(first);
        drop(second);
        let _ = std::fs::remove_dir_all(directory);
    }


    #[tokio::test]
    async fn web_vitals_are_aggregated_and_expired_after_ninety_days() {
        let (path, directory) = temporary_database();
        let store = DashboardStore::open(&path, None).unwrap();

        store.record_web_vital_buckets(
            1_000,
            "dashboard",
            &[
                ("LCP".to_string(), 12, 1),
                ("LCP".to_string(), 20, 3),
                ("CLS".to_string(), 100, 2),
            ],
        ).await.unwrap();

        let summary = store.web_vitals_summary(1_000).await.unwrap();
        let lcp = summary.iter().find(|item| item.metric_name == "LCP").unwrap();
        let cls = summary.iter().find(|item| item.metric_name == "CLS").unwrap();
        assert_eq!(lcp.sample_count, 4);
        assert_eq!(lcp.p75, 1_000.0);
        assert_eq!(cls.sample_count, 2);
        assert!((cls.p75 - 0.1).abs() < f64::EPSILON);

        store.record_web_vital_buckets(
            1_090,
            "admin",
            &[("TTFB".to_string(), 4, 1)],
        ).await.unwrap();
        let retained = store.web_vitals_summary(1_001).await.unwrap();
        assert!(retained.iter().all(|item| item.metric_name == "TTFB"));
        assert_eq!(retained.len(), 1);
        assert_eq!(retained[0].route_group, "admin");

        drop(store);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[tokio::test]
    async fn legacy_dashboard_database_is_imported_without_deleting_source() {
        use lemegeton_storage::LibSqlStore;
        use libsql::Value;

        let legacy_directory = std::env::temp_dir().join(format!("lemegeton-dashboard-legacy-{}", Uuid::new_v4()));
        let target_directory = std::env::temp_dir().join(format!("lemegeton-dashboard-target-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&legacy_directory).unwrap();
        std::fs::create_dir_all(&target_directory).unwrap();
        let legacy_path = legacy_directory.join("sessions.sqlite");
        let target_path = target_directory.join("bot.db");

        let legacy = LibSqlStore::open(legacy_path.to_str().unwrap()).await.unwrap();
        legacy.execute_batch(
            "CREATE TABLE dashboard_sessions (
                session_id TEXT PRIMARY KEY, payload TEXT NOT NULL, expires_at INTEGER NOT NULL,
                access_expires_at INTEGER NOT NULL, refresh_lease_until INTEGER
            );
            CREATE TABLE dashboard_oauth_states (state_token TEXT PRIMARY KEY, browser_nonce TEXT NOT NULL, expires_at INTEGER NOT NULL);
            CREATE TABLE dashboard_rate_events (scope TEXT NOT NULL, subject TEXT NOT NULL, occurred_at INTEGER NOT NULL);
            CREATE TABLE dashboard_cookie_consents (
                consent_id TEXT PRIMARY KEY, remember_server INTEGER NOT NULL, consent_version TEXT NOT NULL,
                decided_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
            );
            INSERT INTO dashboard_oauth_states VALUES ('state-legacy', 'nonce-legacy', 500);
            INSERT INTO dashboard_rate_events VALUES ('write', 'session-legacy', 100);
            INSERT INTO dashboard_cookie_consents VALUES ('consent-legacy', 1, 'v1', 100, 500);"
        ).await.unwrap();
        let mut legacy_session = session();
        legacy_session.expires_at = 500;
        legacy_session.access_expires_at = 400;
        legacy.query(
            "INSERT INTO dashboard_sessions VALUES (?1, ?2, ?3, ?4, ?5)",
            vec![
                Value::Text("session-legacy".to_string()),
                Value::Text(serde_json::to_string(&legacy_session).unwrap()),
                Value::Integer(500),
                Value::Integer(400),
                Value::Null,
            ],
        ).await.unwrap();
        drop(legacy);

        let store = DashboardStore::open(
            target_path.to_str().unwrap(),
            Some(legacy_path.to_str().unwrap()),
        ).unwrap();

        assert!(store.get_session("session-legacy", 200, 600).await.unwrap().is_some());
        assert!(store.take_oauth_state("state-legacy", 200).await.unwrap().is_some());
        assert!(!store.allow_rate_event("write", "session-legacy", 150, 60, 1).await.unwrap());
        assert!(store.get_cookie_consent("consent-legacy", 200).await.unwrap().unwrap().remember_server);
        assert!(legacy_path.is_file());
        store.health().await.unwrap();

        drop(store);
        std::fs::remove_dir_all(legacy_directory).unwrap();
        std::fs::remove_dir_all(target_directory).unwrap();
    }
