import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GuildGrid } from "../../src/Components/Features/Guilds/GuildGrid";
import { GuildSearch } from "../../src/Components/Features/Guilds/GuildSearch";
import type { Guild } from "../../src/Types/dashboard";

const connected: Guild = {
  id: "111111111111111111",
  name: "Connected server",
  administrator: true,
  bot_installed: true,
};

const invited: Guild = {
  id: "222222222222222222",
  name: "Invite server",
  administrator: false,
  bot_installed: false,
  invite_url: "https://discord.com/oauth2/authorize?client_id=123",
};

describe("server combobox", () => {
  it("exposes the search input as an expanded listbox combobox", () => {
    render(
      <>
        <GuildSearch
          value="connected"
          expanded
          activeOptionId="guild-option-111111111111111111"
          onChange={() => undefined}
          onKeyDown={() => undefined}
        />
        <GuildGrid
          guilds={[connected]}
          invitedGuilds={[]}
          activeGuildId={connected.id}
          onActivate={() => undefined}
          onSelect={() => undefined}
        />
      </>,
    );

    const combobox = screen.getByRole("combobox", { name: "FIND A SERVER" });
    const listbox = screen.getByRole("listbox", { name: "Connected Discord servers" });
    const option = screen.getByRole("option", { name: /Connected server/ });

    expect(combobox.getAttribute("aria-expanded")).toBe("true");
    expect(combobox.getAttribute("aria-controls")).toBe(listbox.id);
    expect(combobox.getAttribute("aria-activedescendant")).toBe(option.id);
    expect(option.getAttribute("aria-selected")).toBe("true");
    expect(option.getAttribute("tabindex")).toBe("-1");
  });

  it("keeps invite actions outside the selectable listbox", () => {
    render(
      <GuildGrid
        guilds={[connected]}
        invitedGuilds={[invited]}
        activeGuildId={connected.id}
        onActivate={() => undefined}
        onSelect={() => undefined}
      />,
    );

    const listbox = screen.getByRole("listbox", { name: "Connected Discord servers" });

    expect(screen.getByRole("option", { name: /Connected server/ })).toBeTruthy();
    expect(screen.getByRole("region", { name: "AVAILABLE TO INVITE" })).toBeTruthy();
    expect(listbox.querySelector("#guild-option-222222222222222222")).toBeNull();
    expect(screen.getByRole("link")).toBeTruthy();
  });
});
