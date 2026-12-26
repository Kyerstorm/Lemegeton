"use client";

import { useCallback, useEffect, useMemo, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { api, errorMessage, requestErrorStatus } from "../../lib/api";
import type { Command, CommandAccessPolicy, CommandAccessResponse } from "../../types/dashboard";
import type { Page } from "../../components/layout/navigation";

export type PendingNavigation =
  | { type: "guild"; guildId: string }
  | { type: "page"; page: Page }
  | { type: "close-access" };

interface DashboardCommandsOptions {
  guildId: string;
  csrf: string;
  commands: Command[];
  setCommands: Dispatch<SetStateAction<Command[]>>;
  savedCommands: Command[];
  setSavedCommands: Dispatch<SetStateAction<Command[]>>;
  commandRevision: string;
  setCommandRevision: Dispatch<SetStateAction<string>>;
  commandDraftDirty: boolean;
  activeGuildIdRef: MutableRefObject<string>;
  loadAudit: (guildId?: string, quiet?: boolean) => Promise<void>;
  pushToast: (message: string, error?: boolean) => void;
  setPendingNavigation: Dispatch<SetStateAction<PendingNavigation | null>>;
}

export function useDashboardCommands({
  guildId, csrf, commands, setCommands, savedCommands, setSavedCommands, commandRevision, setCommandRevision,
  commandDraftDirty, activeGuildIdRef, loadAudit, pushToast, setPendingNavigation,
}: DashboardCommandsOptions) {
  const [savingCommands, setSavingCommands] = useState(false);
  const [accessTarget, setAccessTarget] = useState("");
  const [accessOptions, setAccessOptions] = useState<CommandAccessResponse | null>(null);
  const [accessError, setAccessError] = useState("");
  const [accessErrorStatus, setAccessErrorStatus] = useState<number | null>(null);
  const [accessDraft, setAccessDraft] = useState<CommandAccessPolicy | null>(null);
  const [accessOriginal, setAccessOriginal] = useState<CommandAccessPolicy | null>(null);
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessSaving, setAccessSaving] = useState(false);

  const accessDraftDirty = useMemo(() => {
    if (!accessDraft || !accessOriginal) return false;
    return accessDraft.role_mode !== accessOriginal.role_mode
      || accessDraft.channel_mode !== accessOriginal.channel_mode
      || accessDraft.role_ids.join(",") !== accessOriginal.role_ids.join(",")
      || accessDraft.channel_ids.join(",") !== accessOriginal.channel_ids.join(",");
  }, [accessDraft, accessOriginal]);

  useEffect(() => {
    if (!commandDraftDirty && !accessDraftDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [accessDraftDirty, commandDraftDirty]);

  const clearCommandAccess = useCallback(() => {
    setAccessTarget("");
    setAccessOptions(null);
    setAccessError("");
    setAccessErrorStatus(null);
    setAccessDraft(null);
    setAccessOriginal(null);
    setAccessLoading(false);
    setAccessSaving(false);
  }, []);

  const toggleCommand = useCallback((command: Command) => {
    if (!guildId || command.protected || !command.configurable || savingCommands) return;
    setCommands(items => items.map(item =>
      item.fullname === command.fullname ? { ...item, enabled: !item.enabled } : item,
    ));
  }, [guildId, savingCommands, setCommands]);

  const resetCommandDraft = useCallback(() => {
    setCommands(savedCommands.map(item => ({ ...item })));
  }, [savedCommands, setCommands]);

  const saveCommandDraft = useCallback(async () => {
    if (!guildId || !commandDraftDirty || savingCommands || !commandRevision) return;
    const requestedGuild = guildId;
    const baseline = new Map(savedCommands.map(item => [item.fullname, item.enabled]));
    const updates = commands
      .filter(item => !item.protected && item.configurable && baseline.get(item.fullname) !== item.enabled)
      .map(item => ({ fullname: item.fullname, enabled: item.enabled }));
    if (!updates.length) return;
    setSavingCommands(true);
    try {
      const result = await api<{ commands?: Command[]; revision?: string }>(
        "/api/guilds/" + encodeURIComponent(requestedGuild) + "/commands",
        csrf,
        { method: "PUT", body: JSON.stringify({ expected_revision: commandRevision, updates }) },
      );
      if (activeGuildIdRef.current !== requestedGuild) return;
      setCommands(result.commands || []);
      setSavedCommands(result.commands || []);
      setCommandRevision(result.revision || "");
      pushToast("Saved and synchronized " + updates.length + " command change" + (updates.length === 1 ? "" : "s") + ".");
      void loadAudit(requestedGuild, true);
    } catch (error) {
      if (activeGuildIdRef.current === requestedGuild) pushToast(errorMessage(error), true);
    } finally {
      if (activeGuildIdRef.current === requestedGuild) setSavingCommands(false);
    }
  }, [activeGuildIdRef, commandDraftDirty, commandRevision, commands, csrf, guildId, loadAudit, pushToast, savedCommands, setCommands, setSavedCommands, setCommandRevision]);

  const openCommandAccess = useCallback(async (command: Command) => {
    if (!guildId || command.protected || accessLoading || accessSaving) return;
    const requestedGuild = guildId;
    setAccessTarget(command.fullname);
    setAccessLoading(true);
    setAccessError("");
    setAccessErrorStatus(null);
    setAccessOptions(null);
    setAccessDraft(null);
    setAccessOriginal(null);
    try {
      const result = await api<CommandAccessResponse>(
        "/api/guilds/" + encodeURIComponent(requestedGuild) + "/command-access",
        csrf,
      );
      if (activeGuildIdRef.current !== requestedGuild) return;
      const policy = result.policies?.[command.fullname] || {
        role_mode: "everyone", role_ids: [], channel_mode: "all", channel_ids: [], revision: 0,
      };
      setAccessOptions(result);
      setAccessDraft({ ...policy, role_ids: [...policy.role_ids], channel_ids: [...policy.channel_ids] });
      setAccessOriginal({ ...policy, role_ids: [...policy.role_ids], channel_ids: [...policy.channel_ids] });
    } catch (error) {
      if (activeGuildIdRef.current === requestedGuild) {
        setAccessError(errorMessage(error));
        setAccessErrorStatus(requestErrorStatus(error));
      }
    } finally {
      if (activeGuildIdRef.current === requestedGuild) setAccessLoading(false);
    }
  }, [accessLoading, accessSaving, activeGuildIdRef, csrf, guildId]);

  const closeCommandAccess = useCallback(() => {
    if (accessDraftDirty) {
      setPendingNavigation({ type: "close-access" });
      return;
    }
    clearCommandAccess();
  }, [accessDraftDirty, clearCommandAccess, setPendingNavigation]);

  const resetCommandAccess = useCallback(() => {
    if (!accessOriginal) return;
    setAccessDraft({ ...accessOriginal, role_ids: [...accessOriginal.role_ids], channel_ids: [...accessOriginal.channel_ids] });
  }, [accessOriginal]);

  const saveCommandAccess = useCallback(async () => {
    if (!guildId || !accessTarget || !accessDraft || !accessDraftDirty || accessSaving) return;
    const requestedGuild = guildId;
    const target = accessTarget;
    setAccessSaving(true);
    try {
      const result = await api<{ policy: CommandAccessPolicy }>(
        "/api/guilds/" + encodeURIComponent(requestedGuild) + "/command-access/" + encodeURIComponent(target),
        csrf,
        {
          method: "PUT",
          body: JSON.stringify({
            expected_revision: accessDraft.revision,
            role_mode: accessDraft.role_mode,
            role_ids: accessDraft.role_ids,
            channel_mode: accessDraft.channel_mode,
            channel_ids: accessDraft.channel_ids,
          }),
        },
      );
      if (activeGuildIdRef.current !== requestedGuild) return;
      setAccessDraft(result.policy);
      setAccessOriginal(result.policy);
      pushToast("Access rules saved for /" + target + ".");
      void loadAudit(requestedGuild, true);
    } catch (error) {
      if (activeGuildIdRef.current === requestedGuild) pushToast(errorMessage(error), true);
    } finally {
      if (activeGuildIdRef.current === requestedGuild) setAccessSaving(false);
    }
  }, [accessDraft, accessDraftDirty, accessSaving, accessTarget, activeGuildIdRef, csrf, guildId, loadAudit, pushToast]);

  return {
    savingCommands, accessTarget, accessOptions, accessError, accessErrorStatus, accessDraft,
    accessLoading, accessSaving, accessDraftDirty, setAccessDraft, toggleCommand,
    resetCommandDraft, saveCommandDraft, openCommandAccess, closeCommandAccess,
    resetCommandAccess, saveCommandAccess, clearCommandAccess,
  };
}
