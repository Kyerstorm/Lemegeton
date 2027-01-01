import { memo } from "react";
import type { Guild } from "@/types/dashboard";
import { Icon } from "@/components/icons";
import { InviteBotAction } from "@/components/features/guilds/InviteBotAction";

export const GuildCard = memo(function GuildCard({
  guild,
  onSelect,
  active = false,
  onActivate,
}: {
  guild: Guild;
  onSelect: (id: string) => void;
  active?: boolean;
  onActivate?: (id: string) => void;
}) {
  const details = (guild.administrator ? "Administrator" : "Manage Server") + " · " + guild.id;
  const content = (
    <>
      <span className="server-picker-icon"><Icon name="server" size={17} /></span>
      <span className="server-picker-name"><strong>{guild.name}</strong><small>{details}</small></span>
      {guild.bot_installed
        ? <span className="server-picker-connected"><i className="server-state-mark" />Connected</span>
        : <InviteBotAction href={guild.invite_url} />}
    </>
  );

  return guild.bot_installed
    ? (
      <button
        id={`guild-option-${guild.id}`}
        className="server-picker-option"
        type="button"
        role="option"
        aria-selected={active}
        tabIndex={-1}
        onMouseDown={event => event.preventDefault()}
        onMouseMove={() => onActivate?.(guild.id)}
        onClick={() => onSelect(guild.id)}
      >
        {content}
      </button>
    )
    : <div className="server-picker-option is-uninstalled">{content}</div>;
});
