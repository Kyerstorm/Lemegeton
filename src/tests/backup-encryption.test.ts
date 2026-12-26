import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activeBackupEncryptionKeyId, decryptBackupFile, encryptBackupFile } from "../../helpers/storage/backup/backup-encryption.js";
import { generatePqcKemKeyPair } from "../../helpers/security/pqc.js";

test("PQC backup encryption authenticates streamed data with ML-KEM-wrapped data keys", async () => {
  const previous = {
    keys: process.env.DATABASE_ENCRYPTION_KEYS,
    active: process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID,
    pqcKeys: process.env.DATABASE_PQC_KEM_KEYS,
    pqcActive: process.env.DATABASE_PQC_ACTIVE_KEY_ID,
  };
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-backup-crypto-"));
  try {
    const oldKey = Buffer.alloc(32, 0x31).toString("hex");
    const oldPqc = generatePqcKemKeyPair();
    const newPqc = generatePqcKemKeyPair();
    process.env.DATABASE_ENCRYPTION_KEYS = "legacy:" + oldKey;
    process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID = "legacy";
    process.env.DATABASE_PQC_KEM_KEYS =
      "old:" + oldPqc.privateKey + ":" + oldPqc.publicKey +
      ",new:" + newPqc.privateKey + ":" + newPqc.publicKey;
    process.env.DATABASE_PQC_ACTIVE_KEY_ID = "old";
    const source = join(directory, "source.tar.gz");
    const encrypted = join(directory, "source.tar.gz.enc");
    const restored = join(directory, "restored.tar.gz");
    const payload = Buffer.alloc(2 * 1024 * 1024 + 17, 0x5a);
    await writeFile(source, payload);
    assert.equal(activeBackupEncryptionKeyId(), "old");
    await encryptBackupFile(source, encrypted);
    assert.equal(activeBackupEncryptionKeyId(), "old");
    const result = await decryptBackupFile(encrypted, restored);
    assert.equal(result.keyId, "old");
    assert.deepEqual(await readFile(restored), payload);
    const tampered = join(directory, "tampered.tar.gz.enc");
    const bytes = await readFile(encrypted);
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    await writeFile(tampered, bytes);
    await assert.rejects(() => decryptBackupFile(tampered, join(directory, "tampered.tar.gz")), /authenticated decryption/);
    const existing = join(directory, "existing-restore.tar.gz");
    const existingContents = Buffer.from("keep the pre-existing restore target");
    await writeFile(existing, existingContents);
    await assert.rejects(() => decryptBackupFile(tampered, existing), /authenticated decryption/);
    assert.deepEqual(await readFile(existing), existingContents);
  } finally {
    if (previous.keys === undefined) delete process.env.DATABASE_ENCRYPTION_KEYS;
    else process.env.DATABASE_ENCRYPTION_KEYS = previous.keys;
    if (previous.active === undefined) delete process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID;
    else process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID = previous.active;
    if (previous.pqcKeys === undefined) delete process.env.DATABASE_PQC_KEM_KEYS;
    else process.env.DATABASE_PQC_KEM_KEYS = previous.pqcKeys;
    if (previous.pqcActive === undefined) delete process.env.DATABASE_PQC_ACTIVE_KEY_ID;
    else process.env.DATABASE_PQC_ACTIVE_KEY_ID = previous.pqcActive;
    await rm(directory, { recursive: true, force: true });
  }
});

test("legacy backup bundles remain decryptable", async () => {
  const previous = {
    keys: process.env.DATABASE_ENCRYPTION_KEYS,
    active: process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID,
  };
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-legacy-backup-"));
  const keyId = "legacy";
  const key = Buffer.alloc(32, 0x31);
  try {
    process.env.DATABASE_ENCRYPTION_KEYS = keyId + ":" + key.toString("hex");
    process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID = keyId;
    const source = join(directory, "legacy.enc");
    const restored = join(directory, "restored.bin");
    const payload = Buffer.from("legacy backup payload");

    const nonce = randomBytes(12);
    const header = Buffer.concat([
      Buffer.from("LMBACK01"),
      Buffer.from([Buffer.byteLength(keyId)]),
      Buffer.from(keyId),
      nonce,
    ]);
    const cipher = createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
    cipher.setAAD(header, { plaintextLength: payload.length });
    const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
    await writeFile(source, Buffer.concat([header, ciphertext, cipher.getAuthTag()]));

    assert.deepEqual(await decryptBackupFile(source, restored), { keyId });
    assert.deepEqual(await readFile(restored), payload);
  } finally {
    if (previous.keys === undefined) delete process.env.DATABASE_ENCRYPTION_KEYS;
    else process.env.DATABASE_ENCRYPTION_KEYS = previous.keys;
    if (previous.active === undefined) delete process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID;
    else process.env.DATABASE_ENCRYPTION_ACTIVE_KEY_ID = previous.active;
    key.fill(0);
    await rm(directory, { recursive: true, force: true });
  }
});
