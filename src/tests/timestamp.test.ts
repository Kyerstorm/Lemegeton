import test from "node:test";
import assert from "node:assert/strict";
import { parseUtcDateTime } from "@/src/standalone/timestamp.js";

test("UTC timestamp parsing accepts valid dates and 24-hour times", () => {
  assert.equal(parseUtcDateTime("2024-02-29", "18:30")?.toISOString(), "2024-02-29T18:30:00.000Z");
  assert.equal(parseUtcDateTime("2026-12-25", "00:00")?.toISOString(), "2026-12-25T00:00:00.000Z");
});

test("UTC timestamp parsing rejects malformed and impossible dates or times", () => {
  for (const [date, time] of [
    ["2024-2-29", "18:30"],
    ["2024-02-29", "8:30"],
    ["2023-02-29", "18:30"],
    ["2026-13-01", "18:30"],
    ["2026-12-25", "24:00"],
    ["2026-12-25", "18:60"],
  ]) {
    assert.equal(parseUtcDateTime(date, time), null, `${date} ${time}`);
  }
});
