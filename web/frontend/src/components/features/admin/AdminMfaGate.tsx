"use client";

import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../lib/api";
import { Button, Badge, Card } from "../../ui";
import { Icon } from "../../icons";

export interface AdminMfaStatus {
  enabled: boolean;
  verified: boolean;
  recovery_codes_remaining: number;
  role?: string;
}

interface Enrollment {
  secret: string;
  otpauth_uri: string;
  expires_in_seconds: number;
}

interface EnrollmentResult {
  enabled: boolean;
  verified: boolean;
  recovery_codes: string[];
  recovery_codes_remaining: number;
  verified_until: number;
}

interface AdminMfaGateProps {
  csrf: string;
  status: AdminMfaStatus;
  onStatusChange: (status: AdminMfaStatus) => void;
}

export function AdminMfaGate({ csrf, status, onStatusChange }: AdminMfaGateProps) {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [pendingStatus, setPendingStatus] = useState<AdminMfaStatus | null>(null);
  const [code, setCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [mode, setMode] = useState<"authenticator" | "recovery">("authenticator");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const startEnrollment = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setEnrollment(await api<Enrollment>("/api/admin/2fa/enroll", csrf, {
        method: "POST",
        body: JSON.stringify({}),
      }));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const confirmEnrollment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<EnrollmentResult>("/api/admin/2fa/confirm", csrf, {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setRecoveryCodes(result.recovery_codes);
      setPendingStatus({
        enabled: result.enabled,
        verified: result.verified,
        recovery_codes_remaining: result.recovery_codes_remaining,
      });
      setEnrollment(null);
      setCode("");
      setNotice("Authenticator enabled. Save the recovery codes below before continuing.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const verifyAuthenticator = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/2fa/verify", csrf, {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setCode("");
      onStatusChange({ ...status, verified: true });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const useRecoveryCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !recoveryCode.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ verified: boolean; recovery_codes_remaining: number }>(
        "/api/admin/2fa/recover",
        csrf,
        { method: "POST", body: JSON.stringify({ code: recoveryCode }) },
      );
      setRecoveryCode("");
      onStatusChange({
        ...status,
        verified: result.verified,
        recovery_codes_remaining: result.recovery_codes_remaining,
      });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const disableAuthenticator = async () => {
    if (busy || !window.confirm("Disable two-factor authentication for this account?")) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/2fa", csrf, { method: "DELETE", body: JSON.stringify({}) });
      setEnrollment(null);
      setRecoveryCodes([]);
      onStatusChange({ enabled: false, verified: false, recovery_codes_remaining: 0 });
      setNotice("Two-factor authentication has been disabled.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(label + " copied.");
      setError("");
    } catch {
      setError("Clipboard access is unavailable in this browser. Select and copy the text instead.");
    }
  };

  return (
    <section className="space-y-5" aria-label="Administrator two-factor authentication">
      <Card
        eyebrow="ACCOUNT SECURITY / STEP-UP AUTHENTICATION"
        title="Two-factor authentication"
        action={<Badge tone={status.enabled ? "good" : "neutral"}>{status.enabled ? "ENABLED" : "NOT ENABLED"}</Badge>}
      >
        <div className="flex flex-col gap-3 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-2xl">
            Global administration requires a verified authenticator session. Verification lasts up to eight hours and never outlives your dashboard session.
          </p>
          {status.enabled ? (
            <span className="shrink-0 text-xs tabular-nums">{status.recovery_codes_remaining} recovery codes remaining</span>
          ) : null}
        </div>

        {status.enabled && status.verified ? (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-raised p-4">
            <div className="flex items-center gap-3">
              <Icon name="shield-check" size={20} />
              <div>
                <strong className="block text-sm">This session is verified</strong>
                <span className="text-xs text-muted">Privileged admin data is unlocked for this session.</span>
              </div>
            </div>
            <Button tone="secondary" disabled={busy} onClick={() => void disableAuthenticator()}>
              Disable 2FA
            </Button>
          </div>
        ) : null}

        {status.enabled && !status.verified ? (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Verification method">
              <Button tone={mode === "authenticator" ? "primary" : "secondary"} onClick={() => setMode("authenticator")}>Authenticator code</Button>
              <Button tone={mode === "recovery" ? "primary" : "secondary"} onClick={() => setMode("recovery")}>Recovery code</Button>
            </div>
            {mode === "authenticator" ? (
              <form className="max-w-md space-y-3" onSubmit={verifyAuthenticator}>
                <label className="block space-y-2 text-sm" htmlFor="admin-totp-code">
                  <span className="text-muted">Six-digit authenticator code</span>
                  <input
                    id="admin-totp-code"
                    className="w-full rounded-xl border border-border bg-background px-4 py-3 font-mono text-lg tracking-[0.3em] text-foreground outline-offset-2"
                    value={code}
                    onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    placeholder="000000"
                    required
                  />
                </label>
                <p className="text-xs text-muted">Your authenticator or browser can autofill this field. Pasting a complete six-digit code is supported.</p>
                <Button tone="primary" type="submit" disabled={busy || code.length !== 6}>
                  {busy ? "Verifying…" : "Verify and continue"}
                </Button>
              </form>
            ) : (
              <form className="max-w-md space-y-3" onSubmit={useRecoveryCode}>
                <label className="block space-y-2 text-sm" htmlFor="admin-recovery-code">
                  <span className="text-muted">Unused recovery code</span>
                  <input
                    id="admin-recovery-code"
                    className="w-full rounded-xl border border-border bg-background px-4 py-3 font-mono text-sm text-foreground outline-offset-2"
                    value={recoveryCode}
                    onChange={event => setRecoveryCode(event.target.value.slice(0, 64))}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="xxxxxxxx-xxxxxxxx-xxxxxxxx-xxxxxxxx"
                    required
                  />
                </label>
                <Button tone="primary" type="submit" disabled={busy || !recoveryCode.trim()}>
                  {busy ? "Checking…" : "Use recovery code"}
                </Button>
              </form>
            )}
          </div>
        ) : null}

        {!status.enabled ? (
          <div className="mt-5 space-y-4">
            {pendingStatus ? (
              <p className="text-sm text-muted">Save the one-time recovery codes below before continuing to the admin dashboard.</p>
            ) : !enrollment ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-raised p-4">
                <div>
                  <strong className="block text-sm">Protect this admin account</strong>
                  <p className="mt-1 text-xs text-muted">Connect any RFC 6238 compatible authenticator app.</p>
                </div>
                <Button tone="primary" disabled={busy} onClick={() => void startEnrollment()}>
                  {busy ? "Preparing…" : "Set up authenticator"}
                </Button>
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-border bg-surface-raised p-4">
                <div>
                  <p className="text-xs uppercase tracking-[0.16em] text-muted">Manual setup key</p>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <code className="min-w-0 break-all rounded-lg bg-background px-3 py-2 font-mono text-sm">{enrollment.secret}</code>
                    <Button tone="secondary" onClick={() => void copy(enrollment.secret, "Setup key")}>
                      <Icon name="copy" size={14} /> Copy key
                    </Button>
                  </div>
                  <p className="mt-2 text-xs text-muted">This enrollment expires in {enrollment.expires_in_seconds} seconds. Keep the key private.</p>
                </div>
                <div className="space-y-2">
                  <p className="text-xs uppercase tracking-[0.16em] text-muted">Authenticator URI</p>
                  <p className="break-all rounded-lg border border-border bg-background p-3 font-mono text-xs text-muted">{enrollment.otpauth_uri}</p>
                  <Button tone="secondary" onClick={() => void copy(enrollment.otpauth_uri, "Authenticator URI")}>
                    <Icon name="copy" size={14} /> Copy URI
                  </Button>
                </div>
                <form className="max-w-md space-y-3 border-t border-border pt-4" onSubmit={confirmEnrollment}>
                  <label className="block space-y-2 text-sm" htmlFor="admin-enroll-code">
                    <span className="text-muted">Enter the code generated by your authenticator</span>
                    <input
                      id="admin-enroll-code"
                      className="w-full rounded-xl border border-border bg-background px-4 py-3 font-mono text-lg tracking-[0.3em] text-foreground outline-offset-2"
                      value={code}
                      onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      placeholder="000000"
                      required
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button tone="primary" type="submit" disabled={busy || code.length !== 6}>
                      {busy ? "Confirming…" : "Confirm and enable"}
                    </Button>
                    <Button tone="secondary" disabled={busy} onClick={() => { setEnrollment(null); setCode(""); }}>
                      Cancel
                    </Button>
                  </div>
                </form>
              </div>
            )}
          </div>
        ) : null}

        {error ? <p className="mt-4 rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm" role="alert">{error}</p> : null}
        {notice ? <p className="mt-4 text-sm text-muted" role="status">{notice}</p> : null}
      </Card>

      {recoveryCodes.length ? (
        <Card eyebrow="SHOWN ONCE / KEEP OFFLINE" title="Save your recovery codes">
          <p className="text-sm text-muted">Each code can be used once. This list will not be available again after you leave this page.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {recoveryCodes.map(item => <code key={item} className="rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm">{item}</code>)}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button tone="primary" onClick={() => void copy(recoveryCodes.join("\n"), "Recovery codes")}>
              <Icon name="copy" size={14} /> Copy recovery codes
            </Button>
            <Button tone="secondary" onClick={() => {
              if (pendingStatus) onStatusChange(pendingStatus);
              setRecoveryCodes([]);
              setPendingStatus(null);
            }}>I have saved them</Button>
          </div>
        </Card>
      ) : null}
    </section>
  );
}
