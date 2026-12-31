import type { Metadata } from "next";
import { AdminScreen } from "../../../src/components/features/admin/AdminScreen";

export const metadata: Metadata = {
  title: "Administration | Lemegeton",
  description: "Global administration for the Lemegeton Discord bot.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/admin" },
};

export default function AdminPage() {
  return <AdminScreen />;
}
