import type { Command } from "../../../types/dashboard";
import { Empty, Skeleton, StatusPill, Switch } from "../../ui";
import { CommandDetails } from "./CommandDetails";

export function CommandList({ commands, filteredCommands, loading, loaded, error, saving, operationBusy, accessLoading, accessSaving, guideUrl, onCopy, onOpenAccess, onToggle }: {
  commands: Command[];
  filteredCommands: Command[];
  loading: boolean;
  loaded: boolean;
  error: string;
  saving: boolean;
  operationBusy: boolean;
  accessLoading: boolean;
  accessSaving: boolean;
  guideUrl: (command: Command) => string;
  onCopy: (command: Command) => void;
  onOpenAccess: (command: Command) => void;
  onToggle: (command: Command) => void;
}) {
  return (
    <div className="flex flex-col overflow-hidden rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface-2)]">
      {!loaded && loading ? (
        <div className="flex flex-col" role="status" aria-label="Loading registered commands">
          {Array.from({ length: 5 }, (_, index) => <article className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-5 border-b border-[var(--line-soft)] bg-[#090909] px-[18px] py-[17px] last:border-b-0 cursor-default max-[960px]:grid-cols-[minmax(0,1fr)_40px] max-[960px]:gap-2.5 max-[960px]:p-[15px] max-[480px]:px-3 max-[480px]:py-[14px]" key={index}><div className="flex min-w-0 flex-col gap-2.5"><Skeleton width="34%" height={11} /><Skeleton width="78%" height={8} /><div className="flex items-center gap-2"><Skeleton width={52} height={17} radius={5} /><Skeleton width={44} height={17} radius={5} /><Skeleton width={48} height={17} radius={5} /></div><Skeleton width={116} height={26} radius={6} /></div><Skeleton width={32} height={18} radius={99} /></article>)}
        </div>
      ) : !loaded && error ? null : !commands.length ? <Empty>No dashboard-managed commands were returned.</Empty>
        : !filteredCommands.length ? <Empty>No commands match this search and filter.</Empty>
        : filteredCommands.map(command => (
          <article className="grid grid-cols-[minmax(0,1fr)_auto_43px] items-center gap-5 border-b border-[var(--line-soft)] bg-[#090909] border-[#292929] px-[18px] py-[17px] transition-[border-color,background-color,transform] duration-[220ms] hover:-translate-y-px hover:border-[#505050] hover:bg-[var(--surface-2)] last:border-b-0 motion-reduce:transition-none max-[960px]:grid-cols-[minmax(0,1fr)_40px] max-[960px]:gap-2.5 max-[960px]:p-[15px] max-[480px]:px-3 max-[480px]:py-[14px] [@media(hover:none)]:hover:transform-none [@media(hover:none)]:hover:bg-transparent" key={command.fullname}>
            <CommandDetails command={command} guideUrl={guideUrl} onCopy={onCopy} onOpenAccess={onOpenAccess} disabled={accessLoading || accessSaving} />
            <div className="justify-self-end max-[960px]:col-start-1 max-[960px]:row-start-2 max-[960px]:justify-self-start"><StatusPill ok={command.enabled && !command.protected}>{command.protected ? "Protected / always on" : command.enabled ? "Enabled" : "Disabled"}</StatusPill></div>
            <Switch
              checked={Boolean(command.enabled)}
              label={"Toggle " + command.fullname}
              disabled={Boolean(command.protected) || !command.configurable || saving || operationBusy}
              onChange={() => onToggle(command)}
            />
          </article>
        ))}
    </div>
  );
}
