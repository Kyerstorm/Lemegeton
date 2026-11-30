import type { Guild } from "../../../Types/dashboard";
import { Empty } from "../../UI";
import { GuildCard } from "./GuildCard";

export function GuildGrid({
  guilds,
  invitedGuilds,
  activeGuildId,
  onActivate,
  onSelect,
}: {
  guilds: Guild[];
  invitedGuilds: Guild[];
  activeGuildId?: string;
  onActivate: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  return (
    <>
      <div
        id="server-picker-results"
        className="server-picker-list"
        role="listbox"
        aria-label="Connected Discord servers"
        aria-multiselectable="false"
      >
        {guilds.map(guild => (
          <GuildCard
            key={guild.id}
            guild={guild}
            active={guild.id === activeGuildId}
            onActivate={onActivate}
            onSelect={onSelect}
          />
        ))}
      </div>
      {guilds.length === 0
        ? <Empty>No connected servers match this search.</Empty>
        : null}
      {invitedGuilds.length > 0 ? (
        <section className="server-picker-invites" aria-labelledby="server-picker-invite-heading">
          <h3 id="server-picker-invite-heading" className="eyebrow">AVAILABLE TO INVITE</h3>
          <div className="server-picker-list">
            {invitedGuilds.map(guild => (
              <GuildCard key={guild.id} guild={guild} onSelect={onSelect} />
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
