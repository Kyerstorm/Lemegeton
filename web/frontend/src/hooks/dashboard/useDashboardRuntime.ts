"use client";

import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { ACTION_FEEDBACK_EVENT, reportRuntimeIssue, type ActionFeedbackDetail } from "../../lib/api";
import { clearRememberedGuild, setRememberedGuild } from "../../lib/cookies";
import type { Toast } from "../../types/dashboard";

interface DashboardRuntimeOptions {
  guildId: string;
  csrf: string;
  pushToast: (message: string, error?: boolean) => void;
  toasts: Dispatch<SetStateAction<Toast[]>>;
  preferencesAllowed: boolean | null;
  cookiePreferencesSaved: boolean;
  setPreferencesAllowed: Dispatch<SetStateAction<boolean | null>>;
  setCookiePreferencesSaved: Dispatch<SetStateAction<boolean>>;
  cookiePreferenceRevision: MutableRefObject<number>;
  preferencesAllowedRef: MutableRefObject<boolean | null>;
}

export function useDashboardRuntime({
  guildId, csrf, pushToast, toasts, preferencesAllowed, cookiePreferencesSaved,
  setPreferencesAllowed, setCookiePreferencesSaved, cookiePreferenceRevision, preferencesAllowedRef,
}: DashboardRuntimeOptions) {
  const lastRuntimeReportAt = useRef(0);

  useEffect(() => {
    if (!guildId || !csrf) return;
    const report = (message: string, stack: string) => {
      const now = Date.now();
      if (now - lastRuntimeReportAt.current < 10_000) return;
      lastRuntimeReportAt.current = now;
      void reportRuntimeIssue(
        guildId, csrf, "dashboard-runtime", message.slice(0, 2_000), stack.slice(0, 12_000),
      ).then(reference => {
        if (reference) {
          pushToast(
            "The dashboard encountered an unexpected error. Reference: " + reference
              + ". Please open a GitHub issue if this continues.",
            true,
          );
        } else {
          pushToast("The dashboard encountered an unexpected error. Please retry.", true);
        }
      });
    };
    const handleError = (event: ErrorEvent) => report(
      event.message || "An unexpected browser error occurred.",
      event.error instanceof Error ? event.error.stack || "" : "",
    );
    const handleRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      report(
        reason instanceof Error ? reason.message : String(reason ?? "An unhandled asynchronous error occurred."),
        reason instanceof Error ? reason.stack || "" : "",
      );
    };
    window.addEventListener("error", handleError);
    window.addEventListener("unhandledrejection", handleRejection);
    return () => {
      window.removeEventListener("error", handleError);
      window.removeEventListener("unhandledrejection", handleRejection);
    };
  }, [csrf, guildId, pushToast]);

  useEffect(() => {
    const handleActionFeedback = (event: Event) => {
      const detail = (event as CustomEvent<ActionFeedbackDetail>).detail;
      if (!detail) return;
      if (detail.phase === "start") {
        detail.target?.classList.add("action-pending");
        detail.target?.setAttribute("aria-busy", "true");
        toasts(current => [...current.slice(-3), {
          id: detail.id, message: detail.message, error: false, pending: true,
        }]);
        return;
      }
      detail.target?.classList.remove("action-pending");
      detail.target?.removeAttribute("aria-busy");
      toasts(current => current.filter(item => item.id !== detail.id));
      if (detail.successMessage) pushToast(detail.successMessage);
    };
    window.addEventListener(ACTION_FEEDBACK_EVENT, handleActionFeedback);
    return () => window.removeEventListener(ACTION_FEEDBACK_EVENT, handleActionFeedback);
  }, [pushToast, toasts]);

  useEffect(() => {
    const updateCookiePreferences = (event: Event) => {
      const detail = (event as CustomEvent<{ rememberServer?: boolean }>).detail;
      const allowed = detail?.rememberServer === true;
      cookiePreferenceRevision.current += 1;
      preferencesAllowedRef.current = allowed;
      setPreferencesAllowed(allowed);
      setCookiePreferencesSaved(true);
    };
    window.addEventListener("lemegeton:cookie-consent", updateCookiePreferences);
    return () => window.removeEventListener("lemegeton:cookie-consent", updateCookiePreferences);
  }, [cookiePreferenceRevision, preferencesAllowedRef, setCookiePreferencesSaved, setPreferencesAllowed]);

  useEffect(() => {
    if (preferencesAllowed === null || !cookiePreferencesSaved) return;
    if (!preferencesAllowed) clearRememberedGuild();
    else if (guildId) setRememberedGuild(String(guildId));
  }, [preferencesAllowed, cookiePreferencesSaved, guildId]);
}
