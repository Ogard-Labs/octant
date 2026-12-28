import type { MobileInboxRow } from "@octant/client-runtime";
import {
  ASK_PRESENTATION,
  REVIEW_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
  type StatusGlyph,
  type StatusTone,
} from "@octant/theme/status-presentation";
import type { ThemeColors } from "../../design-system";
import { forgeStatusInk, statusInk } from "../ui/statusPresentation";
import type { ThreadRowKind } from "./threadRowState";

/**
 * Each row state's tone and glyph, from the shared status table so a thread
 * reads the same on the phone as in the desktop's sidebar. The phone says the
 * state in its own words. A quiet or settled thread shows only its age.
 */
export const THREAD_ROW_PRESENTATION: Readonly<
  Record<ThreadRowKind, { readonly tone: StatusTone; readonly glyph?: StatusGlyph }>
> = {
  input: ASK_PRESENTATION["user-input"],
  // Every other ask, and a thread that needs the person without saying why.
  asking: ASK_PRESENTATION.approval,
  "changes-requested": REVIEW_PRESENTATION["changes-requested"],
  failed: THREAD_STATUS_PRESENTATION.failed,
  limited: THREAD_STATUS_PRESENTATION.limited,
  waiting: THREAD_STATUS_PRESENTATION.waiting,
  woke: THREAD_STATUS_PRESENTATION.woke,
  finished: THREAD_STATUS_PRESENTATION.unread,
  "in-review": REVIEW_PRESENTATION.pending,
  approved: REVIEW_PRESENTATION.approved,
  working: THREAD_STATUS_PRESENTATION.working,
  // A message waiting for its computer waits on that computer, not the person.
  sending: THREAD_STATUS_PRESENTATION.waiting,
  idle: { tone: "neutral" },
  settled: { tone: "neutral" },
};

/** The ink a row's state is drawn in. */
export function threadRowInk(kind: ThreadRowKind, colors: ThemeColors): string {
  const tone = THREAD_ROW_PRESENTATION[kind].tone;
  return kind === "approved" || kind === "in-review" || kind === "changes-requested"
    ? forgeStatusInk(tone, colors)
    : statusInk(tone, colors);
}

/**
 * Only a settled row steps back. A working row once faded too, and on Home the
 * one thread that was running read as disabled.
 */
export function rowStepsBack(kind: ThreadRowKind): boolean {
  return kind === "settled";
}

/**
 * Whether a list's rows name their computers: only where its threads run on
 * more than one, as the desktop names only another computer.
 */
export function runsOnSeveralComputers(
  rows: Iterable<{ readonly hostId: MobileInboxRow["hostId"] }>,
): boolean {
  let first: string | undefined;
  for (const { hostId } of rows) {
    first ??= String(hostId);
    if (String(hostId) !== first) return true;
  }
  return false;
}

/**
 * Whether rows carry their provider's mark: only when the person's computers
 * offer more than one provider, since a mark every row shares tells nothing
 * apart. Two accounts of one provider draw the same mark.
 */
export function rowNamesProvider(driverKinds: Iterable<string>): boolean {
  return new Set(driverKinds).size > 1;
}
