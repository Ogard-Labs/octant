import type { HomeWidgetRead } from "@octant/contracts/home-widgets";
import { OctantSpinner } from "../../ui/base/OctantSpinner";
import { DOT_GRID_FINE, dotBar, dotRows } from "../../ui/dotBar";
import { DotMeter } from "../../ui/DotMeter";
import {
  CalendarClock,
  Folder,
  Forward,
  GitBranch,
  Issue,
  MessageSquare,
  Monitor,
  Pin,
  Radio,
  StateFailed,
  StateFinished,
  StateLater,
  StateNeedsYou,
  type IconComponent,
} from "../../ui/icons";

/** One example line: its mark, its words and the short fact at its end. */
interface PreviewRow {
  readonly mark: IconComponent | "dot";
  readonly tone?: "held" | "progress" | "positive" | "negative";
  readonly title: string;
  readonly end: string;
}

type Preview =
  | { readonly kind: "rows"; readonly rows: ReadonlyArray<PreviewRow> }
  | {
      readonly kind: "meters";
      readonly meters: ReadonlyArray<{ readonly name: string; readonly left: number }>;
    }
  | { readonly kind: "bars"; readonly bars: ReadonlyArray<number> }
  | {
      readonly kind: "counts";
      readonly counts: ReadonlyArray<{ readonly value: string; readonly words: string }>;
    };

const pullRequest = (number: number) => `#${String(number)}`;

function rows(...listed: ReadonlyArray<PreviewRow>): Preview {
  return { kind: "rows", rows: listed };
}

/** How many rows of dots a preview's tallest bar has. */
const PREVIEW_ROWS = 17;

/**
 * What each widget looks like with something in it. The lines are examples,
 * the same for everybody: a preview reads nothing, since asking every source
 * only to show what could be added would be eighteen requests nobody made.
 */
const PREVIEWS: { readonly [Read in HomeWidgetRead]: Preview } = {
  "waiting-requests": rows(
    { mark: StateNeedsYou, tone: "held", title: "Round the order total", end: "Allow once" },
    { mark: StateNeedsYou, tone: "held", title: "Publish the guide", end: "Allow once" },
  ),
  "working-threads": rows(
    { mark: "dot", title: "Speed up product search", end: "12m" },
    { mark: "dot", title: "Move the queue to a worker", end: "26m" },
  ),
  "finished-threads": rows(
    { mark: StateFinished, tone: "positive", title: "Tidy the settings pages", end: "Review" },
    { mark: StateFinished, tone: "positive", title: "Draft the first chapter", end: "Open" },
  ),
  "plan-usage": {
    kind: "meters",
    meters: [
      { name: "5 hours", left: 62 },
      { name: "Week", left: 85 },
    ],
  },
  "pull-requests": rows(
    { mark: StateFinished, tone: "positive", title: "Onboarding chapter", end: pullRequest(2140) },
    { mark: StateLater, tone: "held", title: "Webhook backoff", end: pullRequest(2096) },
  ),
  "turns-by-hour": { kind: "bars", bars: [10, 0, 24, 48, 82, 64, 100, 36, 58, 20, 0, 12] },
  "recent-threads": rows(
    { mark: MessageSquare, title: "Compare two databases", end: "2d" },
    { mark: MessageSquare, title: "Names for the release", end: "4d" },
  ),
  "open-issues": rows(
    { mark: Issue, tone: "positive", title: "Export skips empty rows", end: "#88" },
    { mark: Issue, tone: "positive", title: "Dates shift by a day", end: "#71" },
  ),
  "new-issues": rows(
    { mark: Issue, tone: "positive", title: "Search misses accents", end: "9m" },
    { mark: Issue, tone: "positive", title: "Menu opens off screen", end: "2h" },
  ),
  activity: {
    kind: "counts",
    counts: [
      { value: "12", words: "pull requests merged" },
      { value: "3", words: "issues closed" },
    ],
  },
  "local-servers": rows(
    { mark: Radio, tone: "positive", title: "Storefront", end: ":5173" },
    { mark: Radio, tone: "positive", title: "Guide", end: ":4321" },
  ),
  computers: rows(
    { mark: Monitor, title: "Studio", end: "2 agents" },
    { mark: Monitor, title: "Laptop", end: "Idle" },
  ),
  automations: rows(
    { mark: CalendarClock, title: "Morning triage", end: "Finished" },
    { mark: CalendarClock, title: "Dependency audit", end: "Finished" },
  ),
  handovers: rows(
    { mark: Forward, title: "Fix the invoice email", end: "Continue" },
    { mark: Forward, title: "Offline map tiles", end: "Continue" },
  ),
  "failing-checks": rows(
    { mark: StateFailed, tone: "negative", title: "typecheck", end: pullRequest(2096) },
    { mark: StateFailed, tone: "negative", title: "cart tests", end: "main" },
  ),
  "your-repositories": rows(
    { mark: Folder, title: "design-kit", end: "Clone" },
    { mark: Folder, title: "field-notes", end: "Clone" },
  ),
  "branches-to-push": rows(
    { mark: GitBranch, title: "feature/rounding", end: "2 ahead" },
    { mark: GitBranch, title: "main", end: "1 ahead" },
  ),
  "routines-due-today": rows(
    { mark: CalendarClock, title: "Morning triage", end: "10:30" },
    { mark: CalendarClock, title: "Dependency audit", end: "15:00" },
  ),
  "pinned-threads": rows(
    { mark: Pin, title: "Release checklist", end: "18m" },
    { mark: Pin, title: "Weekly notes", end: "3d" },
  ),
};

/**
 * A widget as it looks on Home, drawn small and out of reach. Decorative: the
 * card's own words say what the widget shows.
 */
export function HomeWidgetPreview(props: { readonly read: HomeWidgetRead | "canvas-block" }) {
  return (
    <span aria-hidden="true" className="home-preview">
      {props.read === "canvas-block" ? (
        <PreviewLine row={{ mark: Pin, title: "A block of an artifact", end: "" }} />
      ) : (
        <PreviewBody preview={PREVIEWS[props.read]} />
      )}
    </span>
  );
}

function PreviewBody(props: { readonly preview: Preview }) {
  const { preview } = props;
  switch (preview.kind) {
    case "rows":
      return preview.rows.map((row) => <PreviewLine key={row.title} row={row} />);
    case "meters":
      return preview.meters.map((meter) => (
        <span className="home-preview__meter" key={meter.name}>
          <span className="home-preview__title">{meter.name}</span>
          <span className="home-preview__end">{`${String(meter.left)}% left`}</span>
          <DotMeter className="home-preview__track" share={meter.left / 100} />
        </span>
      ));
    case "bars":
      return (
        <span className="home-preview__bars">
          {preview.bars.map((height, hour) => (
            <span
              className="dot-bar"
              key={hour}
              style={dotBar(DOT_GRID_FINE, dotRows(height / 100, PREVIEW_ROWS))}
            />
          ))}
        </span>
      );
    case "counts":
      return preview.counts.map((count) => (
        <span className="home-preview__count" key={count.words}>
          <strong>{count.value}</strong> {count.words}
        </span>
      ));
  }
}

function PreviewLine(props: { readonly row: PreviewRow }) {
  const { mark: Mark, tone, title, end } = props.row;
  return (
    <span className="home-preview__row">
      <span className="home-section__row-glyph" data-tone={Mark === "dot" ? "progress" : tone}>
        {Mark === "dot" ? <OctantSpinner /> : <Mark size={16} />}
      </span>
      <span className="home-preview__title">{title}</span>
      <span className="home-preview__end">{end}</span>
    </span>
  );
}
