import type { MobileInboxRow } from "@octant/client-runtime";
import type { MobileIconName } from "../ui/symbols";

export interface GoToAction {
  readonly id: string;
  readonly label: string;
  readonly icon: MobileIconName;
  readonly onPress: () => void;
}

export type GoToHit =
  | { readonly kind: "action"; readonly action: GoToAction }
  | { readonly kind: "thread"; readonly row: MobileInboxRow };

const MOST_THREADS = 8;

function matches(text: string, words: ReadonlyArray<string>): boolean {
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
}

/** Which actions and threads answer the words typed, actions first. */
export function goToHits(input: {
  readonly query: string;
  readonly actions: ReadonlyArray<GoToAction>;
  readonly rows: ReadonlyArray<MobileInboxRow>;
}): ReadonlyArray<GoToHit> {
  const words = input.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const actions = input.actions
    .filter((action) => matches(action.label, words))
    .map((action): GoToHit => ({ kind: "action", action }));
  const threads = input.rows
    .filter((row) => matches(row.title, words))
    .slice(0, MOST_THREADS)
    .map((row): GoToHit => ({ kind: "thread", row }));
  return [...actions, ...threads];
}
