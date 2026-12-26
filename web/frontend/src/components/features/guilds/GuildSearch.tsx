import type { KeyboardEventHandler } from "react";
import { Input } from "@/components/ui";

interface GuildSearchProps {
  value: string;
  expanded: boolean;
  activeOptionId?: string;
  onChange: (value: string) => void;
  onKeyDown: KeyboardEventHandler<HTMLInputElement>;
}

export function GuildSearch({
  value,
  expanded,
  activeOptionId,
  onChange,
  onKeyDown,
}: GuildSearchProps) {
  return (
    <Input
      id="guild-search"
      type="search"
      role="combobox"
      aria-autocomplete="list"
      aria-haspopup="listbox"
      aria-expanded={expanded}
      aria-controls="server-picker-results"
      aria-describedby="server-picker-result-count"
      aria-activedescendant={activeOptionId}
      onKeyDown={onKeyDown}
      label="FIND A SERVER"
      placeholder="Search manageable servers"
      autoComplete="off"
      maxLength={100}
      value={value}
      onChange={event => onChange(event.currentTarget.value)}
    />
  );
}
