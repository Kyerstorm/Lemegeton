import test from "node:test";
import assert from "node:assert/strict";
import { requireCleanText } from "../../helpers/security/security.js";

test("requireCleanText normalizes whitespace and respects the maximum length", () => {
  assert.equal(requireCleanText("  archive\n  entry  ", 20, "Title"), "archive entry");
  assert.equal(requireCleanText("123456789", 5, "Title"), "12345");
});

test("requireCleanText rejects empty and whitespace-only input with the field label", () => {
  assert.throws(() => requireCleanText("", 80, "Case title"), /Case title is required/);
  assert.throws(() => requireCleanText(" \n\t ", 80, "Proposal title"), /Proposal title is required/);
});
