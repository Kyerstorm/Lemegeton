"use client";

import ErrorPage from "../src/components/feedback/ErrorPage";

export default function DashboardError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorPage reset={reset} />;
}
