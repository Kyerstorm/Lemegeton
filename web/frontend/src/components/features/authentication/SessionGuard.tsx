"use client";

import type { ReactNode } from "react";
import { useSession } from "@/hooks/session";
import { DashboardSkeleton } from "@/components/feedback/LoadingState";
import { ErrorState } from "@/components/feedback/ErrorState";
import { LoginScreen } from "@/components/features/authentication/LoginScreen";

export function SessionGuard({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  const session = useSession();
  if (session.loading) return <DashboardSkeleton />;
  if (session.error) return <ErrorState title="Could not establish your dashboard session." description={session.error} onRetry={onRetry} />;
  if (!session.user) return <LoginScreen />;
  return <>{children}</>;
}
