import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { chmod, mkdir, lstat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { withTelemetrySpan } from "@/helpers/runtime/telemetry.js";
import {
  pqcActiveKeyId as activePqcKemKeyId,
  unwrapPqcSecret,
  wrapPqcSecret,
  type PqcWrappedSecret,
} from "@/src/utility/database/libsql/libsql-client.js";

interface RocksNativeStore {
  putObject(key: string, bytes: Buffer, metadata: string): Promise<void>;
  putChunk(key: string, index: number, bytes: Buffer): Promise<void>;
  finishObject(key: string, sizeBytes: number, chunkCount: number, metadata: string): Promise<void>;
  getObject(key: string): Promise<Buffer | null>;
  getObjectInfo(key: string): Promise<string | null>;
  readChunk(key: string, index: number): Promise<Buffer | null>;
  deleteObject(key: string): Promise<void>;
  createCheckpoint(path: string): Promise<void>;
  listObjectKeys(): Promise<string[]>;
  replaceObject(temporaryKey: string, destinationKey: string): Promise<void>;
  close(): void;
}

interface RocksNativeModule {
  RocksStore: new (path: string) => RocksNativeStore;
}

export interface RocksObjectInfo {
  sizeBytes: number;
  chunkCount: number;
  metadata: Record<string, unknown>;
}

interface StoredPqcMetadata {
  version: 2;
  keyId: string;
  kemCiphertext: string;
  wrappedNonce: string;
  wrappedCiphertext: string;
  metadataNonce: string;
  metadataCiphertext: string;
}

interface LoadedRocksObject {
  info: RocksObjectInfo;
  dataKey: Buffer | null;
  keyId: string | null;
}

const require = createRequire(resolve(process.cwd(), "package.json"));
const native = require(resolve(process.cwd(), "build/Release/lemegeton_rocksdb.node")) as RocksNativeModule;
const chunkSize = 1024 * 1024;
const nonceBytes = 12;
const tagBytes = 16;
const encryptedChunkOverhead = nonceBytes + tagBytes;
const encryptedChunkPayloadBytes = chunkSize - encryptedChunkOverhead;
const maximumEncryptedObjectBytes = encryptedChunkPayloadBytes * 256;
const pqcMetadataKey = "__lemegeton_pqc_v2";
let instance: RocksNativeStore | undefined;
let activePath = "";

function safeKey(key: string): string {
  if (!key || key.length > 512 || key.startsWith("/") || key.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("The RocksDB object key is invalid.");
  }
  return key;
}

function objectAad(key: string, purpose: string, index?: number): Buffer {
  return Buffer.from(
    index === undefined
      ? "Lemegeton.RocksDB.Object.v2\0" + key + "\0" + purpose
      : "Lemegeton.RocksDB.Object.v2\0" + key + "\0" + purpose + "\0" + index,
    "utf8",
  );
}

function encryptPayload(dataKey: Buffer, key: string, purpose: string, bytes: Buffer, index?: number): Buffer {
  const nonce = randomBytes(nonceBytes);
  const cipher = createCipheriv("chacha20-poly1305", dataKey, nonce, { authTagLength: tagBytes });
  cipher.setAAD(objectAad(key, purpose, index), { plaintextLength: bytes.length });
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([nonce, encrypted, cipher.getAuthTag()]);
}

function decryptPayload(dataKey: Buffer, key: string, purpose: string, envelope: Buffer, index?: number): Buffer {
  if (envelope.length < encryptedChunkOverhead) {
    throw new Error("A RocksDB encrypted value is truncated.");
  }
  const nonce = envelope.subarray(0, nonceBytes);
  const tag = envelope.subarray(envelope.length - tagBytes);
  const ciphertext = envelope.subarray(nonceBytes, envelope.length - tagBytes);
  const decipher = createDecipheriv("chacha20-poly1305", dataKey, nonce, { authTagLength: tagBytes });
  decipher.setAAD(objectAad(key, purpose, index), { plaintextLength: ciphertext.length });
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("A RocksDB object failed authenticated decryption.");
  }
}

function encodeProtectedMetadata(key: string, metadata: Record<string, unknown>, dataKey: Buffer): string {
  if (Object.hasOwn(metadata, pqcMetadataKey)) {
    throw new Error("RocksDB metadata contains a reserved internal field.");
  }
  const plaintext = Buffer.from(JSON.stringify(metadata), "utf8");
  if (plaintext.length > 64 * 1024) throw new Error("RocksDB metadata exceeds the 64 KB limit.");
  const wrapped = wrapPqcSecret(dataKey, "rocksdb-object-key:" + key);
  const encryptedMetadata = encryptPayload(dataKey, key, "metadata", plaintext);
  const stored: StoredPqcMetadata = {
    version: 2,
    keyId: wrapped.keyId,
    kemCiphertext: wrapped.kemCiphertext,
    wrappedNonce: wrapped.nonce,
    wrappedCiphertext: wrapped.ciphertext,
    metadataNonce: encryptedMetadata.subarray(0, nonceBytes).toString("base64url"),
    metadataCiphertext: encryptedMetadata.subarray(nonceBytes).toString("base64url"),
  };
  return JSON.stringify({ [pqcMetadataKey]: stored });
}

async function loadObjectRecord(key: string): Promise<LoadedRocksObject | null> {
  const raw = await store().getObjectInfo(key);
  if (raw === null) return null;
  let parsed: { sizeBytes?: unknown; chunkCount?: unknown; metadata?: unknown };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    throw new Error("RocksDB object metadata is corrupt.");
  }
  if (!Number.isSafeInteger(parsed.sizeBytes) || Number(parsed.sizeBytes) < 1
    || !Number.isInteger(parsed.chunkCount) || Number(parsed.chunkCount) < 1
    || Number(parsed.chunkCount) > 256
    || parsed.metadata === null || typeof parsed.metadata !== "object" || Array.isArray(parsed.metadata)) {
    throw new Error("RocksDB object metadata is incomplete.");
  }

  const storedMetadata = parsed.metadata as Record<string, unknown>;
  const protectedValue = storedMetadata[pqcMetadataKey];
  if (protectedValue === undefined) {
    // Read-only compatibility for objects written before the PQC RocksDB envelope.
    return {
      info: {
        sizeBytes: Number(parsed.sizeBytes),
        chunkCount: Number(parsed.chunkCount),
        metadata: storedMetadata,
      },
      dataKey: null,
      keyId: null,
    };
  }
  if (protectedValue === null || typeof protectedValue !== "object" || Array.isArray(protectedValue)) {
    throw new Error("RocksDB PQC metadata is malformed.");
  }
  const envelope = protectedValue as Partial<StoredPqcMetadata>;
  if (envelope.version !== 2
    || typeof envelope.keyId !== "string"
    || typeof envelope.kemCiphertext !== "string"
    || typeof envelope.wrappedNonce !== "string"
    || typeof envelope.wrappedCiphertext !== "string"
    || typeof envelope.metadataNonce !== "string"
    || typeof envelope.metadataCiphertext !== "string") {
    throw new Error("RocksDB PQC metadata is incomplete or unsupported.");
  }

  const wrapped: PqcWrappedSecret = {
    keyId: envelope.keyId,
    kemCiphertext: envelope.kemCiphertext,
    nonce: envelope.wrappedNonce,
    ciphertext: envelope.wrappedCiphertext,
  };
  const dataKey = unwrapPqcSecret(wrapped, "rocksdb-object-key:" + key);
  if (dataKey.length !== 32) {
    dataKey.fill(0);
    throw new Error("The RocksDB object data key has an invalid length.");
  }
  try {
    const metadataEnvelope = Buffer.concat([
      Buffer.from(envelope.metadataNonce, "base64url"),
      Buffer.from(envelope.metadataCiphertext, "base64url"),
    ]);
    const plaintext = decryptPayload(dataKey, key, "metadata", metadataEnvelope);
    const metadata = JSON.parse(plaintext.toString("utf8")) as unknown;
    if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) {
      throw new Error("RocksDB object metadata is not a JSON object.");
    }
    return {
      info: {
        sizeBytes: Number(parsed.sizeBytes),
        chunkCount: Number(parsed.chunkCount),
        metadata: metadata as Record<string, unknown>,
      },
      dataKey,
      keyId: envelope.keyId,
    };
  } catch (error) {
    dataKey.fill(0);
    throw error;
  }
}

export async function openRocksDb(path: string): Promise<void> {
  const target = resolve(path);
  if (instance && activePath === target) return;
  if (instance) {
    instance.close();
    instance = undefined;
  }
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await mkdir(target, { recursive: true, mode: 0o700 });
  const details = await lstat(target);
  if (details.isSymbolicLink() || !details.isDirectory()) {
    throw new Error("ROCKSDB_PATH must be a real directory.");
  }
  await chmod(target, 0o700);
  instance = new native.RocksStore(target);
  activePath = target;
  try {
    await migrateLegacyRocksObjects();
  } catch (error) {
    instance.close();
    instance = undefined;
    activePath = "";
    throw error;
  }
}

function store(): RocksNativeStore {
  if (!instance) throw new Error("RocksDB has not been opened. Configure media storage before accessing objects.");
  return instance;
}

export async function putRocksObject(
  key: string,
  bytes: Buffer,
  metadata: Record<string, unknown>,
): Promise<void> {
  return withTelemetrySpan("napi.rocksdb.put", { "db.system.name": "rocksdb" }, async () => {
  const target = safeKey(key);
  if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > maximumEncryptedObjectBytes) {
    throw new Error("PQC-encrypted RocksDB objects must contain between 1 byte and the encrypted 256 MiB limit.");
  }
  const dataKey = randomBytes(32);
  try {
    const encoded = encodeProtectedMetadata(target, metadata, dataKey);
    const chunks = Math.ceil(bytes.length / encryptedChunkPayloadBytes);
    for (let index = 0; index < chunks; index += 1) {
      const plaintext = bytes.subarray(
        index * encryptedChunkPayloadBytes,
        Math.min(bytes.length, (index + 1) * encryptedChunkPayloadBytes),
      );
      await store().putChunk(target, index, encryptPayload(dataKey, target, "chunk", plaintext, index));
    }
    await store().finishObject(target, bytes.length, chunks, encoded);
  } catch (error) {
    await store().deleteObject(target).catch(() => undefined);
    throw error;
  } finally {
    dataKey.fill(0);
  }
  });
}

async function writeRocksObjectStream(
  storageKey: string,
  contextKey: string,
  source: AsyncIterable<Uint8Array>,
  metadata: Record<string, unknown>,
  maximumBytes: number,
): Promise<{ sizeBytes: number; sha256: string }> {
  const target = safeKey(storageKey);
  const cryptoContextKey = safeKey(contextKey);
  const { createHash } = await import("node:crypto");
  const digest = createHash("sha256");
  const dataKey = randomBytes(32);
  let pending = Buffer.alloc(0);
  let size = 0;
  let index = 0;
  const maximum = Math.min(maximumBytes, maximumEncryptedObjectBytes);
  const writeChunk = async (chunk: Buffer) => {
    await store().putChunk(target, index, encryptPayload(dataKey, cryptoContextKey, "chunk", chunk, index));
    index += 1;
  };

  try {
    const encoded = encodeProtectedMetadata(cryptoContextKey, metadata, dataKey);
    for await (const piece of source) {
      const bytes = Buffer.from(piece);
      size += bytes.length;
      if (size > maximum) throw new Error("The streamed PQC-encrypted RocksDB object exceeds its configured size limit.");
      digest.update(bytes);
      pending = pending.length ? Buffer.concat([pending, bytes]) : bytes;
      while (pending.length >= encryptedChunkPayloadBytes) {
        await writeChunk(pending.subarray(0, encryptedChunkPayloadBytes));
        pending = pending.subarray(encryptedChunkPayloadBytes);
      }
    }
    if (!size) throw new Error("The streamed RocksDB object is empty.");
    if (pending.length) await writeChunk(pending);
    await store().finishObject(target, size, index, encoded);
    return { sizeBytes: size, sha256: digest.digest("hex") };
  } catch (error) {
    await store().deleteObject(target).catch(() => undefined);
    throw error;
  } finally {
    dataKey.fill(0);
    pending.fill(0);
  }
}

export async function putRocksObjectStream(
  key: string,
  source: AsyncIterable<Uint8Array>,
  metadata: Record<string, unknown>,
  maximumBytes = 256 * 1024 * 1024,
): Promise<{ sizeBytes: number; sha256: string }> {
  return withTelemetrySpan("napi.rocksdb.put_stream", { "db.system.name": "rocksdb" }, async () => {
    const target = safeKey(key);
    return writeRocksObjectStream(target, target, source, metadata, maximumBytes);
  });
}

export async function getRocksObjectInfo(key: string): Promise<RocksObjectInfo | null> {
  return withTelemetrySpan("napi.rocksdb.info", { "db.system.name": "rocksdb" }, async () => {
    const record = await loadObjectRecord(safeKey(key));
    if (!record) return null;
    record.dataKey?.fill(0);
    return record.info;
  });
}

export async function* readRocksObjectStream(key: string): AsyncGenerator<Buffer> {
  const target = safeKey(key);
  const record = await loadObjectRecord(target);
  if (!record) return;
  const { info, dataKey } = record;
  let total = 0;
  try {
    for (let index = 0; index < info.chunkCount; index += 1) {
      const stored = await store().readChunk(target, index);
      if (!stored || stored.length < 1 || stored.length > chunkSize) {
        throw new Error("A RocksDB object chunk is missing or invalid.");
      }
      const chunk = dataKey
        ? decryptPayload(dataKey, target, "chunk", stored, index)
        : stored;
      if (!chunk.length || chunk.length > (dataKey ? encryptedChunkPayloadBytes : chunkSize)) {
        throw new Error("A RocksDB object chunk has an invalid decrypted size.");
      }
      total += chunk.length;
      yield chunk;
    }
    if (total !== info.sizeBytes) throw new Error("RocksDB object size does not match its metadata.");
  } finally {
    dataKey?.fill(0);
  }
}

export async function getRocksObject(key: string): Promise<Buffer | null> {
  return withTelemetrySpan("napi.rocksdb.get", { "db.system.name": "rocksdb" }, async () => {
    const parts: Buffer[] = [];
    for await (const chunk of readRocksObjectStream(key)) parts.push(chunk);
    return parts.length ? Buffer.concat(parts) : null;
  });
}

const rocksMigrationPrefix = ".lemegeton-migration";

export async function migrateLegacyRocksObjects(): Promise<{ scanned: number; migrated: number }> {
  const keys = await store().listObjectKeys();
  const abandoned = keys.filter(key => key.startsWith(rocksMigrationPrefix + "/"));
  for (const key of abandoned) {
    await store().deleteObject(key);
  }

  const activeKeyId = activePqcKemKeyId();
  const candidates = keys.filter(key => !key.startsWith(rocksMigrationPrefix + "/"));
  let migrated = 0;
  for (const key of candidates) {
    const record = await loadObjectRecord(key);
    if (!record) continue;
    if (record.dataKey && record.keyId === activeKeyId) {
      record.dataKey.fill(0);
      continue;
    }
    record.dataKey?.fill(0);

    const temporaryKey = rocksMigrationPrefix + "/" + randomBytes(16).toString("hex");
    try {
      await writeRocksObjectStream(
        temporaryKey,
        key,
        readRocksObjectStream(key),
        record.info.metadata,
        record.info.sizeBytes,
      );
      await store().replaceObject(temporaryKey, key);
      migrated += 1;
    } catch (error) {
      await store().deleteObject(temporaryKey).catch(() => undefined);
      throw new Error(
        "Could not migrate legacy RocksDB object '" + key + "' to authenticated PQC storage: " +
        (error instanceof Error ? error.message : "Unknown migration error"),
      );
    }
  }
  return { scanned: candidates.length, migrated };
}

export async function createRocksCheckpoint(path: string): Promise<void> {
  const target = resolve(path);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const details = await lstat(target).catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  });
  if (details) throw new Error("The RocksDB checkpoint destination already exists.");
  await store().createCheckpoint(target);
}

export async function deleteRocksObject(key: string): Promise<void> {
  await withTelemetrySpan("napi.rocksdb.delete", { "db.system.name": "rocksdb" }, () => store().deleteObject(safeKey(key)));
}

export function closeRocksDb(): void {
  instance?.close();
  instance = undefined;
  activePath = "";
}

/** Opens a disposable checkpoint with an independent native handle without touching the live store. */
export async function verifyRocksCheckpoint(path: string): Promise<void> {
  const target = resolve(path);
  const details = await lstat(target);
  if (details.isSymbolicLink() || !details.isDirectory()) {
    throw new Error("The RocksDB checkpoint must be a real directory.");
  }
  const verifier = new native.RocksStore(target);
  verifier.close();
}
