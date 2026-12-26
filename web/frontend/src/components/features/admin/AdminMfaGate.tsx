"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { api, errorMessage } from "@/lib/api";
import {
  TwoFactorMenu,
  TwoFactorSettings,
  type TwoFactorEnrollment,
  type TwoFactorMode,
  type TwoFactorStage,
  type TwoFactorStatus,
  type TwoFactorVerificationState,
} from "@/components/ui/TwoFactorMenu";

export type AdminMfaStatus = TwoFactorStatus;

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
  variant?: "page" | "settings";
}

export function AdminMfaGate({
  csrf,
  status,
  onStatusChange,
  variant = "page",
}: AdminMfaGateProps) {
  const [enrollment, setEnrollment] = useState<TwoFactorEnrollment | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [pendingStatus, setPendingStatus] = useState<AdminMfaStatus | null>(null);
  const [stage, setStage] = useState<TwoFactorStage>(status.enabled ? "verify" : "setup");
  const [code, setCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [mode, setMode] = useState<TwoFactorMode>("authenticator");
  const [verificationState, setVerificationState] =
    useState<TwoFactorVerificationState>("idle");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const requestLock = useRef(false);
  const enrollmentStarted = useRef(false);
  const transitionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startEnrollment = useCallback(async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<TwoFactorEnrollment>(
        "/api/admin/2fa/enroll",
        csrf,
        { method: "POST", body: JSON.stringify({}) },
      );
      setEnrollment(result);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }, [csrf]);

  useEffect(() => {
    if (
      variant === "page" &&
      !status.enabled &&
      !enrollment &&
      !enrollmentStarted.current
    ) {
      enrollmentStarted.current = true;
      void startEnrollment();
    }
  }, [variant, status.enabled, enrollment, startEnrollment]);

  useEffect(() => {
    if (status.enabled && stage === "setup") setStage("verify");
  }, [status.enabled, stage]);

  useEffect(() => {
    if (
      stage === "verify" &&
      mode === "authenticator" &&
      verificationState === "idle"
    ) {
      const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
      return () => window.cancelAnimationFrame(frame);
    }
  }, [stage, mode, verificationState]);

  useEffect(
    () => () => {
      if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
    },
    [],
  );

  const showRejected = (failure: unknown) => {
    setVerificationState("rejected");
    setError(errorMessage(failure));
    setCode("");
    setRecoveryCode("");
    if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
    transitionTimer.current = window.setTimeout(() => {
      setVerificationState("idle");
    }, 650);
  };

  const submitAuthenticatorCode = useCallback(
    async (suppliedCode: string) => {
      if (requestLock.current || suppliedCode.length !== 6) return;
      requestLock.current = true;
      setBusy(true);
      setError("");
      setNotice("");
      setVerificationState("checking");

      try {
        if (status.enabled) {
          const result = await api<{ verified: boolean }>(
            "/api/admin/2fa/verify",
            csrf,
            {
              method: "POST",
              body: JSON.stringify({ code: suppliedCode }),
            },
          );
          if (result.verified !== true) {
            throw new Error("The authenticator code was not verified.");
          }

          setVerificationState("verified");
          if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
          transitionTimer.current = window.setTimeout(() => {
            onStatusChange({ ...status, verified: true });
          }, 850);
        } else {
          const result = await api<EnrollmentResult>(
            "/api/admin/2fa/confirm",
            csrf,
            {
              method: "POST",
              body: JSON.stringify({ code: suppliedCode }),
            },
          );
          if (
            result.enabled !== true ||
            result.verified !== true ||
            !Array.isArray(result.recovery_codes) ||
            result.recovery_codes.length === 0
          ) {
            throw new Error("The authenticator setup was not confirmed.");
          }

          setRecoveryCodes(result.recovery_codes);
          setPendingStatus({
            enabled: result.enabled,
            verified: result.verified,
            recovery_codes_remaining: result.recovery_codes_remaining,
          });
          setSaved(false);
          setVerificationState("verified");
          if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
          transitionTimer.current = window.setTimeout(() => {
            setStage("recovery");
            setCode("");
            setVerificationState("idle");
          }, 850);
        }
      } catch (failure) {
        showRejected(failure);
      } finally {
        setBusy(false);
        requestLock.current = false;
      }
    },
    [csrf, onStatusChange, status],
  );

  useEffect(() => {
    if (
      stage !== "verify" ||
      mode !== "authenticator" ||
      code.length !== 6 ||
      busy ||
      verificationState !== "idle"
    ) {
      return;
    }
    void submitAuthenticatorCode(code);
  }, [stage, mode, code, busy, verificationState, submitAuthenticatorCode]);

  const handleCodeChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value.replace(/\D/g, "").slice(0, 6);
    setError("");
    setCode(next);
  };

  const changeMode = (nextMode: TwoFactorMode) => {
    setMode(nextMode);
    setCode("");
    setRecoveryCode("");
    setError("");
    setVerificationState("idle");
  };

  const useRecoveryCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || requestLock.current || !recoveryCode.trim()) return;

    requestLock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setVerificationState("checking");

    try {
      const result = await api<{
        verified: boolean;
        recovery_codes_remaining: number;
      }>("/api/admin/2fa/recover", csrf, {
        method: "POST",
        body: JSON.stringify({ code: recoveryCode }),
      });
      if (result.verified !== true) {
        throw new Error("The recovery code was not verified.");
      }

      setRecoveryCode("");
      setVerificationState("verified");
      if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
      transitionTimer.current = window.setTimeout(() => {
        onStatusChange({
          ...status,
          verified: true,
          recovery_codes_remaining: result.recovery_codes_remaining,
        });
      }, 850);
    } catch (failure) {
      showRejected(failure);
    } finally {
      setBusy(false);
      requestLock.current = false;
    }
  };

  const disableAuthenticator = async () => {
    if (busy || !window.confirm("Disable two-factor authentication for this account?")) {
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/api/admin/2fa", csrf, {
        method: "DELETE",
        body: JSON.stringify({}),
      });
      onStatusChange({
        enabled: false,
        verified: false,
        recovery_codes_remaining: 0,
      });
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
      setError("Clipboard access is unavailable. Select and copy the text instead.");
    }
  };

  const downloadRecoveryCodes = () => {
    const contents = [
      "Lemegeton recovery codes",
      "Each code can be used once. Keep this file private.",
      "",
      ...recoveryCodes,
      "",
    ].join("\n");
    const file = new Blob([contents], { type: "text/plain;charset=utf-8" });
    const url = window.URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "lemegeton-recovery-codes.txt";
    anchor.click();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
    setNotice("Recovery codes downloaded.");
    setError("");
  };

  const finishRecovery = () => {
    if (!saved) return;
    if (!pendingStatus) {
      setError("The verified setup state is unavailable. Restart authenticator setup.");
      return;
    }
    setError("");
    setRecoveryCodes([]);
    onStatusChange(pendingStatus);
  };

  if (variant === "settings") {
    return (
      <TwoFactorSettings
        status={status}
        busy={busy}
        error={error}
        onDisable={() => void disableAuthenticator()}
      />
    );
  }

  return (
    <TwoFactorMenu
      status={status}
      stage={stage}
      enrollment={enrollment}
      busy={busy}
      error={error}
      notice={notice}
      code={code}
      recoveryCode={recoveryCode}
      recoveryCodes={recoveryCodes}
      verificationState={verificationState}
      mode={mode}
      saved={saved}
      inputRef={inputRef}
      onCodeChange={handleCodeChange}
      onRecoveryCodeChange={value => {
        setRecoveryCode(value.slice(0, 64));
        setError("");
      }}
      onRecoverySubmit={useRecoveryCode}
      onModeChange={changeMode}
      onSavedChange={setSaved}
      onContinueSetup={() => {
        setStage("verify");
        setError("");
        setNotice("");
      }}
      onRetryEnrollment={() => {
        enrollmentStarted.current = true;
        void startEnrollment();
      }}
      onCopy={copy}
      onDownloadRecoveryCodes={downloadRecoveryCodes}
      onFinishRecovery={finishRecovery}
    />
  );
}
