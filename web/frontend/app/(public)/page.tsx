import type { Metadata } from "next";
import { LandingPage } from "../../src/components/features/landing/LandingPage";

export const metadata: Metadata = {
  title: "Lemegeton — Media and community for Discord",
  description: "Discover media and bring your Discord community together.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/" },
};

export default function HomePage() {
  return <LandingPage />;
}
