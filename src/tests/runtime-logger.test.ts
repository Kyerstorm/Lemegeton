import test from "node:test";
import assert from "node:assert/strict";
import {
  configureLogger,
  logger,
  readRecentLogs,
} from "../../helpers/runtime/logger.js";

test("Pino keeps structured recent logs and redacts sensitive context", async () => {
  const marker = "logger-test-" + Date.now();
  const originalLog = console.log;
  console.log = () => {};
  configureLogger("debug");

  try {
    logger.info(marker, {
      action: "custom-role-update",
      token: "private-token",
      client_secret: "private-client-secret",
      csrf: "private-csrf",
    });
    await new Promise<void>(resolve => setImmediate(resolve));

    const entry = readRecentLogs(250).find(item => item.message === marker);
    assert.ok(entry);
    assert.equal(entry.level, "info");
    assert.equal(typeof entry.timestamp, "string");
    assert.equal(entry.context?.action, "custom-role-update");
    assert.equal(entry.context?.token, "[REDACTED]");
    assert.equal(entry.context?.client_secret, "[REDACTED]");
    assert.equal(entry.context?.csrf, "[REDACTED]");
  } finally {
    configureLogger("info");
    console.log = originalLog;
  }
});
