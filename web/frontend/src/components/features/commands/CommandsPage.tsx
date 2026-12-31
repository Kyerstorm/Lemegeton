import type { Dispatch, SetStateAction } from "react";
import type { Command, CommandAccessPolicy, CommandAccessResponse } from "@/types/dashboard";
import type { Page } from "@/components/layout/navigation";
import { Icon } from "@/components/icons";
import { CommandList } from "@/components/features/commands/CommandList";
import { CommandSettings } from "@/components/features/commands/CommandSettings";
import { CommandAccessEditor } from "@/components/features/commands/CommandAccessEditor";
import { Input, Select, SectionHeading } from "@/components/ui";
import { SaveChangesBar } from "@/components/forms/SaveChangesBar";
import { SectionError } from "@/components/feedback/SectionError";
import { ConfigurationNav } from "@/components/features/commands/ConfigurationNav";

interface CommandsPageProps {
  eyebrow: string;
  canManageServer: boolean;
  onNavigate: (page: Page) => void;
  guildId: string;
  commands: Command[];
  filteredCommands: Command[];
  categories: string[];
  search: string;
  setSearch: (value: string) => void;
  category: string;
  setCategory: (value: string) => void;
  commandState: string;
  setCommandState: (value: string) => void;
  commandError: string;
  loading: boolean;
  loaded: boolean;
  errorStatus: number | null;
  onRetry: () => void;
  onCopyCommand: (command: Command) => void;
  onOpenCommandAccess: (command: Command) => void;
  accessLoading: boolean;
  accessError: string;
  accessErrorStatus: number | null;
  onRetryAccess: () => void;
  accessSaving: boolean;
  savingCommands: boolean;
  operationBusy: boolean;
  onToggleCommand: (command: Command) => void;
  onResetCommands: () => void;
  onSynchronizeCommands: () => void;
  commandDraftDirty: boolean;
  savedCommands: Command[];
  commandRevision: string;
  onResetCommandDraft: () => void;
  onSaveCommandDraft: () => void;
  accessTarget: string;
  accessOptions: CommandAccessResponse | null;
  accessDraft: CommandAccessPolicy | null;
  setAccessDraft: Dispatch<SetStateAction<CommandAccessPolicy | null>>;
  accessDraftDirty: boolean;
  onCloseCommandAccess: () => void;
  onResetCommandAccess: () => void;
  onSaveCommandAccess: () => void;
}

export function CommandsPage({
  eyebrow,
  canManageServer,
  onNavigate,
  guildId,
  commands,
  filteredCommands,
  categories,
  search,
  setSearch,
  category,
  setCategory,
  commandState,
  setCommandState,
  commandError,
  loading,
  loaded,
  errorStatus,
  onRetry,
  onCopyCommand,
  onOpenCommandAccess,
  accessLoading,
  accessError,
  accessErrorStatus,
  onRetryAccess,
  accessSaving,
  savingCommands,
  operationBusy,
  onToggleCommand,
  onResetCommands,
  onSynchronizeCommands,
  commandDraftDirty,
  savedCommands,
  commandRevision,
  onResetCommandDraft,
  onSaveCommandDraft,
  accessTarget,
  accessOptions,
  accessDraft,
  setAccessDraft,
  accessDraftDirty,
  onCloseCommandAccess,
  onResetCommandAccess,
  onSaveCommandAccess,
}: CommandsPageProps) {
  const selectedPage = { eyebrow };
  const resetCommands = onResetCommands;
  const synchronizeCommands = onSynchronizeCommands;
  const toggleCommand = onToggleCommand;
  const copyCommandInvocation = onCopyCommand;
  const openCommandAccess = onOpenCommandAccess;
  const closeCommandAccess = onCloseCommandAccess;
  const resetCommandAccess = onResetCommandAccess;
  const saveCommandAccess = onSaveCommandAccess;
  const resetCommandDraft = onResetCommandDraft;
  const saveCommandDraft = onSaveCommandDraft;

  return (
    <section className="page">
        <SectionHeading eyebrow={selectedPage.eyebrow} title={<>Command <span>access.</span></>} subtitle="Changes apply to this guild and are confirmed only after the live bot synchronizes with Discord. Protected system commands stay enabled." actions={<CommandSettings guildId={guildId} busy={operationBusy} onReset={resetCommands} onPublish={synchronizeCommands} />} />
        <ConfigurationNav active="commands" canManageServer={canManageServer} onNavigate={onNavigate} />
        <div className="mb-3.5 grid grid-cols-[minmax(200px,1fr)_minmax(160px,220px)_minmax(130px,170px)] gap-2.5 max-[960px]:grid-cols-2 max-[480px]:grid-cols-1">
          <Input
            type="search"
            wrapperClassName="flex min-w-0 items-center gap-[9px] rounded-[9px] border border-[var(--line)] bg-[#131313] px-3 focus-within:border-[#888] focus-within:shadow-[0_0_0_3px_#ffffff0c] max-[960px]:col-span-full max-[480px]:col-auto [&>span]:text-xl [&>span]:text-[#838383]"
            leading={<span className="text-xl text-[#838383]"><Icon name="search" size={15} /></span>}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, description, category…"
            className="h-[var(--target-min)] w-full min-w-0 border-0 bg-transparent text-[11px] text-[var(--text)] outline-none placeholder:text-[#6b6b6]"
            aria-label="Search registered commands"
            autoComplete="off"
          />
          <Select
            id="command-category-filter"
            wrapperClassName="flex min-w-0 items-center justify-between gap-[9px] rounded-[9px] border border-[var(--line)] bg-[#131313] px-[11px] py-0 focus-within:border-[#888] focus-within:shadow-[0_0_0_3px_#ffffff0c] [&>span]:whitespace-nowrap [&>span]:font-mono [&>span]:text-[9px] [&>span]:tracking-[.1em] [&>span]:text-[#8a8a8a] [&>select]:h-[var(--target-min)] [&>select]:w-full [&>select]:border-0 [&>select]:bg-transparent [&>select]:text-right [&>select]:text-[11px]"
            label="CATEGORY"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            options={[{ value: "All", label: "All categories" }, ...categories.map(item => ({ value: item, label: item }))]}
            className="min-h-[var(--target-min)] w-full text-right text-[11px]"
          />
          <Select
            id="command-state-filter"
            wrapperClassName="flex min-w-0 items-center justify-between gap-[9px] rounded-[9px] border border-[var(--line)] bg-[#131313] px-[11px] py-0 focus-within:border-[#888] focus-within:shadow-[0_0_0_3px_#ffffff0c] [&>span]:whitespace-nowrap [&>span]:font-mono [&>span]:text-[9px] [&>span]:tracking-[.1em] [&>span]:text-[#8a8a8a] [&>select]:h-[var(--target-min)] [&>select]:w-full [&>select]:border-0 [&>select]:bg-transparent [&>select]:text-right [&>select]:text-[11px]"
            label="STATE"
            value={commandState}
            onChange={(event) => setCommandState(event.target.value)}
            options={[
              { value: "All", label: "All states" },
              { value: "Enabled", label: "Enabled" },
              { value: "Disabled", label: "Disabled" },
              { value: "Protected", label: "Protected" },
            ]}
            className="min-h-[var(--target-min)] w-full text-right text-[11px]"
          />
        </div>
        <div className="mx-[2px] mb-2.5 flex justify-between gap-3 text-[11px] text-[#858585] max-[480px]:items-start max-[480px]:flex-col max-[480px]:gap-[5px] [&>span:last-child]:font-mono [&>span:last-child]:text-[9px] [&>span:last-child]:tracking-[.07em] [&>span:last-child]:text-[#727272]"><span>{filteredCommands.length} of {commands.length} registered commands</span><span>PER-GUILD CONFIGURATION</span></div>
         {commandError ? <SectionError message={commandError} status={errorStatus} onRetry={onRetry} /> : null}
        <CommandList
          commands={commands}
          filteredCommands={filteredCommands}
          loading={loading}
          loaded={loaded}
          error={commandError}
          saving={savingCommands}
          operationBusy={operationBusy}
          accessLoading={accessLoading}
          accessSaving={accessSaving}
          onCopy={copyCommandInvocation}
          onOpenAccess={openCommandAccess}
          onToggle={toggleCommand}
        />
        <p className="mt-[17px] text-[12px] leading-[1.7] text-[#7a7a7a]">Changes remain local until saved. The bot rechecks the server revision before publishing; protected commands cannot be changed.</p>
        <CommandAccessEditor
          target={accessTarget}
          loading={accessLoading}
          error={accessError}
          errorStatus={accessErrorStatus}
          options={accessOptions}
          draft={accessDraft}
          dirty={accessDraftDirty}
          saving={accessSaving}
          onRetry={onRetryAccess}
          setDraft={setAccessDraft}
          onClose={closeCommandAccess}
          onReset={resetCommandAccess}
          onSave={() => void saveCommandAccess()}
        />
        {commandDraftDirty ? <SaveChangesBar
          label="Unsaved changes"
          detail={commands.filter(item => !item.protected && savedCommands.find(saved => saved.fullname === item.fullname)?.enabled !== item.enabled).length + " command settings changed"}
          ariaLabel="Unsaved command changes"
          saving={savingCommands}
          resetDisabled={false}
          saveDisabled={!commandRevision}
          onReset={resetCommandDraft}
          onSave={() => void saveCommandDraft()}
        /> : null}
      </section>
  );
}
