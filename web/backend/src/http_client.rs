use bytes::{Bytes, BytesMut};
use http::{
    header::{self, ACCEPT, CONTENT_TYPE, USER_AGENT},
    HeaderMap, HeaderValue, Request, Response,
};
use http_body::{Body, Frame};
use http_body_util::{BodyExt, Full};
use hyper_rustls::{HttpsConnector, HttpsConnectorBuilder};
use hyper_util::{
    client::legacy::{connect::HttpConnector, Client},
    rt::TokioExecutor,
};
use serde::Serialize;
use std::{fmt::Display, net::IpAddr, time::Duration};
use tokio_util::sync::CancellationToken;
use url::Url;

type Connector = HttpsConnector<HttpConnector>;
type HyperClient = Client<Connector, Full<Bytes>>;

const USER_AGENT_VALUE: &str = "Lemegeton-Dashboard/3.0";

#[derive(Clone)]
pub struct HttpClient {
    inner: HyperClient,
    shutdown: CancellationToken,
}

impl HttpClient {
    pub fn new() -> Result<Self, String> {
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();

        let mut http = HttpConnector::new();
        http.enforce_http(false);
        http.set_connect_timeout(Some(Duration::from_secs(4)));

        let connector = HttpsConnectorBuilder::new()
            .with_native_roots()
            .map_err(|error| format!("Could not load system trust roots: {error}"))?
            .https_or_http()
            .enable_http1()
            .enable_http2()
            .wrap_connector(http);

        let mut builder = Client::builder(TokioExecutor::new());
        builder.pool_max_idle_per_host(16);
        builder.pool_idle_timeout(Duration::from_secs(90));

        Ok(Self {
            inner: builder.build(connector),
            shutdown: CancellationToken::new(),
        })
    }

    pub fn close(&self) {
        self.shutdown.cancel();
    }

    pub fn empty_request(&self, method: http::Method, target: &str) -> Result<Request<Bytes>, String> {
        self.request_with_body(method, target, HeaderMap::new(), Bytes::new())
    }

    pub fn request_with_body(
        &self,
        method: http::Method,
        target: &str,
        mut headers: HeaderMap,
        body: Bytes,
    ) -> Result<Request<Bytes>, String> {
        let url = checked_url(target)?;
        headers.insert(USER_AGENT, HeaderValue::from_static(USER_AGENT_VALUE));
        if !headers.contains_key(ACCEPT) {
            headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        }
        Request::builder()
            .method(method)
            .uri(url.as_str())
            .body(body)
            .map(|mut request| {
                *request.headers_mut() = headers;
                request
            })
            .map_err(|error| format!("Could not build HTTP request: {error}"))
    }

    pub fn json_request<T: Serialize>(
        &self,
        method: http::Method,
        target: &str,
        value: &T,
    ) -> Result<Request<Bytes>, String> {
        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        let body = serde_json::to_vec(value)
            .map(Bytes::from)
            .map_err(|error| format!("Could not encode JSON request: {error}"))?;
        self.request_with_body(method, target, headers, body)
    }

    pub fn form_request(
        &self,
        target: &str,
        fields: &[(&str, &str)],
    ) -> Result<Request<Bytes>, String> {
        let body = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(fields.iter().copied())
            .finish();
        let mut headers = HeaderMap::new();
        headers.insert(
            CONTENT_TYPE,
            HeaderValue::from_static("application/x-www-form-urlencoded"),
        );
        self.request_with_body(http::Method::POST, target, headers, Bytes::from(body))
    }

    #[tracing::instrument(skip_all, fields(http_client = "hyper-rustls"))]
    pub async fn send(
        &self,
        request: Request<Bytes>,
        maximum_response_bytes: usize,
        timeout: Duration,
    ) -> Result<Response<Bytes>, String> {
        checked_url(&request.uri().to_string())?;
        let request = request.map(Full::new);

        let send_and_collect = async {
            let response = self.inner.request(request).await
                .map_err(|error| format!("HTTP request failed: {error}"))?;
            let (parts, incoming) = response.into_parts();
            let declared_length = parts.headers.get(header::CONTENT_LENGTH)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<usize>().ok());
            if declared_length.is_some_and(|length| length > maximum_response_bytes) {
                return Err("HTTP response exceeded its configured size limit".to_string());
            }

            let body = collect_bounded_body(incoming, maximum_response_bytes).await?;
            Ok(Response::from_parts(parts, body))
        };

        tokio::select! {
            _ = self.shutdown.cancelled() => Err("HTTP client is shutting down".to_string()),
            result = tokio::time::timeout(timeout, send_and_collect) => {
                result.map_err(|_| "HTTP request timed out".to_string())?
            }
        }
    }
}


async fn collect_bounded_body<B>(mut body: B, maximum_bytes: usize) -> Result<Bytes, String>
where
    B: Body<Data = Bytes> + Unpin,
    B::Error: Display,
{
    let mut collected = BytesMut::with_capacity(maximum_bytes.min(8 * 1024));
    while let Some(frame) = body.frame().await {
        let frame: Frame<Bytes> = frame.map_err(|error| format!("Could not read HTTP response: {error}"))?;
        if let Ok(data) = frame.into_data() {
            if collected.len().saturating_add(data.len()) > maximum_bytes {
                return Err("HTTP response exceeded its configured size limit".to_string());
            }
            collected.extend_from_slice(&data);
        }
    }
    Ok(collected.freeze())
}

fn checked_url(target: &str) -> Result<Url, String> {
    let url = Url::parse(target).map_err(|error| format!("Invalid HTTP target: {error}"))?;
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
        return Err("HTTP targets must not contain credentials or fragments".to_string());
    }

    let host = url.host_str().unwrap_or_default();
    let host = host.strip_prefix('[').and_then(|value| value.strip_suffix(']')).unwrap_or(host);
    let loopback = host.eq_ignore_ascii_case("localhost")
        || host.parse::<IpAddr>().is_ok_and(|address| address.is_loopback());

    match url.scheme() {
        "https" => Ok(url),
        "http" if loopback => Ok(url),
        _ => Err("Only HTTPS targets and trusted loopback HTTP services are allowed".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::checked_url;

    #[test]
    fn only_https_and_loopback_http_targets_are_accepted() {
        assert!(checked_url("https://discord.com/api/v10/users/@me").is_ok());
        assert!(checked_url("http://127.0.0.1:8091/health").is_ok());
        assert!(checked_url("http://[::1]:8091/health").is_ok());
        assert!(checked_url("http://localhost:8091/health").is_ok());
        assert!(checked_url("http://example.com/").is_err());
        assert!(checked_url("https://user:pass@example.com/").is_err());
        assert!(checked_url("ftp://example.com/").is_err());
        assert!(checked_url("https://discord.com/path#fragment").is_err());
    }
}


#[cfg(test)]
mod body_tests {
    use super::collect_bounded_body;
    use bytes::Bytes;
    use http_body_util::Full;

    #[tokio::test]
    async fn bounded_body_collection_enforces_the_actual_streamed_size() {
        let accepted = collect_bounded_body(Full::new(Bytes::from_static(b"1234")), 4)
            .await
            .expect("body within the configured limit should be collected");
        assert_eq!(accepted.as_ref(), b"1234");

        let rejected = collect_bounded_body(Full::new(Bytes::from_static(b"12345")), 4).await;
        assert!(rejected.is_err(), "body larger than the limit must be rejected");
    }
}
