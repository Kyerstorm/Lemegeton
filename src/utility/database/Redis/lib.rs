use moka::future::Cache;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
#[cfg(feature = "disk-cache")]
use std::path::PathBuf;
use tokio::sync::Mutex;

#[cfg(feature = "disk-cache")]
use redb::{Database, ReadableDatabase, ReadableTable, ReadableTableMetadata, TableDefinition};

#[cfg(feature = "node-addon")]
use napi::{Error as NapiError, Result as NapiResult};
#[cfg(feature = "node-addon")]
use napi_derive::napi;
#[cfg(feature = "node-addon")]
use std::sync::OnceLock;
#[cfg(feature = "node-addon")]
use tokio::sync::RwLock;

const KEY_PREFIX: &str = "lemegeton:cache:v1";
const MAX_TTL_SECONDS: u64 = 365 * 24 * 60 * 60;
const MAX_LOCAL_RATE_LIMIT_KEYS: usize = 10_000;
const MAX_RATE_LIMIT_WINDOW_MS: u64 = 7 * 24 * 60 * 60 * 1_000;
const RATE_LIMIT_SCRIPT: &str = r#"
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return { count, redis.call('PTTL', KEYS[1]) }
"#;

const GCRA_SCRIPT: &str = r#"
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local interval = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])
local tolerance = (burst - 1) * interval
local tat = tonumber(redis.call('GET', KEYS[1])) or now
local allow_at = tat - tolerance
if now < allow_at then
  return { 0, math.ceil(allow_at - now) }
end
local next_tat = math.max(tat, now) + interval
local ttl = math.ceil(next_tat - now + tolerance)
redis.call('SET', KEYS[1], tostring(next_tat), 'PX', ttl)
return { 1, 0 }
"#;

const GCRA_COOLDOWN_SCRIPT: &str = r#"
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local delay = tonumber(ARGV[1])
local tat = tonumber(redis.call('GET', KEYS[1])) or now
local next_tat = math.max(tat, now + delay)
local wait = math.ceil(next_tat - now)
redis.call('SET', KEYS[1], tostring(next_tat), 'PX', math.max(1, wait))
return wait
"#;

#[cfg(feature = "disk-cache")]
const DISK_TABLE: TableDefinition<&str, &str> = TableDefinition::new("cache_entries_v1");

#[derive(Clone, Debug, Deserialize)]
#[serde(default)]
pub struct CacheConfig {
    pub redis_url: Option<String>,
    pub l3_path: Option<String>,
    pub l1_max_bytes: u64,
    pub l3_max_entries: u64,
    pub l3_max_bytes: u64,
    pub max_entry_bytes: usize,
    pub default_ttl_seconds: u64,
    pub redis_connect_timeout_ms: u64,
}

impl Default for CacheConfig {
    fn default() -> Self {
        Self {
            redis_url: None,
            l3_path: None,
            l1_max_bytes: 64 * 1024 * 1024,
            l3_max_entries: 50_000,
            l3_max_bytes: 512 * 1024 * 1024,
            max_entry_bytes: 1024 * 1024,
            default_ttl_seconds: 300,
            redis_connect_timeout_ms: 1_500,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct CacheEntry {
    expires_at_ms: u64,
    payload: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RateLimitDecision {
    pub allowed: bool,
    pub count: u64,
    pub remaining: u64,
    pub reset_after_ms: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct RateLimitReservation {
    pub allowed: bool,
    pub wait_ms: u64,
    pub distributed: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct CacheStatsSnapshot {
    pub l1_hits: u64,
    pub l2_hits: u64,
    pub l3_hits: u64,
    pub misses: u64,
    pub redis_errors: u64,
    pub l3_errors: u64,
    pub evictions: u64,
    pub rate_limit_checks: u64,
    pub local_rate_limit_fallbacks: u64,
}

#[derive(Default)]
struct CacheStats {
    l1_hits: AtomicU64,
    l2_hits: AtomicU64,
    l3_hits: AtomicU64,
    misses: AtomicU64,
    redis_errors: AtomicU64,
    l3_errors: AtomicU64,
    evictions: AtomicU64,
    rate_limit_checks: AtomicU64,
    local_rate_limit_fallbacks: AtomicU64,
}

impl CacheStats {
    fn snapshot(&self) -> CacheStatsSnapshot {
        let read = |value: &AtomicU64| value.load(Ordering::Relaxed);
        CacheStatsSnapshot {
            l1_hits: read(&self.l1_hits),
            l2_hits: read(&self.l2_hits),
            l3_hits: read(&self.l3_hits),
            misses: read(&self.misses),
            redis_errors: read(&self.redis_errors),
            l3_errors: read(&self.l3_errors),
            evictions: read(&self.evictions),
            rate_limit_checks: read(&self.rate_limit_checks),
            local_rate_limit_fallbacks: read(&self.local_rate_limit_fallbacks),
        }
    }
}

struct RedisTier {
    client: redis::Client,
    manager: Mutex<Option<redis::aio::ConnectionManager>>,
    connect_timeout: Duration,
    retry_after_ms: AtomicU64,
}

impl RedisTier {
    async fn connection(&self) -> Result<redis::aio::ConnectionManager, String> {
        let mut manager = self.manager.lock().await;
        if let Some(connection) = manager.as_ref() {
            return Ok(connection.clone());
        }
        if self.retry_after_ms.load(Ordering::Relaxed) > now_millis() {
            return Err("Redis connection is cooling down after a failed attempt.".to_string());
        }

        match tokio::time::timeout(
            self.connect_timeout,
            self.client.get_connection_manager(),
        )
        .await
        {
            Ok(Ok(connection)) => {
                self.retry_after_ms.store(0, Ordering::Relaxed);
                *manager = Some(connection.clone());
                Ok(connection)
            }
            Ok(Err(error)) => {
                self.retry_after_ms.store(now_millis().saturating_add(2_000), Ordering::Relaxed);
                Err(error.to_string())
            }
            Err(_) => {
                self.retry_after_ms.store(now_millis().saturating_add(2_000), Ordering::Relaxed);
                Err("Redis connection timed out.".to_string())
            }
        }
    }

    async fn timed_out(&self) {
        self.retry_after_ms.store(now_millis().saturating_add(2_000), Ordering::Relaxed);
        self.manager.lock().await.take();
    }

    async fn get(&self, key: &str) -> Result<Option<String>, String> {
        use redis::AsyncCommands;
        let mut connection = self.connection().await?;
        match tokio::time::timeout(self.connect_timeout, connection.get(key)).await {
            Ok(result) => result.map_err(|error| error.to_string()),
            Err(_) => {
                self.timed_out().await;
                Err("Redis GET timed out.".to_string())
            }
        }
    }

    async fn set(&self, key: &str, value: &str, ttl_seconds: u64) -> Result<(), String> {
        use redis::AsyncCommands;
        let mut connection = self.connection().await?;
        match tokio::time::timeout(
            self.connect_timeout,
            connection.set_ex::<_, _, ()>(key, value, ttl_seconds),
        ).await {
            Ok(result) => result.map_err(|error| error.to_string()),
            Err(_) => {
                self.timed_out().await;
                Err("Redis SET timed out.".to_string())
            }
        }
    }

    async fn delete(&self, key: &str) -> Result<(), String> {
        use redis::AsyncCommands;
        let mut connection = self.connection().await?;
        match tokio::time::timeout(self.connect_timeout, connection.unlink::<_, usize>(key)).await {
            Ok(Ok(_)) => Ok(()),
            Ok(Err(error)) => Err(error.to_string()),
            Err(_) => {
                self.timed_out().await;
                Err("Redis UNLINK timed out.".to_string())
            }
        }
    }

    async fn invalidate_namespace(&self, namespace: &str) -> Result<(), String> {
        let mut connection = self.connection().await?;
        let pattern = format!("{KEY_PREFIX}:{namespace}:*");
        let mut cursor = 0_u64;

        loop {
            let scan = tokio::time::timeout(
                self.connect_timeout,
                redis::cmd("SCAN")
                    .arg(cursor)
                    .arg("MATCH")
                    .arg(&pattern)
                    .arg("COUNT")
                    .arg(500)
                    .query_async::<(u64, Vec<String>)>(&mut connection),
            ).await;
            let (next, keys) = match scan {
                Ok(Ok(result)) => result,
                Ok(Err(error)) => return Err(error.to_string()),
                Err(_) => {
                    self.timed_out().await;
                    return Err("Redis namespace scan timed out.".to_string());
                }
            };

            if !keys.is_empty() {
                let unlink = tokio::time::timeout(
                    self.connect_timeout,
                    redis::cmd("UNLINK").arg(&keys).query_async::<usize>(&mut connection),
                ).await;
                match unlink {
                    Ok(Ok(_)) => {}
                    Ok(Err(error)) => return Err(error.to_string()),
                    Err(_) => {
                        self.timed_out().await;
                        return Err("Redis namespace invalidation timed out.".to_string());
                    }
                }
            }

            cursor = next;
            if cursor == 0 {
                break;
            }
        }
        Ok(())
    }

    async fn reserve_gcra(&self, key: &str, interval_ms: u64, burst: u64) -> Result<(bool, u64), String> {
        let mut connection = self.connection().await?;
        let script = redis::Script::new(GCRA_SCRIPT);
        let result = tokio::time::timeout(
            self.connect_timeout,
            script.key(key)
                .arg(interval_ms)
                .arg(burst)
                .invoke_async::<(i64, i64)>(&mut connection),
        ).await;
        let result = match result {
            Ok(Ok(result)) => result,
            Ok(Err(error)) => return Err(error.to_string()),
            Err(_) => {
                self.timed_out().await;
                return Err("Redis GCRA reservation timed out.".to_string());
            }
        };
        Ok((result.0 == 1, u64::try_from(result.1.max(0)).unwrap_or(0)))
    }

    async fn cooldown_gcra(&self, key: &str, delay_ms: u64) -> Result<u64, String> {
        let mut connection = self.connection().await?;
        let script = redis::Script::new(GCRA_COOLDOWN_SCRIPT);
        let result = tokio::time::timeout(
            self.connect_timeout,
            script.key(key)
                .arg(delay_ms)
                .invoke_async::<i64>(&mut connection),
        ).await;
        let result = match result {
            Ok(Ok(result)) => result,
            Ok(Err(error)) => return Err(error.to_string()),
            Err(_) => {
                self.timed_out().await;
                return Err("Redis GCRA cooldown timed out.".to_string());
            }
        };
        Ok(u64::try_from(result.max(0)).unwrap_or(0))
    }

    async fn increment_rate(&self, key: &str, window_ms: u64) -> Result<(u64, u64), String> {
        let mut connection = self.connection().await?;
        let script = redis::Script::new(RATE_LIMIT_SCRIPT);
        let result = tokio::time::timeout(
            self.connect_timeout,
            script.key(key).arg(window_ms).invoke_async::<(i64, i64)>(&mut connection),
        ).await;
        let result = match result {
            Ok(Ok(result)) => result,
            Ok(Err(error)) => return Err(error.to_string()),
            Err(_) => {
                self.timed_out().await;
                return Err("Redis rate-limit command timed out.".to_string());
            }
        };
        Ok((
            u64::try_from(result.0).unwrap_or(u64::MAX),
            u64::try_from(result.1.max(0)).unwrap_or(0),
        ))
    }
}

#[derive(Clone)]
struct LocalRateWindow {
    count: u64,
    resets_at: Instant,
}

#[derive(Clone)]
struct LocalGcraWindow {
    theoretical_arrival: Instant,
    expires_at: Instant,
}

pub struct CacheManager {
    config: CacheConfig,
    l1: Cache<String, CacheEntry>,
    redis: Option<RedisTier>,
    stats: Arc<CacheStats>,
    local_rates: Mutex<HashMap<String, LocalRateWindow>>,
    local_gcra_rates: Mutex<HashMap<String, LocalGcraWindow>>,
    #[cfg(feature = "disk-cache")]
    l3: Option<Arc<Database>>,
}

impl CacheManager {
    pub fn new(mut config: CacheConfig) -> Result<Self, String> {
        config.l1_max_bytes = config.l1_max_bytes.max(1);
        config.l3_max_entries = config.l3_max_entries.max(1);
        config.l3_max_bytes = config.l3_max_bytes.max(1);
        config.max_entry_bytes = config.max_entry_bytes.clamp(1, 64 * 1024 * 1024);
        config.default_ttl_seconds = config.default_ttl_seconds.clamp(1, MAX_TTL_SECONDS);
        if config.l3_path.as_deref().is_some_and(|path| path.trim().is_empty()) {
            config.l3_path = None;
        }
        config.redis_connect_timeout_ms = config.redis_connect_timeout_ms.clamp(50, 30_000);

        let stats = Arc::new(CacheStats::default());
        let evictions = Arc::clone(&stats);
        let l1 = Cache::builder()
            .max_capacity(config.l1_max_bytes)
            .weigher(|key: &String, entry: &CacheEntry| {
                u32::try_from(key.len().saturating_add(entry.payload.len()).max(1))
                    .unwrap_or(u32::MAX)
            })
            .eviction_listener(move |_key, _entry, _cause| {
                evictions.evictions.fetch_add(1, Ordering::Relaxed);
            })
            .build();

        let redis = if let Some(raw_url) = config.redis_url.as_deref().filter(|value| !value.trim().is_empty()) {
            let url = with_resp3_protocol(raw_url)?;
            if url.starts_with("rediss://") {
                let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
            }
            Some(RedisTier {
                client: redis::Client::open(url.as_str()).map_err(|error| error.to_string())?,
                manager: Mutex::new(None),
                connect_timeout: Duration::from_millis(config.redis_connect_timeout_ms),
                retry_after_ms: AtomicU64::new(0),
            })
        } else {
            None
        };

        Ok(Self {
            config,
            l1,
            redis,
            stats,
            local_rates: Mutex::new(HashMap::new()),
            local_gcra_rates: Mutex::new(HashMap::new()),
            #[cfg(feature = "disk-cache")]
            l3: None,
        })
    }

    pub async fn open(config: CacheConfig) -> Result<Self, String> {
        let mut manager = Self::new(config.clone())?;

        #[cfg(feature = "disk-cache")]
        if let Some(path) = config.l3_path.as_deref().filter(|value| !value.trim().is_empty()) {
            match tokio::task::spawn_blocking({
                let path = path.to_string();
                move || open_disk_cache(&path)
            })
            .await
            {
                Ok(Ok(database)) => manager.l3 = Some(Arc::new(database)),
                Ok(Err(_)) | Err(_) => {
                    manager.stats.l3_errors.fetch_add(1, Ordering::Relaxed);
                }
            }
        }

        #[cfg(not(feature = "disk-cache"))]
        if config.l3_path.is_some() {
            manager.stats.l3_errors.fetch_add(1, Ordering::Relaxed);
        }

        Ok(manager)
    }

    pub async fn get_raw(&self, namespace: &str, key: &str) -> Result<Option<String>, String> {
        let full_key = cache_key(namespace, key)?;
        let now = now_millis();

        if let Some(entry) = self.l1.get(&full_key).await {
            if entry.expires_at_ms > now {
                self.stats.l1_hits.fetch_add(1, Ordering::Relaxed);
                return Ok(Some(entry.payload));
            }
            self.l1.invalidate(&full_key).await;
        }

        if let Some(redis) = &self.redis {
            match redis.get(&full_key).await {
                Ok(Some(raw)) => {
                    if let Some(entry) = decode_entry(&raw, now) {
                        self.l1.insert(full_key, entry.clone()).await;
                        self.stats.l2_hits.fetch_add(1, Ordering::Relaxed);
                        return Ok(Some(entry.payload));
                    }
                }
                Ok(None) => {}
                Err(_) => {
                    self.stats.redis_errors.fetch_add(1, Ordering::Relaxed);
                }
            }
        }

        #[cfg(feature = "disk-cache")]
        if let Some(database) = &self.l3 {
            match disk_get(Arc::clone(database), full_key.clone()).await {
                Ok(Some(raw)) => {
                    if let Some(entry) = decode_entry(&raw, now) {
                        self.l1.insert(full_key.clone(), entry.clone()).await;
                        if let Some(redis) = &self.redis {
                            let remaining = entry.expires_at_ms.saturating_sub(now).div_ceil(1000).max(1);
                            if redis.set(&full_key, &raw, remaining).await.is_err() {
                                self.stats.redis_errors.fetch_add(1, Ordering::Relaxed);
                            }
                        }
                        self.stats.l3_hits.fetch_add(1, Ordering::Relaxed);
                        return Ok(Some(entry.payload));
                    }
                }
                Ok(None) => {}
                Err(_) => {
                    self.stats.l3_errors.fetch_add(1, Ordering::Relaxed);
                }
            }
        }

        self.stats.misses.fetch_add(1, Ordering::Relaxed);
        Ok(None)
    }

    pub async fn set_raw(
        &self,
        namespace: &str,
        key: &str,
        payload: String,
        ttl_seconds: Option<u64>,
    ) -> Result<bool, String> {
        let full_key = cache_key(namespace, key)?;
        if payload.len() > self.config.max_entry_bytes {
            return Err("The cache value exceeds CACHE_MAX_ENTRY_BYTES.".to_string());
        }

        let ttl = ttl_seconds
            .filter(|value| *value > 0)
            .unwrap_or(self.config.default_ttl_seconds)
            .clamp(1, MAX_TTL_SECONDS);
        let entry = CacheEntry {
            expires_at_ms: now_millis().saturating_add(ttl.saturating_mul(1000)),
            payload,
        };
        let encoded = serde_json::to_string(&entry).map_err(|error| error.to_string())?;

        self.l1.insert(full_key.clone(), entry).await;

        let redis_write = async {
            if let Some(redis) = &self.redis {
                if redis.set(&full_key, &encoded, ttl).await.is_err() {
                    self.stats.redis_errors.fetch_add(1, Ordering::Relaxed);
                }
            }
        };

        #[cfg(feature = "disk-cache")]
        {
            let disk_write = async {
                if let Some(database) = &self.l3 {
                    match disk_put(
                        Arc::clone(database),
                        full_key.clone(),
                        encoded.clone(),
                        self.config.l3_max_entries,
                        self.config.l3_max_bytes,
                    )
                    .await
                    {
                        Ok(evictions) => {
                            self.stats.evictions.fetch_add(evictions, Ordering::Relaxed);
                        }
                        Err(_) => {
                            self.stats.l3_errors.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                }
            };
            tokio::join!(redis_write, disk_write);
        }

        #[cfg(not(feature = "disk-cache"))]
        redis_write.await;

        Ok(true)
    }

    pub async fn delete(&self, namespace: &str, key: &str) -> Result<(), String> {
        let full_key = cache_key(namespace, key)?;
        self.l1.invalidate(&full_key).await;

        if let Some(redis) = &self.redis {
            if redis.delete(&full_key).await.is_err() {
                self.stats.redis_errors.fetch_add(1, Ordering::Relaxed);
            }
        }

        #[cfg(feature = "disk-cache")]
        if let Some(database) = &self.l3 {
            if disk_delete(Arc::clone(database), full_key).await.is_err() {
                self.stats.l3_errors.fetch_add(1, Ordering::Relaxed);
            }
        }
        Ok(())
    }

    pub async fn invalidate_namespace(&self, namespace: &str) -> Result<(), String> {
        validate_namespace(namespace)?;
        let prefix = format!("{KEY_PREFIX}:{namespace}:");
        let matching_keys = self
            .l1
            .iter()
            .filter(|(key, _entry)| key.starts_with(&prefix))
            .map(|(key, _entry)| key.as_ref().clone())
            .collect::<Vec<_>>();
        for key in matching_keys {
            self.l1.invalidate(&key).await;
        }

        if let Some(redis) = &self.redis {
            if redis.invalidate_namespace(namespace).await.is_err() {
                self.stats.redis_errors.fetch_add(1, Ordering::Relaxed);
            }
        }

        #[cfg(feature = "disk-cache")]
        if let Some(database) = &self.l3 {
            if disk_invalidate_namespace(Arc::clone(database), namespace.to_string()).await.is_err() {
                self.stats.l3_errors.fetch_add(1, Ordering::Relaxed);
            }
        }
        Ok(())
    }

    pub async fn get_json<T: DeserializeOwned>(&self, namespace: &str, key: &str) -> Option<T> {
        self.get_raw(namespace, key)
            .await
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str(&raw).ok())
    }

    pub async fn set_json<T: Serialize>(
        &self,
        namespace: &str,
        key: &str,
        value: &T,
        ttl_seconds: Option<u64>,
    ) {
        if let Ok(payload) = serde_json::to_string(value) {
            let _ = self.set_raw(namespace, key, payload, ttl_seconds).await;
        }
    }

    pub async fn allow_rate_limit(
        &self,
        namespace: &str,
        key: &str,
        window_ms: u64,
        limit: u64,
    ) -> Result<RateLimitDecision, String> {
        validate_namespace(namespace)?;
        if key.is_empty() || key.len() > 512 || window_ms == 0 || window_ms > MAX_RATE_LIMIT_WINDOW_MS || limit == 0 {
            return Err("A rate-limit key, a window from 1 ms to 7 days, and a positive limit are required.".to_string());
        }
        self.stats.rate_limit_checks.fetch_add(1, Ordering::Relaxed);
        let full_key = cache_key("rate-limit", &format!("{namespace}:{key}"))?;

        if let Some(redis) = &self.redis {
            match redis.increment_rate(&full_key, window_ms).await {
                Ok((count, reset_after_ms)) => {
                    return Ok(RateLimitDecision {
                        allowed: count <= limit,
                        count,
                        remaining: limit.saturating_sub(count),
                        reset_after_ms,
                    });
                }
                Err(_) => {
                    self.stats.redis_errors.fetch_add(1, Ordering::Relaxed);
                }
            }
        }

        self.stats.local_rate_limit_fallbacks.fetch_add(1, Ordering::Relaxed);
        let now = Instant::now();
        let window = Duration::from_millis(window_ms);
        let mut rates = self.local_rates.lock().await;
        if !rates.contains_key(&full_key) && rates.len() >= MAX_LOCAL_RATE_LIMIT_KEYS {
            rates.retain(|_, value| value.resets_at > now);
            if rates.len() >= MAX_LOCAL_RATE_LIMIT_KEYS {
                return Err("The local rate limiter reached its configured key capacity.".to_string());
            }
        }
        let entry = rates.entry(full_key).or_insert_with(|| LocalRateWindow {
            count: 0,
            resets_at: now + window,
        });
        if entry.resets_at <= now {
            entry.count = 0;
            entry.resets_at = now + window;
        }
        entry.count = entry.count.saturating_add(1);
        let remaining_ms = entry.resets_at.saturating_duration_since(now).as_millis() as u64;
        Ok(RateLimitDecision {
            allowed: entry.count <= limit,
            count: entry.count,
            remaining: limit.saturating_sub(entry.count),
            reset_after_ms: remaining_ms,
        })
    }

    pub async fn reserve_rate_limit(
        &self,
        namespace: &str,
        key: &str,
        interval_ms: u64,
        burst: u64,
        require_distributed: bool,
    ) -> Result<RateLimitReservation, String> {
        validate_namespace(namespace)?;
        if key.is_empty()
            || key.len() > 512
            || interval_ms == 0
            || interval_ms > 3_600_000
            || burst == 0
            || burst > 1_000
        {
            return Err("A rate-limit key, interval from 1 ms to one hour, and burst from 1 to 1000 are required.".to_string());
        }
        self.stats.rate_limit_checks.fetch_add(1, Ordering::Relaxed);
        let full_key = cache_key("rate-limit-gcra", &format!("{namespace}:{key}"))?;

        if let Some(redis) = &self.redis {
            match redis.reserve_gcra(&full_key, interval_ms, burst).await {
                Ok((allowed, wait_ms)) => {
                    return Ok(RateLimitReservation {
                        allowed,
                        wait_ms,
                        distributed: true,
                    });
                }
                Err(error) => {
                    self.stats.redis_errors.fetch_add(1, Ordering::Relaxed);
                    if require_distributed {
                        return Err(format!("Distributed rate-limit coordination is unavailable: {error}"));
                    }
                }
            }
        } else if require_distributed {
            return Err("Distributed rate-limit coordination requires REDIS_URL.".to_string());
        }

        self.stats.local_rate_limit_fallbacks.fetch_add(1, Ordering::Relaxed);
        let now = Instant::now();
        let interval = Duration::from_millis(interval_ms);
        let tolerance = interval.saturating_mul(u32::try_from(burst.saturating_sub(1)).unwrap_or(u32::MAX));
        let expires_at = now + interval + tolerance;
        let mut rates = self.local_gcra_rates.lock().await;

        if rates.get(&full_key).is_some_and(|entry| entry.expires_at <= now) {
            rates.remove(&full_key);
        }
        if !rates.contains_key(&full_key) && rates.len() >= MAX_LOCAL_RATE_LIMIT_KEYS {
            rates.retain(|_, entry| entry.expires_at > now);
            if rates.len() >= MAX_LOCAL_RATE_LIMIT_KEYS {
                return Err("The local GCRA limiter reached its configured key capacity.".to_string());
            }
        }

        let entry = rates.entry(full_key).or_insert_with(|| LocalGcraWindow {
            theoretical_arrival: now,
            expires_at,
        });
        let allow_at = entry.theoretical_arrival.checked_sub(tolerance).unwrap_or(now);
        if now < allow_at {
            return Ok(RateLimitReservation {
                allowed: false,
                wait_ms: allow_at.saturating_duration_since(now).as_millis() as u64,
                distributed: false,
            });
        }

        entry.theoretical_arrival = entry.theoretical_arrival.max(now) + interval;
        entry.expires_at = entry.theoretical_arrival + tolerance;
        Ok(RateLimitReservation {
            allowed: true,
            wait_ms: 0,
            distributed: false,
        })
    }

    pub async fn cooldown_rate_limit(
        &self,
        namespace: &str,
        key: &str,
        delay_ms: u64,
        require_distributed: bool,
    ) -> Result<u64, String> {
        validate_namespace(namespace)?;
        if key.is_empty() || key.len() > 512 || delay_ms == 0 || delay_ms > MAX_RATE_LIMIT_WINDOW_MS {
            return Err("A rate-limit key and a cooldown from 1 ms to 7 days are required.".to_string());
        }
        self.stats.rate_limit_checks.fetch_add(1, Ordering::Relaxed);
        let full_key = cache_key("rate-limit-gcra", &format!("{namespace}:{key}"))?;

        if let Some(redis) = &self.redis {
            match redis.cooldown_gcra(&full_key, delay_ms).await {
                Ok(wait_ms) => return Ok(wait_ms),
                Err(error) => {
                    self.stats.redis_errors.fetch_add(1, Ordering::Relaxed);
                    if require_distributed {
                        return Err(format!("Distributed rate-limit cooldown is unavailable: {error}"));
                    }
                }
            }
        } else if require_distributed {
            return Err("Distributed rate-limit cooldown requires REDIS_URL.".to_string());
        }

        self.stats.local_rate_limit_fallbacks.fetch_add(1, Ordering::Relaxed);
        let now = Instant::now();
        let target = now + Duration::from_millis(delay_ms);
        let mut rates = self.local_gcra_rates.lock().await;

        if rates.get(&full_key).is_some_and(|entry| entry.expires_at <= now) {
            rates.remove(&full_key);
        }
        if !rates.contains_key(&full_key) && rates.len() >= MAX_LOCAL_RATE_LIMIT_KEYS {
            rates.retain(|_, entry| entry.expires_at > now);
            if rates.len() >= MAX_LOCAL_RATE_LIMIT_KEYS {
                return Err("The local GCRA limiter reached its configured key capacity.".to_string());
            }
        }

        let entry = rates.entry(full_key).or_insert_with(|| LocalGcraWindow {
            theoretical_arrival: target,
            expires_at: target,
        });
        entry.theoretical_arrival = entry.theoretical_arrival.max(target);
        entry.expires_at = entry.theoretical_arrival;
        Ok(entry.theoretical_arrival.saturating_duration_since(now).as_millis() as u64)
    }

    pub fn stats(&self) -> CacheStatsSnapshot {
        self.stats.snapshot()
    }

    pub async fn shutdown(&self) {
        self.l1.invalidate_all();
        if let Some(redis) = &self.redis {
            redis.manager.lock().await.take();
        }
    }
}

fn with_resp3_protocol(raw: &str) -> Result<String, String> {
    let value = raw.trim();
    if !(value.starts_with("redis://") || value.starts_with("rediss://")) {
        return Err("REDIS_URL must use redis:// or rediss://.".to_string());
    }
    if let Some((_, query)) = value.split_once('?') {
        for parameter in query.split('&') {
            if let Some((name, protocol)) = parameter.split_once('=') {
                if name == "protocol" {
                    return if protocol.eq_ignore_ascii_case("resp3") {
                        Ok(value.to_string())
                    } else {
                        Err("REDIS_URL must use RESP3 (protocol=resp3).".to_string())
                    };
                }
            }
        }
        Ok(format!("{value}&protocol=resp3"))
    } else {
        Ok(format!("{value}?protocol=resp3"))
    }
}

fn validate_namespace(namespace: &str) -> Result<(), String> {
    if namespace.is_empty()
        || namespace.len() > 64
        || !namespace
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return Err("Cache namespaces must use 1–64 lowercase letters, digits, dots, underscores or hyphens.".to_string());
    }
    Ok(())
}

fn cache_key(namespace: &str, key: &str) -> Result<String, String> {
    validate_namespace(namespace)?;
    if key.trim().is_empty() || key.len() > 512 {
        return Err("Cache keys must contain 1–512 non-whitespace characters.".to_string());
    }
    Ok(format!("{KEY_PREFIX}:{namespace}:{key}"))
}

fn decode_entry(raw: &str, now: u64) -> Option<CacheEntry> {
    let entry = serde_json::from_str::<CacheEntry>(raw).ok()?;
    (entry.expires_at_ms > now).then_some(entry)
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u128::from(u64::MAX)) as u64
}

#[cfg(feature = "disk-cache")]
fn open_disk_cache(path: &str) -> Result<Database, String> {
    let target = PathBuf::from(path);
    if target.as_os_str().is_empty() {
        return Err("CACHE_L3_PATH cannot be empty.".to_string());
    }
    if let Some(parent) = target.parent().filter(|parent| !parent.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    if let Ok(metadata) = std::fs::symlink_metadata(&target) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err("CACHE_L3_PATH must point to a regular file, not a symlink or directory.".to_string());
        }
    }
    let database = Database::create(&target).map_err(|error| error.to_string())?;
    {
        let write = database.begin_write().map_err(|error| error.to_string())?;
        let _ = write.open_table(DISK_TABLE).map_err(|error| error.to_string())?;
        write.commit().map_err(|error| error.to_string())?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o600))
            .map_err(|error| error.to_string())?;
    }
    Ok(database)
}

#[cfg(feature = "disk-cache")]
async fn disk_get(database: Arc<Database>, key: String) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || {
        let read = database.begin_read().map_err(|error| error.to_string())?;
        let table = read.open_table(DISK_TABLE).map_err(|error| error.to_string())?;
        Ok(table
            .get(key.as_str())
            .map_err(|error| error.to_string())?
            .map(|value| value.value().to_string()))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(feature = "disk-cache")]
async fn disk_put(
    database: Arc<Database>,
    key: String,
    value: String,
    maximum_entries: u64,
    maximum_bytes: u64,
) -> Result<u64, String> {
    tokio::task::spawn_blocking(move || {
        let write = database.begin_write().map_err(|error| error.to_string())?;
        let evictions = {
            let mut table = write.open_table(DISK_TABLE).map_err(|error| error.to_string())?;
            let _ = table.insert(key.as_str(), value.as_str()).map_err(|error| error.to_string())?;
            let maximum_entries = maximum_entries.max(1);
            let maximum_bytes = maximum_bytes.max(1);
            let entry_count = table.len().map_err(|error| error.to_string())?;
            let stored_bytes = table.stats().map_err(|error| error.to_string())?.stored_bytes();

            if entry_count <= maximum_entries && stored_bytes <= maximum_bytes {
                0
            } else {
                // Keep ten percent of headroom so full caches do not scan every entry on each write.
                let target_entries = maximum_entries.saturating_sub(maximum_entries / 10);
                let target_bytes = maximum_bytes.saturating_sub(maximum_bytes / 10);
                let mut entries = Vec::with_capacity(entry_count.min(usize::MAX as u64) as usize);
                {
                    let mut iterator = table.iter().map_err(|error| error.to_string())?;
                    while let Some(item) = iterator.next() {
                        let (stored_key, stored_value) = item.map_err(|error| error.to_string())?;
                        let expires_at = serde_json::from_str::<CacheEntry>(stored_value.value())
                            .map(|entry| entry.expires_at_ms)
                            .unwrap_or_default();
                        let stored_key = stored_key.value().to_string();
                        let stored_size = stored_key.len().saturating_add(stored_value.value().len()) as u64;
                        entries.push((stored_key, expires_at, stored_size));
                    }
                }

                let mut total_bytes = entries.iter().map(|(_, _, size)| *size).sum::<u64>();
                let mut remaining_entries = entries.len() as u64;
                entries.sort_by_key(|(_, expires_at, _)| *expires_at);
                let mut evicted = 0_u64;

                for (stored_key, _, size) in entries {
                    if remaining_entries > target_entries || total_bytes > target_bytes {
                        let _ = table.remove(stored_key.as_str()).map_err(|error| error.to_string())?;
                        remaining_entries = remaining_entries.saturating_sub(1);
                        total_bytes = total_bytes.saturating_sub(size);
                        evicted = evicted.saturating_add(1);
                    } else {
                        break;
                    }
                }
                evicted
            }
        };
        write.commit().map_err(|error| error.to_string())?;
        Ok(evictions)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(feature = "disk-cache")]
async fn disk_delete(database: Arc<Database>, key: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let write = database.begin_write().map_err(|error| error.to_string())?;
        {
            let mut table = write.open_table(DISK_TABLE).map_err(|error| error.to_string())?;
            let _ = table.remove(key.as_str()).map_err(|error| error.to_string())?;
        }
        write.commit().map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(feature = "disk-cache")]
async fn disk_invalidate_namespace(database: Arc<Database>, namespace: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let prefix = format!("{KEY_PREFIX}:{namespace}:");
        let write = database.begin_write().map_err(|error| error.to_string())?;
        {
            let mut table = write.open_table(DISK_TABLE).map_err(|error| error.to_string())?;
            let keys = {
                let mut iterator = table.iter().map_err(|error| error.to_string())?;
                let mut keys = Vec::new();
                while let Some(item) = iterator.next() {
                    let (key, _) = item.map_err(|error| error.to_string())?;
                    let key = key.value().to_string();
                    if key.starts_with(&prefix) {
                        keys.push(key);
                    }
                }
                keys
            };
            for key in keys {
                let _ = table.remove(key.as_str()).map_err(|error| error.to_string())?;
            }
        }
        write.commit().map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(feature = "node-addon")]
static CACHE: OnceLock<Arc<RwLock<Option<Arc<CacheManager>>>>> = OnceLock::new();

#[cfg(feature = "node-addon")]
fn cache_slot() -> &'static Arc<RwLock<Option<Arc<CacheManager>>>> {
    CACHE.get_or_init(|| Arc::new(RwLock::new(None)))
}

#[cfg(feature = "node-addon")]
async fn active_cache() -> NapiResult<Arc<CacheManager>> {
    cache_slot()
        .read()
        .await
        .clone()
        .ok_or_else(|| NapiError::from_reason("The Lemegeton cache has not been opened."))
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn open_cache(config_json: String) -> NapiResult<()> {
    let config = if config_json.trim().is_empty() {
        CacheConfig::default()
    } else {
        serde_json::from_str::<CacheConfig>(&config_json)
            .map_err(|error| NapiError::from_reason(format!("Invalid cache configuration: {error}")))?
    };
    let manager = CacheManager::open(config).await.map_err(NapiError::from_reason)?;
    *cache_slot().write().await = Some(Arc::new(manager));
    Ok(())
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn cache_get(namespace: String, key: String) -> NapiResult<Option<String>> {
    active_cache()
        .await?
        .get_raw(&namespace, &key)
        .await
        .map_err(NapiError::from_reason)
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn cache_set(
    namespace: String,
    key: String,
    value: String,
    ttl_seconds: Option<u32>,
) -> NapiResult<bool> {
    active_cache()
        .await?
        .set_raw(&namespace, &key, value, ttl_seconds.map(u64::from))
        .await
        .map_err(NapiError::from_reason)
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn cache_delete(namespace: String, key: String) -> NapiResult<()> {
    active_cache()
        .await?
        .delete(&namespace, &key)
        .await
        .map_err(NapiError::from_reason)
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn cache_invalidate_namespace(namespace: String) -> NapiResult<()> {
    active_cache()
        .await?
        .invalidate_namespace(&namespace)
        .await
        .map_err(NapiError::from_reason)
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn cache_allow_rate_limit(
    namespace: String,
    key: String,
    window_ms: u32,
    limit: u32,
) -> NapiResult<String> {
    let decision = active_cache()
        .await?
        .allow_rate_limit(&namespace, &key, u64::from(window_ms), u64::from(limit))
        .await
        .map_err(NapiError::from_reason)?;
    serde_json::to_string(&decision).map_err(|error| NapiError::from_reason(error.to_string()))
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn cache_reserve_rate_limit(
    namespace: String,
    key: String,
    interval_ms: u32,
    burst: u32,
    require_distributed: bool,
) -> NapiResult<String> {
    let reservation = active_cache()
        .await?
        .reserve_rate_limit(
            &namespace,
            &key,
            u64::from(interval_ms),
            u64::from(burst),
            require_distributed,
        )
        .await
        .map_err(NapiError::from_reason)?;
    serde_json::to_string(&reservation).map_err(|error| NapiError::from_reason(error.to_string()))
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn cache_cooldown_rate_limit(
    namespace: String,
    key: String,
    delay_ms: u32,
    require_distributed: bool,
) -> NapiResult<u32> {
    let delay = active_cache()
        .await?
        .cooldown_rate_limit(
            &namespace,
            &key,
            u64::from(delay_ms),
            require_distributed,
        )
        .await
        .map_err(NapiError::from_reason)?;
    u32::try_from(delay).map_err(|error| NapiError::from_reason(error.to_string()))
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn cache_stats() -> NapiResult<String> {
    let stats = active_cache().await?.stats();
    serde_json::to_string(&stats).map_err(|error| NapiError::from_reason(error.to_string()))
}

#[cfg(feature = "node-addon")]
#[napi]
pub async fn close_cache() -> NapiResult<()> {
    if let Some(manager) = cache_slot().write().await.take() {
        manager.shutdown().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use uuid::Uuid;

    fn test_path() -> String {
        std::env::temp_dir()
            .join(format!("lemegeton-cache-{}.redb", Uuid::new_v4()))
            .to_string_lossy()
            .into_owned()
    }

    fn test_config() -> CacheConfig {
        CacheConfig {
            redis_connect_timeout_ms: 50,
            ..CacheConfig::default()
        }
    }

    #[tokio::test]
    async fn entries_expire_and_misses_are_counted() {
        let manager = CacheManager::open(test_config()).await.unwrap();
        manager.set_raw("test", "short", "value".to_string(), Some(1)).await.unwrap();
        assert_eq!(manager.get_raw("test", "short").await.unwrap().as_deref(), Some("value"));
        tokio::time::sleep(Duration::from_millis(1_100)).await;
        assert_eq!(manager.get_raw("test", "short").await.unwrap(), None);
        assert_eq!(manager.stats().misses, 1);
    }

    #[tokio::test]
    async fn namespace_invalidation_isolated_from_other_namespaces() {
        let mut config = test_config();
        config.l3_path = Some(test_path());
        let manager = CacheManager::open(config).await.unwrap();
        manager.set_raw("guild-settings", "guild-a", "one".to_string(), None).await.unwrap();
        manager.set_raw("media", "item-a", "two".to_string(), None).await.unwrap();
        manager.invalidate_namespace("guild-settings").await.unwrap();
        assert_eq!(manager.get_raw("guild-settings", "guild-a").await.unwrap(), None);
        assert_eq!(manager.get_raw("media", "item-a").await.unwrap().as_deref(), Some("two"));
    }

    #[tokio::test]
    async fn concurrent_access_is_safe() {
        let manager = Arc::new(CacheManager::open(test_config()).await.unwrap());
        let tasks = (0..64).map(|index| {
            let manager = Arc::clone(&manager);
            tokio::spawn(async move {
                let key = format!("guild-{index}");
                manager.set_raw("concurrency", &key, key.clone(), None).await.unwrap();
                assert_eq!(manager.get_raw("concurrency", &key).await.unwrap().as_deref(), Some(key.as_str()));
            })
        });
        for task in tasks {
            task.await.unwrap();
        }
    }

    #[tokio::test]
    async fn redis_unavailable_falls_back_to_l1_and_optional_l3() {
        let mut config = test_config();
        config.redis_url = Some("redis://127.0.0.1:1/?protocol=resp3".to_string());
        config.l3_path = Some(test_path());
        let manager = CacheManager::open(config).await.unwrap();
        manager.set_raw("fallback", "key", "local".to_string(), None).await.unwrap();
        assert_eq!(manager.get_raw("fallback", "key").await.unwrap().as_deref(), Some("local"));
        assert!(manager.stats().redis_errors > 0);
    }

    #[tokio::test]
    async fn l1_weighted_capacity_evicts_entries() {
        let manager = CacheManager::open(CacheConfig {
            l1_max_bytes: 128,
            l3_path: None,
            ..test_config()
        })
        .await
        .unwrap();

        for index in 0..6 {
            manager
                .set_raw(
                    "l1-capacity",
                    &format!("entry-{index}"),
                    "x".repeat(64),
                    None,
                )
                .await
                .unwrap();
        }
        manager.l1.run_pending_tasks().await;

        assert!(manager.stats().evictions > 0);
        assert!(manager.l1.weighted_size() <= 128);
    }

    #[tokio::test]
    async fn l3_evicts_oldest_expiration_and_delete_is_consistent() {
        let mut config = test_config();
        config.l3_path = Some(test_path());
        config.l3_max_entries = 1;
        let manager = CacheManager::open(config).await.unwrap();
        assert_eq!(manager.get_raw("bounded", "cold-miss").await.unwrap(), None);
        assert_eq!(manager.stats().l3_errors, 0);
        manager.set_raw("bounded", "older", "old".to_string(), Some(60)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(5)).await;
        manager.set_raw("bounded", "newer", "new".to_string(), Some(120)).await.unwrap();
        manager.l1.invalidate_all();
        assert_eq!(manager.get_raw("bounded", "older").await.unwrap(), None);
        assert_eq!(manager.get_raw("bounded", "newer").await.unwrap().as_deref(), Some("new"));
        assert!(manager.stats().evictions >= 1);
        manager.delete("bounded", "newer").await.unwrap();
        assert_eq!(manager.get_raw("bounded", "newer").await.unwrap(), None);
    }

    #[tokio::test]
    async fn local_gcra_cooldowns_block_requests_until_the_shared_deadline() {
        let manager = CacheManager::open(test_config()).await.unwrap();
        let cooldown = manager
            .cooldown_rate_limit("provider-egress", "anilist", 2_000, false)
            .await
            .unwrap();
        assert!(cooldown > 0);

        let reservation = manager
            .reserve_rate_limit("provider-egress", "anilist", 1_000, 1, false)
            .await
            .unwrap();
        assert!(!reservation.allowed);
        assert!(reservation.wait_ms > 0);
    }

    #[tokio::test]
    async fn local_gcra_reservations_enforce_spacing_and_report_wait_time() {
        let manager = CacheManager::open(test_config()).await.unwrap();
        let first = manager.reserve_rate_limit("anilist", "exit-a", 2_000, 1, false).await.unwrap();
        let second = manager.reserve_rate_limit("anilist", "exit-a", 2_000, 1, false).await.unwrap();
        assert!(first.allowed);
        assert!(!first.distributed);
        assert!(!second.allowed);
        assert!(second.wait_ms > 0);
    }

    #[tokio::test]
    async fn local_gcra_reservations_allow_only_the_configured_burst() {
        let manager = CacheManager::open(test_config()).await.unwrap();
        let first = manager.reserve_rate_limit("anilist", "exit-b", 2_000, 2, false).await.unwrap();
        let second = manager.reserve_rate_limit("anilist", "exit-b", 2_000, 2, false).await.unwrap();
        let third = manager.reserve_rate_limit("anilist", "exit-b", 2_000, 2, false).await.unwrap();
        assert!(first.allowed);
        assert!(second.allowed);
        assert!(!third.allowed);
    }

    #[tokio::test]
    async fn distributed_gcra_reservations_fail_closed_without_redis() {
        let manager = CacheManager::open(test_config()).await.unwrap();
        let result = manager.reserve_rate_limit("anilist", "exit-c", 2_000, 1, true).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn local_rate_limiter_rejects_windows_longer_than_seven_days() {
        let manager = CacheManager::open(test_config()).await.unwrap();
        assert!(
            manager
                .allow_rate_limit("validation", "bounded-window", MAX_RATE_LIMIT_WINDOW_MS + 1, 1)
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn local_rate_limiter_is_atomic_under_concurrency() {
        let manager = Arc::new(CacheManager::open(test_config()).await.unwrap());
        let tasks = (0..100).map(|_| {
            let manager = Arc::clone(&manager);
            tokio::spawn(async move {
                manager.allow_rate_limit("dashboard", "guild:123", 60_000, 10).await.unwrap().allowed
            })
        });
        let mut allowed = 0;
        for task in tasks {
            if task.await.unwrap() {
                allowed += 1;
            }
        }
        assert_eq!(allowed, 10);
    }

    #[tokio::test]
    async fn redis_connection_recovers_after_initial_unavailability_when_server_is_installed() {
        use std::process::{Command, Stdio};

        if Command::new("redis-server").arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().is_err() {
            eprintln!("Skipping Redis recovery integration test: redis-server is not installed.");
            return;
        }

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);

        let mut config = test_config();
        config.redis_url = Some(format!("redis://127.0.0.1:{port}/?protocol=resp3"));
        let manager = CacheManager::open(config).await.unwrap();

        manager.set_raw("recovery", "before-server", "local".to_string(), None).await.unwrap();
        assert!(manager.stats().redis_errors > 0);

        let mut server = Command::new("redis-server")
            .args([
                "--bind", "127.0.0.1",
                "--port", &port.to_string(),
                "--save", "",
                "--appendonly", "no",
                "--protected-mode", "yes",
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("Redis server should start after its version was detected");

        let recovery = async {
            tokio::time::sleep(Duration::from_millis(2_200)).await;
            manager.set_raw("recovery", "after-server", "shared".to_string(), None).await.unwrap();
            manager.l1.invalidate_all();
            assert_eq!(
                manager.get_raw("recovery", "after-server").await.unwrap().as_deref(),
                Some("shared")
            );
            assert!(manager.stats().l2_hits > 0);

            let first = manager
                .allow_rate_limit("recovery", "shared-window", 60_000, 1)
                .await
                .unwrap();
            let second = manager
                .allow_rate_limit("recovery", "shared-window", 60_000, 1)
                .await
                .unwrap();
            assert!(first.allowed);
            assert!(!second.allowed);
        };

        let result = tokio::time::timeout(Duration::from_secs(10), recovery).await;
        let _ = server.kill();
        let _ = server.wait();
        result.expect("Redis reconnect should complete within ten seconds");
    }


    #[tokio::test]
    async fn local_rate_limiter_fails_closed_at_its_key_capacity() {
        let manager = CacheManager::open(test_config()).await.unwrap();
        let now = Instant::now();
        {
            let mut rates = manager.local_rates.lock().await;
            for index in 0..MAX_LOCAL_RATE_LIMIT_KEYS {
                rates.insert(
                    format!("seed-{index}"),
                    LocalRateWindow {
                        count: 1,
                        resets_at: now + Duration::from_secs(60),
                    },
                );
            }
        }
        assert!(
            manager.allow_rate_limit("capacity", "new-key", 60_000, 1).await.is_err()
        );
    }

    #[tokio::test]
    #[ignore = "requires a live RESP3 Redis instance in REDIS_TEST_URL"]
    async fn redis_l2_shares_values_and_rate_limit_windows() {
        let mut config = test_config();
        config.redis_url = Some(std::env::var("REDIS_TEST_URL").expect("REDIS_TEST_URL is set").to_string());
        let manager = CacheManager::open(config).await.unwrap();
        let key = Uuid::new_v4().to_string();
        manager.set_raw("integration", &key, "redis".to_string(), Some(30)).await.unwrap();
        assert_eq!(manager.get_raw("integration", &key).await.unwrap().as_deref(), Some("redis"));
        let first = manager.allow_rate_limit("integration", &key, 60_000, 1).await.unwrap();
        let second = manager.allow_rate_limit("integration", &key, 60_000, 1).await.unwrap();
        assert!(first.allowed);
        assert!(!second.allowed);
    }
}
