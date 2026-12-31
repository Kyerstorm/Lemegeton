import test from "node:test";
import assert from "node:assert/strict";
import { safeDescription } from "../../helpers/embeds/discover-presenters.js";

test("provider descriptions decode HTML entities only once", () => {
  assert.equal(
    safeDescription("&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;"),
    "&lt;script&gt;alert(1)&lt;/script&gt;",
  );
});
