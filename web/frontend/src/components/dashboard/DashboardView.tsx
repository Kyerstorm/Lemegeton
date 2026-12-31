"use client";

import { DashboardOverlays } from "@/components/layout/DashboardOverlays";
import { WebVitals } from "@/components/feedback/WebVitals";
import { DashboardShell } from "@/components/layout/DashboardShell";
import { DashboardPages } from "@/components/layout/DashboardPages";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { MobileNavigation } from "@/components/layout/MobileNavigation";
import { SessionProvider } from "@/hooks/session";
import { SessionGuard } from "@/components/features/authentication/SessionGuard";
import { ConsentProvider } from "@/hooks/consent";
import { ConsentGate } from "@/components/features/consent/ConsentGate";
import { UnsavedChangesDialog } from "@/components/forms/UnsavedChangesDialog";
import { ReceiptThankYou } from "@/components/feedback/ReceiptThankYou";
import { DashboardSkeleton } from "@/components/feedback/LoadingState";
import { useDashboardController } from "@/hooks/dashboard/useDashboardController";
import { updateDashboardPath } from "@/lib/routes";

export function DashboardView() {
  const {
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
  } = useDashboardController();

  const bot = overview.bot || {};
  const enabled = commands.filter((item) => item.enabled).length;
  const disabled = Math.max(0, commands.length - enabled);
  const percent = commands.length ? Math.round(enabled * 100 / commands.length) : 0;
  const runtimeStatus = system.status === "unknown" ? "UNKNOWN" : String(system.status || (bot.ready ? "online" : "connecting")).toUpperCase();
  const runtimeOnline = Boolean(bot.ready) && system.status !== "unknown";
  if (initialLoading) return <DashboardSkeleton />;

  return (
    <SessionProvider value={{ user, guilds, guildId, csrf, botModerator, loading: initialLoading, error: bootstrapError }}>
      <ConsentProvider value={{
        consent,
        saving: consentSaving,
        checking: consentChecking,
        error: consentError,
        onRetry: () => { void retryConsent(); },
        onAccept: () => { void acceptConsent(); },
        onDecline: () => { void logout(); },
      }}>
        <SessionGuard onRetry={() => window.location.reload()}>
          {!consent || !consent.accepted ? <ConsentGate /> : (
            <DashboardShell
              pageKey={page}
              sidebar={<Sidebar
                page={page}
                mobileNav={mobileNav}
                commandCount={commands.length}
                runtimeOnline={runtimeOnline}
                systemStatus={system.status}
                botReady={Boolean(bot.ready)}
                runtimeStatus={runtimeStatus}
                botModerator={botModerator}
                canManageServer={canManageServer}
                onNavigate={navigate}
                onCloseNavigation={() => setMobileNav(false)}
                onLogout={() => { void logout(); }}
              />}
              mobileNavigation={<MobileNavigation open={mobileNav} onClose={() => setMobileNav(false)} />}
              topbar={<Topbar
                selectedPage={selectedPage}
                mobileNav={mobileNav}
                refreshing={refreshing}
                guildId={canManageServer && serverSetupComplete ? guildId : ""}
                currentGuild={currentGuild}
                serverPickerOpen={serverPickerOpen}
                user={user}
                onToggleNavigation={() => setMobileNav(value => !value)}
                onOpenServerPicker={() => setServerPickerOpen(true)}
                onRefresh={() => { void refreshData(guildId); }}
              />}
              footer={<footer className="page-footer"><span>LEMEGETON / CONTROL PLANE</span><span>{system.status === "unknown" ? "LIVE BOT DATA UNAVAILABLE" : "PRIVATE SESSION · DATA REFRESHED"}</span></footer>}
              overlays={<>
                <DashboardOverlays
                  toasts={toasts}
                  serverPickerOpen={serverPickerOpen}
                  guilds={guilds}
                  confirmation={confirmation}
                  operationBusy={operationBusy}
                  onDismissToast={id => setToasts(items => items.filter(item => item.id !== id))}
                  onCloseServerPicker={() => setServerPickerOpen(false)}
                  onSelectGuild={id => { selectGuild(id); setServerPickerOpen(false); }}
                  onSettleConfirmation={settleConfirmation}
                />
                <UnsavedChangesDialog
                  open={Boolean(pendingNavigation)}
                  description={pendingNavigation?.type === "guild"
                    ? "Switching servers discards the unsaved drafts in the current configuration section."
                    : pendingNavigation?.type === "close-access"
                      ? "Close this editor and discard the unsaved role and channel access rules?"
                      : "Leave this configuration section and discard its unsaved changes?"}
                  confirmLabel={pendingNavigation?.type === "guild"
                    ? "Discard and switch"
                    : pendingNavigation?.type === "close-access" ? "Discard access rules" : "Leave page"}
                  destructive={pendingNavigation?.type !== "page"}
                  onKeepEditing={() => setPendingNavigation(null)}
                  onDiscard={completePendingNavigation}
                />
                {thankYouOpen ? <ReceiptThankYou onContinue={closeThankYou} /> : null}
              </>}
            >
      <WebVitals csrf={csrf} />
      <DashboardPages
        page={page}
        guildId={guildId}
        botModerator={botModerator}
        canManageServer={canManageServer}
        serverSetupComplete={serverSetupComplete}
        onNavigate={navigate}
        onOpenServerPicker={() => setServerPickerOpen(true)}
        content={{
          overview: {
            bot, system, systemLoading: sectionStates.system.loading, systemLoaded: sectionStates.system.loaded,
            systemError: sectionStates.system.error, systemErrorStatus: sectionStates.system.errorStatus,
            onRetrySystem: () => { void loadSystem(); }, updatedAt, runtimeStatus,
            commandsCount: commands.length, loading: sectionStates.overview.loading, loaded: sectionStates.overview.loaded,
            error: sectionStates.overview.error, errorStatus: sectionStates.overview.errorStatus,
            onRetry: () => { void refreshData(guildId); }, enabled, disabled, percent, runtimeOnline,
            currentGuild, guildId, user, audit, auditLoading: sectionStates.audit.loading,
            auditLoaded: sectionStates.audit.loaded, auditError: sectionStates.audit.error,
            auditErrorStatus: sectionStates.audit.errorStatus, onRetryAudit: () => { void loadAudit(guildId); },
            operationBusy, onNavigate: navigate, onPublishCommands: () => { void synchronizeCommands(); },
          },
          commands: {
            canManageServer, onNavigate: navigate, guildId, commands, filteredCommands, categories,
            search, setSearch, category, setCategory, commandState, setCommandState, commandError,
            loading: sectionStates.commands.loading, loaded: sectionStates.commands.loaded,
            errorStatus: sectionStates.commands.errorStatus, onRetry: () => { void refreshData(guildId); },
            onCopyCommand: copyCommandInvocation, onOpenCommandAccess: openCommandAccess,
            accessLoading, accessError, accessErrorStatus, onRetryAccess: () => {
              const target = commands.find(command => command.fullname === accessTarget);
              if (target) void openCommandAccess(target);
            },
            accessSaving, savingCommands, operationBusy, onToggleCommand: toggleCommand,
            onResetCommands: resetCommands, onSynchronizeCommands: synchronizeCommands,
            commandDraftDirty, savedCommands, commandRevision, onResetCommandDraft: resetCommandDraft,
            onSaveCommandDraft: saveCommandDraft, accessTarget, accessOptions, accessDraft,
            setAccessDraft, accessDraftDirty, onCloseCommandAccess: closeCommandAccess,
            onResetCommandAccess: resetCommandAccess, onSaveCommandAccess: saveCommandAccess,
          },
          archive: { guildId, csrf, canManageServer, onNavigate: navigate, onDirtyChange: setArchiveSettingsDirty },
          settings: {
            guildId, csrf, canManageServer, onNavigate: navigate, onDirtyChange: setServerSettingsDirty,
            onSaved: result => {
              setServerSetupComplete(result.setup_complete);
              if (result.setup_complete && canManageServer) {
                setPage("overview");
                if (user?.id && guildId) updateDashboardPath(user.id, guildId, "overview", true);
              }
            },
          },
          atlas: {
            guildId, atlasResult, atlasTitle, setAtlasTitle, atlasCategory, setAtlasCategory,
            atlasLoading, atlasError, searchAtlas, atlasNodes, atlasVisibleEdges, atlasCategories,
            atlasProviders, atlasCategoryFilter, setAtlasCategoryFilter, atlasSourceFilter,
            setAtlasSourceFilter, atlasProviderFilter, setAtlasProviderFilter, atlasProviderIdFilter,
            setAtlasProviderIdFilter, atlasRelationshipFilter, setAtlasRelationshipFilter,
            atlasEvidenceFilter, setAtlasEvidenceFilter, atlasPathTarget, setAtlasPathTarget,
            atlasVisibleNodes, atlasFilters, atlasExportBusy, downloadAtlas, atlasZoom, setAtlasZoom,
            atlasNodePositions, atlasVisibleRelationships,
          },
          registry: { system, state: sectionStates.system, onLoadSystem: () => { void loadSystem(); } },
          audit: {
            guildId, entries: audit, state: sectionStates.audit, hasMore: auditHasMore,
            onLoad: id => { void loadAudit(id); },
            onLoadMore: id => { if (auditCursor) void loadAudit(id, false, auditCursor, true); },
          },
          diagnostics: { system, state: sectionStates.system, onLoadSystem: () => { void loadSystem(); } },
          logs: {
            state: sectionStates.logs, logName, logText, file: logFile,
            onChangeFile: file => { void loadLogs(file); }, onLoad: () => { void loadLogs(); },
          },
          integrations: { integrations, state: sectionStates.integrations, onLoad: () => { void loadIntegrations(); } },
          database: { resources, state: sectionStates.database, guildId, csrf, onLoad: () => { void loadDatabase(); } },
        }}
      />
            </DashboardShell>
          )}
        </SessionGuard>
      </ConsentProvider>
    </SessionProvider>
  );
}
