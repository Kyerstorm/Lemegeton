"use client";

import ErrorPage from "../src/Components/Feedback/ErrorPage";

export default function DashboardError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorPage reset={reset} />;
}
