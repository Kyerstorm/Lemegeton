import { randomUUID } from "node:crypto";
import {
  appendSecurityAuditEvent,
  type SecurityAuditEvent,
} from "../../src/utility/database/libsql/libsql-client.js";

export type SecurityAuditInput = Omit<SecurityAuditEvent, "event_id" | "occurred_at">;

export async function recordSecurityEvent(input: SecurityAuditInput): Promise<void> {
  const event: SecurityAuditEvent = {
    ...input,
    event_id: randomUUID(),
    occurred_at: Date.now(),
  };
  await appendSecurityAuditEvent(event);
}
