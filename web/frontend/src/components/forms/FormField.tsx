import { cloneElement, isValidElement, useId, type ReactNode } from "react";

export interface FormFieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}

type AccessibleControlProps = {
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
};

export function FormField({ label, htmlFor, hint, error, children }: FormFieldProps) {
  const descriptionId = useId();
  const description = error || hint;
  const control = isValidElement<AccessibleControlProps>(children)
    ? cloneElement(children, {
      "aria-describedby": [
        children.props["aria-describedby"],
        description ? descriptionId : undefined,
      ].filter(Boolean).join(" ") || undefined,
      "aria-invalid": error ? true : children.props["aria-invalid"],
    })
    : children;

  return (
    <div className="grid min-w-0 gap-2">
      <label className="form-control-label" htmlFor={htmlFor}>{label}</label>
      {control}
      {description ? (
        <small
          id={descriptionId}
          className={error ? "text-[10px] text-[#bcbcbc]" : "text-[10px] leading-[1.6] text-[#777]"}
          role={error ? "alert" : undefined}
        >
          {description}
        </small>
      ) : null}
    </div>
  );
}
