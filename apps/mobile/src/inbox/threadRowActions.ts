import type {
  MobileInboxRow,
  MobileThreadRestAction,
  MobileThreadRestResult,
} from "@octant/client-runtime";
import {
  decideCompleteThread,
  decideSnoozeThread,
  resolveSnoozePresets,
  type RestingThreadLifecycle,
} from "@octant/domain/thread-completion-policy";
import type { MobileIconName } from "../ui/symbols";
import { mobileThreadShelf } from "./threadArrangement";

const REFUSAL: Readonly<Record<string, string>> = {
  archived: "This thread is archived.",
  executing: "A turn is running. Settle it when it finishes.",
  "awaiting-input": "The agent is waiting on you. Answer it first.",
  "wake-time-not-in-future": "Pick a later time.",
};

/** What the phone does itself: read marks are its own, and a rename asks for the new title first. */
export type ThreadRowLocalRun =
  | { readonly kind: "mark-read" }
  | { readonly kind: "mark-unread" }
  | { readonly kind: "ask-title" };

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
  return run.kind === "mark-read" || run.kind === "mark-unread" || run.kind === "ask-title"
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
 * Snooze or Wake, Settle or Un-settle, Pin or Unpin, (Code only) Mark done, Never
 * settle automatically (or back to the default), Rename, Mark as read or
 * unread, and Archive last under More. A session that may only watch is offered
 * the read marks alone, which change nothing on the computer.
 * Work has no Mark done here: its Done needs a delivery target a row does not carry.
 */
export function threadRowActions(
  row: MobileInboxRow,
  now: Date,
  options: { readonly watchOnly?: boolean } = {},
): ReadonlyArray<ThreadRowActionOffer> {
  const lifecycle = row.status as RestingThreadLifecycle;
  const awaitingInput = row.live === "needs-input";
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
                  label: "Mark as read",
                  icon: "mail-open-outline",
                  run: { kind: "mark-read" },
                }
              : {
                  id: "mark-unread",
                  label: "Mark as unread",
                  icon: "mail-unread-outline",
                  run: { kind: "mark-unread" },
                },
          ),
        ];
  if (options.watchOnly === true || row.toolsOff) return readMark;
  return [
    snoozeOffer(row, shelf, lifecycle, awaitingInput, now),
    settleOffer(shelf, lifecycle, row.live === "working", awaitingInput),
    action({
      id: "pin",
      label: row.pinned === true ? "Unpin" : "Pin",
      icon: row.pinned === true ? "pin" : "pin-outline",
      run: { kind: "pin", pinned: row.pinned !== true },
    }),
    ...(row.mode === "code"
      ? [
          action({
            id: "mark-done",
            label: "Mark done",
            icon: "checkmark-circle-outline",
            run: { kind: "mark-done" },
          }),
        ]
      : []),
    action({
      id: "auto-settle",
      label:
        row.autoSettle === "never"
          ? "Settle automatically by default"
          : "Never settle automatically",
      icon: "shield-outline",
      run: { kind: "auto-settle", autoSettle: row.autoSettle === "never" ? "default" : "never" },
    }),
    action({ id: "rename", label: "Rename", icon: "create-outline", run: { kind: "ask-title" } }),
    ...readMark,
    archived
      ? action({
          id: "unarchive",
          label: "Unarchive",
          icon: "arrow-undo-outline",
          run: { kind: "unarchive" },
        })
      : {
          kind: "choice",
          id: "more",
          label: "More",
          icon: "ellipsis-horizontal",
          actions: [
            {
              id: "archive",
              label: "Archive",
              icon: "archive-outline",
              run: { kind: "archive" },
            },
          ],
        },
  ];
}

/** What a heading-wide settle did: the threads the host put away, and the ones it refused. */
export interface SettleAllOutcome {
  readonly settled: ReadonlyArray<MobileInboxRow>;
  readonly refused: ReadonlyArray<{ readonly row: MobileInboxRow; readonly message: string }>;
}

/**
 * Settles each thread with its own command and version, one at a time, so the
 * host checks every one and refuses a running or asking thread in its own
 * words; a computer that cannot be reached counts as a refusal and the rest go on.
 */
export async function settleThreads(
  rows: ReadonlyArray<MobileInboxRow>,
  settle: (row: MobileInboxRow) => Promise<MobileThreadRestResult>,
): Promise<SettleAllOutcome> {
  const settled: MobileInboxRow[] = [];
  const refused: Array<{ row: MobileInboxRow; message: string }> = [];
  for (const row of rows) {
    try {
      const result = await settle(row);
      if (result.status === "done") settled.push(row);
      else refused.push({ row, message: result.message });
    } catch {
      refused.push({ row, message: "The host could not be reached. Nothing changed." });
    }
  }
  return { settled, refused };
}

/**
 * The rows a heading-wide settle may send commands for: a computer whose
 * session may only watch refuses every one, so its rows are left out.
 */
export function settleableRows(
  rows: ReadonlyArray<MobileInboxRow>,
  standingOf: (hostId: string) => { readonly accessLevel?: string } | undefined,
): ReadonlyArray<MobileInboxRow> {
  return rows.filter((row) => !row.toolsOff && standingOf(row.hostId)?.accessLevel !== "read-only");
}

/** The sentence a heading-wide settle ends on, such as `Settled 37 · 3 refused`. */
export function settleAllSummary(outcome: SettleAllOutcome): string {
  const settled = `Settled ${outcome.settled.length}`;
  return outcome.refused.length === 0 ? settled : `${settled} · ${outcome.refused.length} refused`;
}

/**
 * The one Undo of a heading-wide settle: re-opens exactly the threads it
 * settled, and returns what the host said about each it would not re-open.
 */
export async function reopenSettledThreads(
  rows: ReadonlyArray<MobileInboxRow>,
  reopen: (row: MobileInboxRow) => Promise<MobileThreadRestResult>,
): Promise<ReadonlyArray<string>> {
  const refused: string[] = [];
  for (const row of rows) {
    try {
      const result = await reopen(row);
      if (result.status === "refused") refused.push(result.message);
    } catch {
      refused.push("The host could not be reached. Nothing changed.");
    }
  }
  return refused;
}

function snoozeOffer(
  row: MobileInboxRow,
  shelf: string,
  lifecycle: RestingThreadLifecycle,
  awaitingInput: boolean,
  now: Date,
): ThreadRowActionOffer {
  if (row.snooze !== undefined && shelf === "snoozed")
    return {
      kind: "action",
      action: { id: "wake", label: "Wake now", icon: "alarm-outline", run: { kind: "wake" } },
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
      label: "Snooze",
      icon: "time-outline",
      reason: REFUSAL[allowed.reason] ?? "This thread cannot be snoozed.",
    };
  return {
    kind: "choice",
    id: "snooze",
    label: "Snooze",
    icon: "time-outline",
    actions: resolveSnoozePresets(now).map((preset) => ({
      id: `snooze-${preset.id}`,
      label: preset.label,
      icon: "time-outline",
      value: preset.whenLabel,
      run: { kind: "snooze", until: preset.until },
    })),
  };
}

function settleOffer(
  shelf: string,
  lifecycle: RestingThreadLifecycle,
  executing: boolean,
  awaitingInput: boolean,
): ThreadRowActionOffer {
  if (shelf === "completed")
    return {
      kind: "action",
      action: {
        id: "reopen",
        label: "Un-settle",
        icon: "arrow-undo-outline",
        run: { kind: "reopen" },
      },
    };
  const complete = decideCompleteThread({ executing, awaitingInput, lifecycle });
  return complete.status === "refused"
    ? {
        kind: "refused",
        id: "put-away",
        label: "Settle",
        icon: "checkmark-done-outline",
        reason: REFUSAL[complete.reason] ?? "This thread cannot be settled.",
      }
    : {
        kind: "action",
        action: {
          id: "put-away",
          label: "Settle",
          icon: "checkmark-done-outline",
          run: { kind: "put-away" },
        },
      };
}
