use std::{env, net::IpAddr};

use reqwest::Url;

#[derive(Clone, Default)]
pub(crate) struct CapConfig {
    origin: Option<String>,
    site_key: Option<String>,
    secret: Option<String>,
}

impl CapConfig {
    pub(crate) fn from_env() -> Result<Self, String> {
        Self::from_values(
            env::var("CAP_URL").unwrap_or_default(),
            env::var("CAP_SITE_KEY").unwrap_or_default(),
            env::var("CAP_SECRET").unwrap_or_default(),
        )
    }

    pub(crate) fn from_values(
        cap_url: impl AsRef<str>,
        site_key: impl AsRef<str>,
        secret: impl AsRef<str>,
    ) -> Result<Self, String> {
        let cap_url = cap_url.as_ref().trim().trim_end_matches('/').to_string();
        let site_key = site_key.as_ref().trim().to_string();
        let secret = secret.as_ref().trim().to_string();

        let configured = [&cap_url, &site_key, &secret]
            .iter()
            .filter(|value| !value.is_empty())
            .count();

        if configured == 0 {
            return Ok(Self::default());
        }
        if configured != 3 {
            return Err("CAP_URL, CAP_SITE_KEY, and CAP_SECRET must be configured together.".to_string());
        }

        let url = Url::parse(&cap_url)
            .map_err(|_| "CAP_URL must be a valid Cap instance URL.".to_string())?;
        if !url.username().is_empty()
            || url.password().is_some()
            || url.path() != "/"
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err("CAP_URL must contain only the Cap instance scheme, host, and optional port.".to_string());
        }

        let host = url.host_str().unwrap_or_default();
        let loopback = host == "localhost"
            || host.parse::<IpAddr>().is_ok_and(|address| address.is_loopback());
        if url.scheme() != "https" && !(url.scheme() == "http" && loopback) {
            return Err("CAP_URL must use HTTPS outside localhost.".to_string());
        }

        if site_key.len() != 10 || !site_key.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err("CAP_SITE_KEY must be the 10-character hexadecimal site key issued by capd.".to_string());
        }
        if !secret.starts_with("sk-") || secret.len() <= 3 {
            return Err("CAP_SECRET must be the secret key issued by capd, beginning with sk-.".to_string());
        }

        Ok(Self {
            origin: Some(url.origin().ascii_serialization()),
            site_key: Some(site_key),
            secret: Some(secret),
        })
    }

    pub(crate) fn is_enabled(&self) -> bool {
        self.origin.is_some() && self.site_key.is_some() && self.secret.is_some()
    }

    pub(crate) fn origin(&self) -> Option<&str> {
        self.origin.as_deref()
    }

    pub(crate) fn widget_endpoint(&self) -> Option<String> {
        Some(format!("{}/{}/", self.origin.as_deref()?, self.site_key.as_deref()?))
    }

    pub(crate) fn siteverify_endpoint(&self) -> Option<String> {
        Some(format!("{}/{}/siteverify", self.origin.as_deref()?, self.site_key.as_deref()?))
    }

    pub(crate) fn secret(&self) -> Option<&str> {
        self.secret.as_deref()
    }
}
