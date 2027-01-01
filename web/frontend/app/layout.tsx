import type { Metadata, Viewport } from "next";
import "@/components/visual/styles.css";
import { geist, geistMono, geistPixel, geistPixelCircle, geistPixelGrid, geistPixelLine, geistPixelSquare, geistPixelTriangle, dejavuSans } from "@/components/visual/fonts";
import { AppProviders } from "@/components/providers/AppProviders";
import { BASE_URL } from "@/lib/base-url";

export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#090909",
};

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
  return <html lang="en" style={{ backgroundColor: "#090909", colorScheme: "dark" }}><body className={fontVariables} style={{ backgroundColor: "#090909", color: "#f5f5f5", colorScheme: "dark" }}><AppProviders>{children}</AppProviders></body></html>;
}
