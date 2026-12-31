"use client";

import { useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Guild } from "@/types/dashboard";
import { Empty } from "@/components/ui";
import { GuildCard } from "@/components/features/guilds/GuildCard";

function GuildCardList({
  guilds,
  activeGuildId,
  onActivate,
  onSelect,
  listbox = false,
}: {
  guilds: Guild[];
  activeGuildId?: string;
  onActivate?: (id: string) => void;
  onSelect: (id: string) => void;
  listbox?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualized = guilds.length > 60;
  const virtualizer = useVirtualizer({
    count: virtualized ? guilds.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 68,
    overscan: 8,
    getItemKey: index => guilds[index]?.id ?? index,
  });

  useEffect(() => {
    if (!virtualized || !activeGuildId) return;
    const index = guilds.findIndex(guild => guild.id === activeGuildId);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: "auto" });
  }, [activeGuildId, guilds, virtualized, virtualizer]);

  return (
    <div
      ref={virtualized ? scrollRef : undefined}
      className="server-picker-list"
      role={listbox ? "listbox" : undefined}
      aria-label={listbox ? "Connected Discord servers" : undefined}
      aria-multiselectable={listbox ? "false" : undefined}
      style={virtualized ? { height: "min(60vh, 640px)", overflowY: "auto", position: "relative" } : undefined}
    >
      {virtualized ? (
        <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
          {virtualizer.getVirtualItems().map(item => {
            const guild = guilds[item.index];
            if (!guild) return null;
            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: "translateY(" + item.start + "px)",
                }}
              >
                <GuildCard
                  guild={guild}
                  active={guild.id === activeGuildId}
                  onActivate={onActivate}
                  onSelect={onSelect}
                />
              </div>
            );
          })}
        </div>
      ) : guilds.map(guild => (
        <GuildCard
          key={guild.id}
          guild={guild}
          active={guild.id === activeGuildId}
          onActivate={onActivate}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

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
      <GuildCardList
        guilds={guilds}
        activeGuildId={activeGuildId}
        onActivate={onActivate}
        onSelect={onSelect}
        listbox
      />
      {guilds.length === 0 ? <Empty>No connected servers match this search.</Empty> : null}
      {invitedGuilds.length > 0 ? (
        <section className="server-picker-invites" aria-labelledby="server-picker-invite-heading">
          <h3 id="server-picker-invite-heading" className="eyebrow">AVAILABLE TO INVITE</h3>
          <GuildCardList guilds={invitedGuilds} onSelect={onSelect} />
        </section>
      ) : null}
    </>
  );
}
