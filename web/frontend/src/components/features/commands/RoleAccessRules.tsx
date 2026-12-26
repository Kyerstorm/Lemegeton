import { MultiSelect, Select } from "@/components/ui";
import type { CommandAccessPolicy, CommandAccessResponse } from "@/types/dashboard";

export function RoleAccessRules({ options, policy, onChange }: {
  options: CommandAccessResponse["roles"];
  policy: CommandAccessPolicy;
  onChange: (next: (current: CommandAccessPolicy | null) => CommandAccessPolicy | null) => void;
}) {
  return (
    <div className="access-field">
      <Select
        id="access-role-mode"
        wrapperClassName="flex min-w-0 flex-col gap-[9px] [&>span]:font-mono [&>span]:text-[9px] [&>span]:tracking-[.1em] [&>span]:text-[#999]"
        label="WHO CAN USE IT"
        value={policy.role_mode}
        onChange={event => onChange(current => current ? { ...current, role_mode: event.target.value as CommandAccessPolicy["role_mode"] } : current)}
        className="min-h-[var(--target-min)] w-full max-w-none rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] px-[10px] py-[7px] text-[12px] text-[#eee]"
        options={[
          { value: "everyone", label: "Everyone" },
          { value: "include", label: "Only selected roles" },
          { value: "exclude", label: "Everyone except selected roles" },
        ]}
      />
      <MultiSelect
        className="h-44 w-full max-w-none overflow-auto rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] p-[5px] text-[12px] text-[#eee] [&>option]:rounded [&>option]:p-[6px] [&>option:checked]:bg-[#393939] [&>option:checked]:text-white"
        aria-label="Select roles"
        aria-describedby="access-role-help"
        size={7}
        value={policy.role_ids}
        onChange={event => onChange(current => current ? { ...current, role_ids: Array.from(event.currentTarget.selectedOptions, option => option.value) } : current)}
        options={options.map(role => ({ value: role.id, label: role.name }))}
      />
      <small id="access-role-help" className="text-[10px] leading-[1.6] text-[#777]">With “Only selected roles”, an empty selection blocks everyone. Excluded roles are denied.</small>
    </div>
  );
}
