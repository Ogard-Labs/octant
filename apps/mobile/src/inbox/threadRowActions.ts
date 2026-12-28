import type { MobileInboxRow, MobileThreadRestAction } from "@octant/client-runtime";
import {
  decideCompleteThread,
  decideSnoozeThread,
  INDEFINITE_SNOOZE_UNTIL,
  resolveSnoozePresets,
  type RestingThreadLifecycle,
} from "@octant/domain/thread-completion-policy";
import { hasTurnStop } from "@octant/domain/sidebar-thread-status-policy";
import type { MobileIconName } from "../ui/symbols";
import { activeThreadState, lifecycleNeedsPerson } from "./threadRowState";
import { SNOOZE_COPY } from "./snoozeCopy";
import { mobileThreadShelf } from "./threadShelf";
import { spokenLocale, t, tShared } from "../language/translate";

const REFUSAL: Readonly<Record<string, string>> = {
  archived: t("This thread is archived."),
  executing: t("A turn is running. Settle it when it finishes."),
  "awaiting-input": t("The agent is waiting on you. Answer it first."),
  "wake-time-not-in-future": t("Pick a later time."),
};

/**
 * What the phone does itself: read marks are its own, a rename asks for the new
 * title first, and a custom snooze for its time.
 */
export type ThreadRowLocalRun =
  | { readonly kind: "mark-read" }
  | { readonly kind: "mark-unread" }
  | { readonly kind: "ask-title" }
  | { readonly kind: "ask-wake-time" };

export interface ThreadRowAction {
  readonly id: string;
  readonly label: string;
  readonly icon: MobileIconName;
  /** When a snooze would wake it. */
  readonly value?: string;
  readonly run: MobileThreadRestAction | ThreadRowLocalRun;
}

/** The part of an action a computer is asked to do; absent for the phone's own. */
export function hostRun(action: ThreadRowAction): MobileThreadRestAction | undefined {
  const { run } = action;
  return run.kind === "mark-read" ||
    run.kind === "mark-unread" ||
    run.kind === "ask-title" ||
    run.kind === "ask-wake-time"
    ? undefined
    : run;
}

/** The phone's own part of an action, or absent where a computer does it. */
export function localRun(action: ThreadRowAction): ThreadRowLocalRun | undefined {
  const { run } = action;
  return run.kind === "mark-read" || run.kind === "mark-unread" || run.kind === "ask-title"
    ? run
    : undefined;
}

/** An action the row offers, a choice of times, or why the host would refuse it. */
export type ThreadRowActionOffer =
  | { readonly kind: "action"; readonly action: ThreadRowAction }
  | {
      readonly kind: "choice";
      readonly id: "snooze" | "more";
      readonly label: string;
      readonly icon: MobileIconName;
      readonly actions: ReadonlyArray<ThreadRowAction>;
    }
  | {
      readonly kind: "refused";
      readonly id: string;
      readonly label: string;
      readonly icon: MobileIconName;
      readonly reason: string;
    };

const action = (offered: ThreadRowAction): ThreadRowActionOffer => ({
  kind: "action",
  action: offered,
});

/**
 * What a thread row offers on the phone, in the desktop row menu's order:
 * Snooze or Wake, Settle or Un-settle, Pin or Unpin, Never
 * settle automatically (or back to the default), Rename, Mark as read or
 * unread, and Archive last under More. A session that may only watch is offered
 * the read marks alone, which change no thread.
 */
export function threadRowActions(
  row: MobileInboxRow,
  now: Date,
  options: {
    readonly watchOnly?: boolean;
    readonly snoozeTimes?: ReadonlyArray<ThreadRowAction>;
  } = {},
): ReadonlyArray<ThreadRowActionOffer> {
  const lifecycle = row.status as RestingThreadLifecycle;
  const awaitingInput = row.live === "needs-input" || row.waitingAsk !== undefined;
  const shelf = mobileThreadShelf(row, now);
  const archived = row.status === "archived";
  const readMark: ReadonlyArray<ThreadRowActionOffer> =
    row.lastSequence === undefined
      ? []
      : [
          action(
            row.unread === true
              ? {
                  id: "mark-read",
                  label: t("Mark as read"),
                  icon: "mail-open-outline",
                  run: { kind: "mark-read" },
                }
              : {
                  id: "mark-unread",
                  label: t("Mark as unread"),
                  icon: "mail-unread-outline",
                  run: { kind: "mark-unread" },
                },
          ),
        ];
  if (options.watchOnly === true || row.toolsOff) return readMark;
  return [
    snoozeOffer(row, shelf, lifecycle, awaitingInput, now, options.snoozeTimes),
    settleOffer(row, shelf, lifecycle, awaitingInput),
    action({
      id: "pin",
      label: row.pinned === true ? t("Unpin") : t("Pin"),
      icon: row.pinned === true ? "pin" : "pin-outline",
      run: { kind: "pin", pinned: row.pinned !== true },
    }),
    action({
      id: "auto-settle",
      label:
        row.autoSettle === "never"
          ? t("Settle automatically by default")
          : t("Never settle automatically"),
      icon: "shield-outline",
      run: { kind: "auto-settle", autoSettle: row.autoSettle === "never" ? "default" : "never" },
    }),
    action({
      id: "rename",
      label: t("Rename"),
      icon: "create-outline",
      run: { kind: "ask-title" },
    }),
    ...readMark,
    archived
      ? action({
          id: "unarchive",
          label: t("Unarchive"),
          icon: "arrow-undo-outline",
          run: { kind: "unarchive" },
        })
      : {
          kind: "choice",
          id: "more",
          label: t("More"),
          icon: "ellipsis-horizontal",
          actions: [
            {
              id: "archive",
              label: t("Archive"),
              icon: "archive-outline",
              run: { kind: "archive" },
            },
          ],
        },
  ];
}

export type SelectionRun = Extract<
  ThreadRowAction["run"],
  {
    kind: "put-away" | "reopen" | "snooze" | "wake" | "mark-read" | "mark-unread" | "archive";
  }
>;

export type SelectionAction = ThreadRowAction & {
  readonly run: SelectionRun | { readonly kind: "ask-wake-time" };
};

function forSelection(action: ThreadRowAction): action is SelectionAction {
  const { kind } = action.run;
  return (
    kind === "put-away" ||
    kind === "reopen" ||
    kind === "snooze" ||
    kind === "ask-wake-time" ||
    kind === "wake" ||
    kind === "mark-read" ||
    kind === "mark-unread" ||
    kind === "archive"
  );
}

/** Keep every row in the intersection, even one Settle all would leave out. */
export function threadSelectionActions(
  rows: ReadonlyArray<MobileInboxRow>,
  now: Date,
  standingOf: (hostId: string) => { readonly accessLevel?: string } | undefined,
): ReadonlyArray<SelectionAction> {
  if (rows.length === 0) return [];
  // The presets are the same for the whole list. Format their dates only once.
  const times = snoozeTimes(now);
  let common: ReadonlyArray<SelectionAction> | undefined;
  for (const row of rows) {
    const actions = threadRowActions(row, now, {
      watchOnly: standingOf(row.hostId)?.accessLevel === "read-only" || row.version === undefined,
      snoozeTimes: times,
    })
      .flatMap((offer) =>
        offer.kind === "choice" ? offer.actions : offer.kind === "action" ? [offer.action] : [],
      )
      .filter(forSelection);
    common =
      common === undefined
        ? actions
        : common.filter((action) => actions.some((other) => other.id === action.id));
    if (common.length === 0) break;
  }
  // A mixed selection can include older marks that never settled. Its
  // action should have the same name whichever row appeared first.
  if (
    common?.some((action) => action.run.kind === "reopen") &&
    rows.some((row) => row.completedAt === undefined)
  ) {
    return common.map((action) =>
      action.run.kind === "reopen" ? { ...action, label: t("Reopen") } : action,
    );
  }
  return common ?? [];
}

/**
 * Idle can also contain stopped turns. A reset only ends the countdown, so
 * leave those rows to the person's explicit per-thread choice, even then.
 */
export function settleExclusion(
  row: MobileInboxRow,
  standingOf: (hostId: string) => { readonly accessLevel?: string } | undefined,
  now: Date,
): string | undefined {
  if (standingOf(row.hostId)?.accessLevel === "read-only") return t("View only");
  if (row.toolsOff) return t("Tools are off");
  if (row.legacyDone) return t("Already done");
  if (row.restored) return t("Saved copy");
  if (lifecycleNeedsPerson(row.status) || hasTurnStop(row)) return t("Needs your attention");
  const state = activeThreadState(row, now);
  return state === "finished" || state === "idle" || state === "in-review" || state === "approved"
    ? undefined
    : t("Still active or already settled");
}

export function settleableRows(
  rows: ReadonlyArray<MobileInboxRow>,
  standingOf: (hostId: string) => { readonly accessLevel?: string } | undefined,
  now: Date = new Date(),
): ReadonlyArray<MobileInboxRow> {
  return rows.filter((row) => settleExclusion(row, standingOf, now) === undefined);
}

function snoozeTimes(now: Date): ReadonlyArray<ThreadRowAction> {
  return [
    ...resolveSnoozePresets(now, undefined, spokenLocale()).map((preset): ThreadRowAction => ({
      id: `snooze-${preset.id}`,
      label: tShared(preset.label),
      icon: "time-outline",
      value: preset.whenLabel,
      run: { kind: "snooze", until: preset.until },
    })),
    {
      id: "snooze-indefinite",
      label: SNOOZE_COPY.indefinitely,
      icon: "moon-outline",
      run: { kind: "snooze", until: INDEFINITE_SNOOZE_UNTIL },
    },
    {
      id: "snooze-custom",
      label: SNOOZE_COPY.custom,
      icon: "calendar-outline",
      run: { kind: "ask-wake-time" },
    },
  ];
}

function snoozeOffer(
  row: MobileInboxRow,
  shelf: string,
  lifecycle: RestingThreadLifecycle,
  awaitingInput: boolean,
  now: Date,
  times: ReadonlyArray<ThreadRowAction> | undefined,
): ThreadRowActionOffer {
  if (row.snooze !== undefined && shelf === "snoozed")
    return {
      kind: "action",
      action: { id: "wake", label: t("Wake now"), icon: "alarm-outline", run: { kind: "wake" } },
    };
  const allowed = decideSnoozeThread({
    lifecycle,
    awaitingInput,
    until: new Date(now.getTime() + 3_600_000).toISOString(),
    now: now.toISOString(),
  });
  if (allowed.status === "refused")
    return {
      kind: "refused",
      id: "snooze",
      label: t("Snooze"),
      icon: "time-outline",
      reason: REFUSAL[allowed.reason] ?? t("This thread cannot be snoozed."),
    };
  return {
    kind: "choice",
    id: "snooze",
    label: t("Snooze"),
    icon: "time-outline",
    actions: times ?? snoozeTimes(now),
  };
}

function settleOffer(
  row: MobileInboxRow,
  shelf: string,
  lifecycle: RestingThreadLifecycle,
  awaitingInput: boolean,
): ThreadRowActionOffer {
  if (shelf === "completed" || (row.legacyDone && lifecycle !== "archived"))
    return {
      kind: "action",
      action: {
        id: "reopen",
        label: shelf === "completed" ? t("Un-settle") : t("Reopen"),
        icon: "arrow-undo-outline",
        run: { kind: "reopen" },
      },
    };
  const complete = decideCompleteThread({
    executing: row.live === "working",
    awaitingInput,
    lifecycle,
  });
  return complete.status === "refused"
    ? {
        kind: "refused",
        id: "put-away",
        label: t("Settle"),
        icon: "checkmark-done-outline",
        reason: REFUSAL[complete.reason] ?? t("This thread cannot be settled."),
      }
    : {
        kind: "action",
        action: {
          id: "put-away",
          label: t("Settle"),
          icon: "checkmark-done-outline",
          run: { kind: "put-away" },
        },
      };
}
