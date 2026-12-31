"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { BrandMark } from "@/components/brand/BrandMark";
import { SceneLoader } from "@/components/three/SceneLoader";
import { apiUrl } from "@/lib/api-url";
import { baseUrl } from "@/lib/base-url";

type CapPublicConfig = {
  enabled: boolean;
  apiEndpoint?: string;
};

type CapWindow = Window & {
  CAP_SCRIPT_NONCE?: string;
  CAP_CSS_NONCE?: string;
  CAP_ISOLATE?: boolean;
};

const CAP_WIDGET_SCRIPT = "https://cdn.jsdelivr.net/npm/cap-widget@0.1.66";
let capWidgetLoading: Promise<void> | null = null;

function loadCapWidget(nonce: string): Promise<void> {
  if (customElements.get("cap-widget")) return Promise.resolve();
  if (!capWidgetLoading) {
    capWidgetLoading = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = CAP_WIDGET_SCRIPT;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.nonce = nonce;
      script.addEventListener("load", () => {
        if (customElements.get("cap-widget")) resolve();
        else reject(new Error("Cap widget did not register its custom element."));
      }, { once: true });
      script.addEventListener("error", () => reject(new Error("Cap widget could not be loaded.")), { once: true });
      document.head.appendChild(script);
    }).catch(error => {
      capWidgetLoading = null;
      throw error;
    });
  }
  return capWidgetLoading;
}

const POLICIES = [
  { label: "Copyright & complaints", href: "/copyright-complaints" },
  { label: "DMCA", href: "/dmca" },
  { label: "Full policy index", href: "https://github.com/Kyerstorm/Lemegeton/blob/lemegeton-v3/docs/legal/README.md" },
];

export function LoginScreen() {
  const [cancelled, setCancelled] = useState(false);
  const [returnTo, setReturnTo] = useState("/dashboard");
  const [capStatus, setCapStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const capMountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedReturnTo = params.get("return_to") || "";
    setReturnTo(requestedReturnTo.startsWith("/") && !requestedReturnTo.startsWith("//") && requestedReturnTo.length <= 2_048
      ? requestedReturnTo
      : "/dashboard");
    setCancelled(params.get("error") === "cancelled");
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    let widget: HTMLElement | null = null;

    void (async () => {
      try {
        const response = await fetch(apiUrl("/api/security/cap"), {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Cap is not configured.");

        const config = await response.json() as CapPublicConfig;
        if (!config.enabled || !config.apiEndpoint) throw new Error("Cap is not configured.");

        const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
        if (!nonce) throw new Error("The page security nonce is unavailable.");

        const capWindow = window as CapWindow;
        capWindow.CAP_SCRIPT_NONCE = nonce;
        capWindow.CAP_CSS_NONCE = nonce;
        capWindow.CAP_ISOLATE = true;

        await loadCapWidget(nonce);
        if (disposed || !capMountRef.current) return;

        widget = document.createElement("cap-widget");
        widget.setAttribute("required", "");
        widget.setAttribute("data-cap-api-endpoint", config.apiEndpoint);
        capMountRef.current.replaceChildren(widget);
        setCapStatus("ready");
      } catch {
        if (!disposed && !controller.signal.aborted) setCapStatus("unavailable");
      }
    })();

    return () => {
      disposed = true;
      controller.abort();
      widget?.remove();
    };
  }, []);

  return (
    <main className="login-v2">
      <header className="login-v2-topline">
        <a className="login-v2-brand" href={baseUrl("/")} aria-label="Lemegeton home">
          <BrandMark size={34} />
          <span>
            <strong>LEMEGETON</strong>
            <small>CONTROL PLANE</small>
          </span>
        </a>
        <nav className="login-v2-version" aria-label="Public links" style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <a href={baseUrl("/how-it-works")}>HOW IT WORKS</a>
          <a href={baseUrl("/github")} target="_blank" rel="noreferrer">GITHUB <Icon name="arrow-up-right" size={11} /></a>
        </nav>
      </header>

      <section className="login-v2-layout">
        <div className="login-v2-copy">
          <p className="login-v2-eyebrow"><i /> PRIVATE ADMINISTRATION <span>/ DISCORD OAUTH2</span></p>
          <h1>One place.<br /><span>Every server.</span></h1>
          <p className="login-v2-description">
            Configure Lemegeton, manage command access and inspect the systems behind your Discord servers.
          </p>

          {cancelled ? <div className="login-v2-notice" role="status">Sign-in was cancelled. Nothing has been changed.</div> : null}

          <form className="login-v2-form" action={apiUrl("/oauth/start")} method="post">
            <input type="hidden" name="return_to" value={returnTo} />
            <div className="login-v2-cap" ref={capMountRef} role="group" aria-label="Human verification" />
            {capStatus === "loading" ? (
              <p className="login-v2-notice" role="status">Loading sign-in verification…</p>
            ) : null}
            {capStatus === "unavailable" ? (
              <p className="login-v2-notice" role="alert">Sign-in verification is unavailable. Try again later.</p>
            ) : null}
            <button
              className="button primary login-v2-submit"
              type="submit"
              disabled={capStatus !== "ready"}
              aria-describedby="login-policy-agreement"
            >
              <img src={baseUrl("/brand/discord.svg")} alt="" aria-hidden="true" width={17} height={17} />
              <span>Continue with Discord</span>
              <Icon name="arrow-up-right" size={16} />
            </button>
          </form>

          <div className="login-v2-agreement" id="login-policy-agreement" role="note" aria-label="Sign-in agreement">
            <Icon name="shield-check" size={15} />
            <p>
              By selecting <strong>Continue with Discord</strong>, you confirm that you have read and agree to the{" "}
              <a href={baseUrl("/terms-of-service")} target="_blank" rel="noopener noreferrer">Terms of Service</a>,{" "}
              <a href={baseUrl("/privacy-policy")} target="_blank" rel="noopener noreferrer">Privacy Policy</a>, and{" "}
              <a href={baseUrl("/community-guidelines")} target="_blank" rel="noopener noreferrer">Community Guidelines</a>.
            </p>
          </div>

          <nav className="login-v2-policy" aria-label="Additional legal information">
            {POLICIES.map((policy, index) => (
              <span key={policy.label}>
                {index > 0 ? <span aria-hidden="true"> · </span> : null}
                <a href={policy.href.startsWith("http") ? policy.href : baseUrl(policy.href)} target="_blank" rel="noopener noreferrer">{policy.label}</a>
              </span>
            ))}
          </nav>

          <div className="login-v2-assurances">
            <span><b>01</b> Discord permissions checked server-side</span>
            <span><b>02</b> Configuration isolated by server</span>
            <span><b>03</b> Credentials remain private</span>
          </div>
        </div>

        <div className="login-v2-visual" aria-hidden="true">
          <div className="login-v2-visual-grid" />
          <SceneLoader />
          <div className="login-v2-visual-caption"><span>FIG. 01</span><span>LEMEGETON / SYSTEM GEOMETRY</span></div>
        </div>
      </section>

      <footer className="login-v2-footer">
        <span>LEMEGETON / CONTROL PLANE</span>
        <span><a href={baseUrl("/how-it-works")}>HOW IT WORKS</a> <span aria-hidden="true">·</span> <a href={baseUrl("/status")}>SYSTEM STATUS</a> <span aria-hidden="true">·</span> <a href={baseUrl("/issues")} target="_blank" rel="noreferrer">REPORT AN ISSUE</a> <span aria-hidden="true">·</span> AUTHORIZED ACCESS ONLY</span>
      </footer>
    </main>
  );
}
