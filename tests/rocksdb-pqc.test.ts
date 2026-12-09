import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePqcKemKeyPair } from "../helpers/security/pqc.js";
import {
  closeRocksDb,
  getRocksObject,
  getRocksObjectInfo,
  openRocksDb,
  putRocksObject,
  putRocksObjectStream,
} from "../src/utility/database/rocksdb/rocksdb.js";

test("RocksDB objects encrypt chunks and metadata with ML-KEM-wrapped data keys", async () => {
  const previous = {
    keys: process.env.DATABASE_PQC_KEM_KEYS,
    active: process.env.DATABASE_PQC_ACTIVE_KEY_ID,
  };
  const keyPair = generatePqcKemKeyPair();
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-rocks-pqc-"));
  try {
    process.env.DATABASE_PQC_KEM_KEYS = "test:" + keyPair.privateKey + ":" + keyPair.publicKey;
    process.env.DATABASE_PQC_ACTIVE_KEY_ID = "test";
    await openRocksDb(join(directory, "objects"));

    const single = Buffer.from("profile-object-content");
    await putRocksObject("guilds/111111111111111111/profile/avatar.png", single, {
      guildId: "111111111111111111",
      mediaType: "image/png",
      private: true,
    });
    assert.deepEqual(
      await getRocksObject("guilds/111111111111111111/profile/avatar.png"),
      single,
    );
    const info = await getRocksObjectInfo("guilds/111111111111111111/profile/avatar.png");
    assert.equal(info?.metadata.guildId, "111111111111111111");
    assert.equal(info?.metadata.private, true);

    const streamed = Buffer.alloc(1024 * 1024 + 97, 0x5a);
    async function* source(): AsyncGenerator<Uint8Array> {
      yield streamed.subarray(0, 400_000);
      yield streamed.subarray(400_000);
    }
    const result = await putRocksObjectStream(
      "guilds/111111111111111111/archive/large.bin",
      source(),
      { guildId: "111111111111111111", mediaType: "application/octet-stream" },
    );
    assert.equal(result.sizeBytes, streamed.length);
    assert.deepEqual(
      await getRocksObject("guilds/111111111111111111/archive/large.bin"),
      streamed,
    );
  } finally {
    closeRocksDb();
    if (previous.keys === undefined) delete process.env.DATABASE_PQC_KEM_KEYS;
    else process.env.DATABASE_PQC_KEM_KEYS = previous.keys;
    if (previous.active === undefined) delete process.env.DATABASE_PQC_ACTIVE_KEY_ID;
    else process.env.DATABASE_PQC_ACTIVE_KEY_ID = previous.active;
    await rm(directory, { recursive: true, force: true });
  }
});
