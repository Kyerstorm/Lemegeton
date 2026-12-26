use super::{verify_token, CapConfig};
use crate::http_client::HttpClient;
use actix_web::{web, App, HttpServer};
use http::StatusCode;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
};

async fn siteverify(
    calls: web::Data<Arc<AtomicUsize>>,
    web::Json(body): web::Json<HashMap<String, String>>,
) -> (StatusCode, web::Json<Value>) {
    calls.fetch_add(1, Ordering::SeqCst);
    let valid = body.get("secret").map(String::as_str) == Some("sk-test-secret")
        && body.get("response").map(String::as_str) == Some("cap:valid:token");
    let status = if valid { StatusCode::OK } else { StatusCode::NOT_FOUND };
    (status, web::Json(json!({ "success": valid })))
}

async fn mock_cap_server() -> (String, Arc<AtomicUsize>, actix_web::dev::ServerHandle) {
    let calls = Arc::new(AtomicUsize::new(0));
    let calls_data = calls.clone();
    let server = HttpServer::new(move || {
        App::new()
            .app_data(web::Data::new(calls_data.clone()))
            .route("/0123456789/siteverify", web::post().to(siteverify))
    })
    .bind(("127.0.0.1", 0))
    .unwrap();
    let address = server.addrs()[0];
    let handle = server.handle();
    actix_web::rt::spawn(server.run());
    (format!("http://{address}"), calls, handle)
}

#[actix_web::test]
async fn cap_tokens_are_verified_with_the_server_secret_and_rejected_when_capd_says_no() {
    let (url, calls, server) = mock_cap_server().await;
    let config = CapConfig::from_values(url, "0123456789", "sk-test-secret").unwrap();
    let client = HttpClient::new().unwrap();

    assert!(verify_token(&client, &config, "cap:valid:token").await.unwrap());
    assert!(!verify_token(&client, &config, "cap:forged:token").await.unwrap());
    assert_eq!(calls.load(Ordering::SeqCst), 2);

    server.stop(true).await;
}

#[actix_web::test]
async fn unavailable_capd_fails_closed() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    drop(listener);

    let config = CapConfig::from_values(
        format!("http://{address}"),
        "0123456789",
        "sk-test-secret",
    ).unwrap();
    let client = HttpClient::new().unwrap();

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
