import { translateText } from "../../i18n/runtime";
import type { ReactNode } from "react";

export function FormField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{translateText(label)}</span>
      {children}
    </label>
  );
}
