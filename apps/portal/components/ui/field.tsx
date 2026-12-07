import type { ReactElement } from "react";
import { cloneElement } from "react";
import { Label } from "./label";

/**
 * Label above a control, with its error below (design system: label in `label` type). The
 * control gets id, name, aria-invalid and aria-describedby from the field.
 */
export function Field({
  id: givenId,
  name,
  label,
  error,
  hint,
  className,
  children,
}: {
  /** Needed when the same field name appears more than once on a page. */
  id?: string;
  name: string;
  label: string;
  error?: string;
  hint?: string;
  className?: string;
  children: ReactElement<Record<string, unknown>>;
}) {
  const id = givenId ?? `field-${name}`;
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={className ? `flex flex-col gap-2 ${className}` : "flex flex-col gap-2"}>
      <Label htmlFor={id}>{label}</Label>
      {cloneElement(children, {
        id,
        name,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy || undefined,
      })}
      {hint ? (
        <p id={`${id}-hint`} className="text-caption text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
