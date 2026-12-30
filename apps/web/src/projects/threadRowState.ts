import {
  resolveSidebarThreadStatus,
  sidebarThreadStatuses,
  SIDEBAR_THREAD_STATUS_LABEL,
} from "@octant/domain/sidebar-thread-status-policy";
import { snoozeWakeLabel } from "@octant/domain/thread-completion-policy";
import type { ThreadUsageLimited } from "@octant/contracts";
import {
  sidebarThreadStatusInput,
  type ThreadNavigationItem,
  type ThreadRowActivity,
} from "../shell/navigationModel";
import { ASK_PRESENTATION, THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import type { SidebarThreadRowState } from "./SidebarThreadRowContent";
import { checkRequestReference, threadRowShortAge } from "./threadRowShortAge";

/** Keep the usual marker for a timed snooze or an early wake for attention. */
export function snoozeEndedLabel(wait: ThreadNavigationItem["checkWait"]): string {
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
 * you", "2 need you", "3 working".
 */
export function threadStatusCount(status: "attention" | "working", count: number): string {
  if (status === "working") return `${String(count)} working`;
  return `${String(count)} ${count === 1 ? "needs" : "need"} you`;
}

/** What a Project's thread list holds: "10 threads · 3 need you · 6 finished". */
export function threadListCount(count: {
  readonly threads: number;
  readonly needsYou: number;
  readonly waiting: number;
  readonly finished: number;
}): string | undefined {
  if (count.threads === 0) return undefined;
  return [
    `${String(count.threads)} ${count.threads === 1 ? "thread" : "threads"}`,
    ...(count.needsYou > 0 ? [threadStatusCount("attention", count.needsYou)] : []),
    ...(count.waiting > 0 ? [`${String(count.waiting)} waiting`] : []),
    ...(count.finished > 0 ? [`${String(count.finished)} finished`] : []),
  ].join(" · ");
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
  readonly checkWait?: ThreadNavigationItem["checkWait"];
  readonly followUp?: boolean;
  /** The host says the latest turn failed; the row says so until a later turn replaces it. */
  readonly failed?: boolean | undefined;
  readonly startedAt?: string | undefined;
  readonly limited?: ThreadUsageLimited | undefined;
  readonly shelf?: ThreadNavigationItem["shelf"] | undefined;
  /** The row's minute clock, which the elapsed and remaining times read. */
  readonly now?: number | undefined;
  /** When the thread began waiting between turns; absent when it is not. */
  readonly waitingSince?: string | undefined;
  /**
   * What the waiting thread asks of the person, when the host said: a
   * question wears the question mark, so it is not mistaken for an approval.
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
  const statuses = sidebarThreadStatuses(facts);
  const followUp = props.followUp === true ? ["Follow-up"] : [];
  // Whatever a thread asks, its state is Needs you. The glyph and the tooltip
  // say which kind of request it is.
  const ask = ASK_PRESENTATION[props.awaitingKind ?? "approval"];
  const { label: word, tone } = THREAD_STATUS_PRESENTATION[status];
  const glyph = status === "attention" ? ask.glyph : THREAD_STATUS_PRESENTATION[status].glyph;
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
  // The row shows the state's word with the kind's glyph; its tooltip and
  // accessible name add the kind after the word.
  const needsYou = `${SIDEBAR_THREAD_STATUS_LABEL.attention}: ${ask.label.toLowerCase()}`;
  const text =
    status === "attention"
      ? needsYou
      : status === "woke"
        ? snoozeEndedLabel(props.checkWait)
        : (status === "working" || status === "waiting" || status === "limited") &&
            age !== undefined
          ? `${word} ${age}`
          : word;
  // The row draws the age at the end of its title line, so its accessible name
  // says it in words after the status it belongs to: "Working, 5 minutes".
  const spoken = age === undefined ? undefined : spokenAge(age);
  const label = [
    ...statuses.map((each) => {
      // A prior reply can still be unread while the current turn needs attention.
      if (each === "unread" && status !== "unread") return "Unread";
      const name =
        each === "woke" ? snoozeEndedLabel(props.checkWait) : SIDEBAR_THREAD_STATUS_LABEL[each];
      if (each !== status) return name;
      const said = status === "attention" ? needsYou : name;
      if (spoken === undefined) return said;
      return status === "limited" ? `${said}, resets in ${spoken}` : `${said}, ${spoken}`;
    }),
    ...(unreadStop ? ["Unread"] : []),
    ...followUp,
  ].join(", ");
  return {
    state: {
      status,
      text,
      word,
      ...(age === undefined ? {} : { age }),
      tone,
      glyph,
    },
    label,
  };
}
