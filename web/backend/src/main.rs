mod api;
#[cfg(bla_shield)]
mod bla_shield;
mod auth;
mod cap;
mod config;
mod errors;
mod redirect;
mod web_types;
mod guilds;
mod http_client;
mod rate_limit;
mod routes;
mod security;
mod state;
mod store;
mod ui;

use actix_web::{body::MessageBody, dev::{ServiceRequest, ServiceResponse}, middleware::{self, Next}, web, App, Error, HttpServer};
use anyhow::Context;
use config::AppConfig;
use state::AppState;
use secrecy::ExposeSecret;
use std::net::IpAddr;
use opentelemetry::{global, propagation::Extractor, trace::TracerProvider as _};
use opentelemetry_otlp::{SpanExporter, WithExportConfig};
use opentelemetry_sdk::{propagation::TraceContextPropagator, trace::SdkTracerProvider};
use tracing::{error, info, Instrument};
use tracing_opentelemetry::OpenTelemetrySpanExt;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};
use tracing_subscriber::EnvFilter;

struct RequestHeaders<'a>(&'a actix_web::http::header::HeaderMap);

impl Extractor for RequestHeaders<'_> {
    fn get(&self, key: &str) -> Option<&str> {
        self.0.get(key).and_then(|value| value.to_str().ok())
    }

    fn keys(&self) -> Vec<&str> {
        self.0.keys().map(|key| key.as_str()).collect()
    }
}

async fn trace_request<B>(
    request: ServiceRequest,
    next: Next<B>,
) -> Result<ServiceResponse<B>, Error>
where
    B: MessageBody + 'static,
{
    let parent = global::get_text_map_propagator(|propagator| {
        propagator.extract(&RequestHeaders(request.headers()))
    });
    let method = request.method().as_str().to_owned();
    let route = request.request().match_pattern().unwrap_or_else(|| "/unmatched".to_string());
    let span = tracing::info_span!("http.server.request", http.request.method = %method, http.route = %route);
    span.set_parent(parent);
    next.call(request).instrument(span).await
}

fn initialize_tracing() -> Option<SdkTracerProvider> {
    global::set_text_map_propagator(TraceContextPropagator::new());
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let endpoint = std::env::var("LEMEGETON_DASHBOARD_OTEL_GRPC_ENDPOINT")
        .ok()
        .filter(|value| !value.trim().is_empty());

    let exporter = endpoint.and_then(|endpoint| {
        match SpanExporter::builder().with_tonic().with_endpoint(endpoint).build() {
            Ok(exporter) => Some(exporter),
            Err(_) => {
                eprintln!("OpenTelemetry exporter initialization failed; continuing without trace export.");
                None
            }
        }
    });
    let provider = match exporter {
        Some(exporter) => SdkTracerProvider::builder().with_batch_exporter(exporter).build(),
        None => SdkTracerProvider::builder().build(),
    };
    let tracer = provider.tracer("lemegeton-dashboard");
    tracing_subscriber::registry()
        .with(filter)
        .with(tracing_subscriber::fmt::layer().with_target(false))
        .with(tracing_opentelemetry::layer().with_tracer(tracer))
        .init();
    global::set_tracer_provider(provider.clone());
    Some(provider)
}

pub(crate) fn touch_bla_shield(seed: u32) {
    let result = {
        #[cfg(bla_shield)]
        {
            bla_shield::enclave_tarpit_0(seed, 0)
        }
        #[cfg(not(bla_shield))]
        {
            seed.rotate_left(11) ^ 0x4c454d45
        }
    };
    std::hint::black_box(result);
}

#[actix_web::main]
async fn main() -> anyhow::Result<()> {
    let _ = dotenvy::dotenv();
    let telemetry_provider = initialize_tracing();

    touch_bla_shield(std::process::id());

    let config = AppConfig::from_env();
    let loopback_bind = config.bind_host == "localhost"
        || config.bind_host.parse::<IpAddr>().map(|address| address.is_loopback()).unwrap_or(false);
    let public_bind_opt_in = std::env::var("DASHBOARD_ALLOW_PUBLIC_BIND")
        .map(|value| matches!(value.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
        .unwrap_or(false);
    if !loopback_bind && !public_bind_opt_in {
        let message = "Refusing to bind the dashboard to a non-loopback interface without DASHBOARD_ALLOW_PUBLIC_BIND=true.";
        error!("{message}");
        return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, message).into());
    }
    if config.oauth_ready() {
        if let Err(message) = config.validate_public_configuration() {
            error!("{message}");
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, message).into());
        }
    }
    if !config.oauth_ready() {
        error!("Discord OAuth is not configured; dashboard sign-in is disabled until credentials are supplied.");
    }
    if config.bridge_secret.expose_secret().len() < 32 {
        error!("DASHBOARD_BRIDGE_SECRET must contain at least 32 UTF-8 bytes; dashboard bot-management APIs will remain disabled.");
    }

    let bind_host = if config.bind_host.contains(':') && !config.bind_host.starts_with('[') {
        format!("[{}]", config.bind_host)
    } else {
        config.bind_host.clone()
    };
    let bind = format!("{}:{}", bind_host, config.port);
    let state = AppState::try_new(config).map_err(anyhow::Error::msg)
        .context("Could not initialize dashboard state.")?;
    let audit = state.store.verify_security_audit_ledger().await.map_err(anyhow::Error::msg)
        .context("Could not verify the dashboard security audit ledger.")?;
    if !audit.valid {
        error!("Security audit ledger verification failed at startup: {:?}", audit.failure);
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "Security audit ledger integrity verification failed.").into());
    }
    info!("Security audit ledger verified: {} events, sequence {}", audit.verified_events, audit.current_sequence);
    if audit.current_sequence > 0 {
        state.store.create_security_audit_checkpoint().await.map_err(std::io::Error::other)?;
    }
    let audit_store = state.store.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(900));
        loop {
            interval.tick().await;
            let retention_cutoff = state::now_secs().saturating_div(86_400).saturating_sub(89);
            if let Err(error) = audit_store.purge_expired_web_vitals(retention_cutoff).await {
                error!("Scheduled anonymous Web Vitals retention cleanup failed: {}", error);
            }
            match audit_store.verify_security_audit_ledger().await {
                Ok(status) if status.valid => {
                    if status.current_sequence > 0 {
                        if let Err(error) = audit_store.create_security_audit_checkpoint().await {
                            error!("Scheduled security audit checkpoint creation failed: {}", error);
                        }
                    }
                }
                Ok(status) => error!("Scheduled security audit verification failed: {:?}", status.failure),
                Err(error) => error!("Scheduled security audit verification is unavailable: {}", error),
            }
        }
    });
    let state = web::Data::new(state);
    let shutdown_client = state.client.clone();
    info!("Rust dashboard listening on {}", bind);
    let server = HttpServer::new(move || {
        App::new()
            .app_data(state.clone())
            .app_data(web::JsonConfig::default().limit(12 * 1024 * 1024))
            .app_data(web::FormConfig::default().limit(16 * 1024))
            .app_data(web::PayloadConfig::new(12 * 1024 * 1024))
            .wrap(middleware::from_fn(security::security_headers))
            .wrap(middleware::from_fn(trace_request))
            .configure(routes::configure)
    })
    .bind(&bind)?
    .shutdown_timeout(10)
    .run()
    .await;
    shutdown_client.close();
    if let Some(provider) = telemetry_provider {
        if let Err(error) = provider.shutdown() {
            error!("OpenTelemetry shutdown failed: {error}");
        }
    }
    server?;
    Ok(())
}
