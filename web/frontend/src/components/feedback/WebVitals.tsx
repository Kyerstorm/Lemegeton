"use client";

import { useEffect } from "react";

type RouteGroup = "dashboard" | "admin";
type VitalName = "TTFB" | "FCP" | "LCP" | "CLS";

function routeGroup(): RouteGroup | null {
  const segments = window.location.pathname.split("/").filter(Boolean);
  if (segments[0] === "admin") return "admin";
  if (segments[0] === "dashboard"
    || (segments.length >= 2 && /^\d{17,20}$/.test(segments[0]!) && /^\d{17,20}$/.test(segments[1]!))) {
    return "dashboard";
  }
  return null;
}

function validMetric(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export function WebVitals({ csrf }: { csrf: string }) {
  useEffect(() => {
    if (!csrf) return;

    const pending = new Map<VitalName, number>();
    const observers: PerformanceObserver[] = [];
    let enabled = false;
    let consentRevision = 0;

    const setMetric = (name: VitalName, value: number) => {
      if (!validMetric(value)) return;
      if (name === "CLS") {
        pending.set(name, Math.min(5, value));
        return;
      }
      if (value > 0 && value <= 60_000) pending.set(name, value);
    };

    const observe = (
      type: string,
      callback: (entries: PerformanceEntry[]) => void,
      options: PerformanceObserverInit = {},
    ) => {
      if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes(type)) return;
      try {
        const observer = new PerformanceObserver(list => callback(list.getEntries()));
        observer.observe({ type, buffered: true, ...options });
        observers.push(observer);
      } catch {
        // Unsupported timing entries are simply omitted.
      }
    };

    const start = () => {
      if (enabled) return;
      enabled = true;
      const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (navigation) setMetric("TTFB", navigation.responseStart);
      const firstContentfulPaint = performance.getEntriesByType("paint")
        .find(entry => entry.name === "first-contentful-paint");
      if (firstContentfulPaint) setMetric("FCP", firstContentfulPaint.startTime);
      if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("layout-shift")) {
        pending.set("CLS", 0);
      }

      observe("largest-contentful-paint", entries => {
        for (const entry of entries) setMetric("LCP", entry.startTime);
      });
      observe("layout-shift", entries => {
        for (const raw of entries) {
          const entry = raw as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
          if (entry.hadRecentInput !== true && typeof entry.value === "number") {
            setMetric("CLS", (pending.get("CLS") ?? 0) + entry.value);
          }
        }
      });
    };

    const stop = () => {
      enabled = false;
      for (const observer of observers.splice(0)) observer.disconnect();
      pending.clear();
    };

    const flush = () => {
      if (!enabled || pending.size === 0) return;
      const group = routeGroup();
      if (!group) {
        pending.clear();
        return;
      }
      const metrics = [...pending.entries()].map(([name, value]) => ({ name, value }));
      pending.clear();
      void fetch("/api/performance/vitals", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({ route_group: group, metrics }),
      }).catch(() => undefined);
    };

    const applyConsent = (allowed: boolean) => {
      if (allowed) start();
      else stop();
    };

    const handleConsent = (event: Event) => {
      const detail = (event as CustomEvent<{ sharePerformanceMetrics?: boolean }>).detail;
      consentRevision += 1;
      applyConsent(detail?.sharePerformanceMetrics === true);
    };
    const handlePageHide = () => flush();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
    };

    window.addEventListener("lemegeton:cookie-consent", handleConsent);
    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const initialRevision = consentRevision;
    void fetch("/api/cookies", { credentials: "same-origin", cache: "no-store" })
      .then(async response => {
        if (!response.ok) return null;
        return response.json() as Promise<{ saved?: boolean; share_performance_metrics?: boolean }>;
      })
      .then(status => {
        if (initialRevision !== consentRevision) return;
        applyConsent(status?.saved === true && status.share_performance_metrics === true);
      })
      .catch(() => applyConsent(false));

    return () => {
      window.removeEventListener("lemegeton:cookie-consent", handleConsent);
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stop();
    };
  }, [csrf]);

  return null;
}
