import { Card, Skeleton, StatusPill, AnimatedNumber } from "@/components/ui";
import type { SystemStatus } from "@/types/dashboard";
import { duration, gatewayStatusLabel, timestamp } from "@/components/features/overview/format";

function bytes(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) return "Unavailable";
  if (value < 1024) return value + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let amount = value / 1024;
  let unit = 0;
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024;
    unit += 1;
  }
  return amount.toFixed(1) + " " + units[unit];
}

function count(value: number | undefined): number {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : 0;
}

export function HealthSummary({ system, loading, loaded }: {
  system: SystemStatus;
  loading: boolean;
  loaded: boolean;
}) {
  const lastKnown = system.last_known || null;
  const database = system.database;
  const rocks = system.rocksdb;
  const outbox = system.outbox;
  const backups = system.backups;
  const cache = system.cache;

  return (
    <>
      <Card eyebrow="STATUS SNAPSHOT" title="Runtime details" index={loaded ? "LIVE" : "STATUS"}>
        {!loaded && loading ? (
          <div className="system-skeleton-rows" role="status" aria-label="Loading runtime status">
            {Array.from({ length: 7 }, (_, index) => <div className="extension-row" key={index}><Skeleton width="42%" height={9} /><Skeleton width="36%" height={9} /></div>)}
          </div>
        ) : loaded ? (
          <dl className="definition-list diagnostic-list">
            <div><dt>Dashboard bridge</dt><dd><StatusPill ok={system.status !== "unknown"}>{system.status === "unknown" ? "Unreachable" : "Responding"}</StatusPill></dd></div>
            <div><dt>Discord gateway</dt><dd><StatusPill ok={system.status === "online"}>{gatewayStatusLabel(system.status, system.ready)}</StatusPill></dd></div>
            <div><dt>Gateway latency</dt><dd>{(system.status !== "online" && system.status !== "degraded") || system.latency_ms == null ? "Unavailable" : <AnimatedNumber value={Math.round(system.latency_ms)} suffix=" ms" />}</dd></div>
            <div><dt>Connected bot guilds</dt><dd><AnimatedNumber value={system.guild_count ?? 0} /></dd></div>
            <div><dt>Registered commands</dt><dd><AnimatedNumber value={system.command_count ?? system.commands?.length ?? 0} /></dd></div>
            <div><dt>Node runtime</dt><dd>{system.node_version || "Unavailable"}</dd></div>
            <div><dt>Process uptime</dt><dd>{duration(system.uptime_seconds)}</dd></div>
            <div><dt>Observation time</dt><dd>{timestamp(system.observed_at)}</dd></div>
            {lastKnown ? <><div><dt>Last-known status</dt><dd>{String(lastKnown.status || "Unknown")}</dd></div><div><dt>Last-known observation</dt><dd>{timestamp(Number(lastKnown.observed_at))}</dd></div></> : null}
          </dl>
        ) : null}
      </Card>

      <Card eyebrow="STORAGE & RELIABILITY" title="Database operations">
        {!loaded && loading ? (
          <div className="system-skeleton-rows" role="status" aria-label="Loading database diagnostics">
            {Array.from({ length: 8 }, (_, index) => <div className="extension-row" key={index}><Skeleton width="42%" height={9} /><Skeleton width="36%" height={9} /></div>)}
          </div>
        ) : loaded ? (
          <dl className="definition-list diagnostic-list">
            <div><dt>libSQL health</dt><dd><StatusPill ok={database?.status === "online"}>{database?.status || "Unreported"}</StatusPill></dd></div>
            <div><dt>Query latency</dt><dd>{database?.latency_ms == null ? "Unavailable" : <AnimatedNumber value={Math.round(database.latency_ms)} suffix=" ms" />}</dd></div>
            <div><dt>Database file</dt><dd>{bytes(database?.file_size_bytes)}</dd></div>
            <div><dt>WAL file</dt><dd>{bytes(database?.wal_size_bytes)}</dd></div>
            <div><dt>WAL mode</dt><dd>{database?.journal_mode?.toUpperCase() || "Unreported"}</dd></div>
            <div><dt>RocksDB</dt><dd><StatusPill ok={rocks?.status === "online" && rocks.scan_complete === true}>{rocks?.status || "Unreported"}</StatusPill> {bytes(rocks?.storage_bytes)} · {count(rocks?.file_count)} files</dd></div>
            <div><dt>Cache hits</dt><dd>{count(cache?.l1_hits) + count(cache?.l2_hits) + count(cache?.l3_hits)}</dd></div>
            <div><dt>Cache misses / errors</dt><dd>{count(cache?.misses)} / {count(cache?.redis_errors) + count(cache?.l3_errors)}</dd></div>
            <div><dt>Outbox queue</dt><dd>{count(outbox?.pending)} pending · {count(outbox?.processing)} processing</dd></div>
            <div><dt>Dead-letter events</dt><dd><StatusPill ok={count(outbox?.dead) === 0}>{count(outbox?.dead)}</StatusPill></dd></div>
            <div><dt>Latest backup</dt><dd>{backups?.latest_status || "Not reported"}</dd></div>
            <div><dt>Off-site copy</dt><dd>{backups?.latest_offsite_status || "Not configured"}</dd></div>
            <div><dt>Restore rehearsal</dt><dd>{backups?.latest_rehearsal_status || "Not run"}</dd></div>
            <div><dt>Backup created</dt><dd>{backups?.latest_created_at ? timestamp(Date.parse(backups.latest_created_at) / 1000) : "Unavailable"}</dd></div>
          </dl>
        ) : null}
      </Card>

      <Card eyebrow="REAL USER EXPERIENCE" title="Anonymous Web Vitals">
        {!loaded && loading ? (
          <div className="system-skeleton-rows" role="status" aria-label="Loading browser performance aggregates">
            {Array.from({ length: 4 }, (_, index) => <div className="extension-row" key={index}><Skeleton width="42%" height={9} /><Skeleton width="36%" height={9} /></div>)}
          </div>
        ) : loaded && system.web_vitals?.length ? (
          <dl className="definition-list diagnostic-list">
            {system.web_vitals.map(item => (
              <div key={item.route_group + "-" + item.metric_name}>
                <dt>{item.route_group === "admin" ? "Admin" : "Dashboard"} · {item.metric_name} p75</dt>
                <dd>{item.metric_name === "CLS" ? item.p75.toFixed(3) : Math.round(item.p75) + " ms"} · {count(item.sample_count)} samples</dd>
              </div>
            ))}
          </dl>
        ) : loaded ? (
          <p className="text-sm text-muted">No opted-in browser performance samples have been recorded in the last 30 days.</p>
        ) : null}
      </Card>
    </>
  );
}
