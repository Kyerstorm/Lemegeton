import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { appendFile, mkdir, open, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";

const MAGIC = Buffer.from("LMBACK01");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_KEY_BYTES = 32;

interface BackupKeyRing {
  activeId: string;
  keys: Map<string, Buffer>;
}

function keyRing(env: NodeJS.ProcessEnv = process.env): BackupKeyRing {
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
    if (keys.size > 8) throw new Error("At most eight database encryption keys may be configured.");
  }
  if (!keys.has(activeId)) throw new Error("The active database encryption key is missing from the key ring.");
  return { activeId, keys };
}

export function validateBackupEncryptionConfig(env: NodeJS.ProcessEnv = process.env): void {
  keyRing(env);
}

export function activeBackupEncryptionKeyId(): string {
  return keyRing().activeId;
}

export async function encryptBackupFile(source: string, destination: string): Promise<void> {
  const ring = keyRing();
  const key = ring.keys.get(ring.activeId)!;
  const keyId = Buffer.from(ring.activeId, "utf8");
  if (keyId.length < 1 || keyId.length > MAX_KEY_BYTES) throw new Error("The backup encryption key ID is invalid.");
  const nonce = randomBytes(NONCE_BYTES);
  const header = Buffer.concat([MAGIC, Buffer.from([keyId.length]), keyId, nonce]);
  const cipher = createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(header);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  try {
    await writeFile(destination, header, { flag: "wx", mode: 0o600 });
    await pipeline(createReadStream(source), cipher, createWriteStream(destination, { flags: "a", mode: 0o600 }));
    await appendFile(destination, cipher.getAuthTag(), { mode: 0o600 });
  } catch (error) {
    await rm(destination, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function decryptBackupFile(source: string, destination: string): Promise<{ keyId: string }> {
  const file = await stat(source);
  if (!file.isFile() || file.size < MAGIC.length + 1 + 1 + NONCE_BYTES + TAG_BYTES) {
    throw new Error("The encrypted backup is truncated.");
  }
  const handle = await open(source, "r");
  try {
    const fixed = Buffer.alloc(MAGIC.length + 1);
    const fixedRead = await handle.read(fixed, 0, fixed.length, 0);
    if (fixedRead.bytesRead !== fixed.length || !fixed.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error("The backup is not a supported encrypted Lemegeton bundle.");
    }
    const keyIdLength = fixed[MAGIC.length]!;
    if (keyIdLength < 1 || keyIdLength > MAX_KEY_BYTES) throw new Error("The encrypted backup key ID is invalid.");
    const headerLength = fixed.length + keyIdLength + NONCE_BYTES;
    if (file.size < headerLength + TAG_BYTES) throw new Error("The encrypted backup has no authenticated payload.");
    const header = Buffer.alloc(headerLength);
    const headerRead = await handle.read(header, 0, headerLength, 0);
    if (headerRead.bytesRead !== headerLength) throw new Error("The encrypted backup header is truncated.");
    const keyId = header.subarray(fixed.length, fixed.length + keyIdLength).toString("utf8");
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(keyId)) throw new Error("The encrypted backup key ID is invalid.");
    const key = keyRing().keys.get(keyId);
    if (!key) throw new Error("Backup encryption key '" + keyId + "' is unavailable; restore it before continuing.");
    const nonce = header.subarray(fixed.length + keyIdLength, headerLength);
    const tag = Buffer.alloc(TAG_BYTES);
    const tagRead = await handle.read(tag, 0, TAG_BYTES, file.size - TAG_BYTES);
    if (tagRead.bytesRead !== TAG_BYTES) throw new Error("The encrypted backup authentication tag is missing.");
    const decipher = createDecipheriv("chacha20-poly1305", key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    try {
      await pipeline(
        createReadStream(source, { start: headerLength, end: file.size - TAG_BYTES - 1 }),
        decipher,
        createWriteStream(destination, { flags: "wx", mode: 0o600 }),
      );
      return { keyId };
    } catch (error) {
      await rm(destination, { force: true }).catch(() => undefined);
      throw new Error("The encrypted backup failed authenticated decryption.");
    }
  } finally {
    await handle.close();
  }
}
