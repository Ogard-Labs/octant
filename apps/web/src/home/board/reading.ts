import type { PullRequestIdentity } from "../../code/PullRequestActionsMenu";
import type {
  HomeWidgetFigure,
  HomeWidgetRead,
  HomeWidgetSeries,
} from "@octant/contracts/home-widgets";
import type { ReactNode } from "react";
import type { StatusGlyph } from "@octant/theme/status-presentation";
import type {
  HomeListFact,
  HomeListPullRequestState,
  HomeListTone,
  HomeRowProject,
} from "../homeListModel";

/** The glyph of a row whose kind decides it, rather than a state. */
export type HomeBoardKindGlyph =
  | "ask"
  | "thread"
  | "issue"
  | "service"
  | "computer"
  | "automation"
  | "handover"
  | "check-failed"
  | "repository"
  | "branch"
  | "pin";

/**
 * The host's glyph for a row: its kind's, or its state's glyph from the shared
 * presentation table, so a state draws the same glyph here as in the sidebar.
 */
export type HomeBoardRowGlyph = HomeBoardKindGlyph | StatusGlyph;

/**
 * One row of a list tile, in one 48px slot: a glyph, the title over one line
 * of facts, and a trailing place for a chip or the row's controls. A row that
 * answers where it stands (a waiting request) draws itself in the slot.
 */
export interface HomeBoardRow {
  /** Stable across reads, so a held row is the same row when the read answers again. */
  readonly id: string;
  /** The local thread already represented by this request, even if its sidebar status is stale. */
  readonly waitingThreadRowId?: string;
  readonly glyph: HomeBoardRowGlyph;
  readonly tone: HomeListTone;
  /** A pull request row's own state, which alone colours its glyph. */
  readonly pullRequestState?: HomeListPullRequestState;
  /** The glyph's name for a screen reader, such as "Failing" or "Draft". */
  readonly label: string;
  readonly title: string;
  /** The Project a thread row belongs to, whose mark the row draws; its name is also the first fact. */
  readonly project?: HomeRowProject | undefined;
  /** Facts for the line under the title, joined by a middle dot. */
  readonly meta: ReadonlyArray<HomeListFact>;
  /** The row's moment, for the facts line's tooltip; the age is already in `meta`. */
  readonly at?: string;
  /**
   * The last fact is the row's age and stays whole while the facts before it
   * give way, for a row whose chip narrows its line.
   */
  readonly wholeAge?: true;
  /** One chip at the row's end: where it stands, such as "Failing" or "Waiting on your review". */
  readonly chip?: string;
  /** Absent for a row the host cannot open from here. */
  readonly onOpen?: () => void;
  /** The row's own controls at its end, beside the part that opens it. */
  readonly controls?: ReactNode;
  /** An active decision can show its question in full on the overview. */
  readonly decision?: {
    readonly question: string;
    readonly context: string;
    readonly openThread: () => void;
  };
  /** Pull request identity for the shared right-click and More menu. */
  readonly pullRequest?: {
    readonly identity: PullRequestIdentity;
    readonly title: string;
  };
  /**
   * A row that draws itself in its slot. It is told when it left its read
   * while the tile held it, so it can say how it left and offer no answer.
   */
  readonly custom?: (settled: boolean) => ReactNode;
}

/** One outline button after a tile's sentence, for the one next step. */
export interface HomeTileAction {
  readonly label: string;
  readonly onSelect: () => void;
}

/** One of the activity read's counts. */
export type HomeCountFigure = Exclude<HomeWidgetFigure, "plan-windows">;

/**
 * One fact of a figures tile. A count is a value with its caption and one
 * line under it; a meter is how much of a plan's window is left, as one
 * track. A count not yet known draws placeholder bars at its size.
 */
export type HomeFigure =
  | {
      readonly kind: "count";
      readonly figure: HomeCountFigure;
      /** "2", or "—" for a count that could not be read; absent while not yet known. */
      readonly value?: string;
      /** The comparison, or why the count is missing; absent while not yet known. */
      readonly note?: string;
      /** A compact visible alternative when the full explanation won't fit on one line. */
      readonly shortNote?: string;
      /** Where the count was read, for its tooltip: "Your GitHub account". */
      readonly source?: string;
      /** Opens the records behind the count. */
      readonly onOpen?: () => void;
    }
  | {
      readonly kind: "meter";
      readonly figure: "plan-windows";
      readonly id: string;
      readonly driverKind: string;
      readonly caption: string;
      /** How much of the window is left, from 0 to 1. */
      readonly left: number;
      /** "60% left", or "limit reached". */
      readonly standing: string;
      readonly level: "ok" | "near" | "spent";
      /** Share of the window's time still remaining (0 to 1), for an even-pace tick. */
      readonly pace?: number;
      /** "Resets in 2h 52m", where the provider said. */
      readonly note?: string;
    };

export type HomeCount = Extract<HomeFigure, { readonly kind: "count" }>;
export type HomeMeterFigure = Extract<HomeFigure, { readonly kind: "meter" }>;

/**
 * Each count's caption. It is known before the read answers, so a count's
 * place is named from the first frame and only its value arrives.
 */
export const HOME_COUNT_CAPTIONS: { readonly [Figure in HomeCountFigure]: string } = {
  "prs-merged": "Pull requests merged",
  "issues-closed": "Issues closed",
  "releases-published": "Releases published",
  runs: "Successful runs",
};

/** Today's turns: for each series a chart can draw, one value per local hour from midnight. */
export interface HomeChart {
  readonly hours: { readonly [Series in HomeWidgetSeries]: ReadonlyArray<number> };
}

/**
 * What a read has for its tiles. A tile draws every state in the same box:
 * `loading` as placeholder bars in its slots, `ready` as rows (or its one empty
 * sentence), and `unavailable` or `failed` as one sentence with at most one
 * button. Failed is said, never drawn as empty: "Nothing is failing." after a
 * read that never answered was a claim the tile had not made (review,
 * 2026-12-04).
 */
export type HomeWidgetReading =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      /** Every row the read has, in its order; a tile draws as many as its slots hold. */
      readonly rows: ReadonlyArray<HomeBoardRow>;
      /**
       * Its tile shows no count: the read is the newest of a list that no page
       * holds in full, so "3 of 11" would name rows the person cannot reach.
       */
      readonly uncounted?: true;
      /** A figures read's facts, in its order; a tile shows those its widget names. */
      readonly figures?: ReadonlyArray<HomeFigure>;
      readonly chart?: HomeChart;
      /** Said instead of the read's empty sentence, for a read that knows more than "none". */
      readonly empty?: { readonly sentence: string; readonly action?: HomeTileAction };
      /**
       * Drawn once beside the board however many tiles show the read: the
       * records a count opened. Two tiles each drawing it would open two.
       */
      readonly layer?: ReactNode;
    }
  | {
      readonly status: "unavailable" | "failed";
      readonly sentence: string;
      readonly action?: HomeTileAction;
    };

export const LOADING: HomeWidgetReading = { status: "loading" };

export function readyReading(
  rows: ReadonlyArray<HomeBoardRow>,
  empty?: { readonly sentence: string; readonly action?: HomeTileAction },
): HomeWidgetReading {
  return empty === undefined ? { status: "ready", rows } : { status: "ready", rows, empty };
}

export function figuresReading(
  figures: ReadonlyArray<HomeFigure>,
  layer?: ReactNode,
): HomeWidgetReading {
  return layer === undefined
    ? { status: "ready", rows: [], figures }
    : { status: "ready", rows: [], figures, layer };
}

/**
 * What every widget reading one source says when it has nothing: the read
 * supplies it, so a plugin's widget and Octant's say the same thing.
 */
export const HOME_READ_EMPTY_SENTENCES: { readonly [Read in HomeWidgetRead]: string } = {
  "waiting-requests": "Nothing is waiting for you.",
  "working-threads": "Nothing is working right now.",
  "plan-usage": "No plan limits to show for this provider.",
  "pull-requests": "No open pull requests from you or waiting on your review.",
  "turns-by-hour": "No turns yet today.",
  "recent-threads": "Nothing to continue yet.",
  "open-issues": "No open issues.",
  "new-issues": "No new issues.",
  activity: "Nothing yet this week.",
  "local-servers": "No local servers are running.",
  computers: "Only this computer, with nothing running on it.",
  automations: "No automations yet.",
  handovers: "No handovers waiting.",
  "failing-checks": "No failing checks on your pull requests.",
  "your-repositories": "No repositories to clone.",
  "branches-to-push": "No local branches have commits waiting to push.",
  "routines-due-today": "No automations due today.",
  "pinned-threads": "No pinned threads.",
};

/** A drawn row, and whether it has left its read while the tile held it in place. */
export interface HeldRow {
  readonly row: HomeBoardRow;
  readonly settled: boolean;
}

/**
 * The rows a list tile draws in its slots. While the pointer is over the tile
 * or focus is in it, the rows it drew keep their slots: a row that left the
 * read (answered, or settled elsewhere) stays drawn as settled, and a row that
 * arrived takes the first blank slot or waits. Once the pointer and focus
 * leave, the read's own order comes back. So the next Approve never slides
 * under the pointer that pressed the last one.
 */
export function holdRows(
  drawn: ReadonlyArray<HeldRow>,
  next: ReadonlyArray<HomeBoardRow>,
  holding: boolean,
  slots: number,
): ReadonlyArray<HeldRow> {
  if (!holding) return next.slice(0, slots).map((row) => ({ row, settled: false }));
  const byId = new Map(next.map((row) => [row.id, row]));
  const kept = drawn.map((held): HeldRow => {
    const current = byId.get(held.row.id);
    return current === undefined
      ? { row: held.row, settled: true }
      : { row: current, settled: false };
  });
  const placed = new Set(kept.map((held) => held.row.id));
  const arrived = next.filter((row) => !placed.has(row.id));
  return [...kept, ...arrived.map((row) => ({ row, settled: false }))].slice(0, slots);
}
