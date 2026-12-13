use super::{verify_token, CapConfig};
use axum::{
    extract::State,
    http::StatusCode,
    routing::post,
    Json, Router,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, atomic::{AtomicUsize, Ordering}},
    time::Duration,
};

async fn siteverify(
    State(calls): State<Arc<AtomicUsize>>,
    Json(body): Json<HashMap<String, String>>,
) -> (StatusCode, Json<Value>) {
    calls.fetch_add(1, Ordering::SeqCst);
    let valid = body.get("secret").map(String::as_str) == Some("sk-test-secret")
        && body.get("response").map(String::as_str) == Some("cap:valid:token");
    let status = if valid { StatusCode::OK } else { StatusCode::NOT_FOUND };
    (status, Json(json!({ "success": valid })))
}

async fn mock_cap_server() -> (String, Arc<AtomicUsize>, tokio::task::JoinHandle<()>) {
    let calls = Arc::new(AtomicUsize::new(0));
    let app = Router::new()
        .route("/0123456789/siteverify", post(siteverify))
        .with_state(calls.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address: SocketAddr = listener.local_addr().unwrap();
    let task = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (format!("http://{address}"), calls, task)
}

#[tokio::test]
async fn cap_tokens_are_verified_with_the_server_secret_and_rejected_when_capd_says_no() {
    let (url, calls, server) = mock_cap_server().await;
    let config = CapConfig::from_values(url, "0123456789", "sk-test-secret").unwrap();
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();

    assert!(verify_token(&client, &config, "cap:valid:token").await.unwrap());
    assert!(!verify_token(&client, &config, "cap:forged:token").await.unwrap());
    assert_eq!(calls.load(Ordering::SeqCst), 2);

    server.abort();
}

#[tokio::test]
async fn unavailable_capd_fails_closed() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    drop(listener);

    let config = CapConfig::from_values(
        format!("http://{address}"),
        "0123456789",
        "sk-test-secret",
    ).unwrap();
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(100))
        .timeout(Duration::from_millis(300))
        .build()
        .unwrap();

    let error = verify_token(&client, &config, "cap:valid:token").await.unwrap_err();
    assert_eq!(error.status, StatusCode::SERVICE_UNAVAILABLE);
}

#[test]
fn cap_configuration_requires_all_credentials_and_a_public_https_origin() {
    assert!(!CapConfig::default().is_enabled());
    assert!(CapConfig::from_values("https://cap.example.com", "", "").is_err());
    assert!(CapConfig::from_values("http://cap.example.com", "0123456789", "sk-test-secret").is_err());
    assert!(CapConfig::from_values("https://cap.example.com/path", "0123456789", "sk-test-secret").is_err());
    assert!(CapConfig::from_values("https://cap.example.com", "not-a-site-key", "sk-test-secret").is_err());
    assert!(CapConfig::from_values("https://cap.example.com", "0123456789", "not-a-secret").is_err());
}
