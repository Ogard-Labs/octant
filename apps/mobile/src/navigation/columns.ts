/**
 * From this window width a list place shows its list and the open thread side
 * by side: an iPad, iPhone Duo's inner screen, an Android foldable opened or
 * a tablet. A phone held either way and iPhone Duo's cover screen keep one
 * column.
 */
export const COLUMNS_MIN_WIDTH = 640;

/**
 * From this window width a thread shows its side panes (Environment, Review,
 * Files, Context & usage, Agents) in a trailing inspector column instead of
 * covering the conversation with a sheet.
 */
export const INSPECTOR_MIN_WIDTH = 980;

export function showsColumns(width: number): boolean {
  return width >= COLUMNS_MIN_WIDTH;
}

export function showsInspectorColumn(width: number): boolean {
  return width >= INSPECTOR_MIN_WIDTH;
}

/**
 * Uses UIKit's native `UISplitViewController` (via `react-native-screens`
 * `Split.Host`) on iOS 26 and later where columns are active. Earlier iOS
 * releases, Android tablets/foldables, and web fall back to drawn columns.
 */
export function usesNativeSplitView(
  platform: { readonly os: string; readonly version: string | number },
  width: number,
): boolean {
  if (!showsColumns(width) || platform.os !== "ios") return false;
  return Number.parseInt(String(platform.version), 10) >= 26;
}

/** The list column's width: wide enough for a row, never more than it needs. */
export function listColumnWidth(width: number): number {
  return Math.round(Math.min(380, Math.max(300, width * 0.38)));
}

/** The trailing inspector column's width when shown beside the open thread. */
export function inspectorColumnWidth(width: number): number {
  return Math.round(Math.min(380, Math.max(300, width * 0.3)));
}

/**
 * What keeps the person's place when the window crosses the column width, as
 * when a foldable is folded or opened or an iPad window is resized: the thread
 * open in the second column moves onto the stack, and a thread pushed onto the
 * stack moves back into the column, carrying any focused search hit with it.
 * The thread always sits straight above the list, and what the person opened
 * from it (a pull request, a linked thread) stays on top: `keptOnTop` counts
 * those screens. Folding pushed the thread over a pull request opened from the
 * thread column, which hid the page the person was reading.
 */
export type ColumnsChange<Row> =
  | {
      readonly kind: "push-thread";
      readonly row: Row;
      readonly focusTurnId?: string | undefined;
      readonly keptOnTop: number;
    }
  | {
      readonly kind: "take-thread";
      readonly row: Row;
      readonly focusTurnId?: string | undefined;
      readonly keptOnTop: number;
    }
  | { readonly kind: "none" };

export function columnsChange<Row>(input: {
  readonly columns: boolean;
  readonly openInColumn: Row | undefined;
  readonly openFocusTurnId?: string | undefined;
  /** The stack above the place's list, oldest first. */
  readonly pushed: ReadonlyArray<{
    readonly name: string;
    readonly row?: Row;
    readonly focusTurnId?: string | undefined;
  }>;
}): ColumnsChange<Row> {
  if (!input.columns) {
    return input.openInColumn === undefined
      ? { kind: "none" }
      : {
          kind: "push-thread",
          row: input.openInColumn,
          ...(input.openFocusTurnId === undefined ? {} : { focusTurnId: input.openFocusTurnId }),
          keptOnTop: input.pushed.length,
        };
  }
  const [first] = input.pushed;
  // Only a thread straight above the list moves; a path that starts anywhere
  // else was the person's own and is left as it is.
  if (first?.name === "thread" && first.row !== undefined) {
    return {
      kind: "take-thread",
      row: first.row,
      ...(first.focusTurnId === undefined ? {} : { focusTurnId: first.focusTurnId }),
      keptOnTop: input.pushed.length - 1,
    };
  }
  return { kind: "none" };
}
