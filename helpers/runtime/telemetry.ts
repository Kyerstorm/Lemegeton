import {
  context,
  propagation,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
} from "@opentelemetry/api";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { W3CTraceContextPropagator } from "@opentelemetry/core";

let sdk: NodeSDK | undefined;

function traceEndpoint(): string | undefined {
  const explicit = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
  const base = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (explicit) return explicit;
  if (!base) return undefined;
  return base.replace(/\/$/, "") + "/v1/traces";
}

export async function initializeTelemetry(): Promise<void> {
  const endpoint = traceEndpoint();
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  if (!endpoint || sdk) return;

  try {
    const next = new NodeSDK({
      serviceName: "lemegeton-bot",
      traceExporter: new OTLPTraceExporter({ url: endpoint, concurrencyLimit: 2 }),
      textMapPropagator: new W3CTraceContextPropagator(),
      spanLimits: {
        attributeCountLimit: 24,
        eventCountLimit: 4,
        linkCountLimit: 4,
        attributeValueLengthLimit: 160,
      },
    });
    next.start();
    sdk = next;
  } catch {
    // Telemetry is optional; a collector outage must never prevent bot startup.
    sdk = undefined;
    console.warn("OpenTelemetry initialization failed; continuing without trace export.");
  }
}

export async function shutdownTelemetry(): Promise<void> {
  const current = sdk;
  sdk = undefined;
  if (current) await current.shutdown();
}

export async function withTelemetrySpan<T>(
  name: string,
  attributes: Attributes,
  operation: () => Promise<T>,
): Promise<T> {
  return trace.getTracer("lemegeton-bot").startActiveSpan(
    name,
    { kind: SpanKind.INTERNAL, attributes },
    async span => {
      try {
        return await operation();
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

export function runWithTraceParent<T>(traceparent: string | undefined, operation: () => T): T {
  if (!traceparent || traceparent.length > 128) return operation();
  return context.with(
    propagation.extract(ROOT_CONTEXT, { traceparent }),
    operation,
  );
}
