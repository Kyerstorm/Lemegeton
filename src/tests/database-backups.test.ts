import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalBackupManifest,
  databaseBackupObjectKey,
  databaseRehearsalName,
} from "../../helpers/storage/backup/database-backups.js";

test("database backup keys are dated and UUID-scoped", () => {
  const id = "2a5e2b81-45e8-4e95-ae0d-3f9491d2dcde";
  assert.equal(databaseBackupObjectKey(id, new Date("2026-11-16T12:00:00.000Z")),
    "database-backups/2026/11/" + id + ".tar.gz.enc");
  assert.throws(() => databaseBackupObjectKey("../unsafe", new Date()), /valid backup UUID/);
  assert.throws(() => databaseBackupObjectKey(id, new Date("invalid")), /backup date is invalid/);
});

test("database backup manifest signing payload is canonical across property insertion order", () => {
  const first = {
    format: "lemegeton-database-backup" as const,
    version: 2 as const,
    created_at: "2026-12-16T12:00:00.000Z",
    database: { file: "bot.db" as const, size_bytes: 4096 },
    rocksdb: { directory: "objects" as const, file_count: 7, size_bytes: 8192 },
  };
  const reordered = {
    rocksdb: { size_bytes: 8192, file_count: 7, directory: "objects" as const },
    database: { size_bytes: 4096, file: "bot.db" as const },
    created_at: "2026-12-16T12:00:00.000Z",
    version: 2 as const,
    format: "lemegeton-database-backup" as const,
  };
  assert.equal(canonicalBackupManifest(first), canonicalBackupManifest(reordered));
});

test("restore rehearsal database identifiers are UUID-scoped and generated safely", () => {
  const name = databaseRehearsalName("2a5e2b81-45e8-4e95-ae0d-3f9491d2dcde");
  assert.match(name, /^lemegeton_rehearsal_[0-9a-f]{32}$/);
  assert.throws(() => databaseRehearsalName("../unsafe"), /valid backup UUID/);
});
