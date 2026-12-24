"use client";

import { useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { initializeBrowserTelemetry } from "../../lib/telemetry";
import { GlobalStyles } from "../designsystem/GlobalStyles";
import { SensoryUIProvider } from "../designsystem/sensoryui/config/provider";
import { CookieConsentManager } from "../features/consent/CookieConsentManager";
import { ThemeProvider } from "../designsystem/ThemeProvider";
import { SensoryInteractions } from "./SensoryInteractions";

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
            <GlobalStyles />
            <ThemeProvider>{children}</ThemeProvider>
            <CookieConsentManager />
            <SensoryInteractions />
          </>
        </SensoryUIProvider>
      </NuqsAdapter>
    </QueryClientProvider>
  );
}
