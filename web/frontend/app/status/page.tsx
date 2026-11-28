import type { Metadata } from "next";
import { StatusPage } from "../../src/Components/Features/Status/StatusPage";
import { StatusStyles } from "../../src/Components/Features/Status/status";

export const metadata: Metadata = {
  title: "System status | Lemegeton",
  description: "Live availability checks for Lemegeton services.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/status" },
};

export default function StatusPageRoute() {
  return (
    <>
      <StatusStyles />
      <StatusPage />
    </>
  );
}
