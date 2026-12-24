import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeOpensAt,
  normalizeStageOptions,
  parseTeamNames,
} from "../../helpers/community/expedition-validation.js";
import { getExpeditionPreviewPage } from "../commands/expedition.js";
import type { ExpeditionStage } from "../../helpers/community/expedition.js";

test("Expedition team names are normalized, distinct and bounded", () => {
  assert.deepEqual(parseTeamNames(["  Red  ", "Blue\nTeam"]), ["Red", "Blue Team"]);
  assert.throws(() => parseTeamNames(["Red", " red "]), /must be distinct/);
  assert.throws(
    () => parseTeamNames(Array.from({ length: 9 }, (_, index) => "Team " + index)),
    /at most eight teams/,
  );
});

test("Expedition choice options normalize fields and keep branch targets valid", () => {
  assert.deepEqual(
    normalizeStageOptions([
      { key: "Continue", label: "  Next stage  ", targetStageId: " 123 " },
      { key: "Finish", label: "Finish", finish: true },
    ]),
    [
      { key: "continue", label: "Next stage", targetStageId: "123", finish: false },
      { key: "finish", label: "Finish", targetStageId: null, finish: true },
    ],
  );
});

test("Expedition choice options reject duplicate keys and conflicting finish routes", () => {
  assert.throws(
    () => normalizeStageOptions([
      { key: "next", label: "First" },
      { key: "NEXT", label: "Second" },
    ]),
    /keys must be distinct/,
  );
  assert.throws(
    () => normalizeStageOptions([
      { key: "next", label: "Finish elsewhere", targetStageId: "12", finish: true },
      { key: "stop", label: "Stop" },
    ]),
    /cannot also target/,
  );
  assert.throws(
    () => normalizeStageOptions([
      { key: "next", label: "Bad target", targetStageId: "stage-2" },
      { key: "stop", label: "Stop" },
    ]),
    /stage ID/,
  );
});

test("Expedition choice options enforce their supported count", () => {
  assert.throws(() => normalizeStageOptions([{ key: "only", label: "Only option" }]), /between two and ten/);
  assert.throws(
    () => normalizeStageOptions(Array.from({ length: 11 }, (_, index) => ({
      key: "option-" + index,
      label: "Option " + index,
    }))),
    /between two and ten/,
  );
});

test("Expedition opening times accept empty values and return canonical ISO timestamps", () => {
  assert.equal(normalizeOpensAt(undefined), null);
  assert.equal(normalizeOpensAt("   "), null);
  assert.equal(normalizeOpensAt("2026-01-02T03:04:05.000Z"), "2026-01-02T03:04:05.000Z");
  assert.throws(() => normalizeOpensAt("not a timestamp"), /valid ISO date or timestamp/);
});

test("Expedition draft previews paginate all stages and clamp invalid page requests", () => {
  const stages: ExpeditionStage[] = Array.from({ length: 25 }, (_, index) => ({
    id: String(index + 1),
    position: index + 1,
    order: index + 1,
    title: "Stage " + (index + 1),
    prompt: "Prompt " + (index + 1),
    hint: null,
    stage_type: "text",
    opens_at: null,
    options: [],
  }));

  const pages = Array.from({ length: 25 }, (_, page) => getExpeditionPreviewPage(stages, page));
  assert.deepEqual(pages.flatMap(page => page.stages.map(stage => stage.id)), stages.map(stage => stage.id));
  assert.equal(pages.every(page => page.stages.length === 1), true);
  assert.equal(pages[0]?.page, 0);
  assert.equal(pages[24]?.page, 24);
  assert.equal(getExpeditionPreviewPage(stages, -1).page, 0);
  assert.equal(getExpeditionPreviewPage(stages, 99).page, 24);
  assert.equal(getExpeditionPreviewPage(stages, Number.NaN).page, 0);
  assert.deepEqual(getExpeditionPreviewPage([], 0).stages, []);
});
