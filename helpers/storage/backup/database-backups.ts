import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  query,
  queryOne,
  backupDatabase,
  inspectDatabase,
  signPqcMessage,
  verifyPqcMessage,
} from "@/src/utility/database/libsql/database.js";
import { createRocksCheckpoint, openRocksDb, verifyRocksCheckpoint } from "@/src/utility/database/rocksdb/rocksdb.js";
import { activeBackupEncryptionKeyId, decryptBackupFile, encryptBackupFile } from "@/helpers/storage/backup/backup-encryption.js";
import { logger } from "@/helpers/runtime/logger.js";
import { recordSecurityEvent } from "@/helpers/runtime/security-audit.js";
import type { BotConfig } from "@/helpers/runtime/config.js";

export interface DatabaseBackupRecord {
  id: string;
  object_key: string;
  sha256: string;
  size_bytes: string | number;
  status: "creating" | "verified" | "failed";
  verification_error: string | null;
  created_by: string;
  created_at: Date;
  verified_at: Date | null;
  rehearsal_status: "not_run" | "passed" | "failed";
  rehearsal_error: string | null;
  rehearsal_at: Date | null;
  encryption_key_id: string | null;
  offsite_status: "not_configured" | "pending" | "uploaded" | "failed";
  offsite_path: string | null;
  expires_at: Date | null;
}

const MAX_BACKUP_BYTES = 8 * 1024 * 1024 * 1024;
const BACKUP_PROCESS_TIMEOUT_MS = 10 * 60 * 1000;
const BACKUP_MANIFEST_CONTEXT = "database-backup-manifest:v2";

interface BackupManifestPayload {
  format: "lemegeton-database-backup";
  version: 2;
  created_at: string;
  database: { file: "bot.db"; size_bytes: number };
  rocksdb: { directory: "objects"; file_count: number; size_bytes: number };
}

interface SignedBackupManifest extends BackupManifestPayload {
  signature: string;
}

interface VerifiedBackupManifest {
  format: "lemegeton-database-backup";
  version: 1 | 2;
  database: { file: "bot.db"; size_bytes: number };
  rocksdb: { directory: "objects"; file_count: number; size_bytes: number };
}

export function canonicalBackupManifest(manifest: BackupManifestPayload): string {
  return JSON.stringify({
    format: manifest.format,
    version: manifest.version,
    created_at: manifest.created_at,
    database: {
      file: manifest.database.file,
      size_bytes: manifest.database.size_bytes,
    },
    rocksdb: {
      directory: manifest.rocksdb.directory,
      file_count: manifest.rocksdb.file_count,
      size_bytes: manifest.rocksdb.size_bytes,
    },
  });
}

function signBackupManifest(manifest: BackupManifestPayload): SignedBackupManifest {
  return {
    ...manifest,
    signature: signPqcMessage(BACKUP_MANIFEST_CONTEXT, canonicalBackupManifest(manifest)),
  };
}

function verifyBackupManifest(value: unknown): VerifiedBackupManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The backup manifest is invalid or unsupported.");
  }
  const manifest = value as Partial<SignedBackupManifest>;
  if (manifest.format !== "lemegeton-database-backup"
    || manifest.version !== 2
    || typeof manifest.created_at !== "string"
    || !Number.isFinite(Date.parse(manifest.created_at))
    || !manifest.database
    || manifest.database.file !== "bot.db"
    || !Number.isSafeInteger(manifest.database.size_bytes)
    || !manifest.rocksdb
    || manifest.rocksdb.directory !== "objects"
    || !Number.isSafeInteger(manifest.rocksdb.file_count)
    || !Number.isSafeInteger(manifest.rocksdb.size_bytes)
    || typeof manifest.signature !== "string") {
    throw new Error("The signed backup manifest is invalid or unsupported.");
  }

  const unsigned: BackupManifestPayload = {
    format: manifest.format,
    version: manifest.version,
    created_at: manifest.created_at,
    database: { file: manifest.database.file, size_bytes: manifest.database.size_bytes },
    rocksdb: {
      directory: manifest.rocksdb.directory,
      file_count: manifest.rocksdb.file_count,
      size_bytes: manifest.rocksdb.size_bytes,
    },
  };
  let valid = false;
  try {
    valid = verifyPqcMessage(BACKUP_MANIFEST_CONTEXT, canonicalBackupManifest(unsigned), manifest.signature);
  } catch {
    valid = false;
  }
  if (!valid) throw new Error("The backup manifest signature is invalid or its signing key is unavailable.");
  return {
    format: unsigned.format,
    version: unsigned.version,
    database: unsigned.database,
    rocksdb: unsigned.rocksdb,
  };
}

function readLegacyBackupManifest(value: unknown): VerifiedBackupManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The backup manifest is invalid or unsupported.");
  }
  const manifest = value as {
    format?: unknown;
    version?: unknown;
    database?: { file?: unknown; size_bytes?: unknown };
    rocksdb?: { directory?: unknown; file_count?: unknown; size_bytes?: unknown };
  };
  if (manifest.format !== "lemegeton-database-backup"
    || manifest.version !== 1
    || manifest.database?.file !== "bot.db"
    || !Number.isSafeInteger(manifest.database.size_bytes)
    || manifest.rocksdb?.directory !== "objects"
    || !Number.isSafeInteger(manifest.rocksdb.file_count)
    || !Number.isSafeInteger(manifest.rocksdb.size_bytes)) {
    throw new Error("The legacy backup manifest is invalid or unsupported.");
  }
  return {
    format: "lemegeton-database-backup",
    version: 1,
    database: { file: "bot.db", size_bytes: manifest.database.size_bytes as number },
    rocksdb: {
      directory: "objects",
      file_count: manifest.rocksdb.file_count as number,
      size_bytes: manifest.rocksdb.size_bytes as number,
    },
  };
}

export function databaseBackupObjectKey(id: string, createdAt: Date): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error("A valid backup UUID is required.");
  }
  if (!Number.isFinite(createdAt.getTime())) throw new Error("The backup date is invalid.");
  const month = createdAt.toISOString().slice(0, 7);
  return `database-backups/${month.slice(0, 4)}/${month.slice(5, 7)}/${id}.tar.gz.enc`;
}

export function databaseRehearsalName(id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error("A valid backup UUID is required for a restore rehearsal.");
  }
  return "lemegeton_rehearsal_" + randomUUID().replace(/-/g, "");
}

function backupFilePath(config: BotConfig, key: string): string {
  if (!/^database-backups\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.tar\.gz(?:\.enc)?$/i.test(key)) {
    throw new Error("The stored backup path is invalid.");
  }
  const root = resolve(config.backupDirectory);
  const file = resolve(root, key);
  const relativePath = relative(root, file);
  if (!relativePath || relativePath === ".." || relativePath.startsWith(".." + sep) || isAbsolute(relativePath)) {
    throw new Error("The stored backup path escapes the configured backup directory.");
  }
  return file;
}

async function ensureBackupDirectory(config: BotConfig): Promise<void> {
  const root = resolve(config.backupDirectory);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const details = await lstat(root);
  if (details.isSymbolicLink() || !details.isDirectory()) {
    throw new Error("BACKUP_DIRECTORY must be a real directory, not a symlink or file.");
  }
  await chmod(root, 0o700);
}

function runProcess(binary: string, args: string[], timeoutMs = BACKUP_PROCESS_TIMEOUT_MS): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolvePromise(stdout);
    };
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error(binary + " exceeded the backup process time limit."));
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      stdout += String(chunk);
      if (stdout.length > 2 * 1024 * 1024) {
        child.kill("SIGKILL");
        finish(new Error(binary + " returned more output than expected."));
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-4_000); });
    child.once("error", error => finish(new Error(binary + " could not start: " + error.message)));
    child.once("close", code => {
      if (code === 0) finish();
      else finish(new Error(binary + " exited with code " + String(code) + (stderr ? ": " + stderr.trim() : ".")));
    });
  });
}

async function hashFile(path: string): Promise<string> {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk as Buffer);
  return digest.digest("hex");
}

async function validateArchiveEntries(archivePath: string): Promise<void> {
  const listing = await runProcess("tar", ["-tzf", archivePath]);
  const entries = listing.split("\n").map(path => path.trim()).filter(Boolean);
  if (!entries.length || entries.length > 100_000 || new Set(entries).size !== entries.length) {
    throw new Error("The database backup archive has an invalid or duplicated file listing.");
  }

  const verbose = await runProcess("tar", ["-tvzf", archivePath]);
  const types = verbose.split("\n").filter(Boolean);
  if (types.length !== entries.length || types.some(line => line[0] !== "-" && line[0] !== "d")) {
    throw new Error("The database backup archive may contain only regular files and directories.");
  }

  for (const entry of entries) {
    const normalized = entry.replace(/\/$/, "");
    if (normalized.startsWith("/") || normalized.includes("\\")
      || normalized.split("/").some(part => !part || part === "." || part === "..")) {
      throw new Error("The database backup archive contains an unsafe file path.");
    }
    if (normalized !== "manifest.json" && normalized !== "bot.db"
      && normalized !== "objects" && !normalized.startsWith("objects/")) {
      throw new Error("The database backup archive contains an unexpected file.");
    }
  }
  if (entries.filter(entry => entry === "manifest.json").length !== 1
    || !entries.includes("bot.db") || !entries.includes("objects/")) {
    throw new Error("The backup must contain one manifest, the libSQL database and the RocksDB checkpoint.");
  }
}

async function readVerifiedArchiveManifest(archivePath: string): Promise<VerifiedBackupManifest> {
  await validateArchiveEntries(archivePath);
  const manifestJson = await runProcess("tar", ["-xOzf", archivePath, "manifest.json"]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestJson);
  } catch {
    throw new Error("The backup manifest is not valid JSON.");
  }
  const version = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as { version?: unknown }).version
    : undefined;
  return version === 1 ? readLegacyBackupManifest(parsed) : verifyBackupManifest(parsed);
}

async function extractVerifiedArchive(archivePath: string, directory: string): Promise<void> {
  await validateArchiveEntries(archivePath);
  await runProcess("tar", ["-xzf", archivePath, "--no-same-owner", "--no-same-permissions", "-C", directory]);
}

async function directorySnapshot(path: string): Promise<{ fileCount: number; sizeBytes: number }> {
  const pending = [path];
  let fileCount = 0;
  let sizeBytes = 0;
  while (pending.length && fileCount < 100_000) {
    const current = pending.pop()!;
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) throw new Error("The backup contains a symbolic link.");
      const child = join(current, entry.name);
      if (entry.isDirectory()) pending.push(child);
      else if (entry.isFile()) {
        const details = await stat(child);
        fileCount += 1;
        sizeBytes += details.size;
      }
    }
  }
  if (pending.length) throw new Error("The RocksDB checkpoint contains too many files.");
  return { fileCount, sizeBytes };
}

async function verifyArchive(archivePath: string, expectedDigest: string, expectedSize: number): Promise<number> {
  const file = await stat(archivePath);
  if (!file.isFile() || file.size < 1 || file.size !== expectedSize || file.size > MAX_BACKUP_BYTES) {
    throw new Error("The backup file size does not match its stored metadata or exceeds the archive limit.");
  }
  if (await hashFile(archivePath) !== expectedDigest) {
    throw new Error("The backup SHA-256 digest does not match its stored metadata.");
  }

  const directory = await mkdtemp(join(tmpdir(), "lemegeton-backup-verify-"));
  try {
    const extraction = join(directory, "restore");
    await mkdir(extraction, { mode: 0o700 });
    let readableArchive = archivePath;
    if (archivePath.endsWith(".enc")) {
      readableArchive = join(directory, "restore.tar.gz");
      await decryptBackupFile(archivePath, readableArchive);
    }
    const manifest = await readVerifiedArchiveManifest(readableArchive);
    await extractVerifiedArchive(readableArchive, extraction);
    const databasePath = join(extraction, "bot.db");
    const objectsPath = join(extraction, "objects");
    const databaseSize = (await stat(databasePath)).size;
    const rocksSnapshot = await directorySnapshot(objectsPath);
    if (!Number.isSafeInteger(manifest.database.size_bytes) || manifest.database.size_bytes !== databaseSize
      || !Number.isSafeInteger(manifest.rocksdb.file_count) || manifest.rocksdb.file_count !== rocksSnapshot.fileCount
      || !Number.isSafeInteger(manifest.rocksdb.size_bytes) || manifest.rocksdb.size_bytes !== rocksSnapshot.sizeBytes) {
      throw new Error("The backup manifest does not match the extracted storage components.");
    }
    const inspection = await inspectDatabase(databasePath);
    if (inspection.integrity !== "ok" || inspection.tableCount < 1) {
      throw new Error("The restored libSQL database failed its integrity check.");
    }
    const objects = await readdir(objectsPath);
    if (!objects.includes("CURRENT") || !objects.some(name => name.startsWith("MANIFEST-"))) {
      throw new Error("The restored RocksDB checkpoint is incomplete.");
    }
    await verifyRocksCheckpoint(objectsPath);
    return inspection.tableCount;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function listDatabaseBackups(limit = 5): Promise<DatabaseBackupRecord[]> {
  const boundedLimit = Math.max(1, Math.min(20, Math.floor(limit) || 5));
  return query<DatabaseBackupRecord>(
    "SELECT id, object_key, sha256, size_bytes, status, verification_error, created_by, created_at, verified_at, " +
    "rehearsal_status, rehearsal_error, rehearsal_at, encryption_key_id, offsite_status, offsite_path, expires_at " +
    "FROM bot_database_backups ORDER BY created_at DESC LIMIT $1",
    [boundedLimit],
  );
}

async function getBackup(id: string): Promise<DatabaseBackupRecord> {
  const row = await queryOne<DatabaseBackupRecord>(
    "SELECT id, object_key, sha256, size_bytes, status, verification_error, created_by, created_at, verified_at, " +
    "rehearsal_status, rehearsal_error, rehearsal_at, encryption_key_id, offsite_status, offsite_path, expires_at FROM bot_database_backups WHERE id = $1",
    [id],
  );
  if (!row) throw new Error("That database backup was not found.");
  return row;
}

async function updateBackupStatus(
  id: string,
  status: "verified" | "failed",
  digest?: string,
  size?: number,
  error?: string,
): Promise<void> {
  await query(
    "UPDATE bot_database_backups SET status = $2, sha256 = COALESCE($3, sha256), " +
    "size_bytes = COALESCE($4, size_bytes), verification_error = $5, " +
    "verified_at = CASE WHEN $2 = 'verified' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = $1",
    [id, status, digest ?? null, size ?? null, error?.slice(0, 2_000) ?? null],
  );
}


async function uploadOffsiteBackup(config: BotConfig, archivePath: string, objectKey: string, digest: string): Promise<void> {
  if (!config.backupOffsiteUrl || !config.backupOffsiteToken) return;
  const keyPath = objectKey.split("/").map(encodeURIComponent).join("/");
  const target = new URL(keyPath, config.backupOffsiteUrl.replace(/\/$/, "") + "/");
  const body = Readable.toWeb(createReadStream(archivePath)) as ReadableStream<Uint8Array>;
  const response = await fetch(target, {
    method: "PUT",
    headers: {
      authorization: "Bearer " + config.backupOffsiteToken,
      "content-type": "application/vnd.lemegeton.encrypted-backup",
      "x-content-sha256": digest,
    },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(BACKUP_PROCESS_TIMEOUT_MS),
    duplex: "half",
  } as RequestInit);
  if (!response.ok) throw new Error("The off-site endpoint rejected the encrypted backup (HTTP " + response.status + ").");
}

async function deleteOffsiteBackup(config: BotConfig, objectKey: string): Promise<void> {
  if (!config.backupOffsiteUrl || !config.backupOffsiteToken) {
    throw new Error("Remote deletion requires the configured backup destination.");
  }
  const keyPath = objectKey.split("/").map(encodeURIComponent).join("/");
  const target = new URL(keyPath, config.backupOffsiteUrl.replace(/\/$/, "") + "/");
  const response = await fetch(target, {
    method: "DELETE",
    headers: { authorization: "Bearer " + config.backupOffsiteToken },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok && response.status !== 404) {
    throw new Error("The off-site endpoint did not confirm deletion (HTTP " + response.status + ").");
  }
}

async function updateOffsiteStatus(
  id: string,
  status: "uploaded" | "failed",
  objectKey: string | null,
  error?: string,
): Promise<void> {
  await query(
    "UPDATE bot_database_backups SET offsite_status=$2,offsite_path=$3," +
    " verification_error=CASE WHEN $2='failed' THEN $4 ELSE verification_error END WHERE id=$1",
    [id, status, objectKey, error?.slice(0, 1000) ?? null],
  );
}

 
export async function pruneDatabaseBackups(config: BotConfig): Promise<number> {
  const minimumLocalBackups = 3;
  const [expired, total] = await Promise.all([
    query<{ id: string; object_key: string; offsite_status: string }>(
      "SELECT id,object_key,offsite_status FROM bot_database_backups WHERE status='verified'" +
      " AND expires_at IS NOT NULL" +
      " AND CAST(strftime('%s',expires_at) AS INTEGER) <= CAST(strftime('%s','now') AS INTEGER)" +
      " ORDER BY created_at ASC LIMIT 100",
    ),
    queryOne<{ count: number }>(
      "SELECT COUNT(*) AS count FROM bot_database_backups WHERE status='verified'",
    ),
  ]);
  const retained = Math.max(0, Number(total?.count) || 0);
  const removedBackups: Array<{ id: string; offsite_status: string }> = [];
  for (const backup of expired) {
    if (retained - removedBackups.length <= minimumLocalBackups) break;
    try {
      if (backup.offsite_status === "uploaded") {
        if (!config.backupOffsiteUrl || !config.backupOffsiteToken) continue;
        await deleteOffsiteBackup(config, backup.object_key);
      } else if (backup.offsite_status !== "not_configured" || config.backupOffsiteUrl) {
        continue;
      }
      await rm(backupFilePath(config, backup.object_key), { force: true });
      removedBackups.push({ id: backup.id, offsite_status: backup.offsite_status });
    } catch (error) {
      logger.warn("Expired backup retained because cleanup was not confirmed", {
        backupId: backup.id,
        reason: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  if (removedBackups.length === 0) return 0;
  const conditions = removedBackups.map((_, index) =>
    "(id=$" + (index * 2 + 1) + " AND offsite_status=$" + (index * 2 + 2) + ")",
  );
  const parameters = removedBackups.flatMap(backup => [backup.id, backup.offsite_status]);
  try {
    const deleted = await query<{ id: string }>(
      "DELETE FROM bot_database_backups WHERE status='verified' AND (" +
      conditions.join(" OR ") + ") RETURNING id",
      parameters,
    );
    return deleted.length;
  } catch (error) {
    logger.warn("Backup files were pruned but their metadata records could not be removed", {
      backupCount: removedBackups.length,
      reason: error instanceof Error ? error.message : "Unknown error",
    });
    return 0;
  }
}

export async function createDatabaseBackup(config: BotConfig, createdBy: string): Promise<DatabaseBackupRecord> {
  await ensureBackupDirectory(config);
  const id = randomUUID();
  const objectKey = databaseBackupObjectKey(id, new Date());
  const archivePath = backupFilePath(config, objectKey);
  await mkdir(dirname(archivePath), { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-storage-backup-"));
  const databasePath = join(directory, "bot.db");
  const objectsPath = join(directory, "objects");
  const plainArchivePath = join(directory, "backup.tar.gz");
  const encryptionKeyId = activeBackupEncryptionKeyId();
  const expiresAt = new Date(Date.now() + config.backupRetentionDays * 24 * 60 * 60 * 1000).toISOString();

  await query(
    "INSERT INTO bot_database_backups (id, object_key, sha256, size_bytes, created_by, status, encryption_key_id, offsite_status, expires_at) " +
    "VALUES ($1,$2,$3,0,$4,'creating',$5,$6,$7)",
    [id, objectKey, "0".repeat(64), createdBy, encryptionKeyId, config.backupOffsiteUrl ? "pending" : "not_configured", expiresAt],
  );

  try {
    await backupDatabase(databasePath);
    await openRocksDb(config.rocksDbPath);
    await createRocksCheckpoint(objectsPath);
    const databaseSize = (await stat(databasePath)).size;
    const rocksSnapshot = await directorySnapshot(objectsPath);
    const manifest = signBackupManifest({
      format: "lemegeton-database-backup",
      version: 2,
      created_at: new Date().toISOString(),
      database: { file: "bot.db", size_bytes: databaseSize },
      rocksdb: { directory: "objects", file_count: rocksSnapshot.fileCount, size_bytes: rocksSnapshot.sizeBytes },
    });
    await writeFile(join(directory, "manifest.json"), JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
    await runProcess("tar", ["-czf", plainArchivePath, "-C", directory, "bot.db", "objects", "manifest.json"]);
    await encryptBackupFile(plainArchivePath, archivePath);
    await chmod(archivePath, 0o600);
    const file = await stat(archivePath);
    const digest = await hashFile(archivePath);
    await verifyArchive(archivePath, digest, file.size);
    await updateBackupStatus(id, "verified", digest, file.size);
    await recordSecurityEvent({
      event_type: "backup.created", severity: "info", actor_id: createdBy, guild_id: null,
      resource_type: "database-backup", resource_id: id, outcome: "success",
      correlation_id: id, attributes: { size_bytes: String(file.size) },
    }).catch(error => logger.error("Could not persist the verified backup audit event", {
      backupId: id, reason: error instanceof Error ? error.message : "Unknown error",
    }));
    if (config.backupOffsiteUrl && config.backupOffsiteToken) {
      try {
        await uploadOffsiteBackup(config, archivePath, objectKey, digest);
        await updateOffsiteStatus(id, "uploaded", objectKey);
      } catch (error) {
        await updateOffsiteStatus(id, "failed", null, error instanceof Error ? error.message : "Off-site upload failed.");
        logger.error("Encrypted backup was verified locally but its off-site copy failed", {
          backupId: id,
          reason: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }
    await pruneDatabaseBackups(config);
    return await getBackup(id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown backup failure.";
    await rm(archivePath, { force: true }).catch(() => undefined);
    await updateBackupStatus(id, "failed", undefined, undefined, message).catch(() => undefined);
    await recordSecurityEvent({
      event_type: "backup.creation.failed", severity: "error", actor_id: createdBy, guild_id: null,
      resource_type: "database-backup", resource_id: id, outcome: "failure",
      correlation_id: id, attributes: {},
    }).catch(auditError => logger.error("Could not persist the backup creation failure audit event", {
      backupId: id, reason: auditError instanceof Error ? auditError.message : "Unknown error",
    }));
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function verifyDatabaseBackup(id: string, config: BotConfig): Promise<DatabaseBackupRecord> {
  const backup = await getBackup(id);
  const archivePath = backupFilePath(config, backup.object_key);
  try {
    const size = Number(backup.size_bytes);
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BACKUP_BYTES) {
      throw new Error("Backup size metadata is invalid.");
    }
    await verifyArchive(archivePath, backup.sha256, size);
    await updateBackupStatus(backup.id, "verified", backup.sha256, size);
    await recordSecurityEvent({
      event_type: "backup.verified", severity: "info", actor_id: null, guild_id: null,
      resource_type: "database-backup", resource_id: backup.id, outcome: "success",
      correlation_id: backup.id, attributes: { size_bytes: String(size) },
    }).catch(error => logger.error("Could not persist the backup verification audit event", {
      backupId: backup.id, reason: error instanceof Error ? error.message : "Unknown error",
    }));
    return await getBackup(id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown backup verification failure.";
    await updateBackupStatus(backup.id, "failed", undefined, undefined, message).catch(() => undefined);
    await recordSecurityEvent({
      event_type: "backup.verified", severity: "error", actor_id: null, guild_id: null,
      resource_type: "database-backup", resource_id: backup.id, outcome: "failure",
      correlation_id: backup.id, attributes: {},
    }).catch(auditError => logger.error("Could not persist the backup verification failure audit event", {
      backupId: backup.id, reason: auditError instanceof Error ? auditError.message : "Unknown error",
    }));
    throw error;
  }
}

 
export async function rehearseDatabaseBackup(
  id: string,
  config: BotConfig,
): Promise<{ backupId: string; databaseName: string; tableCount: number }> {
  const backup = await getBackup(id);
  if (backup.status !== "verified") {
    throw new Error("Only a verified backup can be used for a restore rehearsal.");
  }
  const archivePath = backupFilePath(config, backup.object_key);
  try {
    const size = Number(backup.size_bytes);
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BACKUP_BYTES) {
      throw new Error("Backup size metadata is invalid.");
    }
    const tableCount = await verifyArchive(archivePath, backup.sha256, size);
    await query(
      "UPDATE bot_database_backups SET rehearsal_status = 'passed', rehearsal_error = NULL, rehearsal_at = CURRENT_TIMESTAMP WHERE id = $1",
      [id],
    );
    await recordSecurityEvent({
      event_type: "backup.restore.rehearsed", severity: "info", actor_id: null, guild_id: null,
      resource_type: "database-backup", resource_id: id, outcome: "success",
      correlation_id: id, attributes: { size_bytes: String(size) },
    }).catch(error => logger.error("Could not persist the backup restore rehearsal audit event", {
      backupId: id, reason: error instanceof Error ? error.message : "Unknown error",
    }));
    return { backupId: id, databaseName: databaseRehearsalName(id), tableCount };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown restore rehearsal failure.";
    await query(
      "UPDATE bot_database_backups SET rehearsal_status = 'failed', rehearsal_error = $2, rehearsal_at = CURRENT_TIMESTAMP WHERE id = $1",
      [id, message.slice(0, 2_000)],
    ).catch(() => undefined);
    await recordSecurityEvent({
      event_type: "backup.restore.failed", severity: "error", actor_id: null, guild_id: null,
      resource_type: "database-backup", resource_id: id, outcome: "failure",
      correlation_id: id, attributes: {},
    }).catch(auditError => logger.error("Could not persist the backup restore failure audit event", {
      backupId: id, reason: auditError instanceof Error ? auditError.message : "Unknown error",
    }));
    throw error;
  }
}
