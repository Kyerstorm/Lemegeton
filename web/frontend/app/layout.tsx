import type { Metadata } from "next";
import "../src/components/designsystem/fonts.css";
import { AppProviders } from "../src/components/providers/AppProviders";

export const metadata: Metadata = {
  title: "Lemegeton / Control",
  description: "Private control plane for the Lemegeton Discord bot.",
  robots: { index: false, follow: false },
  icons: { icon: "/icon.svg", apple: "/apple-touch-icon.png" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><AppProviders>{children}</AppProviders></body></html>;
}
