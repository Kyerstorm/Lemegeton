"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clearRememberedGuild } from "../../../lib/cookies";

type CookieStatus = {
  saved: boolean;
  remember_server: boolean;
  consent_version: string;
};

const COOKIE_STATUS_QUERY_KEY = ["dashboard", "cookie-preferences"] as const;

export function CookieConsentManager() {
  const queryClient = useQueryClient();
  const preferenceQuery = useQuery({
    queryKey: COOKIE_STATUS_QUERY_KEY,
    queryFn: async (): Promise<CookieStatus> => {
      const response = await fetch("/api/cookies", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("Cookie preferences could not be checked.");
      return response.json() as Promise<CookieStatus>;
    },
    retry: false,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(false);
  const [open, setOpen] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const [rememberServer, setRememberServer] = useState(false);
  const [savedRememberServer, setSavedRememberServer] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (preferenceQuery.isPending) return;
    if (preferenceQuery.data) {
      const hasCurrentChoice = preferenceQuery.data.saved === true;
      setSaved(hasCurrentChoice);
      setRememberServer(hasCurrentChoice && preferenceQuery.data.remember_server === true);
      setSavedRememberServer(hasCurrentChoice && preferenceQuery.data.remember_server === true);
      setOpen(!hasCurrentChoice);
    } else if (preferenceQuery.isError) {
      setOpen(true);
      setError("Your current choice could not be checked. Optional storage stays off until your choice is saved.");
    }
    setReady(true);
  }, [preferenceQuery.data, preferenceQuery.isError, preferenceQuery.isPending]);

  const saveMutation = useMutation({
    mutationFn: async (remember: boolean): Promise<CookieStatus> => {
      const response = await fetch("/api/cookies", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remember_server: remember }),
      });
      const result = await response.json().catch(() => ({})) as { saved?: boolean; error?: string };
      if (!response.ok || result.saved !== true) {
        throw new Error(result.error || "Your cookie choice could not be saved. Please retry.");
      }
      return {
        saved: true,
        remember_server: remember,
        consent_version: preferenceQuery.data?.consent_version ?? "",
      };
    },
    onSuccess: status => {
      queryClient.setQueryData(COOKIE_STATUS_QUERY_KEY, status);
      setSaved(true);
      setRememberServer(status.remember_server);
      setSavedRememberServer(status.remember_server);
      if (!status.remember_server) clearRememberedGuild();
      setOpen(false);
      setConfiguring(false);
      window.dispatchEvent(new CustomEvent("lemegeton:cookie-consent", {
        detail: { rememberServer: status.remember_server },
      }));
    },
    onError: reason => {
      setError(reason instanceof Error ? reason.message : "Your cookie choice could not be saved. Please retry.");
    },
  });

  const saving = saveMutation.isPending;
  const save = (remember: boolean) => {
    setError("");
    saveMutation.mutate(remember);
  };

  if (!ready) return null;

  return (
    <>
      {open ? (
        <aside className="cookie-consent" aria-label="Cookie and browser storage preferences">
          <div className="cookie-consent-inner">
            <div className="cookie-consent-copy">
              <p className="cookie-consent-eyebrow"><span /> PRIVACY / YOUR CHOICE</p>
              <h2 id="cookie-consent-title">Your privacy, your call.</h2>
              <p>
                Lemegeton uses essential cookies to secure sign-in and remember this choice.
                An optional browser cookie can remember your last selected Discord server. It stays off until you allow it.
                Read our <a href="/privacy-policy/">Privacy Policy</a>.
              </p>
            </div>

            {configuring ? (
              <div className="cookie-consent-options">
                <div className="cookie-consent-option cookie-consent-essential">
                  <span className="cookie-consent-option-state">ALWAYS ACTIVE</span>
                  <div>
                    <strong>Essential cookies</strong>
                    <p>Session security, Discord OAuth sign-in protection, and saving your privacy choice. These are required for the requested website features.</p>
                  </div>
                </div>
                <label className="cookie-consent-option cookie-consent-toggle">
                  <span className="cookie-consent-switch">
                    <input
                      type="checkbox"
                      checked={rememberServer}
                      onChange={event => setRememberServer(event.target.checked)}
                    />
                    <span aria-hidden="true" />
                  </span>
                  <span>
                    <strong>Remember my selected server</strong>
                    <p>Stores your last selected Discord server in an optional browser cookie so it can be restored next time. The dashboard works without it.</p>
                  </span>
                </label>
                <p className="cookie-consent-note">No analytics or advertising cookies are currently used by the dashboard.</p>
              </div>
            ) : null}

            {error ? <p className="cookie-consent-error" role="alert">{error}</p> : null}

            <div className="cookie-consent-actions">
              {configuring ? (
                <>
                  <button type="button" className="cookie-consent-button" disabled={saving} onClick={() => {
                    setConfiguring(false);
                    setRememberServer(savedRememberServer);
                    setError("");
                    if (saved) setOpen(false);
                  }}>Cancel</button>
                  <button type="button" className="cookie-consent-button cookie-consent-primary" disabled={saving} onClick={() => save(rememberServer)}>
                    {saving ? "Saving…" : "Save choices"}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="cookie-consent-button cookie-consent-primary" disabled={saving} onClick={() => save(true)}>Allow optional</button>
                  <button type="button" className="cookie-consent-button cookie-consent-primary" disabled={saving} onClick={() => save(false)}>Reject optional</button>
                  <button type="button" className="cookie-consent-button" disabled={saving} onClick={() => {
                    setConfiguring(true);
                    setError("");
                  }}>Configure</button>
                </>
              )}
            </div>
          </div>
        </aside>
      ) : null}
      {saved && !open ? (
        <button
          type="button"
          className="cookie-consent-reopen"
          onClick={() => {
            setRememberServer(savedRememberServer);
            setConfiguring(true);
            setOpen(true);
          }}
        >
          Cookie settings
        </button>
      ) : null}
    </>
  );
}
