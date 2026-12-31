"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { api, errorMessage } from "@/lib/api";
import type {
  AuditEntry,
  Command,
  Confirmation,
  DashboardServerSettings,
  Guild,
  Integration,
  Overview,
  Resource,
  SystemStatus,
  User,
} from "@/types/dashboard";
import { PAGES, type Page } from "@/components/layout/navigation";
import { parseDashboardPath, updateDashboardPath } from "@/lib/routes";
import { useCommandSettings } from "@/hooks/ui";
import { useDashboardData } from "@/hooks/dashboard/useDashboardData";
import { useDashboardAtlas } from "@/hooks/dashboard/useDashboardAtlas";
import { useDashboardCommands, type PendingNavigation } from "@/hooks/dashboard/useDashboardCommands";
import { useDashboardCommandActions } from "@/hooks/dashboard/useDashboardCommandActions";
import { useDashboardRuntime } from "@/hooks/dashboard/useDashboardRuntime";
import { useDashboardConsent } from "@/hooks/dashboard/useDashboardConsent";
import { useDashboardBootstrap } from "@/hooks/dashboard/useDashboardBootstrap";
import { useDashboardToastStore } from "@/hooks/dashboard/useDashboardToastStore";

export function useDashboardController() {
  const pathname = usePathname();
  const [activePath, setActivePath] = useState("");
  const routeReady = activePath.length > 0;
  useEffect(() => { setActivePath(window.location.pathname); }, [pathname]);
  const route = parseDashboardPath(activePath);
  const routeUserId = route.userId;
  const routeGuildId = route.guildId;
  const routePage = PAGES.find(item => item.id === route.page)?.id;
  const routePageRef = useRef(routePage);
  const [user, setUser] = useState<User | null>(null);
  const [guilds, setGuilds] = useState<Guild[]>([]);
  const [guildId, setGuildId] = useState("");
  const [csrf, setCsrf] = useState("");
  const [page, setPage] = useState<Page>(() => routePage || "overview");
  const [overview, setOverview] = useState<Overview>({});
  const [system, setSystem] = useState<SystemStatus>({});
  const [commands, setCommands] = useState<Command[]>([]);
  const [archiveSettingsDirty, setArchiveSettingsDirty] = useState(false);
  const [serverSettingsDirty, setServerSettingsDirty] = useState(false);
  const [serverSetupComplete, setServerSetupComplete] = useState(false);
  const [savedCommands, setSavedCommands] = useState<Command[]>([]);
  const [commandRevision, setCommandRevision] = useState("");
  const [commandError, setCommandError] = useState("");
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [resources, setResources] = useState<Resource[]>([]);
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [logText, setLogText] = useState("");
  const [logName, setLogName] = useState("Recent runtime events");
  const [logFile, setLogFile] = useState<"bot.log" | "dashboard.log">("bot.log");
  const logFileRef = useRef<"bot.log" | "dashboard.log">("bot.log");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [commandState, setCommandState] = useState("All");
  const [initialLoading, setInitialLoading] = useState(true);
  const [bootstrapError, setBootstrapError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [thankYouOpen, setThankYouOpen] = useState(false);
  useEffect(() => {
    const syncThankYouDialog = () => setThankYouOpen(window.location.hash === "#thank-you");
    syncThankYouDialog();
    window.addEventListener("hashchange", syncThankYouDialog);
    return () => window.removeEventListener("hashchange", syncThankYouDialog);
  }, []);
  const closeThankYou = useCallback(() => {
    setThankYouOpen(false);
    if (window.location.hash === "#thank-you") {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
  }, []);
  const [serverPickerOpen, setServerPickerOpen] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigation | null>(null);
  const [botModerator, setBotModerator] = useState(false);
  const [preferencesAllowed, setPreferencesAllowed] = useState<boolean | null>(null);
  const [cookiePreferencesSaved, setCookiePreferencesSaved] = useState(false);
  const {
    consent, setConsent, saving: consentSaving, checking: consentChecking,
    error: consentError, setError: setConsentError, retry: retryConsent, accept: acceptConsent,
  } = useDashboardConsent({ csrf });
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const toasts = useDashboardToastStore(state => state.toasts);
  const setToasts = useDashboardToastStore(state => state.setToasts);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [operationBusy, setOperationBusy] = useState(false);
  const atlasDeepLinkConsumed = useRef(false);
  const activeGuildIdRef = useRef("");
  const configurationDraftDirtyRef = useRef(false);
  const cookiePreferenceRevision = useRef(0);
  const preferencesAllowedRef = useRef<boolean | null>(null);

  const pushToast = useCallback((message: string, error = false) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((current) => [...current.slice(-3), { id, message, error }]);
    window.setTimeout(() => setToasts((current) => current.filter((item) => item.id !== id)), 4400);
  }, []);

  useDashboardRuntime({
    guildId, csrf, pushToast, toasts: setToasts, preferencesAllowed, cookiePreferencesSaved,
    setPreferencesAllowed, setCookiePreferencesSaved, cookiePreferenceRevision, preferencesAllowedRef,
  });

  useEffect(() => {
    routePageRef.current = routePage;
    if (routePage && routePage !== page) setPage(routePage);
  }, [routePage]);

  const currentGuild = useMemo(() => guilds.find((item) => String(item.id) === String(guildId)), [guilds, guildId]);
  const commandDraftDirty = useMemo(() => {
    if (commands.length !== savedCommands.length) return true;
    const saved = new Map(savedCommands.map((item) => [item.fullname, item.enabled]));
    return commands.some(item => saved.get(item.fullname) !== item.enabled);
  }, [commands, savedCommands]);
  const commandDraftDirtyRef = useRef(false);
  const {
    sectionStates, setSectionLoadStates, refreshData, loadAudit, loadSystem, loadDatabase,
    loadIntegrations, loadLogs, invalidateRequests,
  } = useDashboardData({
    guildId, csrf, commandRevision, activeGuildIdRef, commandDraftDirtyRef, logFileRef, pushToast,
    setOverview, setSystem, setCommands, setSavedCommands, setCommandRevision, setCommandError,
    setAudit, setAuditCursor, setAuditHasMore, setResources, setIntegrations, setLogText,
    setLogName, setLogFile, setRefreshing, setUpdatedAt,
  });
  const {
    atlasTitle, setAtlasTitle, atlasCategory, setAtlasCategory, atlasResult, atlasLoading, atlasError,
    setAtlasError, atlasCategoryFilter, setAtlasCategoryFilter, atlasSourceFilter, setAtlasSourceFilter,
    atlasProviderFilter, setAtlasProviderFilter, atlasProviderIdFilter, setAtlasProviderIdFilter,
    atlasRelationshipFilter, setAtlasRelationshipFilter, atlasEvidenceFilter, setAtlasEvidenceFilter,
    atlasPathTarget, setAtlasPathTarget, atlasExportBusy, atlasZoom, setAtlasZoom, searchAtlas,
    atlasFilters, downloadAtlas, atlasNodes, atlasVisibleNodes, atlasNodePositions, atlasVisibleEdges, atlasCategories, atlasProviders,
    atlasVisibleRelationships, resetAtlas,
  } = useDashboardAtlas({ guildId, csrf, activeGuildIdRef, pushToast });

  const {
    savingCommands, accessTarget, accessOptions, accessError, accessErrorStatus, accessDraft,
    accessLoading, accessSaving, accessDraftDirty, setAccessDraft, toggleCommand,
    resetCommandDraft, saveCommandDraft, openCommandAccess, closeCommandAccess,
    resetCommandAccess, saveCommandAccess, clearCommandAccess,
  } = useDashboardCommands({
    guildId, csrf, commands, setCommands, savedCommands, setSavedCommands, commandRevision, setCommandRevision,
    commandDraftDirty, activeGuildIdRef, loadAudit, pushToast, setPendingNavigation,
  });

  const {
    settleConfirmation, synchronizeCommands, resetCommands, copyCommandInvocation, logout,
  } = useDashboardCommandActions({
    guildId, csrf, guildName: currentGuild?.name || "", confirmation, setConfirmation,
    operationBusy, setOperationBusy, refreshData, pushToast,
  });

  useEffect(() => { commandDraftDirtyRef.current = commandDraftDirty; }, [commandDraftDirty]);
  const configurationDraftDirty = archiveSettingsDirty || serverSettingsDirty;
  useEffect(() => { configurationDraftDirtyRef.current = configurationDraftDirty; }, [configurationDraftDirty]);
  const applyGuildSelection = useCallback((nextId: string) => {
    if (!guilds.some((guild) => String(guild.id) === String(nextId) && guild.bot_installed)) return;
    activeGuildIdRef.current = String(nextId);
    invalidateRequests();
    resetAtlas();
    setGuildId(String(nextId));
    setPage("settings");
    setServerSetupComplete(false);
    setArchiveSettingsDirty(false);
    setServerSettingsDirty(false);
    if (user?.id) updateDashboardPath(user.id, nextId, "settings");
    setConfirmation(null);
    setOverview({});
    setCommands([]);
    setSavedCommands([]);
    setCommandRevision("");
    setCommandError("");
    clearCommandAccess();
    setAudit([]);
    setAuditCursor(null);
    setAuditHasMore(false);
    setResources([]);
    setSectionLoadStates((current) => ({
      ...current,
      overview: { loading: true, loaded: false, error: "", errorStatus: null },
      commands: { loading: true, loaded: false, error: "", errorStatus: null },
      system: { loading: true, loaded: false, error: "", errorStatus: null },
      audit: { loading: true, loaded: false, error: "", errorStatus: null },
      database: { loading: true, loaded: false, error: "", errorStatus: null },
    }));
    setUpdatedAt(null);
    setRefreshing(false);
  }, [clearCommandAccess, guilds, user?.id, invalidateRequests, resetAtlas]);

  const selectGuild = useCallback((nextId: string) => {
    if (!guilds.some((guild) => String(guild.id) === String(nextId) && guild.bot_installed)) return;
    if (commandDraftDirtyRef.current || accessDraftDirty || configurationDraftDirtyRef.current) {
      setPendingNavigation({ type: "guild", guildId: nextId });
      return;
    }
    applyGuildSelection(nextId);
  }, [accessDraftDirty, applyGuildSelection, guilds]);
  const completePendingNavigation = useCallback(() => {
    const pending = pendingNavigation;
    setPendingNavigation(null);
    if (!pending) return;
    if (pending.type === "guild") {
      applyGuildSelection(pending.guildId);
    } else if (pending.type === "page") {
      setArchiveSettingsDirty(false);
      setServerSettingsDirty(false);
      setPage(pending.page);
      if (user?.id && guildId) updateDashboardPath(user.id, guildId, pending.page);
      setMobileNav(false);
    } else {
      clearCommandAccess();
    }
  }, [applyGuildSelection, clearCommandAccess, pendingNavigation, user?.id, guildId]);
  const { categories, filteredCommands } = useCommandSettings(commands, { search, category, state: commandState });

  useDashboardBootstrap({
    routeReady, routeUserId, routeGuildId, pushToast, cookiePreferenceRevision,
    preferencesAllowedRef, activeGuildIdRef, setUser, setGuilds, setCsrf, setBotModerator,
    setConsent, setConsentError, setPreferencesAllowed, setCookiePreferencesSaved,
    setServerPickerOpen, setGuildId, setServerSetupComplete, setInitialLoading, setBootstrapError,
  });

  useEffect(() => {
    if (!guildId || !csrf) return;
    let active = true;
    const requestedGuild = guildId;
    api<DashboardServerSettings>("/api/guilds/" + encodeURIComponent(requestedGuild) + "/settings", csrf)
      .then(result => {
        if (!active || activeGuildIdRef.current !== requestedGuild) return;
        setServerSetupComplete(result.setup_complete);
        const initialPage: Page = !result.setup_complete || !currentGuild?.can_manage_server ? "settings" : (routePageRef.current || "overview");
        setPage(initialPage);
        if (user?.id) updateDashboardPath(user.id, requestedGuild, initialPage, true);
      })
      .catch(error => {
        if (active && activeGuildIdRef.current === requestedGuild) pushToast(errorMessage(error), true);
      });
    return () => { active = false; };
  }, [guildId, csrf, currentGuild?.can_manage_server, pushToast, user?.id]);

  useEffect(() => {
    if (!guildId || !csrf || !serverSetupComplete || !currentGuild?.can_manage_server) return;
    void refreshData(guildId, true);
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshData(guildId, true);
    }, 45000);
    return () => window.clearInterval(timer);
  }, [guildId, csrf, serverSetupComplete, currentGuild?.can_manage_server, refreshData]);

  useEffect(() => {
    if (page === "logs" && botModerator) void loadLogs();
    if (page === "integrations" && botModerator) void loadIntegrations();
    if (!guildId) return;
    if (page === "database") void loadDatabase();
  }, [page, guildId, botModerator, loadDatabase, loadLogs, loadIntegrations]);

  useEffect(() => {
    if (!guildId || !csrf || atlasDeepLinkConsumed.current) return;
    const params = new URLSearchParams(window.location.search);
    const title = params.get("atlas_title");
    if (!title) {
      atlasDeepLinkConsumed.current = true;
      return;
    }
    if (user?.id) updateDashboardPath(user.id, guildId, "atlas");
    const requestedGuild = params.get("atlas_guild_id");
    if (requestedGuild && requestedGuild !== guildId) {
      if (guilds.some((item) => String(item.id) === requestedGuild)) {
        selectGuild(requestedGuild);
      } else {
        atlasDeepLinkConsumed.current = true;
        setPage("atlas");
        setAtlasError("This Atlas link belongs to a server where your account does not have dashboard access.");
      }
      return;
    }
    const requestedCategory = params.get("atlas_category") || "ANIME";
    const allowedCategories = ["ANIME", "MANGA", "LIGHT_NOVEL", "WEBNOVEL", "BOOK", "MOVIE", "TV", "GAME", "CREATOR", "FRANCHISE", "ARCHIVE_ENTRY", "ARCHIVE_COLLECTION", "DISCUSSION", "ACTIVITY"];
    if (!allowedCategories.includes(requestedCategory)) {
      atlasDeepLinkConsumed.current = true;
      setPage("atlas");
      setAtlasError("This Atlas link uses an unsupported media category.");
      return;
    }
    atlasDeepLinkConsumed.current = true;
    setPage("atlas");
    void searchAtlas(title, requestedCategory, params.get("atlas_url"));
  }, [atlasCategory, atlasTitle, csrf, guildId, guilds, searchAtlas, selectGuild, user?.id]);

  const canManageServer = currentGuild?.can_manage_server === true;
  const navigate = (next: Page) => {
    if ((next === "logs" || next === "integrations") && !botModerator) return;
    if (next !== page && (commandDraftDirty || accessDraftDirty || configurationDraftDirty)) {
      setPendingNavigation({ type: "page", page: next });
      return;
    }
    if (guildId && !serverSetupComplete && next !== "settings") {
      pushToast("Complete the server setup before opening other dashboard sections.", true);
      setPage("settings");
      if (user?.id && guildId) updateDashboardPath(user.id, guildId, "settings");
      setMobileNav(false);
      return;
    }
    if (guildId && !canManageServer && next !== "settings" && !(botModerator && (next === "logs" || next === "integrations"))) {
      pushToast("Manage Server or Administrator permission is required for this section.", true);
      return;
    }
    setPage(next);
    if (user?.id && guildId) updateDashboardPath(user.id, guildId, next);
    setMobileNav(false);
  };
  const selectedPage = PAGES.find((item) => item.id === page) || PAGES[0];

  return {
    initialLoading,
    bootstrapError,
    user,
    guilds,
    guildId,
    csrf,
    botModerator,
    consent,
    consentSaving,
    consentChecking,
    consentError,
    retryConsent,
    acceptConsent,
    logout,
    page,
    setPage,
    selectedPage,
    mobileNav,
    setMobileNav,
    commands,
    system,
    canManageServer,
    navigate,
    refreshing,
    currentGuild,
    serverPickerOpen,
    setServerPickerOpen,
    refreshData,
    toasts,
    setToasts,
    confirmation,
    settleConfirmation,
    operationBusy,
    selectGuild,
    pendingNavigation,
    setPendingNavigation,
    completePendingNavigation,
    thankYouOpen,
    closeThankYou,
    overview,
    sectionStates,
    loadSystem,
    loadDatabase,
    loadIntegrations,
    loadLogs,
    loadAudit,
    audit,
    auditCursor,
    auditHasMore,
    resources,
    integrations,
    logText,
    logName,
    logFile,
    search,
    setSearch,
    category,
    setCategory,
    commandState,
    setCommandState,
    categories,
    filteredCommands,
    commandError,
    commandRevision,
    savedCommands,
    commandDraftDirty,
    accessTarget,
    accessOptions,
    accessDraft,
    setAccessDraft,
    accessDraftDirty,
    accessError,
    accessErrorStatus,
    accessLoading,
    accessSaving,
    savingCommands,
    serverSetupComplete,
    setServerSetupComplete,
    setArchiveSettingsDirty,
    setServerSettingsDirty,
    updatedAt,
    atlasTitle,
    setAtlasTitle,
    atlasCategory,
    setAtlasCategory,
    atlasResult,
    atlasLoading,
    atlasError,
    searchAtlas,
    atlasNodes,
    atlasVisibleEdges,
    atlasCategories,
    atlasProviders,
    atlasCategoryFilter,
    setAtlasCategoryFilter,
    atlasSourceFilter,
    setAtlasSourceFilter,
    atlasProviderFilter,
    setAtlasProviderFilter,
    atlasProviderIdFilter,
    setAtlasProviderIdFilter,
    atlasRelationshipFilter,
    setAtlasRelationshipFilter,
    atlasEvidenceFilter,
    setAtlasEvidenceFilter,
    atlasPathTarget,
    setAtlasPathTarget,
    atlasVisibleNodes,
    atlasFilters,
    atlasExportBusy,
    downloadAtlas,
    atlasZoom,
    setAtlasZoom,
    atlasNodePositions,
    atlasVisibleRelationships,
    copyCommandInvocation,
    toggleCommand,
    resetCommandDraft,
    saveCommandDraft,
    openCommandAccess,
    closeCommandAccess,
    resetCommandAccess,
    saveCommandAccess,
    synchronizeCommands,
    resetCommands,
  };
}
