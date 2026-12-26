const backupId = process.env.BACKUP_ID?.trim();

if (!backupId) {
  console.log("SKIP: set BACKUP_ID to an existing verified backup UUID.");
  process.exit(0);
}

if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(backupId)) {
  throw new Error("BACKUP_ID must be a valid backup UUID.");
}

const [{ loadConfig }, database, backups] = await Promise.all([
  import("../../dist/helpers/runtime/config.js"),
  import("../../dist/src/utility/database/libsql/database.js"),
  import("../../dist/helpers/storage/backup/database-backups.js"),
]);

const config = loadConfig();
let databaseReady = false;

try {
  await database.initDatabase(config.database);
  databaseReady = true;

  const verified = await backups.verifyDatabaseBackup(backupId, config);
  if (verified.status !== "verified") {
    throw new Error("The backup did not reach the verified state.");
  }

  const rehearsal = await backups.rehearseDatabaseBackup(backupId, config);
  console.log(JSON.stringify({
    backupId: rehearsal.backupId,
    database: rehearsal.databaseName,
    tables: rehearsal.tableCount,
    status: "restore-rehearsal-passed",
  }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Backup restore rehearsal failed.");
  process.exitCode = 1;
} finally {
  if (databaseReady) {
    await database.closeDatabase().catch(error => {
      console.error("Could not close the libSQL connection after backup acceptance.");
      console.error(error instanceof Error ? error.message : "Unknown database shutdown error.");
      process.exitCode = 1;
    });
  }
}
