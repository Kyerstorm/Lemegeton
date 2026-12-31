import test from "node:test";
import assert from "node:assert/strict";
import { modalComponents, modalInput } from "@/src/tests/helpers/discord-components.js";
import {
  albumLinksModal,
  archiveHome,
  categorySelect,
  submitModal,
} from "@/helpers/embeds/archive-presenters.js";

test("Archive home keeps its three navigation rows", () => {
  const home = archiveHome();

  assert.equal(home.embeds.length, 1);
  assert.equal(home.components.length, 3);
  assert.deepEqual(
    home.components.map(row => row.components.length),
    [4, 5, 3],
  );
});

test("Archive category selection retains the configured categories", () => {
  const select = categorySelect("archive:test").toJSON();

  assert.equal(select.components[0]?.custom_id, "archive:test");
  assert.ok(select.components[0]?.options.length > 0);
});

test("Archive submission modal keeps its five required input slots", () => {
  const modal = submitModal("quotes", "server").toJSON();

  assert.equal(modal.custom_id, "archive:submit:quotes:server");
  assert.equal(modalComponents(modal).length, 5);
  assert.equal(modalInput(modal, 2)?.custom_id, "source");
  assert.equal(modalInput(modal, 2)?.required, true);
});

test("Album Links modal preserves the cover upload and album name inputs", () => {
  const modal = albumLinksModal().toJSON();

  assert.equal(modal.custom_id, "archive:album-links");
  assert.equal(modalComponents(modal).length, 2);
  assert.equal(modalInput(modal, 0)?.custom_id, "album_cover");
  assert.equal(modalInput(modal, 1)?.custom_id, "album_name");
});
