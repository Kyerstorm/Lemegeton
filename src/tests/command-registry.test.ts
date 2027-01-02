import test from "node:test";
import assert from "node:assert/strict";
import { createCommandRegistry } from "@/src/registry.js";
import { COMMAND_METADATA, MODERATOR_COMMAND_IDS } from "@/helpers/commands/metadata.js";
import { loadConfig } from "@/helpers/runtime/config.js";
import { FEATURE_NAMES, isFeatureName } from "@/helpers/runtime/settings.js";

test("registers the expanded community command entry points", () => {
  const config = loadConfig({
    ...process.env,
    DISCORD_TOKEN: "test-discord-token",
    BOT_ID: "123456789012345678",
    EXPEDITION_ANSWER_SECRET: "e".repeat(32),
    CASEBOOK_SOLUTION_SECRET: "c".repeat(32),
  });
  const commands = createCommandRegistry(config);
  const names = commands.map(command => command.data.name);
  const metadata = Object.values(COMMAND_METADATA);

  assert.ok(names.includes("expedition"));
  assert.ok(names.includes("casebook"));
  assert.ok(names.includes("market"));
  assert.equal(isFeatureName("market"), true);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual([...names].sort(), metadata.map(command => command.name).sort());
  assert.deepEqual([...MODERATOR_COMMAND_IDS].sort(), metadata.filter(command => command.scope === "moderator-guild").map(command => command.name).sort());
  assert.deepEqual([...new Set(names.filter(isFeatureName))].sort(), [...FEATURE_NAMES].sort());
  assert.equal(isFeatureName("expedition"), true);
  assert.equal(isFeatureName("casebook"), true);
});
