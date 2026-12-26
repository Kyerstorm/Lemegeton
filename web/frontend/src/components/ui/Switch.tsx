import type { ButtonHTMLAttributes } from "react";

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}

export function Switch({ checked, onChange, label, className, disabled, ...props }: SwitchProps) {
  return (
    <button
      {...props}
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      className={["group relative h-7 w-11 shrink-0 cursor-pointer rounded-full border border-[#464646] bg-[#292929] p-0 transition-[background-color,border-color] duration-[120ms] aria-checked:border-[var(--accent)] aria-checked:bg-[#fafafa] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-3", className].filter(Boolean).join(" ")}
      onClick={() => onChange(!checked)}
    >
      <span className="absolute left-[5px] top-[5px] h-4 w-4 rounded-full bg-[#8a8a8a] transition-[transform,background-color] duration-[120ms] group-aria-checked:translate-x-4 group-aria-checked:bg-[var(--bg)]" />
    </button>
  );
}
