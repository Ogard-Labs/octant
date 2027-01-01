import type { PullRequestIdentity } from "../../checkout/PullRequestActionsMenu";
import type {
  HomeWidgetFigure,
  HomeWidgetRead,
  HomeWidgetSeries,
} from "@octant/contracts/home-widgets";
import type { ReactNode } from "react";
import type { IconComponent } from "../../ui/icons";
import type { StatusGlyph } from "@octant/theme/status-presentation";
import type {
  HomeListFact,
  HomeListPullRequestState,
  HomeListTone,
  HomeRowProject,
} from "../homeListModel";

/** The glyph of a row whose kind decides it, rather than a state. */
export type HomeRowKindGlyph =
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
export type HomeRowGlyph = HomeRowKindGlyph | StatusGlyph;

/**
 * One row of a list section: a mark or a glyph, the title over one line of
 * facts, and a trailing place for a chip or the row's controls. A row that
 * answers where it stands (a waiting request) draws itself.
 */
export interface HomeRow {
  /** Stable across reads, so a held row is the same row when the read answers again. */
  readonly id: string;
  /** The local thread already represented by this request, even if its sidebar status is stale. */
  readonly waitingThreadRowId?: string;
  readonly glyph: HomeRowGlyph;
  /** The glyph's own drawing, for an issue whose tracker tells more states apart. */
  readonly Icon?: IconComponent;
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
  /** What the thread does now, for the row's tooltip and for a screen reader; the line has no room for it. */
  readonly doing?: string;
  /** The row's moment, for the facts line's tooltip; the age is already in `meta`. */
  readonly at?: string;
  /** A later read of some of the row failed, so that is the answer that came then. */
  readonly keptFrom?: number;
  /**
   * The last fact is the row's age and stays whole while the facts before it
   * give way, for a row whose chip or button narrows its line.
   */
  readonly wholeAge?: true;
  /** One chip at the row's end: where it stands, such as "Failing" or "Waiting on your review". */
  readonly chip?: string;
  /** The chip's glyph, which alone carries its colour: the word keeps the neutral ink. */
  readonly chipGlyph?: StatusGlyph;
  /** How long the row's work has run, at its end: "6m", spoken as "Working for 6m". */
  readonly since?: { readonly shown: string; readonly spoken: string };
  /** Absent for a row the host cannot open from here. */
  readonly onOpen?: () => void;
  /** The row's own controls at its end, beside the part that opens it. */
  readonly controls?: ReactNode;
  /** The controls only repeat or follow on from opening the row, so they show while it is in hand. */
  readonly quietControls?: true;
  /** Pull request identity for the shared right-click and More menu. */
  readonly pullRequest?: {
    readonly identity: PullRequestIdentity;
    readonly title: string;
  };
  /**
   * A row that draws itself in its slot. It is told when it left its read
   * while the list held it, so it can say how it left and offer no answer.
   */
  readonly custom?: (settled: boolean) => ReactNode;
}

/** One ordinary button after a section's sentence, for the one next step. */
export interface HomeAction {
  readonly label: string;
  readonly onSelect: () => void;
}

/** One of the activity read's counts. */
export type HomeCountFigure = Exclude<HomeWidgetFigure, "plan-windows">;

/**
 * One fact of a figures section. A count is a number and the words after it;
 * a meter is how much of a plan's window is left, as one track.
 */
export type HomeFigure =
  | {
      readonly kind: "count";
      readonly figure: HomeCountFigure;
      /** Never 0: a count of none, and one that could not be read, are left out. */
      readonly value: string;
      /** The comparison with the period before, or why the count is not the whole answer. */
      readonly note?: string;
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
      /** "60% left", or "Limit reached". */
      readonly standing: string;
      readonly level: "ok" | "near" | "spent";
      /** Share of the window's time still remaining (0 to 1), for an even-pace tick. */
      readonly pace?: number;
      /** "Resets in 2h 52m", where the provider said. */
      readonly note?: string;
    };

export type HomeCount = Extract<HomeFigure, { readonly kind: "count" }>;
export type HomeMeterFigure = Extract<HomeFigure, { readonly kind: "meter" }>;

/** What each count counts, which also names its records. */
export const HOME_COUNT_CAPTIONS: { readonly [Figure in HomeCountFigure]: string } = {
  "prs-merged": "Pull requests merged",
  "issues-closed": "Issues closed",
  "releases-published": "Releases published",
  runs: "Successful runs",
};

/** The words after each count: "1 pull request merged", "3 pull requests merged". */
const COUNT_WORDS: {
  readonly [Figure in HomeCountFigure]: { readonly one: string; readonly many: string };
} = {
  "prs-merged": { one: "pull request merged", many: "pull requests merged" },
  "issues-closed": { one: "issue closed", many: "issues closed" },
  "releases-published": { one: "release published", many: "releases published" },
  runs: { one: "successful run", many: "successful runs" },
};

/** How a count reads after its number. */
export function homeCountWords(figure: HomeCountFigure, value: string): string {
  return value === "1" ? COUNT_WORDS[figure].one : COUNT_WORDS[figure].many;
}

/** Today's turns: for each series a chart can draw, one value per local hour from midnight. */
export interface HomeChart {
  readonly hours: { readonly [Series in HomeWidgetSeries]: ReadonlyArray<number> };
}

/**
 * What a read has for its sections. A section is on Home only when its read
 * has something to show, so `ready` with nothing in it draws nothing, except
 * in Customize, where it says the read's one empty sentence. `failed` is one
 * line that says why, with one button: a read that never answered is never
 * passed off as an empty one.
 */
export type HomeWidgetReading =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      /** Every row the read has, in its order; a section draws the first of them. */
      readonly rows: ReadonlyArray<HomeRow>;
      /**
       * Its section shows no count: the read is the newest of a list that no page
       * holds in full, so "5 of 11" would name rows the person cannot reach.
       */
      readonly uncounted?: true;
      /** A later read failed, so this is the answer that came then: the page's head says so. */
      readonly keptFrom?: number;
      /** A figures read's facts, in its order; a section shows those its widget names. */
      readonly figures?: ReadonlyArray<HomeFigure>;
      readonly chart?: HomeChart;
      /** Said instead of the read's empty sentence, for a read that knows more than "none". */
      readonly empty?: { readonly sentence: string; readonly action?: HomeAction };
      /** Said under the rows when the read could not look everywhere; never counted as one of them. */
      readonly partial?: { readonly sentence: string; readonly action: HomeAction };
      /**
       * Drawn once beside the sections however many show the read: the
       * records a count opened. Two sections each drawing it would open two.
       */
      readonly layer?: ReactNode;
    }
  | {
      readonly status: "unavailable" | "failed";
      readonly sentence: string;
      readonly action?: HomeAction;
    };

export const LOADING: HomeWidgetReading = { status: "loading" };

export function readyReading(
  rows: ReadonlyArray<HomeRow>,
  empty?: { readonly sentence: string; readonly action?: HomeAction },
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
 * supplies it, so a personal widget and Octant's say the same thing.
 */
export const HOME_READ_EMPTY_SENTENCES: { readonly [Read in HomeWidgetRead]: string } = {
  "waiting-requests": "Nothing is waiting for you.",
  "working-threads": "Nothing is working right now.",
  "finished-threads": "Nothing has finished since you looked.",
  "plan-usage": "No plan limits to show for this provider.",
  "pull-requests": "No open pull requests from you or waiting on your review.",
  "turns-by-hour": "No turns yet today.",
  "recent-threads": "Nothing to continue yet.",
  "open-issues": "No open issues.",
  "new-issues": "No new issues.",
  activity: "Nothing recorded in this period.",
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

/** A drawn row, and whether it has left its read while the list held it in place. */
export interface HeldRow {
  readonly row: HomeRow;
  readonly settled: boolean;
}

/**
 * The rows a list draws, at most `limit`. While the pointer is over the list
 * or focus is in it, the rows it drew keep their places: a row that left the
 * read (answered, or settled elsewhere) stays drawn as settled, and a row that
 * arrived goes under them or waits. Once the pointer and focus
 * leave, the read's own order comes back. So the next Approve never slides
 * under the pointer that pressed the last one.
 */
export function holdRows(
  drawn: ReadonlyArray<HeldRow>,
  next: ReadonlyArray<HomeRow>,
  holding: boolean,
  limit: number,
): ReadonlyArray<HeldRow> {
  if (!holding) return next.slice(0, limit).map((row) => ({ row, settled: false }));
  const byId = new Map(next.map((row) => [row.id, row]));
  const kept = drawn.map((held): HeldRow => {
    const current = byId.get(held.row.id);
    return current === undefined
      ? { row: held.row, settled: true }
      : { row: current, settled: false };
  });
  const placed = new Set(kept.map((held) => held.row.id));
  const arrived = next.filter((row) => !placed.has(row.id));
  return [...kept, ...arrived.map((row) => ({ row, settled: false }))].slice(0, limit);
}
