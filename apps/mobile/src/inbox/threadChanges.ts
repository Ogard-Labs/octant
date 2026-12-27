import type {
  MobileInboxRow,
  MobileThreadRestAction,
  MobileThreadRestResult,
} from "@octant/client-runtime";
import type { SelectionRun } from "./threadRowActions";
import { t, tShared } from "../language/translate";

export interface UndoableChange {
  readonly verb: "settled" | "snoozed" | "archived" | "pinned" | "unpinned";
  readonly rows: ReadonlyArray<MobileInboxRow>;
}

export interface ThreadChangeNotice {
  readonly text: string;
  readonly refused?: ThreadChangeOutcome["refused"];
  readonly undo?: UndoableChange;
}

interface ThreadChangeOutcome {
  readonly changed: ReadonlyArray<MobileInboxRow>;
  readonly refused: ReadonlyArray<{ readonly row: MobileInboxRow; readonly message: string }>;
}

/** Retain the original pin, but never use a pre-command version for Undo. */
export function afterThreadChange(
  row: MobileInboxRow,
  result: Extract<MobileThreadRestResult, { status: "done" }>,
): MobileInboxRow {
  const { version: _old, settledFrom: _previous, ...rest } = row;
  return {
    ...rest,
    ...(result.version === undefined ? {} : { version: result.version }),
    ...(result.settledFrom === undefined ? {} : { settledFrom: result.settledFrom }),
  };
}

/** Finish each thread, including any second step, before asking about the next. */
export async function runThreadChanges(
  rows: ReadonlyArray<MobileInboxRow>,
  change: (row: MobileInboxRow) => Promise<MobileThreadRestResult>,
): Promise<ThreadChangeOutcome> {
  const changed: MobileInboxRow[] = [];
  const refused: Array<{ row: MobileInboxRow; message: string }> = [];
  for (const row of rows) {
    try {
      const result = await change(row);
      if (result.status === "done") changed.push(afterThreadChange(row, result));
      else refused.push({ row, message: result.message });
    } catch {
      refused.push({
        row,
        message: t("The computer didn’t confirm the change. Check the refreshed list."),
      });
    }
  }
  return { changed, refused };
}

const verbs = {
  "put-away": t("Settled"),
  reopen: t("Reopened"),
  snooze: t("Snoozed"),
  wake: t("Woke"),
  archive: t("Archived"),
  "mark-read": t("Marked as read"),
  "mark-unread": t("Marked as unread"),
};

export function selectionNotice(
  kind: SelectionRun["kind"] | "undo",
  { changed, refused }: ThreadChangeOutcome,
): ThreadChangeNotice {
  const verb =
    kind === "put-away"
      ? "settled"
      : kind === "snooze"
        ? "snoozed"
        : kind === "archive"
          ? "archived"
          : undefined;
  const summary = `${kind === "undo" ? t("Undid") : verbs[kind]} ${changed.length}`;
  return {
    text: refused.length === 0 ? summary : t`${tShared(summary)} · ${refused.length} refused`,
    ...(refused.length === 0 ? {} : { refused: refused.slice(0, 5) }),
    ...(verb === undefined || changed.length === 0 ? {} : { undo: { verb, rows: changed } }),
  };
}

export function undoThreadChanges(
  change: UndoableChange,
  send: (row: MobileInboxRow, action: MobileThreadRestAction) => Promise<MobileThreadRestResult>,
): Promise<ThreadChangeOutcome> {
  return runThreadChanges(change.rows, async (row) => {
    if (change.verb === "pinned" || change.verb === "unpinned") {
      return send(row, { kind: "pin", pinned: row.pinned === true });
    }
    if (change.verb === "archived") return send(row, { kind: "unarchive" });
    if (change.verb === "snoozed") return send(row, { kind: "wake" });
    const reopened = await send(row, { kind: "reopen", undoesSettle: true });
    if (reopened.status === "refused" || !row.pinned) return reopened;
    try {
      const pin = await send(afterThreadChange(row, reopened), { kind: "pin", pinned: true });
      if (pin.status === "done") return pin;
      return {
        status: "refused",
        message: t`Reopened, but could not pin. ${tShared(pin.message)}`,
      };
    } catch {
      return {
        status: "refused",
        message: t("Reopened, but lost connection before restoring the pin."),
      };
    }
  });
}
