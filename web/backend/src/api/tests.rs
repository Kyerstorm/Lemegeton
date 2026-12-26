use super::*;
use garde::Validate;
use actix_web::{body::to_bytes, web, App, HttpResponse, HttpServer};
use http::{header, HeaderMap, HeaderValue, StatusCode};
use crate::state::AppConfig;
use crate::cap::CapConfig;
use std::collections::HashSet;

fn test_state() -> AppState {
    AppState::new(AppConfig {
        client_id: "client".to_string(),
        client_secret: "secret".to_string(),
        redirect_uri: "https://dashboard.example/oauth/callback".to_string(),
        public_origin: "https://dashboard.example".to_string(),
        bridge_url: "http://127.0.0.1:8091".to_string(),
        atlas_bridge_url: "http://127.0.0.1:8093".to_string(),
        bridge_secret: "bridge-secret-with-at-least-thirty-two-characters".to_string(),
        picker_url: "http://127.0.0.1:8092".to_string(),
        bind_host: "127.0.0.1".to_string(),
        port: 8080,
        secure_cookie: true,
        session_ttl: 3600,
        owner_ids: HashSet::new(),
        session_db_path: crate::store::temporary_database_path(),
        legacy_session_db_path: None,
        trusted_proxy_ips: HashSet::new(),
    })
}


#[actix_web::test]
async fn public_cap_configuration_exposes_only_the_widget_endpoint() {
    let mut state = test_state();
    state.cap = CapConfig::from_values(
        "https://cap.example.com",
        "0123456789",
        "sk-private-test-secret",
    ).unwrap();

    let response = cap_config(State(state)).await;
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = to_bytes(response.into_body()).await.unwrap();
    let body = String::from_utf8(bytes.to_vec()).unwrap();

    assert!(body.contains("https://cap.example.com/0123456789/"));
    assert!(!body.contains("sk-private-test-secret"));
}

#[actix_web::test]
async fn cookie_preferences_are_anonymous_persistent_and_http_only() {
    let state = test_state();
    let before = cookie_consent(State(state.clone()), Headers(HeaderMap::new())).await.unwrap().0;
    assert_eq!(before["saved"], false);
    assert_eq!(before["remember_server"], false);

    let mut headers = HeaderMap::new();
    headers.insert(header::ORIGIN, HeaderValue::from_static("https://dashboard.example"));
    let response = save_cookie_preferences(
        State(state.clone()),
        Headers(headers),
        Json(CookiePreferenceRequest { remember_server: true }),
    ).await.unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let set_cookie = response.headers().get_all(header::SET_COOKIE).iter()
        .filter_map(|value| value.to_str().ok())
        .find(|value| value.starts_with("__Host-lemegeton_cookie_consent=")).unwrap();
    assert!(set_cookie.starts_with("__Host-lemegeton_cookie_consent="));
    assert!(set_cookie.contains("Path=/"));
    assert!(set_cookie.contains("HttpOnly"));
    assert!(set_cookie.contains("SameSite=Lax"));
    assert!(set_cookie.contains("Secure"));
    assert!(set_cookie.contains("Max-Age=15552000"));

    let cookie_pair = set_cookie.split(';').next().unwrap();
    let mut saved_headers = HeaderMap::new();
    saved_headers.insert(header::COOKIE, HeaderValue::from_str(cookie_pair).unwrap());
    let after = cookie_consent(State(state), Headers(saved_headers)).await.unwrap().0;
    assert_eq!(after["saved"], true);
    assert_eq!(after["remember_server"], true);
    assert_eq!(after["consent_version"], COOKIE_CONSENT_VERSION);
}

#[actix_web::test]
async fn secure_cookie_preferences_reject_the_unprefixed_legacy_cookie() {
    let state = test_state();
    let consent_id = "a".repeat(64);
    state.store.save_cookie_consent(
        &consent_id, true, COOKIE_CONSENT_VERSION, now_secs(), COOKIE_CONSENT_TTL,
    ).await.unwrap();

    let mut headers = HeaderMap::new();
    headers.insert(header::COOKIE, HeaderValue::from_str(
        &format!("lemegeton_cookie_consent={consent_id}"),
    ).unwrap());
    let result = cookie_consent(State(state), Headers(headers)).await.unwrap().0;
    assert_eq!(result["saved"], false);
}

#[actix_web::test]
async fn localhost_cookie_preferences_keep_the_unprefixed_cookie_name() {
    let mut config = test_state().config.as_ref().clone();
    config.secure_cookie = false;
    let state = AppState::new(config);
    let consent_id = "b".repeat(64);
    state.store.save_cookie_consent(
        &consent_id, true, COOKIE_CONSENT_VERSION, now_secs(), COOKIE_CONSENT_TTL,
    ).await.unwrap();

    let mut headers = HeaderMap::new();
    headers.insert(header::COOKIE, HeaderValue::from_str(
        &format!("lemegeton_cookie_consent={consent_id}"),
    ).unwrap());
    let result = cookie_consent(State(state), Headers(headers)).await.unwrap().0;
    assert_eq!(result["saved"], true);
    assert_eq!(result["remember_server"], true);
}

#[actix_web::test]
async fn cookie_preference_changes_reject_cross_origin_requests() {
    let mut headers = HeaderMap::new();
    headers.insert(header::ORIGIN, HeaderValue::from_static("https://attacker.example"));
    let error = match save_cookie_preferences(
        State(test_state()),
        headers,
        Json(CookiePreferenceRequest { remember_server: true }),
    ).await {
        Err(error) => error,
        Ok(_) => panic!("cross-origin cookie preferences must be rejected"),
    };
    assert_eq!(error.status, StatusCode::FORBIDDEN);
}

#[actix_web::test]
async fn public_status_is_read_only_and_exposes_only_safe_health_fields() {
    let server = HttpServer::new(|| {
        App::new().route("/health", web::get().to(|| async {
            HttpResponse::Ok().json(json!({
                "status": "online",
                "ready": true,
                "latency_ms": 42,
                "database": { "status": "online", "latency_ms": 3 },
                "guild_count": 123,
                "command_count": 88,
                "commands": ["private-command"],
                "uptime_seconds": 600,
                "node_version": "v22",
                "bridge_secret": "must-not-leak"
            }))
        }))
    })
    .bind(("127.0.0.1", 0))
    .unwrap();
    let address = server.addrs()[0];
    let handle = server.handle();
    actix_web::rt::spawn(server.run());

    let mut config = test_state().config.as_ref().clone();
    config.bridge_url = format!("http://{address}");
    let response = public_status(State(AppState::new(config))).await;
    assert_eq!(response.headers().get(header::CACHE_CONTROL).unwrap(), "no-store");
    let body = to_bytes(response.into_body()).await.unwrap();
    let payload: Value = serde_json::from_slice(&body).unwrap();

    assert_eq!(payload["status"], "operational");
    assert_eq!(payload["components"][0]["id"], "dashboard");
    assert_eq!(payload["components"][1]["status"], "operational");
    assert_eq!(payload["components"][2]["latency_ms"], 42);
    assert_eq!(payload["components"][3]["status"], "operational");
    assert!(payload.get("guild_count").is_none());
    assert!(payload.get("commands").is_none());
    assert!(payload.get("uptime_seconds").is_none());
    assert!(!payload.to_string().contains("must-not-leak"));
    assert!(!payload.to_string().contains("private-command"));

    handle.stop(true).await;
}

#[test]
fn dashboard_issue_request_validation_enforces_path_component_and_message_limits() {
    let valid = DashboardIssueRequest {
        component: "overview.status".to_string(),
        path: "/servers/12345678901234567/overview".to_string(),
        message: "Dashboard request failed".to_string(),
        stack: Some("Error: failed".to_string()),
    };
    assert!(valid.validate().is_ok());

    let invalid_path = DashboardIssueRequest {
        path: "/servers/12345678901234567/overview?token=secret".to_string(),
        ..valid
    };
    assert!(invalid_path.validate().is_err());

    let blank_message = DashboardIssueRequest {
        component: "overview".to_string(),
        path: "/servers/12345678901234567/overview".to_string(),
        message: "   ".to_string(),
        stack: None,
    };
    assert!(blank_message.validate().is_err());

    let oversized_multibyte_stack = DashboardIssueRequest {
        component: "overview".to_string(),
        path: "/servers/12345678901234567/overview".to_string(),
        message: "valid".to_string(),
        stack: Some("é".repeat(6_001)),
    };
    assert!(oversized_multibyte_stack.validate().is_err());
}
