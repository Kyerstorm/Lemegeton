import test from "node:test";
import assert from "node:assert/strict";
import { componentCustomId } from "@/src/tests/helpers/discord-components.js";
import {
  identifyBrowsePayload,
  identifyHomePayload,
  identifyReportQueuePayload,
  identifySolvedSearchPayload,
} from "@/helpers/embeds/identify-presenters.js";

test("Identify home exposes moderation controls only to moderators", () => {
  const memberHome = identifyHomePayload();
  const moderatorHome = identifyHomePayload(true);
  const managerHome = identifyHomePayload(true,true,false);

  assert.equal(memberHome.embeds.length, 1);
  assert.equal(memberHome.components.length, 2);
  assert.equal(componentCustomId(memberHome.components[1]?.components[0]), "identify:external-search");
  assert.equal(moderatorHome.components.length, 3);
  assert.equal(componentCustomId(moderatorHome.components[2]?.components[0]), "identify:reports");
  assert.equal(componentCustomId(managerHome.components[1]?.components[1]), "identify:external-toggle");
});

test("Identify browse and report views retain safe empty states and return navigation", () => {
  const browse = identifyBrowsePayload([]);
  const reports = identifyReportQueuePayload([], "Queue refreshed.");

  assert.equal(browse.embeds.length, 1);
  assert.equal(componentCustomId(browse.components[0]?.components[0]), "identify:home");
  assert.match(reports.embeds[0]?.data.description ?? "", /Queue refreshed/);
  assert.equal(componentCustomId(reports.components.at(-1)?.components[0]), "identify:home");
});

test("Identify solved search has no selector when there are no matches", () => {
  const payload = identifySolvedSearchPayload([]);

  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.components.length, 1);
  assert.equal(componentCustomId(payload.components[0]?.components[0]), "identify:home");
});
