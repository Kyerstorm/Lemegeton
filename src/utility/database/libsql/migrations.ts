import { createHash } from "node:crypto";
import {
  applyLibSqlSchemaStatement,
  libSqlTransaction,
} from "@/src/utility/database/libsql/libsql-client.js";

export interface DatabaseSchemaMigration {
  version: number;
  name: string;
  statements: readonly string[];
}

export async function applyDatabaseMigrations(
  migrations: readonly DatabaseSchemaMigration[],
): Promise<void> {
  const ordered = [...migrations].sort((left, right) => left.version - right.version);
  if (ordered.some((migration, index) =>
    !Number.isSafeInteger(migration.version) || migration.version < 1
    || (index > 0 && migration.version <= ordered[index - 1]!.version)
    || !migration.name.trim())) {
    throw new Error("Database migrations must have unique, positive, ordered versions and names.");
  }

  await libSqlTransaction(async client => {
    await client.query(
      "CREATE TABLE IF NOT EXISTS database_schema_migrations (" +
      "version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
    );
    const applied = await client.query<{ version: number; checksum: string }>(
      "SELECT version,checksum FROM database_schema_migrations ORDER BY version",
    );
    const recorded = new Map(applied.rows.map(row => [Number(row.version), row.checksum]));
    const knownVersions = new Set(ordered.map(item => item.version));
    if (applied.rows.some(row => !knownVersions.has(Number(row.version)))) {
      throw new Error("The database contains a migration newer than this application release.");
    }

    for (const migration of ordered) {
      const checksum = createHash("sha256")
        .update(migration.version + "\0" + migration.name + "\0" + migration.statements.join("\0"))
        .digest("hex");
      const previous = recorded.get(migration.version);
      if (previous) {
        if (previous !== checksum) {
          throw new Error("Database migration " + migration.version + " failed its checksum verification.");
        }
        continue;
      }
      for (const statement of migration.statements) {
        if (typeof statement !== "string" || !statement.trim()) continue;
        await applyLibSqlSchemaStatement(statement, client);
      }
      await client.query(
        "INSERT INTO database_schema_migrations (version,name,checksum) VALUES ($1,$2,$3)",
        [migration.version, migration.name, checksum],
      );
    }
  });
}
