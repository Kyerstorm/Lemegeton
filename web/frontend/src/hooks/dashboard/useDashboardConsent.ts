"use client";

import { useState } from "react";
import { api, errorMessage } from "../../lib/api";
import type { DashboardConsent } from "../../types/dashboard";

export function useDashboardConsent({ csrf }: { csrf: string }) {
  const [consent, setConsent] = useState<DashboardConsent | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");

  const retry = async () => {
    if (checking) return;
    setChecking(true);
    setError("");
    try {
      setConsent(await api<DashboardConsent>("/api/consent"));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setChecking(false);
    }
  };

  const accept = async () => {
    if (!csrf || saving) return;
    setSaving(true);
    setError("");
    try {
      setConsent(await api<DashboardConsent>("/api/consent", csrf, {
        method: "POST",
        body: JSON.stringify({ accepted: true }),
      }));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  return { consent, setConsent, saving, checking, error, setError, retry, accept };
}
