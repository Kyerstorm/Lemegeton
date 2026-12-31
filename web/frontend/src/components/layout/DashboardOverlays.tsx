import { useEffect, useLayoutEffect, useMemo, useState, type CSSProperties, type KeyboardEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Icon } from "@/components/icons";
import { useDialogFocus, useReducedMotion } from "@/hooks/ui";
import { ActivityOrb } from "@/components/feedback/ActivityOrb";
import { IconButton } from "@/components/ui/IconButton";
import { ConfirmDialog } from "@/components/dialogs/ConfirmDialog";
import { GuildGrid } from "@/components/features/guilds/GuildGrid";
import { GuildSearch } from "@/components/features/guilds/GuildSearch";
import { GuildOverview } from "@/components/features/guilds/GuildOverview";
import type { Guild } from "@/types/dashboard";

interface ToastItem {
  id: number;
  message: string;
  error: boolean;
  pending?: boolean;
}
interface Confirmation {
  title: string;
  message: string;
  actionLabel: string;
  destructive?: boolean;
}
interface DashboardOverlaysProps {
  toasts: ToastItem[];
  serverPickerOpen: boolean;
  guilds: Guild[];
  confirmation: Confirmation | null;
  operationBusy: boolean;
  onDismissToast: (id: number) => void;
  onCloseServerPicker: () => void;
  onSelectGuild: (guildId: string) => void;
  onSettleConfirmation: (confirmed: boolean) => void;
}

export function DashboardOverlays({
  toasts,
  serverPickerOpen,
  guilds,
  confirmation,
  operationBusy,
  onDismissToast,
  onCloseServerPicker,
  onSelectGuild,
  onSettleConfirmation,
}: DashboardOverlaysProps) {
  const [guildSearch, setGuildSearch] = useState("");
  const [activeGuildId, setActiveGuildId] = useState<string>();
  const serverPickerRef = useDialogFocus(serverPickerOpen, "#guild-search", onCloseServerPicker);
  const prefersReducedMotion = useReducedMotion();
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>();

  useLayoutEffect(() => {
    if (!serverPickerOpen) {
      setPopoverStyle(undefined);
      return;
    }

    const trigger = document.querySelector<HTMLElement>("[data-server-picker-trigger]");
    if (!trigger) return;

    const updatePosition = () => {
      const rect = trigger.getBoundingClientRect();
      const rootStyle = getComputedStyle(document.documentElement);
      const safeTop = Number.parseFloat(rootStyle.getPropertyValue("--safe-top")) || 0;
      const safeRight = Number.parseFloat(rootStyle.getPropertyValue("--safe-right")) || 0;
      const safeBottom = Number.parseFloat(rootStyle.getPropertyValue("--safe-bottom")) || 0;
      const safeLeft = Number.parseFloat(rootStyle.getPropertyValue("--safe-left")) || 0;
      const width = Math.max(160, Math.min(590, window.innerWidth - safeLeft - safeRight - 24));
      const measuredHeight = serverPickerRef.current?.offsetHeight || 520;
      const height = Math.min(
        measuredHeight,
        Math.max(120, window.innerHeight - safeTop - safeBottom - 24),
      );
      const spaceBelow = window.innerHeight - safeBottom - rect.bottom - 12;
      const spaceAbove = rect.top - safeTop - 12;
      const opensBelow = spaceBelow >= Math.min(height, 360) || spaceBelow >= spaceAbove;
      const left = Math.max(
        safeLeft + 12,
        Math.min(rect.right - width, window.innerWidth - safeRight - width - 12),
      );
      const top = opensBelow
        ? Math.max(
            safeTop + 12,
            Math.min(rect.bottom + 8, window.innerHeight - safeBottom - height - 12),
          )
        : Math.max(safeTop + 12, rect.top - height - 8);
      const originX = Math.max(20, Math.min(width - 20, rect.right - left));

      setPopoverStyle({
        position: "fixed",
        left,
        top,
        width,
        maxHeight: Math.max(120, window.innerHeight - safeBottom - top - 12),
        transformOrigin: `${originX}px ${opensBelow ? "0%" : "100%"}`,
      });
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [serverPickerOpen, serverPickerRef]);
  const visibleGuilds = useMemo(() => {
    const query = guildSearch.trim().toLocaleLowerCase("en-US");
    return query ? guilds.filter(guild => guild.name.toLocaleLowerCase("en-US").includes(query) || guild.id.includes(query)) : guilds;
  }, [guilds, guildSearch]);
  const selectableGuilds = useMemo(
    () => visibleGuilds.filter(guild => guild.bot_installed),
    [visibleGuilds],
  );
  const invitedGuilds = useMemo(
    () => visibleGuilds.filter(guild => !guild.bot_installed),
    [visibleGuilds],
  );
  const activeIndex = selectableGuilds.findIndex(guild => guild.id === activeGuildId);
  const activeOptionId = activeIndex >= 0 ? `guild-option-${activeGuildId}` : undefined;

  useEffect(() => {
    if (!selectableGuilds.some(guild => guild.id === activeGuildId)) {
      setActiveGuildId(selectableGuilds[0]?.id);
    }
  }, [selectableGuilds, activeGuildId]);

  const onGuildSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (selectableGuilds.length === 0) return;
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const nextIndex = activeIndex < 0
        ? (direction > 0 ? 0 : selectableGuilds.length - 1)
        : Math.max(0, Math.min(selectableGuilds.length - 1, activeIndex + direction));
      setActiveGuildId(selectableGuilds[nextIndex].id);
      return;
    }

    if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      onSelectGuild(selectableGuilds[activeIndex].id);
    }
  };

  return (
    <>
      <div className="toast-stack" role="status" aria-live="polite" aria-atomic="false">
        {toasts.map(toast => (
          <div key={toast.id} className={"toast" + (toast.error ? " error" : "")}>
            {toast.pending ? <ActivityOrb label={toast.message} state="working" size={20} /> : <Icon name={toast.error ? "alert-circle" : "check-circle"} size={15} />}
            <span className="toast-message">
              {toast.message}
              {toast.error && toast.message.includes("GitHub issue") ? (
                <a className="toast-issue-link" href="https://github.com/Kyerstorm/Lemegeton/issues" target="_blank" rel="noopener noreferrer">
                  Open GitHub issue
                </a>
              ) : null}
            </span>
            <IconButton label="Dismiss notification" onClick={() => onDismissToast(toast.id)}><Icon name="close" size={13} /></IconButton>
          </div>
        ))}
      </div>
      <AnimatePresence>
      {serverPickerOpen ? (
        <motion.div
          className="access-overlay"
          onPointerDown={event => { if (event.target === event.currentTarget) onCloseServerPicker(); }}
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.14, ease: "easeOut" }}
        >
          <motion.section
            ref={serverPickerRef}
            style={popoverStyle}
            className="access-dialog server-picker-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="server-picker-title"
            tabIndex={-1}
            initial={prefersReducedMotion ? false : { opacity: 0, y: -4, filter: "blur(2px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -2, filter: "blur(2px)" }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.16, ease: "easeOut" }}
          >
            <div className="access-heading">
              <div>
                <p className="eyebrow">DISCORD / YOUR SERVERS</p>
                <h2 id="server-picker-title">Choose a <span>server.</span></h2>
                <p>Connected servers are ready to configure. Servers without Lemegeton can be invited to.</p>
              </div>
              <IconButton className="access-close" label="Close server picker" onClick={onCloseServerPicker}><Icon name="close" size={16} /></IconButton>
            </div>
            <GuildSearch
              value={guildSearch}
              expanded={selectableGuilds.length > 0}
              activeOptionId={activeOptionId}
              onChange={value => {
                setGuildSearch(value);
                setActiveGuildId(undefined);
              }}
              onKeyDown={onGuildSearchKeyDown}
            />
            <p id="server-picker-result-count" className="server-picker-result-count" role="status" aria-live="polite">
              {selectableGuilds.length} connected {selectableGuilds.length === 1 ? "server" : "servers"} · {invitedGuilds.length} available to invite
            </p>
            <GuildGrid
              guilds={selectableGuilds}
              invitedGuilds={invitedGuilds}
              activeGuildId={activeGuildId}
              onActivate={setActiveGuildId}
              onSelect={onSelectGuild}
            />
            {visibleGuilds.length === 0 ? <p className="footnote">No manageable servers match this search.</p> : null}
            <div className="access-footer">
              <GuildOverview guilds={guilds} />
              <button type="button" className="command-reset" onClick={onCloseServerPicker}>Close</button>
            </div>
          </motion.section>
        </motion.div>
      ) : null}
      </AnimatePresence>
      <ConfirmDialog
        open={Boolean(confirmation)}
        title={confirmation?.title || ""}
        message={confirmation?.message || ""}
        confirmLabel={confirmation?.actionLabel || "Confirm"}
        destructive={confirmation?.destructive}
        busy={operationBusy}
        onCancel={() => onSettleConfirmation(false)}
        onConfirm={() => onSettleConfirmation(true)}
      />
    </>
  );
}
