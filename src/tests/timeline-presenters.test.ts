import test from "node:test";
import assert from "node:assert/strict";
import { componentCustomId, modalComponents, modalInput } from "@/src/tests/helpers/discord-components.js";
import {
  correctionModal,
  searchModal,
  timelineHomePayload,
  timelineReviewQueuePayload,
} from "@/helpers/embeds/timeline-presenters.js";

test("Timeline home groups category navigation and conditionally exposes review access", () => {
  const memberHome = timelineHomePayload();
  const moderatorHome = timelineHomePayload(true);

  assert.equal(memberHome.embeds.length, 1);
  assert.deepEqual(memberHome.components.map(row => row.components.length), [4, 4, 2]);
  assert.deepEqual(moderatorHome.components.map(row => row.components.length), [4, 4, 2, 1]);
  assert.equal(componentCustomId(moderatorHome.components.at(-1)?.components[0]), "timeline:review");
});

test("Timeline review queue provides a return path when there are no pending corrections", () => {
  const payload = timelineReviewQueuePayload([]);

  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.components.length, 1);
  assert.equal(componentCustomId(payload.components[0]?.components[0]), "timeline:home");
});

test("Timeline search modal retains category-specific labels and identifiers", () => {
  const modal = searchModal("creator").toJSON();

  assert.equal(modal.custom_id, "timeline:search:creator");
  assert.equal(modalInput(modal, 0)?.custom_id, "query");
  assert.equal(modalInput(modal, 0)?.label, "Creator or artist name");
});

test("Timeline correction modal remains scoped to its search result and sequence", () => {
  const modal = correctionModal("opaque-token", 3, "release").toJSON();

  assert.equal(modal.custom_id, "timeline:correction:opaque-token:3:release");
  assert.equal(modalComponents(modal).length, 2);
  assert.equal(modalInput(modal, 0)?.custom_id, "date");
  assert.equal(modalInput(modal, 1)?.custom_id, "evidence");
});
