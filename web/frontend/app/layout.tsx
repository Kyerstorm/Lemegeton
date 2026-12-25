import type { Metadata } from "next";
import "../src/components/visual/styles.css";
import { geist, geistMono, geistPixel, geistPixelCircle, geistPixelGrid, geistPixelLine, geistPixelSquare, geistPixelTriangle, dejavuSans } from "../src/components/visual/fonts";
import { AppProviders } from "../src/components/providers/AppProviders";
import { BASE_URL } from "../src/lib/base-url";

export const metadata: Metadata = {
  metadataBase: BASE_URL ? new URL(BASE_URL) : undefined,
  title: "Lemegeton / Control",
  description: "Private control plane for the Lemegeton Discord bot.",
  robots: { index: false, follow: false },
  icons: { icon: "/icon.svg", apple: "/apple-touch-icon.png" },
};

const fontVariables = [
  geist.variable,
  geistMono.variable,
  geistPixel.variable,
  geistPixelCircle.variable,
  geistPixelGrid.variable,
  geistPixelLine.variable,
  geistPixelSquare.variable,
  geistPixelTriangle.variable,
  dejavuSans.variable,
].join(" ");

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body className={fontVariables}><AppProviders>{children}</AppProviders></body></html>;
}
