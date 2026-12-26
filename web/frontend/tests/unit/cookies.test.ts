import { beforeEach, describe, expect, it } from "vitest";
import {
  clearRememberedGuild,
  getRememberedGuild,
  setRememberedGuild,
} from "../../src/lib/cookies";

const guildId = "123456789012345678";
const cookieName = "lemegeton_selected_guild";
const legacyKey = "lemegeton:selected-guild";

describe("remembered guild cookie", () => {
  beforeEach(() => {
    clearRememberedGuild();
    localStorage.clear();
  });

  it("stores and reads a validated guild identifier in a browser cookie", () => {
    setRememberedGuild(guildId);

    expect(getRememberedGuild()).toBe(guildId);
    expect(document.cookie).toContain(cookieName + "=" + guildId);
    expect(localStorage.getItem(legacyKey)).toBeNull();
  });

  it("migrates a valid legacy local-storage value and removes the old key", () => {
    localStorage.setItem(legacyKey, guildId);

    expect(getRememberedGuild()).toBe(guildId);
    expect(document.cookie).toContain(cookieName + "=" + guildId);
    expect(localStorage.getItem(legacyKey)).toBeNull();
  });

  it("discards malformed remembered guild identifiers", () => {
    localStorage.setItem(legacyKey, "not-a-discord-id");

    expect(getRememberedGuild()).toBeNull();
    expect(document.cookie).not.toContain(cookieName);
    expect(localStorage.getItem(legacyKey)).toBeNull();
  });

  it("clears the optional cookie and the legacy storage key", () => {
    setRememberedGuild(guildId);
    localStorage.setItem(legacyKey, guildId);

    clearRememberedGuild();

    expect(getRememberedGuild()).toBeNull();
    expect(document.cookie).not.toContain(cookieName);
    expect(localStorage.getItem(legacyKey)).toBeNull();
  });
});
