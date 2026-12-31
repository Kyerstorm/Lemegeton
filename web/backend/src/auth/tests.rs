use super::*;
use actix_web::{web, App, HttpResponse, HttpServer};
use http::{header, HeaderMap, HeaderValue, StatusCode};
    use crate::cap::CapConfig;
    use std::collections::{HashMap, HashSet};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Once;

    static AUDIT_TEST_ENV: Once = Once::new();

    fn configure_test_audit_integrity_key() {
        AUDIT_TEST_ENV.call_once(|| {
            std::env::set_var("DASHBOARD_AUDIT_INTEGRITY_KEYS", format!("tests:{}", "07".repeat(32)));
            std::env::set_var("DASHBOARD_AUDIT_INTEGRITY_ACTIVE_KEY_ID", "tests");
        });
    }

    static POLICY_ACCEPTANCE_WRITES: AtomicUsize = AtomicUsize::new(0);
    static PKCE_VERIFIER_RECEIVED: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

    #[test]
    fn dashboard_section_routes_are_allowlisted() {
        for section in ["overview", "commands", "archive", "settings", "atlas", "registry", "audit", "diagnostics", "logs", "integrations", "database"] {
            assert!(valid_dashboard_section(section), "{section}");
        }
        for section in ["login", "admin", "other", "../overview", ""] {
            assert!(!valid_dashboard_section(section), "{section}");
        }
    }
    #[test]
    fn dashboard_oauth_return_paths_allow_only_internal_dashboard_destinations() {
        for path in [
            "/dashboard",
            "/admin",
            "/dashboard/111111111111111111/222222222222222222",
            "/dashboard/111111111111111111/222222222222222222/commands",
            "/dashboard/111111111111111111/222222222222222222/atlas?atlas_title=Death%20Note&atlas_category=ANIME",
            "/111111111111111111/222222222222222222/commands",
        ] {
            assert!(valid_dashboard_return_path(path), "{path}");
        }
        for path in [
            "//example.com/dashboard",
            "https://example.com/dashboard",
            "/login",
            "/admin?return_to=https://evil.example",
            "/invite",
            "/dashboard/111111111111111111/222222222222222222/unknown",
            "/dashboard/users/222222222222222222/commands",
            "/dashboard/111111111111111111/222222222222222222/commands?redirect=https://evil.example",
            "/dashboard/111111111111111111/222222222222222222/commands%2f..",
            "/dashboard/111111111111111111/222222222222222222/commands\\evil",
            "/dashboard//111111111111111111/222222222222222222/commands",
            "/dashboard//",
        ] {
            assert!(!valid_dashboard_return_path(path), "{path}");
        }
    }

    #[test]
    fn discord_token_validation_requires_complete_bearer_credentials_and_requested_scopes() {
        let valid = DiscordTokenResponse {
            access_token: Some("access-token".to_string()),
            refresh_token: Some("refresh-token".to_string()),
            token_type: Some("Bearer".to_string()),
            expires_in: Some(3600),
            scope: Some("identify guilds".to_string()),
        };
        assert!(valid_discord_token_response(&valid));

        let mut missing_refresh = valid.clone();
        missing_refresh.refresh_token = None;
        assert!(!valid_discord_token_response(&missing_refresh));
        let mut wrong_type = valid.clone();
        wrong_type.token_type = Some("Basic".to_string());
        assert!(!valid_discord_token_response(&wrong_type));
        let mut missing_scope = valid.clone();
        missing_scope.scope = Some("identify".to_string());
        assert!(!valid_discord_token_response(&missing_scope));
        let mut empty_expiry = valid;
        empty_expiry.expires_in = None;
        assert!(!valid_discord_token_response(&empty_expiry));
    }

    #[test]
    fn pkce_s256_matches_the_rfc_7636_test_vector() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(
            pkce_code_challenge(verifier),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    async fn mock_discord_token(
        Form(form): Form<HashMap<String, String>>,
    ) -> Json<Value> {
        *PKCE_VERIFIER_RECEIVED.lock().unwrap() = form.get("code_verifier").cloned();
        Json(json!({"access_token":"mock-access-token","refresh_token":"mock-refresh-token","token_type":"Bearer","expires_in":3600,"scope":"identify guilds"}))
    }

    async fn mock_cap_verify(Json(form): Json<HashMap<String, String>>) -> HttpResponse {
        let valid = form.get("secret").map(String::as_str) == Some("sk-test-secret")
            && form.get("response").map(String::as_str) == Some("cap:valid:token");
        let status = if valid { StatusCode::OK } else { StatusCode::NOT_FOUND };
        HttpResponse::build(status).json(json!({ "success": valid }))
    }

    async fn mock_discord_user() -> Json<Value> {
        Json(json!({"id":"555555555555555555","username":"acceptance-user","global_name":"Acceptance User","avatar":null}))
    }

    async fn mock_discord_user_guilds() -> Json<Value> {
        Json(json!([
            {"id":"111111111111111111","name":"Manage Server","permissions":"32"},
            {"id":"222222222222222222","name":"Administrator","permissions":"8"},
            {"id":"333333333333333333","name":"No permission","permissions":"0"},
            {"id":"444444444444444444","name":"Bot not installed","permissions":"32"}
        ]))
    }

    async fn mock_bot_guilds() -> Json<Value> {
        Json(json!([
            {"id":"111111111111111111","name":"Manage Server"},
            {"id":"222222222222222222","name":"Administrator"},
            {"id":"333333333333333333","name":"No permission"}
        ]))
    }

    async fn mock_bot_moderator() -> Json<Value> {
        Json(json!({"moderator": false}))
    }

    async fn mock_invited_guilds() -> Json<Value> {
        Json(json!({"guild_ids": []}))
    }

    async fn mock_policy_consent() -> Json<Value> {
        Json(json!({"accepted": false}))
    }

    async fn mock_accept_policy_consent() -> Json<Value> {
        POLICY_ACCEPTANCE_WRITES.fetch_add(1, Ordering::SeqCst);
        Json(json!({"accepted": true}))
    }

    async fn mock_discord_server() -> (String, actix_web::dev::ServerHandle) {
        let server = HttpServer::new(|| {
            App::new()
                .route("/oauth2/token", web::post().to(mock_discord_token))
                .route("/0123456789/siteverify", web::post().to(mock_cap_verify))
                .route("/users/@me", web::get().to(mock_discord_user))
                .route("/users/@me/guilds", web::get().to(mock_discord_user_guilds))
                .route("/guilds", web::get().to(mock_bot_guilds))
                .route("/moderators/{user_id}", web::get().to(mock_bot_moderator))
                .route("/invited-guilds/{user_id}", web::get().to(mock_invited_guilds))
                .service(
                    web::resource("/users/{user_id}/consent")
                        .route(web::get().to(mock_policy_consent))
                        .route(web::post().to(mock_accept_policy_consent)),
                )
        })
        .bind(("127.0.0.1", 0))
        .unwrap();
        let address = server.addrs()[0];
        let handle = server.handle();
        actix_web::rt::spawn(server.run());
        (format!("http://{address}"), handle)
    }

    #[actix_web::test]
    async fn oauth_callback_lists_manageable_servers_and_records_policy_acceptance() {
        use http::header;
        configure_test_audit_integrity_key();
        POLICY_ACCEPTANCE_WRITES.store(0, Ordering::SeqCst);
        *PKCE_VERIFIER_RECEIVED.lock().unwrap() = None;
        let (mock_url, server) = mock_discord_server().await;
        let config = crate::state::AppConfig {
            client_id: "555555555555555555".to_string(),
            client_secret: "acceptance-secret".to_string().into(),
            redirect_uri: "http://localhost:8080/oauth/callback".to_string(),
            public_origin: "http://localhost:8080".to_string(),
            bridge_url: mock_url.clone(),
            atlas_bridge_url: mock_url.clone(),
            bridge_secret: "acceptance-bridge-secret-with-32-bytes".to_string().into(),
            picker_url: "http://127.0.0.1:8092".to_string(),
            bind_host: "127.0.0.1".to_string(),
            port: 8080,
            secure_cookie: false,
            session_ttl: 3600,
            owner_ids: HashSet::new(), session_db_path: crate::store::temporary_database_path(), legacy_session_db_path: None, trusted_proxy_ips: HashSet::new(),
        };
        let mut state = AppState::new(config);
        state.cap = CapConfig::from_values(mock_url.clone(), "0123456789", "sk-test-secret").unwrap();
        state.discord_api_base = mock_url;
        let state = state;

        let mut start_headers = HeaderMap::new();
        start_headers.insert(header::ORIGIN, HeaderValue::from_static("http://localhost:8080"));
        let start = oauth_start(
            State(state.clone()),
            start_headers,
            Ok(Form(OAuthStartRequest { cap_token: "cap:valid:token".to_string(), return_to: Some("/dashboard/555555555555555555/111111111111111111/commands".to_string()) })),
        ).await;
        assert_eq!(start.status(), StatusCode::SEE_OTHER);
        let location = start.headers().get(header::LOCATION).unwrap().to_str().unwrap();
        let authorize_url = url::Url::parse(location).unwrap();
        assert_eq!(authorize_url.scheme(), "https");
        assert_eq!(authorize_url.host_str(), Some("discord.com"));
        assert_eq!(authorize_url.path(), "/oauth2/authorize");
        assert_eq!(authorize_url.query_pairs().find(|(key, _)| key == "client_id").unwrap().1, "555555555555555555");
        assert_eq!(authorize_url.query_pairs().find(|(key, _)| key == "redirect_uri").unwrap().1, "http://localhost:8080/oauth/callback");
        assert_eq!(authorize_url.query_pairs().find(|(key, _)| key == "response_type").unwrap().1, "code");
        assert_eq!(authorize_url.query_pairs().find(|(key, _)| key == "scope").unwrap().1, "identify guilds");
        assert_eq!(
            authorize_url.query_pairs().find(|(key, _)| key == "code_challenge_method").unwrap().1,
            "S256"
        );
        let code_challenge = authorize_url.query_pairs()
            .find(|(key, _)| key == "code_challenge").unwrap().1.to_string();
        assert_eq!(code_challenge.len(), 43);
        let oauth_state = authorize_url.query_pairs()
            .find(|(key, _)| key == "state").unwrap().1.to_string();
        assert_eq!(oauth_state.len(), 64);
        assert!(oauth_state.chars().all(|character| character.is_ascii_alphanumeric()));
        let cookies = start.headers().get_all(header::SET_COOKIE).iter()
            .filter_map(|value| value.to_str().ok())
            .map(|value| value.split(';').next().unwrap_or_default().to_string())
            .collect::<Vec<_>>();
        let oauth_cookie = cookies.iter().find(|value| value.starts_with("lemegeton_oauth_state="))
            .expect("OAuth state cookie must be present");
        let return_cookie = cookies.iter().find(|value| value.starts_with("lemegeton_oauth_return="))
            .expect("OAuth return cookie must be present");

        let mut callback_headers = HeaderMap::new();
        callback_headers.insert(header::COOKIE, HeaderValue::from_str(&format!("{oauth_cookie}; {return_cookie}")).unwrap());
        let callback = oauth_callback(State(state.clone()), Headers(callback_headers.clone()), Query(OAuthCallback {
            code: Some("mock-authorization-code".to_string()),
            state: Some(oauth_state.clone()),
            error: None,
        })).await;
        assert_eq!(callback.status(), StatusCode::SEE_OTHER);
        assert_eq!(callback.headers().get(header::LOCATION).unwrap(), "/dashboard/555555555555555555/111111111111111111/commands");
        let received_verifier = PKCE_VERIFIER_RECEIVED.lock().unwrap().clone()
            .expect("Discord token exchange must include the PKCE verifier");
        assert_eq!(pkce_code_challenge(&received_verifier), code_challenge);
        assert!(valid_pkce_verifier(&received_verifier));
        assert_eq!(POLICY_ACCEPTANCE_WRITES.load(Ordering::SeqCst), 1);
        let session_cookie = callback.headers().get(header::SET_COOKIE).unwrap().to_str().unwrap()
            .split(';').next().unwrap();
        let session_id = session_cookie.strip_prefix("lemegeton_session=").unwrap();
        let mut session_headers = HeaderMap::new();
        session_headers.insert(
            header::COOKIE,
            HeaderValue::from_str(&format!("lemegeton_session={session_id}")).unwrap(),
        );
        let (resolved_session_id, session) = session_from_headers(&state, &session_headers).await.unwrap();
        assert_eq!(resolved_session_id, session_id);
        assert_eq!(session.user.id, "555555555555555555");

        let guilds = manageable_guilds(&state, session_id, &session).await.unwrap();
        assert_eq!(guilds.len(), 3);
        assert!(guilds.iter().any(|guild| guild.id == "111111111111111111" && !guild.administrator && guild.bot_installed));
        assert!(guilds.iter().any(|guild| guild.id == "222222222222222222" && guild.administrator && guild.bot_installed));
        assert!(!guilds.iter().any(|guild| guild.id == "333333333333333333"));
        let uninstalled = guilds.iter().find(|guild| guild.id == "444444444444444444").unwrap();
        assert!(!uninstalled.bot_installed);
        assert!(uninstalled.invite_url.as_deref().is_some_and(|url| url.contains("guild_id=444444444444444444")));

        assert!(crate::state::authorized_guild(&state, &session_headers, "111111111111111111").await.is_ok());
        assert!(matches!(
            crate::state::authorized_guild(&state, &session_headers, "333333333333333333").await,
            Err(error) if error.status == StatusCode::FORBIDDEN
        ));
        assert!(matches!(
            crate::state::authorized_guild(&state, &session_headers, "444444444444444444").await,
            Err(error) if error.status == StatusCode::FORBIDDEN && error.message.contains("not installed")
        ));

        let replay = oauth_callback(State(state.clone()), Headers(callback_headers), Query(OAuthCallback {
            code: Some("mock-authorization-code".to_string()),
            state: Some(oauth_state),
            error: None,
        })).await;
        assert_eq!(replay.status(), StatusCode::BAD_REQUEST);
        server.stop(true).await;
    }


    #[actix_web::test]
    async fn configured_owner_receives_developer_level_diagnostics_access() {
        let owner_id = "123456789012345678";
        let mut config = test_state().config.as_ref().clone();
        config.owner_ids.insert(owner_id.to_string());
        let state = AppState::new(config);

        assert!(crate::state::is_owner(&state, owner_id));
        assert!(crate::state::is_bot_moderator(&state, owner_id).await.unwrap());
    }

    fn test_state() -> AppState {
        AppState::new(crate::state::AppConfig {
            client_id: String::new(), client_secret: String::new().into(),
            redirect_uri: "http://localhost:8080/oauth/callback".to_string(),
            public_origin: "http://localhost:8080".to_string(),
            bridge_url: "http://127.0.0.1:8091".to_string(), atlas_bridge_url: "http://127.0.0.1:8093".to_string(), bridge_secret: String::new().into(),
            picker_url: "http://127.0.0.1:8092".to_string(), bind_host: "127.0.0.1".to_string(),
            port: 8080, secure_cookie: false, session_ttl: 3600,
            owner_ids: HashSet::new(), session_db_path: crate::store::temporary_database_path(), legacy_session_db_path: None, trusted_proxy_ips: HashSet::new(),
        })
    }
    #[test]
    fn oauth_terminal_errors_clear_current_and_legacy_state_cookies() {
        let mut state = test_state();
        state.config.secure_cookie = true;
        let response = clear_oauth_state_cookie(
            ApiError::new(StatusCode::BAD_REQUEST, "Invalid callback.").into_response(),
            &state,
        );
        let cookies = response.headers().get_all(header::SET_COOKIE).iter()
            .filter_map(|value| value.to_str().ok())
            .collect::<Vec<_>>();

        assert!(cookies.iter().any(|cookie| {
            cookie.starts_with("__Host-lemegeton_oauth_state=;")
                && cookie.contains("Max-Age=0")
                && cookie.contains("Secure")
        }));
        assert!(cookies.iter().any(|cookie| {
            cookie.starts_with("lemegeton_oauth_state=;")
                && cookie.contains("Path=/oauth/callback")
                && cookie.contains("Max-Age=0")
                && cookie.contains("Secure")
        }));
    }

    #[actix_web::test]
    async fn oauth_start_is_disabled_when_credentials_are_missing() {
        let mut headers = HeaderMap::new();
        headers.insert(http::header::ORIGIN, HeaderValue::from_static("http://localhost:8080"));
        let response = oauth_start(
            State(test_state()),
            Headers(headers),
            Ok(Form(OAuthStartRequest { cap_token: "cap:valid:token".to_string(), return_to: None })),
        ).await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    }


    #[actix_web::test]
    async fn oauth_start_rejects_a_cap_token_that_capd_does_not_accept() {
        use http::header;
        let (mock_url, server) = mock_discord_server().await;
        let mut config = test_state().config.as_ref().clone();
        config.client_id = "555555555555555555".to_string();
        config.client_secret = "oauth-secret".to_string().into();
        let mut state = AppState::new(config);
        state.cap = CapConfig::from_values(mock_url.clone(), "0123456789", "sk-test-secret").unwrap();
        state.discord_api_base = mock_url;

        let mut headers = HeaderMap::new();
        headers.insert(header::ORIGIN, HeaderValue::from_static("http://localhost:8080"));
        let response = oauth_start(
            State(state),
            Headers(headers),
            Ok(Form(OAuthStartRequest { cap_token: "cap:forged:token".to_string(), return_to: None })),
        ).await;

        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        server.stop(true).await;
    }

    #[actix_web::test]
    async fn oauth_start_rejects_cross_origin_requests() {
        let mut headers = HeaderMap::new();
        headers.insert(http::header::ORIGIN, HeaderValue::from_static("https://attacker.example"));
        let response = oauth_start(
            State(test_state()),
            Headers(headers),
            Ok(Form(OAuthStartRequest { cap_token: "cap:valid:token".to_string(), return_to: None })),
        ).await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[actix_web::test]
    async fn secure_oauth_callback_rejects_the_unprefixed_legacy_browser_cookie() {
        let mut config = test_state().config.as_ref().clone();
        config.secure_cookie = true;
        let state = AppState::new(config);
        state.store.insert_oauth_state("state-token", &OAuthState {
            expires_at: now_secs() + 600,
            browser_nonce: "browser-A".to_string(),
            code_verifier: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".to_string(),
        }, now_secs(), 5_000).await.unwrap();

        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, HeaderValue::from_static("lemegeton_oauth_state=browser-A"));
        let response = oauth_callback(State(state.clone()), Headers(headers), Query(OAuthCallback {
            code: Some("authorization-code".to_string()), state: Some("state-token".to_string()), error: None,
        })).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert!(!state.store.has_oauth_state("state-token").await.unwrap());
    }

    #[actix_web::test]
    async fn oauth_callback_rejects_state_from_another_browser_before_network_access() {
        let state = test_state();
        state.store.insert_oauth_state("state-token", &OAuthState {
            expires_at: now_secs() + 600,
            browser_nonce: "browser-A".to_string(),
            code_verifier: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".to_string(),
        }, now_secs(), 5_000).await.unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, HeaderValue::from_static("lemegeton_oauth_state=browser-B"));
        let response = oauth_callback(State(state.clone()), Headers(headers), Query(OAuthCallback {
            code: Some("authorization-code".to_string()), state: Some("state-token".to_string()), error: None,
        })).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert!(!state.store.has_oauth_state("state-token").await.unwrap());
    }

    #[actix_web::test]
    async fn oauth_callback_rejects_missing_browser_cookie_before_network_access() {
        let state = test_state();
        state.store.insert_oauth_state("state-token", &OAuthState {
            expires_at: now_secs() + 600,
            browser_nonce: "browser-A".to_string(),
            code_verifier: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".to_string(),
        }, now_secs(), 5_000).await.unwrap();
        let response = oauth_callback(State(state), Headers(HeaderMap::new()), Query(OAuthCallback {
            code: Some("authorization-code".to_string()), state: Some("state-token".to_string()), error: None,
        })).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[actix_web::test]
    async fn oauth_callback_rejects_missing_state_before_network_access() {
        let response = oauth_callback(State(test_state()), Headers(HeaderMap::new()), Query(OAuthCallback {
            code: Some("authorization-code".to_string()), state: None, error: None,
        })).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

#[test]
fn dashboard_guild_routes_accept_only_discord_snowflake_identifiers() {
    assert!(is_dashboard_snowflake("12345678901234567"));
    assert!(is_dashboard_snowflake("12345678901234567890"));
    assert!(!is_dashboard_snowflake("api"));
    assert!(!is_dashboard_snowflake("users"));
    assert!(!is_dashboard_snowflake("1234567890123456"));
    assert!(!is_dashboard_snowflake("123456789012345678901"));
    assert!(!is_dashboard_snowflake("1234567890123456x"));
}

#[test]
fn every_dashboard_cookie_variant_is_http_only_and_secure_when_configured() {
    for secure_cookie in [false, true] {
        let mut config = test_state().config.as_ref().clone();
        config.secure_cookie = secure_cookie;
        let state = AppState::new(config);
        let consent_id = "a".repeat(64);
        let cookies = [
            crate::state::oauth_state_cookie("oauth-nonce", &state),
            crate::state::expired_oauth_state_cookie(&state),
            crate::state::oauth_return_cookie("dashboard-return", &state),
            crate::state::expired_oauth_return_cookie(&state),
            crate::state::expired_legacy_oauth_state_cookie(&state),
            crate::state::token_response_cookie("session-id", &state),
            crate::state::expired_cookie(&state),
            crate::state::expired_legacy_session_cookie(&state),
            crate::state::cookie_consent_cookie(&consent_id, &state),
            crate::state::expired_legacy_cookie_consent(&state),
        ];

        for cookie in cookies {
            let attributes = cookie.split(';').map(str::trim).collect::<Vec<_>>();
            assert!(
                attributes.iter().any(|attribute| attribute.eq_ignore_ascii_case("httponly")),
                "cookie is missing HttpOnly: {cookie}",
            );
            if secure_cookie {
                assert!(
                    attributes.iter().any(|attribute| attribute.eq_ignore_ascii_case("secure")),
                    "secure deployment cookie is missing Secure: {cookie}",
                );
            }
        }
    }
}
