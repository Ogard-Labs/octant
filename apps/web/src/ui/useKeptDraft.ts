import { useState } from "react";

// What a person typed in a dialog they closed without answering, for as long
// as the window is open. Escape and a press outside close a dialog, and the
// text went with it without a word.
const kept = new Map<string, unknown>();

/**
 * One field of a dialog that outlives the dialog. The value comes back when
 * the dialog opens again under the same key; `drop` forgets it, for Cancel and
 * for an answer that went through.
 */
export function useKeptDraft<Value>(
  key: string,
  empty: Value,
): readonly [value: Value, set: (next: Value) => void, drop: () => void] {
  const [value, setValue] = useState<Value>(() => (kept.get(key) as Value | undefined) ?? empty);
  return [
    value,
    (next) => {
      kept.set(key, next);
      setValue(next);
    },
    () => void kept.delete(key),
  ];
}
