"use client";

import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { api, errorMessage, requestErrorStatus } from "../../lib/api";
import type {
  AuditEntry, Command, CommandResponse, DashboardSection, Integration, ListResponse,
  Overview, Resource, SectionLoadState, SystemStatus,
} from "../../types/dashboard";

type Setter<T> = Dispatch<SetStateAction<T>>;
type LogFile = "bot.log" | "dashboard.log";

interface DashboardDataOptions {
  guildId: string;
  csrf: string;
  commandRevision: string;
  activeGuildIdRef: MutableRefObject<string>;
  commandDraftDirtyRef: MutableRefObject<boolean>;
  logFileRef: MutableRefObject<LogFile>;
  pushToast: (message: string, error?: boolean) => void;
  setOverview: Setter<Overview>;
  setSystem: Setter<SystemStatus>;
  setCommands: Setter<Command[]>;
  setSavedCommands: Setter<Command[]>;
  setCommandRevision: Setter<string>;
  setCommandError: Setter<string>;
  setAudit: Setter<AuditEntry[]>;
  setAuditCursor: Setter<string | null>;
  setAuditHasMore: Setter<boolean>;
  setResources: Setter<Resource[]>;
  setIntegrations: Setter<Integration[]>;
  setLogText: Setter<string>;
  setLogName: Setter<string>;
  setLogFile: Setter<LogFile>;
  setRefreshing: Setter<boolean>;
  setUpdatedAt: Setter<number | null>;
}

export function createInitialSectionLoadStates(): Record<DashboardSection, SectionLoadState> {
  return {
    overview: { loading: true, loaded: false, error: "", errorStatus: null },
    commands: { loading: true, loaded: false, error: "", errorStatus: null },
    system: { loading: true, loaded: false, error: "", errorStatus: null },
    audit: { loading: true, loaded: false, error: "", errorStatus: null },
    logs: { loading: true, loaded: false, error: "", errorStatus: null },
    integrations: { loading: true, loaded: false, error: "", errorStatus: null },
    database: { loading: true, loaded: false, error: "", errorStatus: null },
  };
}

export function useDashboardData(options: DashboardDataOptions) {
  const {
    guildId, csrf, commandRevision, activeGuildIdRef, commandDraftDirtyRef, logFileRef,
    pushToast, setOverview, setSystem, setCommands, setSavedCommands, setCommandRevision,
    setCommandError, setAudit, setAuditCursor, setAuditHasMore, setResources, setIntegrations,
    setLogText, setLogName, setLogFile, setRefreshing, setUpdatedAt,
  } = options;
  const [sectionStates, setSectionLoadStates] = useState<Record<DashboardSection, SectionLoadState>>(createInitialSectionLoadStates);
  const setSectionLoadState = useCallback((section: DashboardSection, next: Partial<SectionLoadState>) => {
    setSectionLoadStates(current => ({ ...current, [section]: { ...current[section], ...next } }));
  }, []);
  const refreshGeneration = useRef(0);
  const auditRequestGeneration = useRef(0);
  const logsRequestGeneration = useRef(0);
  const invalidateRequests = useCallback(() => {
    refreshGeneration.current += 1;
    auditRequestGeneration.current += 1;
    logsRequestGeneration.current += 1;
  }, []);

  const loadAudit = useCallback(async (id = guildId, quiet = false, cursor?: string, append = false) => {
    if (!id || (activeGuildIdRef.current && activeGuildIdRef.current !== String(id))) return;
    const requestId = ++auditRequestGeneration.current;
    const params = new URLSearchParams({ limit: "25" });
    if (cursor) params.set("cursor", cursor);
    setSectionLoadState("audit", { loading: true, error: "", errorStatus: null });
    try {
      const data = await api<ListResponse<AuditEntry>>(
        "/api/guilds/" + encodeURIComponent(id) + "/audit?" + params.toString(),
        csrf,
      );
      if (requestId !== auditRequestGeneration.current || (activeGuildIdRef.current && activeGuildIdRef.current !== String(id))) return;
      const pageEntries = data.entries || [];
      setAudit(current => append ? [...current, ...pageEntries] : pageEntries);
      setAuditCursor(data.next_cursor || null);
      setAuditHasMore(data.has_more ?? Boolean(data.next_cursor));
      setSectionLoadState("audit", { loading: false, loaded: true, error: "", errorStatus: null });
    } catch (error) {
      if (requestId !== auditRequestGeneration.current || (activeGuildIdRef.current && activeGuildIdRef.current !== String(id))) return;
      setSectionLoadState("audit", { loading: false, error: errorMessage(error), errorStatus: requestErrorStatus(error) });
      if (!quiet) pushToast(errorMessage(error), true);
    }
  }, [csrf, guildId, pushToast, setSectionLoadState]);

  const refreshData = useCallback(async (id = guildId, quiet = false) => {
    if (!id || (activeGuildIdRef.current && activeGuildIdRef.current !== String(id))) return;
    const requestGeneration = ++refreshGeneration.current;
    const auditPageRequest = ++auditRequestGeneration.current;
    setRefreshing(true);
    setCommandError("");
    setSectionLoadState("overview", { loading: true, error: "", errorStatus: null });
    setSectionLoadState("commands", { loading: true, error: "", errorStatus: null });
    setSectionLoadState("system", { loading: true, error: "", errorStatus: null });
    setSectionLoadState("audit", { loading: true, error: "", errorStatus: null });
    const results = await Promise.allSettled([
      api<Overview>("/api/guilds/" + encodeURIComponent(id) + "/overview", csrf),
      api<CommandResponse>("/api/guilds/" + encodeURIComponent(id) + "/commands", csrf),
      api<SystemStatus>("/api/system", csrf),
      api<ListResponse<AuditEntry>>("/api/guilds/" + encodeURIComponent(id) + "/audit?limit=25", csrf)
    ] as const);
    if (requestGeneration !== refreshGeneration.current || activeGuildIdRef.current !== String(id)) return;
    const [overviewResult, commandsResult, systemResult, auditResult] = results;
    if (overviewResult.status === "fulfilled") {
      setOverview(overviewResult.value || {});
      setSectionLoadState("overview", { loading: false, loaded: true, error: "", errorStatus: null });
    } else {
      setSectionLoadState("overview", { loading: false, error: errorMessage(overviewResult.reason), errorStatus: requestErrorStatus(overviewResult.reason) });
      if (!quiet) pushToast(errorMessage(overviewResult.reason), true);
    }
    if (commandsResult.status === "fulfilled") {
      if (!commandDraftDirtyRef.current || commandsResult.value.revision === commandRevision) {
        setCommands(commandsResult.value.commands || []);
        setSavedCommands(commandsResult.value.commands || []);
        setCommandRevision(commandsResult.value.revision || "");
      }
      setCommandError("");
      setSectionLoadState("commands", { loading: false, loaded: true, error: "", errorStatus: null });
    } else {
      setCommandError(errorMessage(commandsResult.reason));
      setSectionLoadState("commands", { loading: false, error: errorMessage(commandsResult.reason), errorStatus: requestErrorStatus(commandsResult.reason) });
      if (!quiet) pushToast(errorMessage(commandsResult.reason), true);
    }
    if (systemResult.status === "fulfilled") {
      setSystem(systemResult.value || {});
      setSectionLoadState("system", { loading: false, loaded: true, error: "", errorStatus: null });
    } else {
      setSectionLoadState("system", { loading: false, error: errorMessage(systemResult.reason), errorStatus: requestErrorStatus(systemResult.reason) });
      if (!quiet) pushToast(errorMessage(systemResult.reason), true);
    }
    if (auditPageRequest === auditRequestGeneration.current) {
      if (auditResult.status === "fulfilled") {
        setAudit(auditResult.value.entries || []);
        setAuditCursor(auditResult.value.next_cursor || null);
        setAuditHasMore(auditResult.value.has_more ?? Boolean(auditResult.value.next_cursor));
        setSectionLoadState("audit", { loading: false, loaded: true, error: "", errorStatus: null });
      } else {
        setSectionLoadState("audit", { loading: false, error: errorMessage(auditResult.reason), errorStatus: requestErrorStatus(auditResult.reason) });
        if (!quiet) pushToast(errorMessage(auditResult.reason), true);
      }
    }
    setUpdatedAt(Date.now());
    setRefreshing(false);
  }, [csrf, guildId, pushToast, commandRevision, setSectionLoadState]);

  const loadSystem = useCallback(async () => {
    setSectionLoadState("system", { loading: true, error: "", errorStatus: null });
    try {
      setSystem(await api<SystemStatus>("/api/system", csrf));
      setSectionLoadState("system", { loading: false, loaded: true, error: "", errorStatus: null });
    } catch (error) {
      setSectionLoadState("system", { loading: false, error: errorMessage(error), errorStatus: requestErrorStatus(error) });
      pushToast(errorMessage(error), true);
    }
  }, [csrf, pushToast, setSectionLoadState]);

  const loadDatabase = useCallback(async () => {
    if (!guildId) return;
    const requestedGuild = guildId;
    setSectionLoadState("database", { loading: true, error: "", errorStatus: null });
    try {
      const data = await api<{ resources?: Resource[] }>("/api/guilds/" + encodeURIComponent(requestedGuild) + "/database", csrf);
      if (activeGuildIdRef.current && activeGuildIdRef.current !== String(requestedGuild)) return;
      setResources(data.resources || []);
      setSectionLoadState("database", { loading: false, loaded: true, error: "", errorStatus: null });
    } catch (error) {
      if (activeGuildIdRef.current && activeGuildIdRef.current !== String(requestedGuild)) return;
      setSectionLoadState("database", { loading: false, error: errorMessage(error), errorStatus: requestErrorStatus(error) });
      pushToast(errorMessage(error), true);
    }
  }, [csrf, guildId, pushToast, setSectionLoadState]);

  const loadIntegrations = useCallback(async () => {
    setSectionLoadState("integrations", { loading: true, error: "", errorStatus: null });
    try {
      const data = await api<{ integrations?: Integration[] }>("/api/integrations", csrf);
      setIntegrations(data.integrations || []);
      setSectionLoadState("integrations", { loading: false, loaded: true, error: "", errorStatus: null });
    } catch (error) {
      setSectionLoadState("integrations", { loading: false, error: errorMessage(error), errorStatus: requestErrorStatus(error) });
      pushToast(errorMessage(error), true);
    }
  }, [csrf, pushToast, setSectionLoadState]);

  const loadLogs = useCallback(async (file: "bot.log" | "dashboard.log" = logFileRef.current) => {
    const requestGeneration = ++logsRequestGeneration.current;
    const switching = file !== logFileRef.current;
    logFileRef.current = file;
    setLogFile(file);
    setSectionLoadState("logs", {
      loading: true,
      error: "",
      errorStatus: null,
      ...(switching ? { loaded: false } : {}),
    });
    if (switching) {
      setLogText("");
      setLogName(file === "bot.log" ? "Bot runtime events" : "Dashboard service events");
    }
    try {
      const data = await api<{ name?: string; content?: string }>(
        "/api/logs?file=" + encodeURIComponent(file),
        csrf,
      );
      if (requestGeneration !== logsRequestGeneration.current || logFileRef.current !== file) return;
      setLogName(data.name || (file === "bot.log" ? "Bot runtime events" : "Dashboard service events"));
      setLogText(data.content || "No runtime log entries found.");
      setSectionLoadState("logs", { loading: false, loaded: true, error: "", errorStatus: null });
    } catch (error) {
      if (requestGeneration !== logsRequestGeneration.current || logFileRef.current !== file) return;
      setSectionLoadState("logs", { loading: false, error: errorMessage(error), errorStatus: requestErrorStatus(error) });
    }
  }, [csrf, setSectionLoadState]);

  return {
    sectionStates, setSectionLoadStates, setSectionLoadState, invalidateRequests,
    loadAudit, refreshData, loadSystem, loadDatabase, loadIntegrations, loadLogs,
  };
}
