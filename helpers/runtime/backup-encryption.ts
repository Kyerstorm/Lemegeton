import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { appendFile, mkdir, open, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  activePqcKemKeyId,
  unwrapPqcSecret,
  validatePqcEncryptionConfig,
  wrapPqcSecret,
  type PqcWrappedSecret,
} from "../security/pqc.js";

const LEGACY_MAGIC = Buffer.from("LMBACK01");
const PQC_MAGIC = Buffer.from("LMBACK02");
const KEM_CIPHERTEXT_BYTES = 1088;
const KEM_NONCE_BYTES = 12;
const WRAPPED_KEY_BYTES = 32 + 16;
const FILE_NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_KEY_ID_BYTES = 32;
const BACKUP_KEY_CONTEXT = "backup-key-wrap:v2";

interface LegacyBackupKeyRing {
  activeId: string;
  keys: Map<string, Buffer>;
}

function legacyKeyRing(env: NodeJS.ProcessEnv = process.env): LegacyBackupKeyRing {
  const raw = env.DATABASE_ENCRYPTION_KEYS ?? "";
  const activeId = env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID ?? "";
  const keys = new Map<string, Buffer>();
  for (const entry of raw.split(",").map(value => value.trim()).filter(Boolean)) {
    const separator = entry.indexOf(":");
    if (separator <= 0) throw new Error("DATABASE_ENCRYPTION_KEYS contains an invalid entry.");
    const id = entry.slice(0, separator);
    const encoded = entry.slice(separator + 1);
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || !/^[a-fA-F0-9]{64}$/.test(encoded)) {
      throw new Error("DATABASE_ENCRYPTION_KEYS requires key IDs and 32-byte hexadecimal keys.");
    }
    if (keys.has(id)) throw new Error("DATABASE_ENCRYPTION_KEYS contains a duplicate key ID.");
    keys.set(id, Buffer.from(encoded, "hex"));
    if (keys.size > 8) throw new Error("At most eight legacy database encryption keys may be retained.");
  }
  if (!keys.has(activeId)) throw new Error("The active legacy database encryption key is missing from the key ring.");
  return { activeId, keys };
}

/** Retain this legacy key ring only to read existing v1 records and backup bundles. */
export function validateBackupEncryptionConfig(env: NodeJS.ProcessEnv = process.env): void {
  legacyKeyRing(env);
  validatePqcEncryptionConfig(env);
}

export function activeBackupEncryptionKeyId(): string {
  return activePqcKemKeyId();
}

export async function encryptBackupFile(source: string, destination: string): Promise<void> {
  const sourceDetails = await stat(source);
  if (!sourceDetails.isFile()) throw new Error("The backup source must be a regular file.");
  const dataKey = randomBytes(32);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  try {
    const wrapped = wrapPqcSecret(dataKey, BACKUP_KEY_CONTEXT);
    const keyId = Buffer.from(wrapped.keyId, "utf8");
    const kemCiphertext = Buffer.from(wrapped.kemCiphertext, "base64url");
    const wrapNonce = Buffer.from(wrapped.nonce, "base64url");
    const wrappedKey = Buffer.from(wrapped.ciphertext, "base64url");
    if (keyId.length < 1 || keyId.length > MAX_KEY_ID_BYTES
      || kemCiphertext.length !== KEM_CIPHERTEXT_BYTES
      || wrapNonce.length !== KEM_NONCE_BYTES
      || wrappedKey.length !== WRAPPED_KEY_BYTES) {
      throw new Error("The ML-KEM-768 backup key envelope has invalid field lengths.");
    }

    const fileNonce = randomBytes(FILE_NONCE_BYTES);
    const header = Buffer.concat([
      PQC_MAGIC,
      Buffer.from([keyId.length]),
      keyId,
      kemCiphertext,
      wrapNonce,
      wrappedKey,
      fileNonce,
    ]);
    const cipher = createCipheriv("chacha20-poly1305", dataKey, fileNonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(header, { plaintextLength: sourceDetails.size });
    await writeFile(destination, header, { flag: "wx", mode: 0o600 });
    await pipeline(createReadStream(source), cipher, createWriteStream(destination, { flags: "a", mode: 0o600 }));
    await appendFile(destination, cipher.getAuthTag(), { mode: 0o600 });
  } catch (error) {
    await rm(destination, { force: true }).catch(() => undefined);
    throw error;
  } finally {
    dataKey.fill(0);
  }
}

async function decryptPqcBackupFile(
  source: string,
  destination: string,
  fileSize: number,
): Promise<{ keyId: string }> {
  const handle = await open(source, "r");
  let dataKey: Buffer | undefined;
  try {
    const fixed = Buffer.alloc(PQC_MAGIC.length + 1);
    const fixedRead = await handle.read(fixed, 0, fixed.length, 0);
    if (fixedRead.bytesRead !== fixed.length || !fixed.subarray(0, PQC_MAGIC.length).equals(PQC_MAGIC)) {
      throw new Error("The backup is not a supported PQC-encrypted Lemegeton bundle.");
    }
    const keyIdLength = fixed[PQC_MAGIC.length]!;
    if (keyIdLength < 1 || keyIdLength > MAX_KEY_ID_BYTES) {
      throw new Error("The PQC backup key ID length is invalid.");
    }

    const headerLength = fixed.length + keyIdLength + KEM_CIPHERTEXT_BYTES
      + KEM_NONCE_BYTES + WRAPPED_KEY_BYTES + FILE_NONCE_BYTES;
    if (fileSize < headerLength + TAG_BYTES) throw new Error("The PQC backup header or payload is truncated.");
    const header = Buffer.alloc(headerLength);
    const headerRead = await handle.read(header, 0, headerLength, 0);
    if (headerRead.bytesRead !== headerLength) throw new Error("The PQC backup header is truncated.");

    let offset = fixed.length;
    const keyId = header.subarray(offset, offset + keyIdLength).toString("utf8");
    offset += keyIdLength;
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(keyId)) throw new Error("The PQC backup key ID is invalid.");
    const kemCiphertext = header.subarray(offset, offset + KEM_CIPHERTEXT_BYTES);
    offset += KEM_CIPHERTEXT_BYTES;
    const wrapNonce = header.subarray(offset, offset + KEM_NONCE_BYTES);
    offset += KEM_NONCE_BYTES;
    const wrappedKey = header.subarray(offset, offset + WRAPPED_KEY_BYTES);
    offset += WRAPPED_KEY_BYTES;
    const fileNonce = header.subarray(offset, offset + FILE_NONCE_BYTES);

    const wrapped: PqcWrappedSecret = {
      keyId,
      kemCiphertext: kemCiphertext.toString("base64url"),
      nonce: wrapNonce.toString("base64url"),
      ciphertext: wrappedKey.toString("base64url"),
    };
    dataKey = unwrapPqcSecret(wrapped, BACKUP_KEY_CONTEXT);
    if (dataKey.length !== 32) throw new Error("The recovered backup data key has an invalid length.");

    const tag = Buffer.alloc(TAG_BYTES);
    const tagRead = await handle.read(tag, 0, TAG_BYTES, fileSize - TAG_BYTES);
    if (tagRead.bytesRead !== TAG_BYTES) throw new Error("The PQC backup authentication tag is missing.");
    const decipher = createDecipheriv("chacha20-poly1305", dataKey, fileNonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(header, { plaintextLength: fileSize - headerLength - TAG_BYTES });
    decipher.setAuthTag(tag);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    try {
      await pipeline(
        createReadStream(source, { start: headerLength, end: fileSize - TAG_BYTES - 1 }),
        decipher,
        createWriteStream(destination, { flags: "wx", mode: 0o600 }),
      );
      return { keyId };
    } catch {
      await rm(destination, { force: true }).catch(() => undefined);
      throw new Error("The PQC backup failed authenticated decryption.");
    }
  } finally {
    dataKey?.fill(0);
    await handle.close();
  }
}

async function decryptLegacyBackupFile(
  source: string,
  destination: string,
  fileSize: number,
): Promise<{ keyId: string }> {
  const handle = await open(source, "r");
  try {
    const fixed = Buffer.alloc(LEGACY_MAGIC.length + 1);
    const fixedRead = await handle.read(fixed, 0, fixed.length, 0);
    if (fixedRead.bytesRead !== fixed.length || !fixed.subarray(0, LEGACY_MAGIC.length).equals(LEGACY_MAGIC)) {
      throw new Error("The backup format is not supported.");
    }
    const keyIdLength = fixed[LEGACY_MAGIC.length]!;
    if (keyIdLength < 1 || keyIdLength > MAX_KEY_ID_BYTES) throw new Error("The legacy backup key ID is invalid.");
    const headerLength = fixed.length + keyIdLength + KEM_NONCE_BYTES;
    if (fileSize < headerLength + TAG_BYTES) throw new Error("The legacy encrypted backup is truncated.");
    const header = Buffer.alloc(headerLength);
    const headerRead = await handle.read(header, 0, headerLength, 0);
    if (headerRead.bytesRead !== headerLength) throw new Error("The legacy backup header is truncated.");
    const keyId = header.subarray(fixed.length, fixed.length + keyIdLength).toString("utf8");
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(keyId)) throw new Error("The legacy backup key ID is invalid.");
    const key = legacyKeyRing().keys.get(keyId);
    if (!key) throw new Error("Legacy backup encryption key '" + keyId + "' is unavailable; restore it before continuing.");
    const nonce = header.subarray(fixed.length + keyIdLength, headerLength);
    const tag = Buffer.alloc(TAG_BYTES);
    const tagRead = await handle.read(tag, 0, TAG_BYTES, fileSize - TAG_BYTES);
    if (tagRead.bytesRead !== TAG_BYTES) throw new Error("The legacy backup authentication tag is missing.");
    const decipher = createDecipheriv("chacha20-poly1305", key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(header, { plaintextLength: fileSize - headerLength - TAG_BYTES });
    decipher.setAuthTag(tag);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    try {
      await pipeline(
        createReadStream(source, { start: headerLength, end: fileSize - TAG_BYTES - 1 }),
        decipher,
        createWriteStream(destination, { flags: "wx", mode: 0o600 }),
      );
      return { keyId };
    } catch {
      await rm(destination, { force: true }).catch(() => undefined);
      throw new Error("The legacy backup failed authenticated decryption.");
    }
  } finally {
    await handle.close();
  }
}

export async function decryptBackupFile(source: string, destination: string): Promise<{ keyId: string }> {
  const file = await stat(source);
  if (!file.isFile() || file.size < LEGACY_MAGIC.length + 1 + 1 + KEM_NONCE_BYTES + TAG_BYTES) {
    throw new Error("The encrypted backup is truncated.");
  }
  const header = Buffer.alloc(PQC_MAGIC.length);
  const handle = await open(source, "r");
  let bytesRead: number;
  try {
    bytesRead = (await handle.read(header, 0, header.length, 0)).bytesRead;
  } finally {
    await handle.close();
  }
  if (bytesRead !== PQC_MAGIC.length) throw new Error("The encrypted backup header is truncated.");
  if (header.equals(PQC_MAGIC)) return decryptPqcBackupFile(source, destination, file.size);
  if (header.equals(LEGACY_MAGIC)) return decryptLegacyBackupFile(source, destination, file.size);
  throw new Error("The backup is not a supported Lemegeton encrypted bundle.");
}
