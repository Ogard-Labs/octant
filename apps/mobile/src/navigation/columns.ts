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
 * Where the columns end above the window's edge: the list's last row, the
 * trailing controls and the message box, which clears the home indicator by
 * the same step.
 */
export function columnFoot(insetBottom: number): number {
  return Math.max(insetBottom + 8, 16);
}

/**
 * Widest a thread and every other page on the stage grows. It is one width, so
 * going from one page to the next leaves the text's edges where they were, and
 * on an 11-inch iPad on its side it is the whole stage.
 */
export const STAGE_COLUMN_WIDTH = 768;

/**
 * Narrowest the stage may be beside the sidebar; below it the sidebar slides
 * over the stage instead. It is a phone's width, which every thread and page
 * is already drawn for: at 480 an iPad mini upright, a foldable's inner
 * screen and a large phone on its side each showed one column with a drawer
 * over it, on a screen that holds the list and the thread together.
 */
export const STAGE_MIN_WIDTH = 360;

/**
 * Whether the sidebar slides over the stage: beside it, with `taken` points
 * gone to the trailing controls and any inspector, the stage would be
 * narrower than a phone.
 */
export function sidebarOverlaysStage(width: number, taken: number): boolean {
  return sidebarLayout(width, taken).overlays;
}

export const SIDEBAR_MIN = 300;
export const SIDEBAR_MAX = 480;

/**
 * The most the list takes by itself of the room it shares with the stage, so
 * an open inspector takes its room from the list before the conversation.
 */
const LIST_SHARE = 0.4;

/** Keep the preferred width separate from the space available in this posture. */
export function sidebarLayout(width: number, taken: number, preferred?: number) {
  const available = Math.max(0, width - taken);
  const overlays = available < SIDEBAR_MIN + STAGE_MIN_WIDTH;
  // Leave a touch target on the scrim when the list slides over the stage.
  const max = Math.max(0, Math.min(SIDEBAR_MAX, available - (overlays ? 48 : STAGE_MIN_WIDTH)));
  const requested =
    preferred !== undefined && Number.isFinite(preferred)
      ? preferred
      : Math.min(listColumnWidth(width), overlays ? width : available * LIST_SHARE);
  return { overlays, max, width: Math.min(max, Math.max(SIDEBAR_MIN, Math.round(requested))) };
}

/** Width the workbench's trailing controls stand in: a 56-point capsule and its margins. */
export const PAD_CONTROLS_WIDTH = 72;
const PAD_CONTROLS_MARGIN = 8;

export interface ControlsColumn {
  readonly inStrip: boolean;
  /** What the controls take from the stage. */
  readonly width: number;
  readonly paddingRight: number;
  /** How far the controls' own margin reaches over the stage's empty gutter. */
  readonly overStage: number;
}

/**
 * Where the trailing controls stand. iPhone Duo held sideways keeps its clock
 * and battery in a strip down the right edge, with nothing at the top or on
 * the left, and the system's own bars stand under them in that strip. The
 * controls do the same, on the clock's own centre line 48 points in; beside
 * the strip they made a second column and left the first one empty. A phone's
 * cutout sideways insets both edges and stays clear of controls.
 *
 * Elsewhere the stage's gutter parts its text from the controls, so their
 * margin lies over it and the text has the same room on both sides. An
 * inspector fills its column to the edge and leaves no gutter to share.
 */
export function controlsColumn(
  insets: { readonly top: number; readonly left: number; readonly right: number },
  besideInspector = false,
): ControlsColumn {
  if (insets.top === 0 && insets.left === 0 && insets.right >= PAD_CONTROLS_WIDTH) {
    return {
      inStrip: true,
      width: insets.right,
      paddingRight: insets.right - PAD_CONTROLS_WIDTH,
      overStage: 0,
    };
  }
  const overStage = besideInspector ? 0 : PAD_CONTROLS_MARGIN;
  return {
    inStrip: false,
    width: PAD_CONTROLS_WIDTH - overStage + insets.right,
    paddingRight: insets.right,
    overStage,
  };
}

/** Narrowest stage that holds two threads side by side. */
export const BESIDE_MIN_WIDTH = 760;

/**
 * Below this height (a phone held sideways) the vertical space is too tight
 * for an extra corner inset or a separate scroll area under the thread list.
 */
export const WORKBENCH_FULL_HEIGHT = 480;

/**
 * Height of the line at the head of every column, under `workbenchTopInset`:
 * the list's name, the open page's title, the inspector's and New are centred
 * on it.
 */
export const STAGE_BAR_HEIGHT = 64;

/** Room over something this tall for its centre to stand on the columns' head line. */
export function headRoom(topInset: number, height: number): number {
  return topInset + (STAGE_BAR_HEIGHT - height) / 2;
}

/** Height of the sidebar's own line, which is centred on the head line too. */
export const SIDEBAR_LINE_HEIGHT = 56;

/** The largest the demo's label draws its words. */
export const STAGE_LABEL_TEXT_SCALE = 1.3;
/** The demo's label less the room the head line's own buttons leave over themselves. */
const STAGE_LABEL_ROOM = 23;
const STAGE_LABEL_LINE = 17;

/**
 * Where the head line starts in every column, from the window's top edge. On
 * unfolded iPhone Duo in landscape the status bar moves to the side so
 * `insets.top` drops to 0 while UIKit's native stack bar still positions its
 * back button and title around a 48pt centerline (24pt from the top edge).
 * Using a 16pt floor aligns the sidebar's mark, stage header, native pushed
 * bar, and trailing controls onto one baseline.
 *
 * The demo's label hangs from the top of the stage, and every column starts
 * under it, so their titles keep one line.
 */
export function workbenchTopInset(input: {
  readonly insetsTop: number;
  readonly height: number;
  readonly isIos: boolean;
  /** The person's text size while the demo's label is up. */
  readonly labelTextScale?: number | undefined;
}): number {
  const clear =
    input.isIos && input.height >= WORKBENCH_FULL_HEIGHT
      ? Math.max(input.insetsTop, 16)
      : input.insetsTop;
  if (input.labelTextScale === undefined) return clear;
  const grown = Math.min(Math.max(input.labelTextScale, 1), STAGE_LABEL_TEXT_SCALE) - 1;
  return Math.max(clear, input.insetsTop + STAGE_LABEL_ROOM + Math.round(grown * STAGE_LABEL_LINE));
}

/** Keep about a third for the list, with room for both filters even on a narrow screen. */
export function listColumnWidth(width: number): number {
  return Math.round(Math.min(380, Math.max(SIDEBAR_MIN, width * 0.32)));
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
      readonly focusVisualId?: string | undefined;
      readonly keptOnTop: number;
    }
  | {
      readonly kind: "take-thread";
      readonly row: Row;
      readonly focusTurnId?: string | undefined;
      readonly focusVisualId?: string | undefined;
      readonly keptOnTop: number;
    }
  | { readonly kind: "none" };

export function columnsChange<Row>(input: {
  readonly columns: boolean;
  readonly openInColumn: Row | undefined;
  readonly openFocusTurnId?: string | undefined;
  readonly openFocusVisualId?: string | undefined;
  /** The stack above the place's list, oldest first. */
  readonly pushed: ReadonlyArray<{
    readonly name: string;
    readonly row?: Row;
    readonly focusTurnId?: string | undefined;
    readonly focusVisualId?: string | undefined;
  }>;
}): ColumnsChange<Row> {
  if (!input.columns) {
    return input.openInColumn === undefined
      ? { kind: "none" }
      : {
          kind: "push-thread",
          row: input.openInColumn,
          ...(input.openFocusTurnId === undefined ? {} : { focusTurnId: input.openFocusTurnId }),
          ...(input.openFocusVisualId === undefined
            ? {}
            : { focusVisualId: input.openFocusVisualId }),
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
      ...(first.focusVisualId === undefined ? {} : { focusVisualId: first.focusVisualId }),
      keptOnTop: input.pushed.length - 1,
    };
  }
  return { kind: "none" };
}
