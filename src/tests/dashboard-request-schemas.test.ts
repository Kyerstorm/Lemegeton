import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";

import {
  actorRequestSchema,
  consentRequestSchema,
  createSaveCommandSettingsRequestSchema,
  dashboardIssueRequestSchema,
  formatDashboardValidationError,
  saveCommandAccessRequestSchema,
  setCommandRequestSchema,
} from "@/helpers/dashboard/request-schemas.js";

const actorId = "12345678901234567";
const roleId = "22345678901234567";
const channelId = "32345678901234567";

test("dashboard command toggles require a boolean and a Discord actor", () => {
  assert.equal(setCommandRequestSchema.safeParse({ enabled: true, actor_id: actorId }).success, true);
  assert.equal(setCommandRequestSchema.safeParse({ enabled: "true", actor_id: actorId }).success, false);
  assert.equal(setCommandRequestSchema.safeParse({ enabled: false, actor_id: "invalid" }).success, false);
});

test("dashboard validation failures are formatted into readable field errors", () => {
  const parsed = setCommandRequestSchema.safeParse({ enabled: "yes", actor_id: actorId });
  assert.equal(parsed.success, false);
  if (!parsed.success) {
    const message = formatDashboardValidationError(parsed.error);
    assert.match(message, /enabled/);
    assert.ok(message.length > 0 && message.length < 500);
  }
});

test("command settings batches validate revision, entry shape, and configured size", () => {
  const schema = createSaveCommandSettingsRequestSchema(1);
  assert.equal(schema.safeParse({
    actor_id: actorId,
    expected_revision: "a".repeat(64),
    updates: [{ fullname: "archive", enabled: true }],
  }).success, true);
  assert.equal(schema.safeParse({
    actor_id: actorId,
    expected_revision: "bad",
    updates: [{ fullname: "archive", enabled: true }],
  }).success, false);
  assert.equal(schema.safeParse({
    actor_id: actorId,
    expected_revision: "a".repeat(64),
    updates: [
      { fullname: "archive", enabled: true },
      { fullname: "music", enabled: false },
    ],
  }).success, false);
});

test("command access requests bound modes, identifiers, and selection counts", () => {
  assert.equal(saveCommandAccessRequestSchema.safeParse({
    actor_id: actorId,
    expected_revision: 3,
    role_mode: "include",
    channel_mode: "exclude",
    role_ids: [roleId],
    channel_ids: [channelId],
  }).success, true);
  assert.equal(saveCommandAccessRequestSchema.safeParse({
    actor_id: actorId,
    expected_revision: 3.5,
    role_mode: "all",
    channel_mode: "exclude",
    role_ids: [roleId],
    channel_ids: [channelId],
  }).success, false);
  assert.equal(saveCommandAccessRequestSchema.safeParse({
    actor_id: actorId,
    expected_revision: 3,
    role_mode: "include",
    channel_mode: "exclude",
    role_ids: Array.from({ length: 101 }, () => roleId),
    channel_ids: [],
  }).success, false);
});

test("diagnostic report schema preserves defaults while rejecting unsafe path fields", () => {
  const parsed = dashboardIssueRequestSchema.safeParse({
    guild_id: actorId,
    user_id: actorId,
    component: "overview.status",
    path: "/servers/12345678901234567/overview",
    message: "Dashboard request failed",
  });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.username, "Dashboard user");
    assert.equal(parsed.data.stack, "");
  }

  assert.equal(dashboardIssueRequestSchema.safeParse({
    guild_id: actorId,
    user_id: actorId,
    component: "overview",
    path: "/servers/12345678901234567/overview?token=secret",
    message: "failure",
  }).success, false);
  assert.equal(dashboardIssueRequestSchema.safeParse({
    guild_id: actorId,
    user_id: actorId,
    component: "overview",
    path: "/",
    message: "   ",
  }).success, false);
});

test("policy consent only accepts an explicit true value", () => {
  assert.equal(consentRequestSchema.safeParse({ accepted: true }).success, true);
  assert.equal(consentRequestSchema.safeParse({ accepted: false }).success, false);
});

test("actor identifiers are validated as Discord snowflakes", () => {
  assert.equal(actorRequestSchema.safeParse({ actor_id: actorId }).success, true);
  assert.equal(actorRequestSchema.safeParse({ actor_id: "123" }).success, false);
});


test("actor snowflake validation matches the exact Discord identifier boundary", () => {
  fc.assert(
    fc.property(fc.string(), candidate => (
      actorRequestSchema.safeParse({ actor_id: candidate }).success
      === /^\d{17,20}$/.test(candidate)
    )),
    { numRuns: 1_000 },
  );
});
