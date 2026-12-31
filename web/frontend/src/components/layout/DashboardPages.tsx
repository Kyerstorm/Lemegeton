"use client";

import type { ComponentProps } from "react";
import { PAGES, type Page } from "@/components/layout/navigation";
import { Icon } from "@/components/icons";
import { ExtensionsPage } from "@/components/features/extensions/ExtensionsPage";
import { AuditHistory } from "@/components/features/activity/AuditHistory";
import { DiagnosticsPage } from "@/components/features/diagnostics/DiagnosticsPage";
import { RuntimeLogs } from "@/components/features/logs/RuntimeLogs";
import { IntegrationsPage } from "@/components/features/integrations/IntegrationsPage";
import { DatabaseStatus } from "@/components/features/persistence/DatabaseStatus";
import { OverviewPage } from "@/components/features/overview/OverviewPage";
import { KnowledgeAtlasPage } from "@/components/features/knowledgeatlas/KnowledgeAtlasPage";
import { CommandsPage } from "@/components/features/commands/CommandsPage";
import { ArchiveSettingsPage } from "@/components/features/archive/ArchiveSettingsPage";
import { ServerSettingsPage } from "@/components/features/settings/ServerSettingsPage";

interface DashboardPagesContent {
  overview: Omit<ComponentProps<typeof OverviewPage>, "selectedPage">;
  commands: Omit<ComponentProps<typeof CommandsPage>, "eyebrow">;
  archive: ComponentProps<typeof ArchiveSettingsPage>;
  settings: ComponentProps<typeof ServerSettingsPage>;
  atlas: Omit<ComponentProps<typeof KnowledgeAtlasPage>, "selectedPage">;
  registry: Omit<ComponentProps<typeof ExtensionsPage>, "selectedPage">;
  audit: Omit<ComponentProps<typeof AuditHistory>, "selectedPage">;
  diagnostics: Omit<ComponentProps<typeof DiagnosticsPage>, "selectedPage">;
  logs: Omit<ComponentProps<typeof RuntimeLogs>, "selectedPage">;
  integrations: Omit<ComponentProps<typeof IntegrationsPage>, "selectedPage">;
  database: Omit<ComponentProps<typeof DatabaseStatus>, "selectedPage">;
}

interface DashboardPagesProps {
  page: Page;
  guildId: string;
  botModerator: boolean;
  canManageServer: boolean;
  serverSetupComplete: boolean;
  onNavigate: (page: Page) => void;
  onOpenServerPicker: () => void;
  content: DashboardPagesContent;
}

export function DashboardPages({
  page,
  guildId,
  botModerator,
  canManageServer,
  serverSetupComplete,
  onNavigate,
  onOpenServerPicker,
  content,
}: DashboardPagesProps) {
  const selectedPage = PAGES.find(item => item.id === page) || PAGES[0];
  const showModeratorPage = botModerator && (page === "logs" || page === "integrations");
  const showSystemPage = (Boolean(guildId) && (page === "registry" || page === "audit" || page === "diagnostics" || page === "database")) || showModeratorPage;

  return (
    <>
      <div className="braille-band" aria-hidden="true">
        <span className="braille-track braille-track-a">⠿⠗⠿⠿⠶⠿⠿⠾⠿⠿⠿⠷⠿⠿⠿⠿⠿⠿</span>
        <span className="braille-band-label">LEMEGETON / LIVE SIGNAL</span>
        <span className="braille-track braille-track-b">⠿⠿⠷⠿⠿⠿⠿⠗⠿⠿⠶⠿⠿⠿⠾⠿⠿</span>
      </div>

      {guildId ? <>
        {page === "overview" ? <OverviewPage {...content.overview} selectedPage={selectedPage} /> : null}
        {page === "commands" ? <CommandsPage {...content.commands} eyebrow={selectedPage.eyebrow} /> : null}
        {page === "archive" && canManageServer && serverSetupComplete ? <ArchiveSettingsPage {...content.archive} /> : null}
        {page === "settings" ? <ServerSettingsPage {...content.settings} /> : null}
        {page === "atlas" && canManageServer && serverSetupComplete ? <KnowledgeAtlasPage {...content.atlas} selectedPage={selectedPage} /> : null}
      </> : showModeratorPage ? null : (
        <section className="page server-empty-state">
          <div className="server-empty-mark"><Icon name="server" size={24} /></div>
          {botModerator ? <>
            <p className="eyebrow">BOT MODERATOR / ACCESS</p>
            <h1>Operations, without<br /><span>a selected server.</span></h1>
            <p>Your bot-moderator access includes the restricted runtime and integration views. Server-specific controls appear after selecting a server you can manage.</p>
            <button className="command-save" type="button" onClick={() => onNavigate("logs")}>Open runtime logs</button>
            <button className="command-reset" type="button" onClick={() => onNavigate("integrations")}>View integrations</button>
          </> : <>
            <p className="eyebrow">SERVER CONNECTION / READY</p>
            <h1>Choose a server<br /><span>to get started.</span></h1>
            <p>Your Discord servers are listed with their current Lemegeton connection status. Servers without the bot are dimmed and can be invited directly.</p>
            <button className="command-save" type="button" onClick={onOpenServerPicker}><Icon name="server" size={15} />View your servers</button>
          </>}
        </section>
      )}

      {showSystemPage && page === "registry" ? <ExtensionsPage {...content.registry} selectedPage={selectedPage} /> : null}
      {showSystemPage && page === "audit" ? <AuditHistory {...content.audit} selectedPage={selectedPage} /> : null}
      {showSystemPage && page === "diagnostics" ? <DiagnosticsPage {...content.diagnostics} selectedPage={selectedPage} /> : null}
      {showSystemPage && page === "logs" ? <RuntimeLogs {...content.logs} selectedPage={selectedPage} /> : null}
      {showSystemPage && page === "integrations" ? <IntegrationsPage {...content.integrations} selectedPage={selectedPage} /> : null}
      {showSystemPage && page === "database" ? <DatabaseStatus {...content.database} selectedPage={selectedPage} /> : null}
    </>
  );
}
