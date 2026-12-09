import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activeBackupEncryptionKeyId, decryptBackupFile, encryptBackupFile } from "../helpers/runtime/backup-encryption.js";

test("backup encryption authenticates streamed data and retains old keys during rotation", async () => {
  const previous = { keys: process.env.DATABASE_ENCRYPTION_KEYS, active: process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID };
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-backup-crypto-"));
  try {
    const oldKey = Buffer.alloc(32, 0x31).toString("hex");
    const newKey = Buffer.alloc(32, 0x72).toString("hex");
    process.env.DATABASE_ENCRYPTION_KEYS = "old:" + oldKey + ",new:" + newKey;
    process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID = "old";
    const source = join(directory, "source.tar.gz");
    const encrypted = join(directory, "source.tar.gz.enc");
    const restored = join(directory, "restored.tar.gz");
    const payload = Buffer.alloc(2 * 1024 * 1024 + 17, 0x5a);
    await writeFile(source, payload);
    assert.equal(activeBackupEncryptionKeyId(), "old");
    await encryptBackupFile(source, encrypted);
    process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID = "new";
    assert.equal(activeBackupEncryptionKeyId(), "new");
    const result = await decryptBackupFile(encrypted, restored);
    assert.equal(result.keyId, "old");
    assert.deepEqual(await readFile(restored), payload);
    const tampered = join(directory, "tampered.tar.gz.enc");
    const bytes = await readFile(encrypted);
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    await writeFile(tampered, bytes);
    await assert.rejects(() => decryptBackupFile(tampered, join(directory, "tampered.tar.gz")), /authenticated decryption/);
  } finally {
    if (previous.keys === undefined) delete process.env.DATABASE_ENCRYPTION_KEYS;
    else process.env.DATABASE_ENCRYPTION_KEYS = previous.keys;
    if (previous.active === undefined) delete process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID;
    else process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID = previous.active;
    await rm(directory, { recursive: true, force: true });
  }
});
