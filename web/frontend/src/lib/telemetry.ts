import { propagation, trace } from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";

let provider: TracerProvider | undefined;

export function initializeBrowserTelemetry(): void {
  if (provider || typeof window === "undefined") return;
  const endpoint = process.env.NEXT_PUBLIC_OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
  if (!endpoint) return;

  try {
    const exporter = new OTLPTraceExporter({ url: endpoint, concurrencyLimit: 2 });
    provider = new TracerProvider({
      spanProcessors: [new BatchSpanProcessor({
        exporter,
        maxQueueSize: 64,
        maxExportBatchSize: 16,
        scheduledDelayMillis: 5_000,
        exportTimeoutMillis: 10_000,
      })],
    });
    trace.setGlobalTracerProvider(provider);
    propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  } catch {
    provider = undefined;
    // Browser telemetry must never prevent dashboard navigation or API use.
  }
}
