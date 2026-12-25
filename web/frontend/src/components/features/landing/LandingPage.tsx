import { BrandMark } from "../../brand/BrandMark";
import { Icon } from "../../icons";
import { baseUrl } from "../../../lib/base-url";

export function LandingPage() {
  return (
    <main className="landing-page">
      <header className="landing-header">
        <a className="landing-brand" href={baseUrl("/")} aria-label="Lemegeton home">
          <BrandMark size={34} />
          <span>LEMEGETON</span>
        </a>
        <span className="landing-header-label">DISCORD BOT / MEDIA & COMMUNITY</span>
      </header>

      <section className="landing-hero" aria-labelledby="landing-title">
        <p className="landing-eyebrow"><span /> DISCOVER / CONNECT / CONFIGURE</p>
        <h1 id="landing-title">Discover media and bring your Discord community together.</h1>
        <div className="landing-actions">
          <a className="landing-button landing-button-primary" href={baseUrl("/invite")}>
            Invite bot <Icon name="arrow-up-right" size={15} />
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
