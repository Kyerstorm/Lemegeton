import test from "node:test";
import assert from "node:assert/strict";
import { componentCustomId, modalComponents, modalInput } from "@/src/tests/helpers/discord-components.js";
import {
  correctionModal,
  identityLinkModal,
  industryHomePayload,
  industryPinsPayload,
  industryReviewModal,
  industryReviewQueuePayload,
  searchModal,
} from "@/helpers/embeds/industry-presenters.js";

test("Industry home keeps category navigation separate from server and review actions", () => {
  const memberHome = industryHomePayload();
  const moderatorHome = industryHomePayload(true);

  assert.equal(memberHome.embeds.length, 1);
  assert.deepEqual(memberHome.components.map(row => row.components.length), [3, 3, 1, 1]);
  assert.deepEqual(moderatorHome.components.map(row => row.components.length), [3, 3, 1, 2]);
  assert.equal(componentCustomId(moderatorHome.components.at(-1)?.components[1]), "industry:review");
});

test("Industry review queue and pins views retain their return navigation", () => {
  const review = industryReviewQueuePayload([], []);
  const pins = industryPinsPayload([], false);

  assert.equal(review.components.length, 1);
  assert.equal(componentCustomId(review.components[0]?.components[0]), "industry:home");
  assert.equal(pins.components.length, 1);
  assert.equal(componentCustomId(pins.components[0]?.components[0]), "industry:home");
});

test("Industry search and correction modals retain scoped identifiers and inputs", () => {
  const search = searchModal("anime-studio").toJSON();
  const correction = correctionModal("opaque-token", 2).toJSON();

  assert.equal(search.custom_id, "industry:search:anime-studio");
  assert.equal(modalInput(search, 0)?.custom_id, "query");
  assert.equal(correction.custom_id, "industry:correction:opaque-token:2");
  assert.equal(modalComponents(correction).length, 3);
  assert.equal(modalInput(correction, 2)?.custom_id, "evidence");
});

test("Industry identity and review modals remain tied to their selected records", () => {
  const identity = identityLinkModal("opaque-token", 4, "Example").toJSON();
  const review = industryReviewModal("correction", "12").toJSON();

  assert.equal(identity.custom_id, "industry:link:opaque-token:4");
  assert.equal(modalComponents(identity).length, 4);
  assert.equal(review.custom_id, "industry:review:correction:12");
  assert.equal(modalInput(review, 0)?.custom_id, "decision");
});
