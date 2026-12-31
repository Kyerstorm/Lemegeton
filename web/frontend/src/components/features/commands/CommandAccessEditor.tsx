import type { Dispatch, SetStateAction } from "react";
import { useDialogFocus } from "@/hooks/ui";
import { Icon } from "@/components/icons";
import { Skeleton } from "@/components/feedback/LoadingState";
import { SaveChangesBar } from "@/components/forms/SaveChangesBar";
import { SectionError } from "@/components/feedback/SectionError";
import type { CommandAccessPolicy, CommandAccessResponse } from "@/types/dashboard";
import { RoleAccessRules } from "@/components/features/commands/RoleAccessRules";
import { ChannelAccessRules } from "@/components/features/commands/ChannelAccessRules";
import { AccessPreview } from "@/components/features/commands/AccessPreview";

export function CommandAccessEditor({ target, loading, error, errorStatus, options, draft, dirty, saving, onRetry, setDraft, onClose, onReset, onSave }: {
  target: string;
  loading: boolean;
  error: string;
  errorStatus: number | null;
  options: CommandAccessResponse | null;
  draft: CommandAccessPolicy | null;
  dirty: boolean;
  saving: boolean;
  onRetry: () => void;
  setDraft: Dispatch<SetStateAction<CommandAccessPolicy | null>>;
  onClose: () => void;
  onReset: () => void;
  onSave: () => void;
}) {
  const dialogRef = useDialogFocus(Boolean(target), ".access-close", onClose);

  if (!target) return null;
  return (
    <div className="fixed inset-0 z-[95] grid place-items-center bg-[#000c] p-5 backdrop-blur-[9px]">
      <section ref={dialogRef} className="max-h-[min(760px,calc(100vh-40px))] w-full max-w-[760px] overflow-auto rounded-[15px] border border-[#393939] bg-[#101010] p-[23px] shadow-[0_24px_90px_#000d] max-[760px]:max-h-[calc(100dvh-24px)] max-[760px]:p-5" role="dialog" aria-modal="true" aria-labelledby="command-access-title" tabIndex={-1}>
        <div className="mb-[22px] flex items-start justify-between gap-4">
          <div className="min-w-0 [&>.eyebrow]:mb-[7px] [&>h2]:m-0 [&>h2]:text-[21px] [&>h2]:tracking-[-.04em] [&>h2>span]:font-normal [&>h2>span]:text-[#aaa] [&>p:not(.eyebrow)]:mt-2 [&>p:not(.eyebrow)]:text-[11px] [&>p:not(.eyebrow)]:leading-[1.7] [&>p:not(.eyebrow)]:text-[#919191]"><p className="eyebrow">COMMAND POLICY</p><h2 id="command-access-title">Access for <span>/{target}</span></h2><p>Rules are checked by the bot on every command and component interaction.</p></div>
          <button type="button" className="grid h-11 w-11 flex-none place-items-center rounded-[var(--radius-control)] border border-[#333] bg-[var(--surface-2)] text-[#aaa] hover:border-[#555] hover:text-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-3" onClick={onClose} aria-label="Close access editor"><Icon name="close" size={16} /></button>
        </div>
        {loading ? (
          <div className="grid grid-cols-2 gap-[15px] max-[760px]:grid-cols-1" role="status" aria-label="Loading this server’s role and channel rules">
            {Array.from({ length: 2 }, (_, index) => <div className="flex min-w-0 flex-col gap-[9px]" key={index}><Skeleton width="46%" height={8} /><Skeleton width="100%" height={38} radius={8} /><Skeleton width="100%" height={176} radius={8} /><Skeleton width={index === 0 ? "87%" : "74%"} height={8} /></div>)}
          </div>
        ) : options && draft ? (
          <>
            <div className="grid grid-cols-2 gap-[15px] max-[760px]:grid-cols-1">
              <RoleAccessRules options={options.roles} policy={draft} onChange={setDraft} />
              <ChannelAccessRules options={options.channels} policy={draft} onChange={setDraft} />
            </div>
            <AccessPreview policy={draft} options={options} />
            <SaveChangesBar
              variant="inline"
              label={dirty ? "Unsaved policy changes" : "Policy is up to date"}
              ariaLabel="Command access policy changes"
              resetDisabled={!dirty}
              saveDisabled={!dirty}
              saving={saving}
              savingLabel="Saving…"
              onReset={onReset}
              onSave={onSave}
            />
          </>
        ) : (
          <div className="rounded-[9px] border border-[#392b2b] p-[15px] text-[12px] text-[#bbb] [&>p]:mb-3 [&>p]:mt-0"><SectionError message={error || "Role and channel settings could not be loaded."} status={errorStatus} onRetry={onRetry} /></div>
        )}
      </section>
    </div>
  );
}
