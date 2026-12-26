import type { ReactNode } from "react";

export function FormSection({ title, description, children, className }: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={["grid min-w-0 gap-[13px]", className].filter(Boolean).join(" ")}>
      <div className="grid [&>h3]:m-0 [&>h3]:text-[12px] [&>h3]:font-semibold [&>p]:mt-[5px] [&>p]:text-[10px] [&>p]:leading-[1.6] [&>p]:text-[var(--muted)]">
        <h3>{title}</h3>
        {description ? <p>{description}</p> : null}
      </div>
      {children}
    </section>
  );
}
