import { MultiSelect, Select } from "@/components/ui";
import type { CommandAccessPolicy, CommandAccessResponse } from "@/types/dashboard";

export function ChannelAccessRules({ options, policy, onChange }: {
  options: CommandAccessResponse["channels"];
  policy: CommandAccessPolicy;
  onChange: (next: (current: CommandAccessPolicy | null) => CommandAccessPolicy | null) => void;
}) {
  return (
    <div className="access-field">
      <Select
        id="access-channel-mode"
        wrapperClassName="flex min-w-0 flex-col gap-[9px] [&>span]:font-mono [&>span]:text-[9px] [&>span]:tracking-[.1em] [&>span]:text-[#999]"
        label="WHERE CAN IT RUN"
        value={policy.channel_mode}
        onChange={event => onChange(current => current ? { ...current, channel_mode: event.target.value as CommandAccessPolicy["channel_mode"] } : current)}
        className="min-h-[var(--target-min)] w-full max-w-none rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] px-[10px] py-[7px] text-[12px] text-[#eee]"
        options={[
          { value: "all", label: "All supported channels" },
          { value: "include", label: "Only selected channels" },
          { value: "exclude", label: "All except selected channels" },
        ]}
      />
      <MultiSelect
        className="h-44 w-full max-w-none overflow-auto rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] p-[5px] text-[12px] text-[#eee] [&>option]:rounded [&>option]:p-[6px] [&>option:checked]:bg-[#393939] [&>option:checked]:text-white"
        aria-label="Select channels"
        aria-describedby="access-channel-help"
        size={7}
        value={policy.channel_ids}
        onChange={event => onChange(current => current ? { ...current, channel_ids: Array.from(event.currentTarget.selectedOptions, option => option.value) } : current)}
        options={options.map(channel => ({ value: channel.id, label: "#" + channel.name }))}
      />
      <small id="access-channel-help" className="text-[10px] leading-[1.6] text-[#777]">Only server text-capable channels are listed. An empty include list denies all channels.</small>
    </div>
  );
}
