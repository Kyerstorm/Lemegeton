import { createRequire } from "node:module";
import { resolve } from "node:path";
import { toLibSqlSql } from "@/src/utility/database/libsql/sql.js";

interface NativeResult {
  rows: Record<string, unknown>[];
  rowCount: number;
  lastInsertRowid: string;
}

interface NativeStorage {
  openDatabase(path: string): Promise<void>;
  integrityCheck(): Promise<string>;
  backupDatabase(path: string): Promise<void>;
  inspectDatabase(path: string): Promise<string>;
  executeBatch(sql: string): Promise<void>;
  queryDatabase(sql: string, params: string): Promise<string>;
  beginTransaction(): Promise<string>;
  queryTransaction(id: string, sql: string, params: string): Promise<string>;
  commitTransaction(id: string): Promise<void>;
  rollbackTransaction(id: string): Promise<void>;
  encryptData(plaintext: string, context: string): string;
  decryptData(envelope: string, context: string): string;
  generatePqcKemKeyPair(): string;
  pqcActiveKeyId(): string;
  wrapPqcSecret(secretBase64url: string, context: string): string;
  unwrapPqcSecret(keyId: string, kemCiphertext: string, nonce: string, ciphertext: string, context: string): string;
  signPqcMessage(context: string, message: string): string;
  verifyPqcMessage(context: string, message: string, signature: string): boolean;
  getPqcSigningPublicKey(keyId: string): string;
  appendSecurityAuditEvent(eventJson: string): Promise<string>;
  verifySecurityAuditLedger(): Promise<string>;
  createSecurityAuditCheckpoint(): Promise<string>;
  activeAuditIntegrityKeyId(): string;
  latestSecurityAuditKeyId(): Promise<string | null>;
}

const require = createRequire(resolve(process.cwd(), "package.json"));
const native = require(resolve(process.cwd(), "build/Release/lemegeton_storage.node")) as NativeStorage;

export interface DatabaseQueryResult<T> {
  rows: T[];
  rowCount: number;
  lastInsertRowid: string;
}

export interface DatabaseConnection {
  query<T = Record<string, unknown>>(sql: string, values?: readonly unknown[]): Promise<DatabaseQueryResult<T>>;
  release(): void;
}

function encodeParams(values: readonly unknown[]): string {
  return JSON.stringify(values.map(value => {
    if (value instanceof Date) return value.toISOString().replace("T", " ").replace("Z", "");
    if (Buffer.isBuffer(value)) return { $blob: [...value] };
    if (typeof value === "bigint") return value.toString();
    return value;
  }));
}

function decodeValue(value: unknown, column: string): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const tagged = value as { $blob?: unknown };
    if (Array.isArray(tagged.$blob)) return Buffer.from(tagged.$blob as number[]);
  }
  if (typeof value === "string" && (column.endsWith("_at") || column.endsWith("_date") || column === "until" || column === "next_airing_at")) {
    const normalized = value.includes("T") ? value : value.replace(" ", "T") + "Z";
    const date = new Date(normalized);
    if (Number.isFinite(date.getTime())) return date;
  }
  return value;
}

function decodeResult<T>(raw: string): DatabaseQueryResult<T> {
  const result = JSON.parse(raw) as NativeResult;
  const rows = result.rows.map(row => Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, decodeValue(value, key)]),
  )) as T[];
  return { rows, rowCount: result.rowCount, lastInsertRowid: result.lastInsertRowid };
}

export async function openLibSql(path: string): Promise<void> {
  await native.openDatabase(path);
}

export interface LibSqlInspection {
  integrity: string;
  tableCount: number;
}

export async function backupLibSqlDatabase(path: string): Promise<void> {
  await native.backupDatabase(path);
}

export async function inspectLibSqlDatabase(path: string): Promise<LibSqlInspection> {
  return JSON.parse(await native.inspectDatabase(path)) as LibSqlInspection;
}

export async function libSqlIntegrityCheck(): Promise<string> {
  return native.integrityCheck();
}

export async function libSqlExecuteBatch(sql: string): Promise<void> {
  await native.executeBatch(sql);
}

async function queryNative<T>(
  sql: string,
  values: readonly unknown[],
  transactionId?: string,
): Promise<DatabaseQueryResult<T>> {
  const translated = toLibSqlSql(sql);
  const params = encodeParams(values);
  const raw = transactionId
    ? await native.queryTransaction(transactionId, translated, params)
    : await native.queryDatabase(translated, params);
  return decodeResult<T>(raw);
}

export async function libSqlQuery<T = Record<string, unknown>>(
  sql: string,
  values: readonly unknown[] = [],
): Promise<DatabaseQueryResult<T>> {
  return queryNative<T>(sql, values);
}

export async function libSqlTransaction<T>(
  operation: (client: DatabaseConnection) => Promise<T>,
): Promise<T> {
  const id = await native.beginTransaction();
  const client: DatabaseConnection = {
    query: <Row = Record<string, unknown>>(sql: string, values: readonly unknown[] = []) =>
      queryNative<Row>(sql, values, id),
    release: () => undefined,
  };

  try {
    const value = await operation(client);
    await native.commitTransaction(id);
    return value;
  } catch (error) {
    await native.rollbackTransaction(id).catch(() => undefined);
    throw error;
  }
}

export async function applyLibSqlSchemaStatement(
  source: string,
  database?: DatabaseConnection,
): Promise<void> {
  // The legacy schema list also contains PostgreSQL-only DO blocks for conditional constraints.
  // libSQL cannot execute PL/pgSQL; equivalent constraints belong in the CREATE TABLE definitions.
  if (/^\s*DO\s+\$[A-Za-z_][A-Za-z0-9_]*\$/i.test(source)) return;

  const sql = toLibSqlSql(source, true).replace(/;$/, "");
  if (!sql || /^ALTER TABLE .* (?:DROP CONSTRAINT|ADD CONSTRAINT|ALTER COLUMN)\b/i.test(sql)) return;

  const execute = async <T = Record<string, unknown>>(statement: string) =>
    database ? database.query<T>(statement) : libSqlQuery<T>(statement);

  const addColumn = sql.match(/^ALTER TABLE ([A-Za-z_][A-Za-z0-9_]*) ADD COLUMN ([A-Za-z_][A-Za-z0-9_]*)\b/i);
  if (addColumn) {
    const [, table, column] = addColumn;
    const info = await execute<{ name: string }>("PRAGMA table_info(" + JSON.stringify(table) + ")");
    if (info.rows.some(row => row.name === column)) return;
  }

  await execute(sql);
}

export const libSqlNative = native;

/** Encrypts sensitive persisted text with an authenticated, context-bound envelope. */
export function encryptLibSqlValue(plaintext: string, context: string): string {
  if (!context.trim() || context.length > 256) throw new Error("A stable database encryption context is required.");
  return native.encryptData(plaintext, context);
}

/** Decrypts a context-bound value; missing/rotated keys and authentication failures are fatal. */
export function decryptLibSqlValue(envelope: string, context: string): string {
  if (!context.trim() || context.length > 256) throw new Error("A stable database encryption context is required.");
  return native.decryptData(envelope, context);
}

export interface PqcKemKeyPair {
  algorithm: "ML-KEM-768";
  privateKey: string;
  publicKey: string;
}

export interface PqcWrappedSecret {
  keyId: string;
  kemCiphertext: string;
  nonce: string;
  ciphertext: string;
}

export function generatePqcKemKeyPair(): PqcKemKeyPair {
  return JSON.parse(native.generatePqcKemKeyPair()) as PqcKemKeyPair;
}

export function pqcActiveKeyId(): string {
  return native.pqcActiveKeyId();
}

export function wrapPqcSecret(secret: Uint8Array, context: string): PqcWrappedSecret {
  if (!context.trim() || context.length > 256) throw new Error("A stable PQC wrapping context is required.");
  return JSON.parse(native.wrapPqcSecret(Buffer.from(secret).toString("base64url"), context)) as PqcWrappedSecret;
}

export function unwrapPqcSecret(envelope: PqcWrappedSecret, context: string): Buffer {
  if (!context.trim() || context.length > 256) throw new Error("A stable PQC wrapping context is required.");
  const secret = native.unwrapPqcSecret(
    envelope.keyId,
    envelope.kemCiphertext,
    envelope.nonce,
    envelope.ciphertext,
    context,
  );
  return Buffer.from(secret, "base64url");
}

export function signPqcMessage(context: string, message: string): string {
  if (!context.trim() || context.length > 256) throw new Error("A stable ML-DSA signing context is required.");
  return native.signPqcMessage(context, message);
}

export function verifyPqcMessage(context: string, message: string, signature: string): boolean {
  if (!context.trim() || context.length > 256) throw new Error("A stable ML-DSA verification context is required.");
  return native.verifyPqcMessage(context, message, signature);
}

export function getPqcSigningPublicKey(keyId: string): string {
  return native.getPqcSigningPublicKey(keyId);
}

export interface SecurityAuditEvent {
  event_id: string;
  occurred_at: number;
  event_type: string;
  severity: "info" | "warning" | "error" | "critical";
  actor_id: string | null;
  guild_id: string | null;
  resource_type: string | null;
  resource_id: string | null;
  outcome: "success" | "denied" | "failure" | "unknown";
  correlation_id: string;
  attributes: Record<string, string>;
}

export interface SecurityAuditVerification {
  valid: boolean;
  current_sequence: number;
  verified_events: number;
  latest_checkpoint_sequence: number;
  duration_ms: number;
  failure: { code: string; sequence: number | null; detail: string } | null;
}

export async function appendSecurityAuditEvent(event: SecurityAuditEvent): Promise<{
  sequence: number; event_id: string; key_id: string; integrity_mac: string; idempotent: boolean;
}> {
  return JSON.parse(await native.appendSecurityAuditEvent(JSON.stringify(event))) as {
    sequence: number; event_id: string; key_id: string; integrity_mac: string; idempotent: boolean;
  };
}

export async function verifySecurityAuditLedger(): Promise<SecurityAuditVerification> {
  return JSON.parse(await native.verifySecurityAuditLedger()) as SecurityAuditVerification;
}

export async function createSecurityAuditCheckpoint(): Promise<{
  sequence: number; key_id: string; integrity_mac: string; checkpoint_mac: string;
} | null> {
  return JSON.parse(await native.createSecurityAuditCheckpoint()) as {
    sequence: number; key_id: string; integrity_mac: string; checkpoint_mac: string;
  } | null;
}

export function activeAuditIntegrityKeyId(): string {
  return native.activeAuditIntegrityKeyId();
}

export async function latestSecurityAuditKeyId(): Promise<string | null> {
  return native.latestSecurityAuditKeyId();
}
