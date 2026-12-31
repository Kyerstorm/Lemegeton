"use client";

import { useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { initializeBrowserTelemetry } from "@/lib/telemetry";
import { SensoryUIProvider } from "@/components/visual/sensoryui/config/provider";
import { CookieConsentManager } from "@/components/features/consent/CookieConsentManager";
import { ThemeProvider } from "@/components/visual/ThemeProvider";
import { SensoryInteractions } from "@/components/providers/SensoryInteractions";

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
        refetchOnWindowFocus: true,
      },
    },
  }));

  useEffect(() => {
    initializeBrowserTelemetry();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <NuqsAdapter>
        <SensoryUIProvider config={{ theme: "minimal", volume: 0.18, reducedMotion: "inherit" }}>
          <>
            <ThemeProvider>{children}</ThemeProvider>
            <CookieConsentManager />
            <SensoryInteractions />
          </>
        </SensoryUIProvider>
      </NuqsAdapter>
    </QueryClientProvider>
  );
}
