import {
  canvasChartStoryAxis,
  canvasChartStoryRangeTest,
  type CanvasChartStoryAxis,
  type CanvasChartStoryStep,
} from "@octant/contracts/canvas";

/**
 * How a chart's data story sets the chart's state at each step, worked out
 * from the chart's typed fields alone, so the window, print, the HTML and
 * PDF export, and a public link draw the same states in the same order.
 *
 * A step's state is the chart as written, zoomed to the readings inside its
 * `range`, with its `note` written on one reading (taking the place of that
 * reading's own note), and with the series outside its `highlight` drawn in
 * the muted ink. Nothing else about the chart changes from step to step: its
 * type, its axis rules, its unit, and its reference lines stay as written, so
 * the reader follows one chart through the story rather than a new one per
 * step.
 */

interface StoryPoint {
  readonly x: number | string;
  readonly note?: string | undefined;
}

interface StorySeries {
  readonly seriesId: string;
  readonly label: string;
  readonly points: readonly [StoryPoint, ...StoryPoint[]];
}

interface StoryChart {
  readonly series: ReadonlyArray<StorySeries>;
  readonly story?: ReadonlyArray<CanvasChartStoryStep> | undefined;
}

export interface CanvasChartStoryState<B> {
  readonly step: CanvasChartStoryStep;
  /** The step's place in the story, from zero. */
  readonly index: number;
  /** The chart as the step draws it. */
  readonly block: B;
  /** The series drawn in their own hue; undefined draws every series in its own. */
  readonly highlight: ReadonlySet<string> | undefined;
}

/** Every state of a chart's story, in the order the reader meets them. */
export function canvasChartStoryStates<B extends StoryChart>(
  block: B,
): ReadonlyArray<CanvasChartStoryState<B>> {
  // The axis is read once a chart and each range once a step, so a story
  // over a long chart costs its readings once a step rather than their square.
  const axis = canvasChartStoryAxis(block.series);
  return (block.story ?? []).map((step, index) => storyState(block, axis, step, index));
}

/** The chart as one step of its story draws it. */
export function canvasChartStoryState<B extends StoryChart>(
  block: B,
  step: CanvasChartStoryStep,
  index: number,
): CanvasChartStoryState<B> {
  return storyState(block, canvasChartStoryAxis(block.series), step, index);
}

function storyState<B extends StoryChart>(
  block: B,
  axis: CanvasChartStoryAxis,
  step: CanvasChartStoryStep,
  index: number,
): CanvasChartStoryState<B> {
  const range = step.range;
  const note = step.note;
  const holds = range === undefined ? undefined : canvasChartStoryRangeTest(axis, range);
  const series = block.series.map((item): StorySeries => {
    const kept = holds === undefined ? item.points : item.points.filter((point) => holds(point.x));
    const noted =
      note === undefined || note.seriesId !== item.seriesId
        ? kept
        : kept.map((point) =>
            sameCategory(point.x, note.x) ? { ...point, note: note.text } : point,
          );
    const [first, ...rest] = noted;
    // The policy keeps a reading of every series inside a range; a chart
    // that reaches here without one still draws its series whole.
    return first === undefined ? item : { ...item, points: [first, ...rest] };
  });
  const highlight =
    step.highlight === undefined ? undefined : new Set<string>(step.highlight.map(String));
  // Each point keeps every field it carries, so the state is the chart's own
  // type with fewer readings and one more note.
  return { step, index, block: { ...block, series } as B, highlight };
}

/**
 * What a step does to the chart, in words: the series it highlights, the
 * range it zooms to, and the note it writes. It follows the step's own text
 * in an export and a public link, and names the picture's state to a screen
 * reader, so the state never rests on colour or position alone.
 */
export function canvasChartStoryStateReading(
  block: {
    readonly series: ReadonlyArray<{ readonly seriesId: string; readonly label: string }>;
  },
  step: CanvasChartStoryStep,
): string {
  const names = new Map(block.series.map((item) => [String(item.seriesId), item.label]));
  const parts: Array<string> = [];
  if (step.highlight !== undefined) {
    const labels = step.highlight.map((seriesId) => names.get(String(seriesId)) ?? seriesId);
    parts.push(`Highlights ${joinNames(labels)}.`);
  }
  if (step.range !== undefined) {
    parts.push(`Shows ${String(step.range.from)} through ${String(step.range.to)}.`);
  }
  if (step.note !== undefined) {
    const name = names.get(String(step.note.seriesId)) ?? step.note.seriesId;
    parts.push(`Notes ${name} at ${String(step.note.x)}: ${step.note.text}`);
  }
  return parts.length === 0 ? "Shows every reading." : parts.join(" ");
}

function joinNames(labels: ReadonlyArray<string>): string {
  if (labels.length <= 1) return labels.join("");
  if (labels.length === 2) return `${labels[0] ?? ""} and ${labels[1] ?? ""}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1] ?? ""}`;
}

function sameCategory(left: number | string, right: number | string): boolean {
  return typeof left === typeof right && left === right;
}
