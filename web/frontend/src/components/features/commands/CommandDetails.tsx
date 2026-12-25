import { Icon } from "../../icons";
import type { Command } from "../../../types/dashboard";
import { cn } from "../../../lib/utils";

export function CommandDetails({ command, guideUrl, onCopy, onOpenAccess, disabled }: {
  command: Command;
  guideUrl: (command: Command) => string;
  onCopy: (command: Command) => void;
  onOpenAccess: (command: Command) => void;
  disabled: boolean;
}) {
  const href = guideUrl(command);
  return (
    <div className="min-w-0">
      <a className="inline-flex max-w-full items-center gap-[7px] font-mono text-[12px] font-semibold text-[#e9e9e9] [overflow-wrap:anywhere] no-underline transition-colors duration-150 hover:text-[var(--accent)] focus-visible:rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-4" href={href} target="_blank" rel="noreferrer" aria-label={"Open usage guide for /" + (command.fullname || command.name)} title="Open the relevant command guide">
        <span className="mr-[5px] text-[var(--accent)]">/</span>{command.fullname || command.name}<span className="font-mono text-[10px] text-[var(--accent)] opacity-80"><Icon name="arrow-up-right" size={12} /></span>
      </a>
      <p className="mt-[7px] break-words text-[12px] leading-[1.65] text-[#8b8b8b]">{command.description || "No description provided."}</p>
      <div className="mt-[9px] flex flex-wrap gap-[6px] max-[960px]:gap-[5px]">
        <span className="rounded-[5px] border border-[#2e2e2e] bg-[#191919] px-[6px] py-[3px] font-mono text-[9px] text-[#929292]">{command.section || "Other"}</span>
        <span className="rounded-[5px] border border-[#2e2e2e] bg-[#191919] px-[6px] py-[3px] font-mono text-[9px] text-[#929292]">{command.type || "slash"}</span>
        <span className="rounded-[5px] border border-[#2e2e2e] bg-[#191919] px-[6px] py-[3px] font-mono text-[9px] text-[#929292]">{command.scope || "guild"}</span>
        {command.protected ? <span className="rounded-[5px] border border-[#5b5b5b] bg-[#1e1e1e] px-[6px] py-[3px] font-mono text-[9px] text-[var(--accent)]">Protected</span> : null}
        {command.required_permissions ? <span className="rounded-[5px] border border-[#2e2e2e] bg-[#191919] px-[6px] py-[3px] font-mono text-[9px] text-[#929292]">Discord permission gate</span> : null}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 max-[760px]:mt-2.5 max-[760px]:gap-[7px] max-[480px]:gap-[6px]">
        <button className={cn("inline-flex min-h-11 items-center justify-center gap-[7px] rounded-[7px] border border-[#363636] bg-[#0e0e0e] px-[9px] py-[6px] font-mono text-[11px] tracking-[.025em] text-[#d4d4d4] cursor-pointer transition-[background-color,border-color,color] duration-150 hover:border-[#777] hover:bg-[#1a1a1a] hover:text-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-[3px] max-[760px]:px-2 max-[760px]:py-[7px] max-[480px]:px-[7px]")} type="button" onClick={() => onCopy(command)} title={"Copy /" + (command.fullname || command.name)} aria-label={"Copy invocation for /" + (command.fullname || command.name)}><Icon name="copy" size={13} /><span>Copy command</span></button>
        <a className={cn("inline-flex min-h-11 items-center justify-center gap-[7px] rounded-[7px] border border-[#363636] bg-[#0e0e0e] px-[9px] py-[6px] font-mono text-[11px] tracking-[.025em] text-[#d4d4d4] cursor-pointer transition-[background-color,border-color,color] duration-150 hover:border-[#777] hover:bg-[#1a1a1a] hover:text-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-[3px] max-[760px]:px-2 max-[760px]:py-[7px] max-[480px]:px-[7px]", "bg-transparent text-[#a8a8a8] no-underline hover:bg-[#1a1a1a]")} href={href} target="_blank" rel="noreferrer">Usage guide <Icon name="arrow-up-right" size={12} /></a>
        <button className="inline-flex min-h-11 items-center gap-[6px] rounded-[7px] border border-[#333] bg-[var(--surface-2)] px-2 py-[5px] text-[10px] text-[#aaa] cursor-pointer hover:border-[#5d5d5d] hover:bg-[#1b1b1b] hover:text-[#f3f3f3] disabled:cursor-not-allowed disabled:opacity-50" type="button" onClick={() => onOpenAccess(command)} disabled={disabled || Boolean(command.protected)} aria-label={"Configure access for /" + command.fullname}><Icon name="shield-check" size={14} /> Access rules</button>
      </div>
    </div>
  );
}
