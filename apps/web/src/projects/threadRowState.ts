import {
  resolveSidebarThreadStatus,
  sidebarThreadStatuses,
  SIDEBAR_THREAD_STATUS_LABEL,
} from "@octant/domain/sidebar-thread-status-policy";
import { snoozeWakeLabel } from "@octant/domain/thread-completion-policy";
import type { ThreadUsageLimited } from "@octant/contracts";
import type { SidebarThreadStatus } from "@octant/contracts/sidebar-thread-status";
import {
  sidebarThreadStatusInput,
  type ChatThreadNavigationItem,
  type ThreadRowActivity,
} from "../shell/navigationModel";
import { ASK_PRESENTATION, THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import { STATUS_GLYPH_ICONS } from "../ui/StatusGlyph";
import type { IconComponent } from "../ui/icons";
import type { SidebarThreadRowState } from "./SidebarThreadRowContent";
import { threadRowAwaitsWord } from "./threadRowAsk";
import { checkRequestReference, threadRowShortAge } from "./threadRowShortAge";

/**
 * Each status as the renderer names it. The policy calls a thread that waits
 * on the person "Needs attention"; every list, filter and rule here says
 * "Needs you", the one name the row's mark and its tooltip use.
 */
export const THREAD_STATUS_NAME: Readonly<Record<SidebarThreadStatus, string>> = {
  ...SIDEBAR_THREAD_STATUS_LABEL,
  attention: "Needs you",
};

/**
 * The one word for a turn that ended and waits for the person: its row, the
 * row's tooltip and accessible name, its hover card, its Project page row, the
 * Status heading and the filter all say it (maintainer decision, 2026-12-20).
 */
export const THREAD_FINISHED_WORD = SIDEBAR_THREAD_STATUS_LABEL.unread;

/** Keep the usual marker for a timed snooze or an early wake for attention. */
export function snoozeEndedLabel(wait: ChatThreadNavigationItem["checkWait"]): string {
  const ended = SIDEBAR_THREAD_STATUS_LABEL.woke;
  if (wait === undefined || wait.outcome === "waiting") return ended;
  const request = checkRequestReference(wait.target);
  switch (wait.outcome) {
    case "passed":
      return `${ended} · Checks passed on ${request}`;
    case "failed":
      return `${ended} · Checks failed on ${request}`;
    case "head-changed":
      return `${ended} · ${request} now points to a different commit`;
    case "closed":
      return `${ended} · ${request} closed`;
    case "link-lost":
      return `${ended} · ${request} is no longer linked`;
  }
}

/**
 * How many threads are in one status, said as part of a sentence: "1 needs
 * you", "2 need you", "3 working". A coordinator's count of its workers once
 * said "1 needs attention" beside rows that say "Needs you".
 */
export function threadStatusCount(status: "attention" | "working", count: number): string {
  if (status === "working") return `${String(count)} working`;
  return `${String(count)} ${count === 1 ? "needs" : "need"} you`;
}

/**
 * A folded Project's roll-up read aloud, in the words its rows use. The count
 * is said only when it adds something: "(1 thread)" invites the reader to
 * wonder what the other threads are doing.
 */
export function describeProjectRollup(
  projectName: string,
  rollup: { readonly status: SidebarThreadStatus; readonly count: number },
): string {
  const name = THREAD_STATUS_NAME[rollup.status];
  return rollup.count > 1
    ? `${projectName}: ${name} (${String(rollup.count)} threads)`
    : `${projectName}: ${name}`;
}

/**
 * The mark a Project heading's roll-up wears for one status, the same glyph
 * the status has on a thread's own row. `unread` has none there: a heading
 * that marked every finished turn would mark most Projects.
 */
export function sidebarThreadStatusIcon(status: SidebarThreadStatus): IconComponent | undefined {
  if (status === "unread") return undefined;
  return STATUS_GLYPH_ICONS[THREAD_STATUS_PRESENTATION[status].glyph];
}

export interface ThreadRowStateReading {
  readonly state?: SidebarThreadRowState;
  /** Every state the thread is in, for the row's one accessible name. */
  readonly label?: string;
}

/** How long until a known reset, "2h"; nothing when the host named none or it is due. */
function limitedAge(resetsAt: string | undefined, now: number): string | undefined {
  const age =
    resetsAt === undefined ? undefined : snoozeWakeLabel(resetsAt, new Date(now).toISOString());
  return age === "now" ? undefined : age;
}

/** A short age, or nothing for one under a minute, which "now" would only repeat. */
function shortAgeSince(since: string | undefined, now: number): string | undefined {
  const age = since === undefined ? undefined : threadRowShortAge(since, now);
  return age === "now" ? undefined : age;
}

const AGE_UNITS: Readonly<Record<string, string>> = {
  m: "minute",
  h: "hour",
  d: "day",
  w: "week",
  y: "year",
};

/**
 * How long until a usage limit resets, in the words the row's accessible name
 * uses ("2 hours"). Nothing when the host named no reset or it has passed.
 */
export function limitResetsInWords(resetsAt: string | undefined, now: number): string | undefined {
  const age = limitedAge(resetsAt, now);
  return age === undefined ? undefined : spokenAge(age);
}

/** "5m" as "5 minutes", for a name read aloud; anything else is kept as it is. */
function spokenAge(age: string): string {
  const match = /^(\d+)([mhdwy])$/.exec(age);
  const count = match?.[1];
  const unit = match?.[2] === undefined ? undefined : AGE_UNITS[match[2]];
  if (count === undefined || unit === undefined) return age;
  return `${count} ${unit}${count === "1" ? "" : "s"}`;
}

/**
 * A snoozed row keeps its wake label even while a turn runs or time is
 * hidden. Otherwise the state supplies its own elapsed time. An unread or
 * failed thread keeps the row age because its state counts no time.
 */
export function threadRowTime(
  state: SidebarThreadRowState | undefined,
  age: { readonly label: string; readonly title?: string; readonly wakes?: true } | undefined,
  showsTime: boolean,
): { readonly label: string; readonly title?: string; readonly wakes?: true } | undefined {
  if (age?.wakes) return age;
  if (state === undefined || state.status === "unread" || state.status === "failed") return age;
  return state.age === undefined || !showsTime ? undefined : { label: state.age };
}

/** A row that hides its status says nothing of it. */
export const NO_THREAD_ROW_STATE: ThreadRowStateReading = {};

/**
 * What a row says of its thread's state: a word with its mark, which end the
 * row's second line, and a short age for the end of its first, with the state
 * in words for its tooltip and accessible name. The age is how long a turn has
 * run, how long the thread has waited on the person (the time it last moved),
 * or how long a usage limit still holds it, counting down to the reset. A
 * snooze that ended has none. A finished turn nobody has looked at reads
 * Finished and keeps the row's plain age, as does a thread with no state at all, which
 * has no word. One state is shown, the strongest, as in the status policy.
 */
export function threadRowState(props: {
  readonly activity: ThreadRowActivity;
  readonly unread: boolean;
  readonly woke: boolean;
  readonly checkWait?: ChatThreadNavigationItem["checkWait"];
  readonly followUp?: boolean;
  /** The host says the latest turn failed; the row says so until a later turn replaces it. */
  readonly failed?: boolean | undefined;
  readonly startedAt?: string | undefined;
  readonly limited?: ThreadUsageLimited | undefined;
  readonly shelf?: ChatThreadNavigationItem["shelf"] | undefined;
  /** The row's minute clock, which the elapsed and remaining times read. */
  readonly now?: number | undefined;
  /** When the thread began waiting between turns; absent when it is not. */
  readonly waitingSince?: string | undefined;
  /**
   * What the waiting thread asks of the person, when the host said: a
   * question reads "Input", so it is not mistaken for an approval.
   */
  readonly awaitingKind?: "approval" | "user-input" | undefined;
  /** When the thread last moved, which a Needs-you row counts from. */
  readonly updatedAt?: string | undefined;
}): ThreadRowStateReading {
  const now = props.now ?? Date.now();
  const facts = sidebarThreadStatusInput({ ...props, now });
  const status = resolveSidebarThreadStatus(facts);
  const unreadStop = props.unread && !facts.unread;
  // A limit can reset while the stop is still unread and no mark remains.
  if (unreadStop && status === undefined) return { label: "Unread" };
  if (status === undefined) return {};
  const rowStatusName = (state: SidebarThreadStatus) =>
    state === "woke" ? snoozeEndedLabel(props.checkWait) : SIDEBAR_THREAD_STATUS_LABEL[state];
  const statuses = sidebarThreadStatuses(facts).map(rowStatusName);
  const followUp = props.followUp === true ? ["Follow-up"] : [];
  const named = rowStatusName(status);
  // The group says Needs you. Its rows name what the person can answer.
  const word =
    status === "attention"
      ? threadRowAwaitsWord(props.awaitingKind)
      : status === "unread"
        ? THREAD_FINISHED_WORD
        : THREAD_STATUS_PRESENTATION[status].label;
  const age =
    status === "working"
      ? shortAgeSince(props.startedAt, now)
      : status === "waiting"
        ? shortAgeSince(props.waitingSince, now)
        : status === "attention"
          ? shortAgeSince(props.updatedAt, now)
          : status === "limited"
            ? limitedAge(props.limited?.resetsAt, now)
            : undefined;
  // One name for a thread that waits on the person: "Needs you", with what it
  // asks. The row draws only the kind's glyph, so the title keeps the room a
  // word took; these words are its tooltip and accessible name. The policy's
  // own label ("Needs attention") is renamed here, where the row says it.
  const needsYou = `Needs you: ${props.awaitingKind === "user-input" ? "question" : "permission"}`;
  const text =
    status === "attention"
      ? needsYou
      : (status === "working" || status === "waiting" || status === "limited") && age !== undefined
        ? `${word} ${age}`
        : word;
  // The row draws the age at the end of its title line, so its accessible name
  // says it in words after the status it belongs to: "Working, 5 minutes". It
  // also names the word the row shows, which "Needs attention" alone does not.
  const spoken = age === undefined ? undefined : spokenAge(age);
  const label = [
    ...statuses.map((each) => {
      if (each !== named) return each;
      const said = status === "attention" ? needsYou : each;
      if (spoken === undefined) return said;
      return status === "limited" ? `${said}, resets in ${spoken}` : `${said}, ${spoken}`;
    }),
    ...(unreadStop ? ["Unread"] : []),
    ...followUp,
  ].join(", ");
  return {
    state: {
      status,
      text: status === "woke" ? named : text,
      word,
      ...(age === undefined ? {} : { age }),
      tone: THREAD_STATUS_PRESENTATION[status].tone,
      glyph:
        status === "attention"
          ? ASK_PRESENTATION[props.awaitingKind ?? "approval"].glyph
          : THREAD_STATUS_PRESENTATION[status].glyph,
    },
    label,
  };
}
