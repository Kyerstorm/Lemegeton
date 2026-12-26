use std::{
    env,
    net::{Ipv4Addr, SocketAddr},
    process::ExitCode,
    sync::Arc,
};

use firecrawl_local::{
    cloud::{Cloud, CloudMode, Surface},
    guard::NetworkPolicy,
    scrape::{BrowserMode, Engine, EngineConfig},
    serve::{self, ServeConfig},
};
use tokio::net::TcpListener;

#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn required_env(name: &str) -> Result<String, String> {
    env::var(name).map_err(|_| format!("Missing required worker setting: {name}"))
}

fn validate_worker_config(
    host: &str,
    port: &str,
    token: &str,
) -> Result<(SocketAddr, String), String> {
    if host != "127.0.0.1" {
        return Err("Firecrawl Local must bind exclusively to 127.0.0.1.".into());
    }

    let port = port
        .parse::<u16>()
        .ok()
        .filter(|port| *port != 0)
        .ok_or_else(|| "Firecrawl Local received an invalid loopback port.".to_string())?;

    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("The Firecrawl worker token must be 256 bits of hexadecimal data.".into());
    }

    Ok((
        SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
        token.to_string(),
    ))
}

fn browser_mode(value: Option<&str>) -> Result<BrowserMode, String> {
    match value.unwrap_or("auto").trim().to_ascii_lowercase().as_str() {
        "auto" => Ok(BrowserMode::Auto),
        "never" => Ok(BrowserMode::Never),
        "always" => Ok(BrowserMode::Always),
        other => Err(format!(
            "Invalid FIRECRAWL_LOCAL_BROWSER mode '{other}'; expected auto, never or always."
        )),
    }
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};

        if let Ok(mut terminate) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = terminate.recv() => {}
            }
            return;
        }
    }

    let _ = tokio::signal::ctrl_c().await;
}

async fn run() -> Result<(), String> {
    let host = required_env("LEMEGETON_FIRECRAWL_HOST")?;
    let port = required_env("LEMEGETON_FIRECRAWL_PORT")?;
    let token = required_env("LEMEGETON_FIRECRAWL_TOKEN")?;
    let (address, token) = validate_worker_config(&host, &port, &token)?;

    let browser = browser_mode(env::var("FIRECRAWL_LOCAL_BROWSER").ok().as_deref())?;
    let user_agent = env::var("FIRECRAWL_LOCAL_USER_AGENT").ok();
    let engine = Arc::new(
        Engine::new(EngineConfig {
            policy: NetworkPolicy::PublicOnly,
            user_agent,
            browser,
        })
        .map_err(|error| format!("Could not initialise Firecrawl Local: {error}"))?,
    );

    let listener = TcpListener::bind(address)
        .await
        .map_err(|error| format!("Could not bind the Firecrawl loopback API: {error}"))?;

    // Construct an explicitly offline cloud client. Even an inherited API key
    // or a saved CLI login cannot enable Search, Alexandria, or fallback.
    let cloud = Cloud::new(
        firecrawl_local::cloud::DEFAULT_API_URL.to_string(),
        None,
        CloudMode::Off,
    )
    .with_surface(Surface::Serve, None);

    let config = ServeConfig {
        addr: address,
        token: Some(token),
        allowed_hosts: Vec::new(),
        cloud,
        use_client_key: false,
    };

    let memory_task = tokio::spawn(engine.clone().trim_memory_when_idle());
    let result = serve::serve_on(listener, engine.clone(), config, shutdown_signal()).await;

    memory_task.abort();
    engine.shutdown().await;

    result.map_err(|error| format!("Firecrawl Local API stopped unexpectedly: {error}"))
}

#[tokio::main]
async fn main() -> ExitCode {
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worker_only_accepts_ipv4_loopback() {
        let config = validate_worker_config("127.0.0.1", "31000", &"a".repeat(64));
        assert!(config.is_ok());
        assert!(validate_worker_config("0.0.0.0", "31000", &"a".repeat(64)).is_err());
        assert!(validate_worker_config("::1", "31000", &"a".repeat(64)).is_err());
    }

    #[test]
    fn worker_requires_a_full_256_bit_token() {
        assert!(validate_worker_config("127.0.0.1", "31000", &"a".repeat(64)).is_ok());
        assert!(validate_worker_config("127.0.0.1", "31000", &"a".repeat(63)).is_err());
        assert!(validate_worker_config("127.0.0.1", "31000", &"z".repeat(64)).is_err());
    }

    #[test]
    fn worker_rejects_invalid_ports() {
        for port in ["0", "-1", "65536", "invalid"] {
            assert!(validate_worker_config("127.0.0.1", port, &"a".repeat(64)).is_err());
        }
    }

    #[test]
    fn browser_modes_match_firecrawl_local_configuration() {
        assert!(matches!(browser_mode(None), Ok(BrowserMode::Auto)));
        assert!(matches!(browser_mode(Some("never")), Ok(BrowserMode::Never)));
        assert!(matches!(browser_mode(Some("ALWAYS")), Ok(BrowserMode::Always)));
        assert!(browser_mode(Some("unknown")).is_err());
    }

    #[test]
    fn local_cloud_mode_is_unconditionally_disabled() {
        assert_eq!(CloudMode::Off, CloudMode::parse("off").unwrap());
    }
}
