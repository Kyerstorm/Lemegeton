"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { baseUrl } from "@/lib/base-url";
import type { DashboardConsent } from "@/types/dashboard";
import { ConsentProvider } from "@/hooks/consent";
import { ConsentGate } from "@/components/features/consent/ConsentGate";
import { AdminMfaGate, type AdminMfaStatus } from "@/components/features/admin/AdminMfaGate";
import { AdminPrincipalManager, type AdminPrincipals } from "@/components/features/admin/AdminPrincipalManager";
import { Badge, Button, Card, Skeleton } from "@/components/ui";
import { Icon } from "@/components/icons";
import { WebVitals } from "@/components/feedback/WebVitals";

type AdminRole = "owner" | "developer" | "administrator";
type AdminTab = "overview" | "guilds" | "runtime" | "principals" | "security" | "storage" | "settings";

interface AdminBootstrap {
  user: { id: string; username: string; global_name?: string | null };
  role: AdminRole;
  csrf_token: string;
  mfa: { enabled: boolean; verified: boolean; required: boolean };
  permissions: {
    manage_developers: boolean;
    manage_administrators: boolean;
    view_operations: boolean;
    manage_security: boolean;
  };
  session_expires_at: number;
}

interface AdminOverview {
  actor: { id: string; username: string; role: AdminRole };
  runtime: Record<string, unknown>;
  guild_count: number;
}

interface AdminWebVitalSummary {
  route_group: "dashboard" | "admin";
  metric_name: "TTFB" | "FCP" | "LCP" | "CLS";
  sample_count: number;
  p75: number;
}

interface AdminSecurity {
  audit: {
    valid: boolean;
    current_sequence: number;
    verified_events: number;
    latest_checkpoint_sequence: number;
    duration_ms: number;
    failure?: { code: string; detail: string } | null;
  };
  latest_key_id: string | null;
  recent_events: Array<Record<string, unknown>>;
  actor_role: AdminRole;
  checked_at: number;
}

interface AdminSettings {
  public_origin: string;
  oauth_configured: boolean;
  secure_cookies: boolean;
  session_ttl_seconds: number;
  trusted_proxy_count: number;
  role: AdminRole;
}

interface AdminData {
  overview: AdminOverview | null;
  guilds: Array<Record<string, unknown>>;
  runtime: Record<string, unknown> | null;
  security: AdminSecurity | null;
  storage: Record<string, unknown> | null;
  settings: AdminSettings | null;
  principals: AdminPrincipals | null;
}

const EMPTY_DATA: AdminData = {
  overview: null,
  guilds: [],
  runtime: null,
  security: null,
  storage: null,
  settings: null,
  principals: null,
};

const TABS: Array<{ id: AdminTab; label: string; icon: "overview" | "server" | "activity" | "logs" | "shield-check" | "database" | "settings" }> = [
  { id: "overview", label: "Overview", icon: "overview" },
  { id: "guilds", label: "Guilds", icon: "server" },
  { id: "runtime", label: "Runtime", icon: "activity" },
  { id: "principals", label: "Access", icon: "logs" },
  { id: "security", label: "Security", icon: "shield-check" },
  { id: "storage", label: "Storage", icon: "database" },
  { id: "settings", label: "Settings", icon: "settings" },
];

function jsonText(value: unknown): string {
  return JSON.stringify(value ?? {}, null, 2);
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Enabled" : "Disabled";
  if (typeof value === "number") return value.toLocaleString();
  return String(value);
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card eyebrow={label.toUpperCase()} title={value}>
      <p className="text-xs text-muted">{detail}</p>
    </Card>
  );
}

function DataBlock({ title, eyebrow, value }: { title: string; eyebrow: string; value: unknown }) {
  return (
    <Card title={title} eyebrow={eyebrow}>
      <pre className="max-h-[520px] overflow-auto rounded-xl border border-border bg-background p-4 font-mono text-xs leading-6 text-muted" tabIndex={0}>
        {jsonText(value)}
      </pre>
    </Card>
  );
}

export function AdminScreen() {
  const [bootstrap, setBootstrap] = useState<AdminBootstrap | null>(null);
  const [consent, setConsent] = useState<DashboardConsent | null>(null);
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentChecking, setConsentChecking] = useState(false);
  const [consentError, setConsentError] = useState("");
  const [mfa, setMfa] = useState<AdminMfaStatus | null>(null);
  const [data, setData] = useState<AdminData>(EMPTY_DATA);
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");
  const [loading, setLoading] = useState(true);
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState("");
  const [dataError, setDataError] = useState("");
  const [checkpointBusy, setCheckpointBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const loadConsent = useCallback(async () => {
    setConsentChecking(true);
    setConsentError("");
    try {
      setConsent(await api<DashboardConsent>("/api/consent"));
    } catch (failure) {
      setConsentError(errorMessage(failure));
    } finally {
      setConsentChecking(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const session = await api<AdminBootstrap>("/api/admin/bootstrap");
        if (!active) return;
        setBootstrap(session);
        setMfa({ ...session.mfa, recovery_codes_remaining: 0 });
        try {
          setConsent(await api<DashboardConsent>("/api/consent"));
        } catch (failure) {
          if (active) setConsentError(errorMessage(failure));
        }
      } catch (failure) {
        if (active) setError(errorMessage(failure));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const loadAdminData = useCallback(async () => {
    if (!bootstrap || !mfa?.verified) return;
    setLoadingData(true);
    setDataError("");
    const canReadPrincipals = bootstrap.permissions.manage_administrators;
    try {
      const [overview, guilds, runtime, security, storage, settings, principals] = await Promise.all([
        api<AdminOverview>("/api/admin/overview"),
        api<Array<Record<string, unknown>>>("/api/admin/guilds"),
        api<Record<string, unknown>>("/api/admin/runtime"),
        api<AdminSecurity>("/api/admin/security"),
        api<Record<string, unknown>>("/api/admin/storage"),
        api<AdminSettings>("/api/admin/settings"),
        canReadPrincipals
          ? api<AdminPrincipals>("/api/admin/principals")
          : Promise.resolve(null),
      ]);
      setData({ overview, guilds, runtime, security, storage, settings, principals });
    } catch (failure) {
      setDataError(errorMessage(failure));
    } finally {
      setLoadingData(false);
    }
  }, [bootstrap, mfa?.verified]);

  useEffect(() => {
    if (!consent?.accepted || !bootstrap) return;
    let active = true;
    void api<AdminMfaStatus>("/api/admin/2fa/status")
      .then(value => { if (active) setMfa(value); })
      .catch(failure => { if (active) setDataError(errorMessage(failure)); });
    return () => { active = false; };
  }, [consent?.accepted, bootstrap]);

  useEffect(() => {
    if (consent?.accepted && mfa?.verified) void loadAdminData();
  }, [consent?.accepted, mfa?.verified, loadAdminData]);

  const acceptConsent = async () => {
    if (!bootstrap?.csrf_token || consentSaving) return;
    setConsentSaving(true);
    setConsentError("");
    try {
      setConsent(await api<DashboardConsent>("/api/consent", bootstrap.csrf_token, {
        method: "POST",
        body: JSON.stringify({ accepted: true }),
      }));
    } catch (failure) {
      setConsentError(errorMessage(failure));
    } finally {
      setConsentSaving(false);
    }
  };

  const logout = async () => {
    if (bootstrap?.csrf_token) {
      await api("/api/logout", bootstrap.csrf_token, { method: "POST", body: JSON.stringify({}) }).catch(() => undefined);
    }
    window.location.assign(baseUrl("/login"));
  };

  const refreshAdminData = loadAdminData;

  const createCheckpoint = async () => {
    if (!bootstrap?.csrf_token || checkpointBusy) return;
    setCheckpointBusy(true);
    setDataError("");
    setNotice("");
    try {
      await api("/api/admin/audit/checkpoint", bootstrap.csrf_token, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setNotice("The audit checkpoint was created.");
      await refreshAdminData();
    } catch (failure) {
      setDataError(errorMessage(failure));
    } finally {
      setCheckpointBusy(false);
    }
  };

  const webVitals = Array.isArray(data.runtime?.web_vitals)
    ? data.runtime.web_vitals as AdminWebVitalSummary[]
    : [];

  const statusLabel = useMemo(() => {
    const ready = data.runtime?.ready === true;
    if (data.runtime?.status === "unknown") return "UNKNOWN";
    return ready ? "ONLINE" : "UNAVAILABLE";
  }, [data.runtime]);

  if (loading) {
    return (
      <main className="min-h-screen bg-background p-6 text-foreground">
        <div className="mx-auto max-w-7xl space-y-5">
          <Skeleton width="220px" height={18} />
          <Skeleton width="360px" height={44} />
          <div className="grid gap-4 md:grid-cols-3"><Skeleton height={120} /><Skeleton height={120} /><Skeleton height={120} /></div>
        </div>
      </main>
    );
  }

  if (error || !bootstrap) {
    return (
      <main className="grid min-h-screen place-items-center bg-background px-5 text-foreground">
        <section className="w-full max-w-lg rounded-2xl border border-border bg-surface p-7">
          <Badge tone="bad">ACCESS UNAVAILABLE</Badge>
          <h1 className="mt-5 text-2xl font-semibold tracking-tight">Global administration</h1>
          <p className="mt-3 text-sm text-muted" role="alert">{error || "Your account does not have a global administrator role."}</p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button tone="primary" onClick={() => window.location.reload()}>Try again</Button>
            <Button tone="secondary" onClick={() => window.location.assign(baseUrl("/dashboard"))}>Open dashboard</Button>
          </div>
        </section>
      </main>
    );
  }

  const currentMfa: AdminMfaStatus = mfa ?? {
    ...bootstrap.mfa,
    recovery_codes_remaining: 0,
  };

  return (
    <ConsentProvider value={{
      consent,
      saving: consentSaving,
      checking: consentChecking,
      error: consentError,
      onRetry: () => { void loadConsent(); },
      onAccept: () => { void acceptConsent(); },
      onDecline: () => { void logout(); },
    }}>
      {!consent || !consent.accepted ? <ConsentGate /> : !currentMfa.verified ? (
        <AdminMfaGate
          csrf={bootstrap.csrf_token}
          status={currentMfa}
          onStatusChange={setMfa}
        />
      ) : (
        <main className="min-h-screen bg-background text-foreground">
          <WebVitals csrf={bootstrap.csrf_token} />
          <header className="border-b border-border bg-background/90">
            <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-4 px-5 py-5 md:px-8">
              <a href={baseUrl("/")} className="flex items-center gap-3" aria-label="Lemegeton home">
                <span className="grid size-10 place-items-center rounded-xl border border-border bg-surface text-lg font-semibold">L</span>
                <span>
                  <strong className="block text-xs tracking-[0.2em]">LEMEGETON</strong>
                  <span className="block text-[10px] tracking-[0.16em] text-muted">GLOBAL CONTROL PLANE</span>
                </span>
              </a>
              <div className="flex items-center gap-3">
                <div className="hidden text-right sm:block">
                  <span className="block text-sm">{bootstrap.user.global_name || bootstrap.user.username}</span>
                  <span className="block text-[10px] uppercase tracking-[0.16em] text-muted">{bootstrap.role}</span>
                </div>
                <Badge tone="good">AUTHORIZED</Badge>
                <Button tone="secondary" onClick={() => void logout()}>Sign out</Button>
              </div>
            </div>
          </header>

          <div className="mx-auto grid max-w-[1500px] gap-8 px-5 py-8 md:px-8 lg:grid-cols-[220px_minmax(0,1fr)]">
            <aside className="space-y-6">
              <div>
                <p className="eyebrow">ADMINISTRATION</p>
                <h1 className="mt-2 text-3xl font-semibold tracking-tight">Control.</h1>
                <p className="mt-2 text-sm text-muted">Global Lemegeton systems.</p>
              </div>
              <nav className="flex gap-2 overflow-x-auto pb-2 lg:flex-col" aria-label="Admin sections" role="tablist">
                {TABS.filter(tab => tab.id !== "principals" || bootstrap.permissions.manage_administrators).map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={"flex shrink-0 items-center gap-3 rounded-xl border px-3 py-3 text-left text-sm transition-colors " + (
                      activeTab === tab.id
                        ? "border-foreground/30 bg-surface-raised text-foreground"
                        : "border-transparent text-muted hover:border-border hover:bg-surface"
                    )}
                  >
                    <Icon name={tab.icon} size={16} />
                    <span>{tab.label}</span>
                  </button>
                ))}
              </nav>
              <div className="hidden rounded-xl border border-border bg-surface p-4 text-xs text-muted lg:block">
                <div className="flex items-center gap-2 text-foreground"><Icon name="shield-check" size={15} /> Step-up protected</div>
                <p className="mt-2">Privileged reads and writes require an active verified authenticator session.</p>
              </div>
            </aside>

            <section className="min-w-0 space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="eyebrow">LEMEGETON / ADMIN / {activeTab.toUpperCase()}</p>
                  <h2 className="mt-2 text-2xl font-semibold tracking-tight">{TABS.find(tab => tab.id === activeTab)?.label}</h2>
                  <p className="mt-1 text-sm text-muted">Signed in as {bootstrap.user.global_name || bootstrap.user.username} · {bootstrap.role}</p>
                </div>
                <Button tone="secondary" disabled={loadingData} onClick={() => void refreshAdminData()}>
                  <Icon name="refresh" size={14} /> {loadingData ? "Refreshing…" : "Refresh"}
                </Button>
              </div>

              {dataError ? <p className="rounded-xl border border-danger/40 bg-danger/10 p-4 text-sm" role="alert">{dataError}</p> : null}
              {notice ? <p className="rounded-xl border border-border bg-surface p-4 text-sm" role="status">{notice}</p> : null}

              {activeTab === "overview" ? (
                <div className="space-y-5">
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    <Stat label="Discord guilds" value={displayValue(data.overview?.guild_count)} detail="Guilds visible to the bot runtime." />
                    <Stat label="Bot runtime" value={statusLabel} detail="Latest live health bridge response." />
                    <Stat label="Verified audit events" value={displayValue(data.security?.audit.verified_events)} detail="Events checked in the local integrity ledger." />
                  </div>
                  <div className="grid gap-5 xl:grid-cols-2">
                    <Card eyebrow="CURRENT SESSION" title="Access identity">
                      <dl className="grid gap-3 text-sm sm:grid-cols-2">
                        <div><dt className="text-xs text-muted">Discord account</dt><dd className="mt-1 break-all">{bootstrap.user.id}</dd></div>
                        <div><dt className="text-xs text-muted">Global role</dt><dd className="mt-1 capitalize">{bootstrap.role}</dd></div>
                        <div><dt className="text-xs text-muted">MFA</dt><dd className="mt-1">Verified</dd></div>
                        <div><dt className="text-xs text-muted">Session expires</dt><dd className="mt-1">{new Date(bootstrap.session_expires_at * 1000).toLocaleString()}</dd></div>
                      </dl>
                    </Card>
                    <Card eyebrow="SERVICE HEALTH" title="Runtime snapshot">
                      <dl className="grid gap-3 text-sm sm:grid-cols-2">
                        <div><dt className="text-xs text-muted">Ready</dt><dd className="mt-1">{displayValue(data.runtime?.ready)}</dd></div>
                        <div><dt className="text-xs text-muted">Uptime</dt><dd className="mt-1">{displayValue(data.runtime?.uptime_seconds)}</dd></div>
                        <div><dt className="text-xs text-muted">Latency</dt><dd className="mt-1">{displayValue(data.runtime?.latency_ms)} ms</dd></div>
                        <div><dt className="text-xs text-muted">Commands</dt><dd className="mt-1">{displayValue(data.runtime?.command_count)}</dd></div>
                      </dl>
                    </Card>
                  </div>
                </div>
              ) : activeTab === "guilds" ? (
                <Card eyebrow="BOT MEMBERSHIP" title="Connected guilds">
                  <div className="divide-y divide-border">
                    {data.guilds.map((guild, index) => (
                      <div key={String(guild.id ?? index)} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div>
                          <strong className="block text-sm">{displayValue(guild.name)}</strong>
                          <span className="font-mono text-xs text-muted">{displayValue(guild.id)}</span>
                        </div>
                        <Badge tone="good">CONNECTED</Badge>
                      </div>
                    ))}
                    {!data.guilds.length ? <p className="py-4 text-sm text-muted">No guilds were returned by the bot bridge.</p> : null}
                  </div>
                </Card>
              ) : activeTab === "runtime" ? (
                <div className="space-y-5">
                  <DataBlock title="Runtime health" eyebrow="BOT BRIDGE / LIVE RESPONSE" value={data.runtime} />
                  <Card eyebrow="REAL USER EXPERIENCE" title="Anonymous Web Vitals">
                    {webVitals.length ? (
                      <dl className="grid gap-3 sm:grid-cols-2">
                        {webVitals.map(item => (
                          <div key={item.route_group + "-" + item.metric_name} className="rounded-xl border border-border p-3">
                            <dt className="text-xs text-muted">{item.route_group === "admin" ? "Admin" : "Dashboard"} · {item.metric_name} p75</dt>
                            <dd className="mt-1 text-lg font-semibold tabular-nums">
                              {item.metric_name === "CLS" ? item.p75.toFixed(3) : Math.round(item.p75) + " ms"}
                            </dd>
                            <span className="text-xs text-muted">{item.sample_count.toLocaleString()} samples · 30 days</span>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="text-sm text-muted">No opted-in browser performance samples have been recorded in the last 30 days.</p>
                    )}
                  </Card>
                </div>
              ) : activeTab === "principals" && data.principals ? (
                <AdminPrincipalManager
                  csrf={bootstrap.csrf_token}
                  principals={data.principals}
                  canManageDevelopers={bootstrap.permissions.manage_developers}
                  onChanged={() => { void refreshAdminData(); }}
                />
              ) : activeTab === "security" ? (
                <div className="space-y-5">
                  <Card eyebrow="TAMPER-EVIDENT AUDIT LEDGER" title="Integrity verification" action={<Badge tone={data.security?.audit.valid ? "good" : "bad"}>{data.security?.audit.valid ? "VERIFIED" : "CHECK FAILED"}</Badge>}>
                    <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                      <div><dt className="text-xs text-muted">Sequence</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{displayValue(data.security?.audit.current_sequence)}</dd></div>
                      <div><dt className="text-xs text-muted">Verified events</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{displayValue(data.security?.audit.verified_events)}</dd></div>
                      <div><dt className="text-xs text-muted">Latest checkpoint</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{displayValue(data.security?.audit.latest_checkpoint_sequence)}</dd></div>
                      <div><dt className="text-xs text-muted">Verification time</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{displayValue(data.security?.audit.duration_ms)} ms</dd></div>
                    </dl>
                    {data.security?.audit.failure ? <p className="mt-4 rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm" role="alert">{data.security.audit.failure.code}: {data.security.audit.failure.detail}</p> : null}
                    {bootstrap.permissions.manage_security ? (
                      <div className="mt-5 border-t border-border pt-4">
                        <Button tone="secondary" disabled={checkpointBusy || !data.security?.audit.valid} onClick={() => void createCheckpoint()}>
                          {checkpointBusy ? "Creating…" : "Create audit checkpoint"}
                        </Button>
                      </div>
                    ) : null}
                  </Card>
                  <Card eyebrow="RECENT EVENTS" title="Security activity">
                    <div className="divide-y divide-border">
                      {(data.security?.recent_events || []).map((event, index) => (
                        <div key={String(event.event_id ?? index)} className="flex flex-wrap items-start justify-between gap-3 py-3">
                          <div className="min-w-0">
                            <strong className="block break-all text-sm">{displayValue(event.event_type)}</strong>
                            <span className="text-xs text-muted">{displayValue(event.outcome)} · {displayValue(event.actor_id)}</span>
                          </div>
                          <span className="shrink-0 text-xs text-muted">{displayValue(event.occurred_at)}</span>
                        </div>
                      ))}
                      {!data.security?.recent_events?.length ? <p className="py-4 text-sm text-muted">No security events are recorded yet.</p> : null}
                    </div>
                  </Card>
                </div>
              ) : activeTab === "storage" ? (
                <DataBlock title="Storage diagnostics" eyebrow="SHARED PERSISTENCE / HEALTH PROJECTION" value={data.storage} />
              ) : activeTab === "settings" ? (
                <Card eyebrow="SAFE RUNTIME CONFIGURATION" title="Dashboard configuration">
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <div><dt className="text-xs text-muted">Public origin</dt><dd className="mt-1 break-all text-sm">{displayValue(data.settings?.public_origin)}</dd></div>
                    <div><dt className="text-xs text-muted">OAuth configured</dt><dd className="mt-1 text-sm">{displayValue(data.settings?.oauth_configured)}</dd></div>
                    <div><dt className="text-xs text-muted">Secure cookies</dt><dd className="mt-1 text-sm">{displayValue(data.settings?.secure_cookies)}</dd></div>
                    <div><dt className="text-xs text-muted">Session lifetime</dt><dd className="mt-1 text-sm">{displayValue(data.settings?.session_ttl_seconds)} seconds</dd></div>
                    <div><dt className="text-xs text-muted">Trusted proxies</dt><dd className="mt-1 text-sm">{displayValue(data.settings?.trusted_proxy_count)}</dd></div>
                  </dl>
                  <div className="mt-6 border-t border-border pt-5">
                    <AdminMfaGate
                      csrf={bootstrap.csrf_token}
                      status={currentMfa}
                      onStatusChange={setMfa}
                      variant="settings"
                    />
                  </div>
                </Card>
              ) : null}
              {loadingData ? <p className="text-xs text-muted" role="status">Synchronizing protected admin data…</p> : null}
              <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-[10px] uppercase tracking-[0.14em] text-muted">
                <span>LEMEGETON / PRIVATE ADMIN</span>
                <span>SERVER-AUTHORIZED · MFA VERIFIED</span>
              </footer>
            </section>
          </div>
        </main>
      )}
    </ConsentProvider>
  );
}
