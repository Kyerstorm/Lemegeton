import { BrandMark } from "@/components/brand/BrandMark";
import { Icon } from "@/components/icons";
import { baseUrl } from "@/lib/base-url";
import { TextEffect, TextLoop, TextShimmer } from "@/components/ui";

export function LandingPage() {
  return (
    <main className="landing-page">
      <div className="landing-atmosphere" aria-hidden="true">
        <span className="landing-beam" />
        <span className="landing-orbit landing-orbit-outer" />
        <span className="landing-orbit landing-orbit-inner" />
        <span className="landing-horizon" />
      </div>
      <header className="landing-header">
        <a className="landing-brand" href={baseUrl("/")} aria-label="Lemegeton home">
          <BrandMark size={34} />
          <span>LEMEGETON</span>
        </a>
        <span className="landing-header-label"><TextLoop interval={4}>{"DISCORD BOT / MEDIA & COMMUNITY"}{"DISCOVERY / ARCHIVES"}{"SERVER MANAGEMENT"}</TextLoop></span>
      </header>

      <section className="landing-hero" aria-labelledby="landing-title">
        <p className="landing-eyebrow"><span /> DISCOVER / CONNECT / CONFIGURE</p>
        <h1 id="landing-title"><TextEffect as="span" per="word" preset="fade-in-blur">Discover media and bring your Discord community together.</TextEffect></h1>
        <div className="landing-actions">
          <a className="landing-button landing-button-primary" href={baseUrl("/invite")}>
            <TextShimmer>Invite bot</TextShimmer> <Icon name="arrow-up-right" size={15} />
          </a>
          <a className="landing-button landing-button-secondary" href={baseUrl("/dashboard")}>
            Dashboard <Icon name="arrow-up-right" size={15} />
          </a>
        </div>
      </section>

      <footer className="landing-footer">
        <span>LEMEGETON / CONTROL PLANE</span>
        <a href={baseUrl("/how-it-works")}>HOW IT WORKS <Icon name="arrow-up-right" size={11} /></a>
      </footer>
    </main>
  );
}
