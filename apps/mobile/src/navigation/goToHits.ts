import type { MobileInboxRow } from "@octant/client-runtime";
import type { MobileProjectRecord } from "../inbox/MobileThreadsContext";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import type { MobileIconName } from "../ui/symbols";

export interface GoToAction {
  readonly id: string;
  readonly label: string;
  readonly icon: MobileIconName;
  readonly onPress: () => void;
}

export type GoToHit =
  | { readonly kind: "action"; readonly action: GoToAction }
  | { readonly kind: "project"; readonly project: MobileProjectRecord }
  | { readonly kind: "thread"; readonly row: MobileInboxRow };

const MOST_PER_GROUP = 8;

function matches(text: string, words: ReadonlyArray<string>): boolean {
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
}

/** Search only the labels the person can see, never raw paths behind them. */
export function goToHits(input: {
  readonly query: string;
  readonly actions: ReadonlyArray<GoToAction>;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly projects: ReadonlyArray<MobileProjectRecord>;
  readonly hostLabel: (hostId: string) => string;
}): ReadonlyArray<GoToHit> {
  const words = input.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = input.actions
    .filter((action) => matches(action.label, words))
    .map((action): GoToHit => ({ kind: "action", action }));
  const matchesLabel = (name: string, hostId: string) =>
    words.length === 0 ||
    matches(
      `${formatScreenshotSafeLabel(name)} ${formatScreenshotSafeLabel(input.hostLabel(hostId))}`,
      words,
    );
  let projects = 0;
  for (const project of input.projects) {
    if (!matchesLabel(project.name, project.hostId)) continue;
    hits.push({ kind: "project", project });
    if (++projects === MOST_PER_GROUP) break;
  }
  let threads = 0;
  for (const row of input.rows) {
    if (!matchesLabel(row.title, row.hostId)) continue;
    hits.push({ kind: "thread", row });
    if (++threads === MOST_PER_GROUP) break;
  }
  return hits;
}
