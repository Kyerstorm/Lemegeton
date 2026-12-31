import localFont from "next/font/local";

export const geist = localFont({
  src: "../../../public/fonts/geist/woff2/Geist[wght].woff2",
  variable: "--font-geist",
  weight: "100 900",
  display: "swap",
});

export const geistMono = localFont({
  src: "../../../public/fonts/geist-mono/woff2/GeistMono[wght].woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  display: "swap",
});

export const geistPixel = localFont({
  src: "../../../public/fonts/geist-pixel/woff2/GeistPixelVF.woff2",
  variable: "--font-geist-pixel",
  weight: "100 900",
  display: "swap",
  preload: false,
});

export const geistPixelCircle = localFont({
  src: "../../../public/fonts/geist-pixel/woff2/GeistPixel-Circle.woff2",
  variable: "--font-geist-pixel-circle",
  weight: "400",
  display: "swap",
  preload: false,
});

export const geistPixelGrid = localFont({
  src: "../../../public/fonts/geist-pixel/woff2/GeistPixel-Grid.woff2",
  variable: "--font-geist-pixel-grid",
  weight: "400",
  display: "swap",
  preload: false,
});

export const geistPixelLine = localFont({
  src: "../../../public/fonts/geist-pixel/woff2/GeistPixel-Line.woff2",
  variable: "--font-geist-pixel-line",
  weight: "400",
  display: "swap",
  preload: false,
});

export const geistPixelSquare = localFont({
  src: "../../../public/fonts/geist-pixel/woff2/GeistPixel-Square.woff2",
  variable: "--font-geist-pixel-square",
  weight: "400",
  display: "swap",
  preload: false,
});

export const geistPixelTriangle = localFont({
  src: "../../../public/fonts/geist-pixel/woff2/GeistPixel-Triangle.woff2",
  variable: "--font-geist-pixel-triangle",
  weight: "400",
  display: "swap",
  preload: false,
});

export const dejavuSans = localFont({
  src: [
    { path: "../../../public/fonts/dejavu/DejaVuSans.ttf", weight: "400", style: "normal" },
    { path: "../../../public/fonts/dejavu/DejaVuSans-Bold.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-dejavu-sans",
  display: "swap",
});
