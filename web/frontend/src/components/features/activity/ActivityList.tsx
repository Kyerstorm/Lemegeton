import { memo } from "react";
import { Icon } from "@/components/icons";
import { Empty, Skeleton } from "@/components/ui";
import { timeAgo } from "@/lib/format";

type AuditEntry = { action?: string; details?: string; actor_name?: string; actor_id?: string; ts?: string };

export const ActivityList = memo(function ActivityList(props: { entries: AuditEntry[]; loading?: boolean }) {
  if (props.loading && !props.entries.length) {
    return (
      <div className="flex flex-col" role="status" aria-label="Loading audit activity">
        {Array.from({ length: 4 }, (_, index) => (
          <div className="grid grid-cols-[15px_minmax(0,1fr)_auto] items-center gap-[9px] border-b border-[var(--line-soft)] py-[13px] transition-[border-color,background-color,transform] duration-[220ms] first:pt-0 last:border-b-0 last:pb-0 motion-reduce:transition-none" key={index}>
            <Skeleton width={29} height={29} radius={9} />
            <div className="flex min-w-0 flex-col gap-2"><Skeleton width="46%" height={9} /><Skeleton width="76%" height={8} /></div>
            <Skeleton width={48} height={8} />
          </div>
        ))}
      </div>
    );
  }

  if (!props.entries.length) return <Empty>No audit events have been recorded for this server yet.</Empty>;

  return (
    <div className="flex flex-col">
      {props.entries.map((entry, index) => (
        <div className="grid grid-cols-[15px_minmax(0,1fr)_auto] items-start gap-[9px] border-b border-[var(--line-soft)] py-[13px] transition-[border-color,background-color,transform] duration-[220ms] first:pt-0 last:border-b-0 last:pb-0 motion-reduce:transition-none" key={(entry.ts || "event") + index}>
          <span className="grid h-[22px] w-[15px] place-items-center text-[var(--accent)] text-[22px] leading-none"><Icon name="activity" size={14} /></span>
          <div className="flex min-w-0 flex-col gap-1">
            <strong className="break-words text-[11px] font-semibold capitalize [overflow-wrap:anywhere]">{String(entry.action || "Administrative action").replaceAll("_", " ")}</strong>
            <small className="text-[11px] leading-[1.6] text-[#858585] [overflow-wrap:anywhere]">{entry.details || "No additional details"} · by {entry.actor_name || entry.actor_id || "Unknown account"}</small>
          </div>
          <time className="pt-[3px] font-mono text-[11px] text-[#787878] whitespace-nowrap" title={entry.ts || ""}>{timeAgo(entry.ts)}</time>
        </div>
      ))}
    </div>
  );
});
