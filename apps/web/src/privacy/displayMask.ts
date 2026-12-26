import { type ChangeEvent, createContext, useContext, useMemo, useState } from "react";
import {
  displayLabelText,
  displayMaskSpans,
  displayText,
  type DisplayMaskOptions,
  type DisplayMaskSpan,
} from "@octant/domain/display-masking-policy";

// Independent rendering scopes only. No app root enables them. Identities
// must already be local. Neither scope accepts broker values or their forms.
type DisplayScope = Pick<DisplayMaskOptions, "enabled" | "identities">;
export const FileDisplayMaskContext = createContext<DisplayScope | undefined>(undefined);
export const SettingsDisplayMaskContext = createContext<DisplayScope | undefined>(undefined);

export function useSettingsDisplay() {
  const options = useContext(SettingsDisplayMaskContext);
  return useMemo(() => {
    const enabled = options?.enabled === true;
    const text = (value: string, sensitiveField?: DisplayMaskOptions["sensitiveField"]) =>
      displayText(value, enabled && sensitiveField ? { ...options, sensitiveField } : options);
    // Project the field without changing the draft or letting a masked edit
    // flow back through the form's normal change handlers.
    const field = (
      value: string,
      onChange: (value: string) => void,
      sensitiveField?: DisplayMaskOptions["sensitiveField"],
    ) => ({
      readOnly: enabled,
      value: text(value, sensitiveField),
      onChange: enabled
        ? undefined
        : (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            onChange(event.currentTarget.value),
    });
    const label = (value: string) => displayLabelText(value, options);
    return { enabled, text, label, field };
  }, [options]);
}

// Keep the same non-identifying label through reordered lists, refreshes and
// confirmation dialogs. Never recycle a number while the view is mounted.
export function useDisplayNumbers(
  ids: ReadonlyArray<string>,
): ReadonlyMap<string, number> | undefined {
  const enabled = useContext(SettingsDisplayMaskContext)?.enabled === true;
  const [numbers, setNumbers] = useState<ReadonlyMap<string, number>>(() => new Map());
  if (enabled && ids.some((id) => !numbers.has(id))) {
    const next = new Map(numbers);
    for (const id of ids) if (!next.has(id)) next.set(id, next.size + 1);
    setNumbers(next);
    return next;
  }
  return enabled ? numbers : undefined;
}

export function useNumberedNames(ids: ReadonlyArray<string>, label: (number: string) => string) {
  const numbers = useDisplayNumbers(ids);
  return (id: string, name: string) => (numbers ? label(String(numbers.get(id) ?? "••••")) : name);
}

export function useHostNames(ids: ReadonlyArray<string>, noun: "Computer" | "Machine" | "Server") {
  return useNumberedNames(ids, (number) => `${noun} ${number}`);
}

export function useFileDisplay() {
  const options = useContext(FileDisplayMaskContext);
  return useMemo(
    () => ({
      enabled: options?.enabled === true,
      // File labels and accessible names can collapse whitespace when rendered.
      text: (value: string) => displayLabelText(value, options),
      host: (value: string) =>
        displayText(value, options?.enabled ? { ...options, sensitiveField: "host" } : options),
      spans: (value: string) => displayMaskSpans(value, options),
      lines: (value: string) => maskLines(value, displayMaskSpans(value, options)),
    }),
    [options],
  );
}

// A key block (or the policy's work limit) can cover several rows. Keep every
// line break so the read-only view still maps to the same source lines.
export function maskLines(text: string, spans: ReadonlyArray<DisplayMaskSpan>): string {
  if (spans.length === 0) return text;
  let result = "";
  let cursor = 0;
  for (const [start, end] of spans) {
    result += text.slice(cursor, start) + text.slice(start, end).replace(/[^\r\n]+/gu, "••••");
    cursor = end;
  }
  return result + text.slice(cursor);
}
