"use client";

import { api, errorMessage } from "../../lib/api";
import { baseUrl } from "../../lib/base-url";
import { number } from "../../lib/format";
import type { Command, Confirmation } from "../../types/dashboard";

interface DashboardCommandActionsOptions {
  guildId: string;
  csrf: string;
  guildName: string;
  confirmation: Confirmation | null;
  setConfirmation: (value: Confirmation | null) => void;
  operationBusy: boolean;
  setOperationBusy: (value: boolean) => void;
  refreshData: (guildId?: string, quiet?: boolean) => Promise<void>;
  pushToast: (message: string, error?: boolean) => void;
}

export function useDashboardCommandActions(options: DashboardCommandActionsOptions) {
  const { guildId, csrf, guildName, confirmation, setConfirmation, operationBusy, setOperationBusy, refreshData, pushToast } = options;
  const settleConfirmation = (confirmed: boolean) => {
    const item = confirmation;
    setConfirmation(null);
    if (confirmed && item) {
      void (async () => {
        setOperationBusy(true);
        try { await item.run(); }
        finally { setOperationBusy(false); }
      })();
    }
  };
  const synchronizeCommands = () => {
    if (!guildId || operationBusy) return;
    setConfirmation({
      title: "Publish slash commands",
      message: "Synchronize registered dashboard-managed commands for " + (guildName || "this server") + " with Discord. Unrelated commands are not unregistered.",
      actionLabel: "Publish commands",
      run: async () => {
        try {
          const result = await api<{ synced?: number }>("/api/guilds/" + encodeURIComponent(guildId) + "/sync", csrf, { method: "POST", body: "{}" });
          pushToast("Discord synchronization completed for " + (result.synced == null ? "the enabled" : number(result.synced)) + " commands.");
          await refreshData(guildId, true);
        } catch (error) { pushToast(errorMessage(error), true); }
      },
    });
  };
  const resetCommands = () => {
    if (!guildId || operationBusy) return;
    setConfirmation({
      title: "Reset server overrides",
      message: "Reset saved command configuration for " + (guildName || "this server") + " and synchronize the resulting defaults? This cannot be undone from the dashboard.",
      actionLabel: "Reset overrides",
      destructive: true,
      run: async () => {
        try {
          await api("/api/guilds/" + encodeURIComponent(guildId) + "/reset", csrf, { method: "POST", body: "{}" });
          await refreshData(guildId, true);
          pushToast("Server command overrides reset and synchronized.");
        } catch (error) { pushToast(errorMessage(error), true); }
      },
    });
  };
  const copyCommandInvocation = async (command: Command) => {
    const invocation = "/" + (command.fullname || command.name || "").trim();
    if (invocation.length < 2) {
      pushToast("This registry entry has no command name to copy.", true);
      return;
    }
    try {
      await navigator.clipboard.writeText(invocation);
      pushToast("Copied " + invocation + " — paste it into Discord to run the command.");
    } catch {
      pushToast("Clipboard access is unavailable. Command: " + invocation, true);
    }
  };
  const logout = async () => {
    try {
      await api("/api/logout", csrf, { method: "POST", body: "{}" });
      window.location.assign(baseUrl("/login"));
    } catch (error) {
      pushToast(errorMessage(error), true);
    }
  };
  return { settleConfirmation, synchronizeCommands, resetCommands, copyCommandInvocation, logout };
}
