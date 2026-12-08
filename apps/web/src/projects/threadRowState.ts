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
import {
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CirclePause,
  Clock,
  ClockFading,
  LoaderCircle,
  Shield,
} from "../ui/icons";
import type { IconComponent } from "../ui/icons";
import type { SidebarThreadRowState } from "./SidebarThreadRowContent";
import { threadRowAwaitsWord } from "./threadRowAsk";
import { threadRowShortAge } from "./threadRowShortAge";

/**
 * The mark a Project heading's roll-up wears for one status. `unread` and
 * `idle` have none there; a thread's own row draws its marks from
 * `threadRowState`, which gives Ready a check mark and a wait on the person a
 * shield or a question mark.
 */
export function sidebarThreadStatusIcon(status: SidebarThreadStatus): IconComponent | undefined {
  switch (status) {
    case "working":
      return LoaderCircle;
    // A thread that waits on the person is paused, not failing: the alert
    // mark is kept for a usage limit, which the person cannot answer.
    case "attention":
      return CirclePause;
    case "limited":
      return CircleAlert;
    case "waiting":
      return ClockFading;
    case "woke":
      return Clock;
    default:
      return undefined;
  }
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
 * The time that ends a row's title line: what the state counts (how long it
 * has run, waited or has left), or the row's plain age when it has no state or
 * is only ready to read. A snooze that ended has none. Hiding the time hides
 * the state's too; a row with no state (or one only ready to read) keeps its
 * plain age, which is then only a snooze's wake time.
 */
export function threadRowTime(
  state: SidebarThreadRowState | undefined,
  age: { readonly label: string; readonly title?: string; readonly wakes?: true } | undefined,
  showsTime: boolean,
): { readonly label: string; readonly title?: string; readonly wakes?: true } | undefined {
  if (state === undefined || state.status === "unread") return age;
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
 * snooze that ended has none. A finished turn nobody has looked at reads Ready
 * and keeps the row's plain age, as does a thread with no state at all, which
 * has no word. One state is shown, the strongest, as in the status policy.
 */
export function threadRowState(props: {
  readonly activity: ThreadRowActivity;
  readonly unread: boolean;
  readonly woke: boolean;
  readonly followUp?: boolean;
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
  if (status === undefined) return {};
  const statuses = sidebarThreadStatuses(facts).map((each) => SIDEBAR_THREAD_STATUS_LABEL[each]);
  const followUp = props.followUp === true ? ["Follow-up"] : [];
  const named = SIDEBAR_THREAD_STATUS_LABEL[status];
  // The word the row ends its second line with: what the thread waits for, or
  // the status's own name; a finished turn nobody has looked at reads Ready.
  const word =
    status === "attention"
      ? threadRowAwaitsWord(props.awaitingKind)
      : status === "unread"
        ? "Ready"
        : named;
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
  const text =
    (status === "working" || status === "waiting" || status === "limited") && age !== undefined
      ? `${word} ${age}`
      : word;
  // The row draws the age at the end of its title line, so its accessible name
  // says it in words after the status it belongs to: "Working, 5 minutes". It
  // also names the word the row shows, which "Needs attention" alone does not.
  const spoken = age === undefined ? undefined : spokenAge(age);
  const label = [
    ...statuses.map((each) => {
      if (each !== named) return each;
      const said = status === "attention" ? `${each}, ${word}` : each;
      if (spoken === undefined) return said;
      return status === "limited" ? `${said}, resets in ${spoken}` : `${said}, ${spoken}`;
    }),
    ...followUp,
  ].join(", ");
  return {
    state: {
      status,
      text,
      word,
      ...(age === undefined ? {} : { age }),
      icon:
        status === "attention"
          ? props.awaitingKind === "user-input"
            ? CircleHelp
            : Shield
          : status === "unread"
            ? CircleCheck
            : sidebarThreadStatusIcon(status),
    },
    label,
  };
}
