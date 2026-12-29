import type { CanvasDefinition } from "@octant/contracts/canvas";

type Block = CanvasDefinition["blocks"][number];

/** What a Canvas mostly is, which also picks its colour in the colour style. */
export type CanvasDigestKind =
  | "plan"
  | "chart"
  | "numbers"
  | "diagram"
  | "mockup"
  | "table"
  | "document";

export interface CanvasDigest {
  readonly kind: CanvasDigestKind;
  /** The kind in the person's words: "Plan", "Chart". */
  readonly label: string;
  /** Short facts read off the content, most useful first. */
  readonly facts: ReadonlyArray<string>;
  /** A plan's progress, for the bar under its row. */
  readonly progress?: { readonly done: number; readonly total: number };
}

/**
 * A one-line read of a Canvas, from its own blocks: a plan says how many
 * tasks and which comes next, a chart what it plots, a table how many rows.
 * It only ever counts or quotes what the document holds; it never infers.
 */
export function canvasDigest(definition: CanvasDefinition): CanvasDigest {
  const blocks = definition.blocks;
  const plans = blocks.filter(
    (block): block is Extract<Block, { kind: "plan" }> => block.kind === "plan",
  );
  if (plans.length > 0) {
    const tasks = plans.flatMap((plan) => plan.tasks);
    const done = tasks.filter((task) => task.status === "done").length;
    const next =
      tasks.find((task) => task.status === "doing") ??
      tasks.find((task) => task.status === "todo" || task.status === "blocked");
    return {
      kind: "plan",
      label: "Plan",
      facts: [
        `${String(tasks.length)} ${tasks.length === 1 ? "task" : "tasks"}`,
        ...(next === undefined ? [] : [`next: ${next.title}`]),
      ],
      progress: { done, total: tasks.length },
    };
  }
  // A deck is what the reader opens, whatever its slides show: its mockup
  // slide read as "Mockup · phone screen".
  const deck = blocks.find(
    (block): block is Extract<Block, { kind: "deck" }> => block.kind === "deck",
  );
  if (deck !== undefined) {
    const count = deck.slides.length;
    return {
      kind: "mockup",
      label: "Slides",
      facts: [`${String(count)} ${count === 1 ? "slide" : "slides"}`],
    };
  }
  const chart = blocks.find(
    (block): block is Extract<Block, { kind: "chart" }> => block.kind === "chart",
  );
  // One chart in a written page is not what the page is.
  const charts = blocks.filter((block) => block.kind === "chart").length;
  const content = blocks.filter(
    (block) => block.kind !== "heading" && block.kind !== "divider",
  ).length;
  if (chart !== undefined && charts * 2 >= content) {
    const series = chart.series;
    // A sankey plots flows rather than series, so it counts those.
    const flows = chart.links?.length ?? 0;
    return {
      kind: "chart",
      label: "Chart",
      facts:
        chart.chartType === "sankey"
          ? [`${String(flows)} ${flows === 1 ? "flow" : "flows"}`]
          : series.length === 1
            ? [series[0]?.label ?? ""].filter((fact) => fact !== "")
            : [`${String(series.length)} series`],
    };
  }
  const metrics = blocks.filter((block) => block.kind === "metric").length;
  if (metrics > 0 && metrics * 2 >= blocks.length) {
    return { kind: "numbers", label: "Numbers", facts: [`${String(metrics)} figures`] };
  }
  const map = blocks.find(
    (block): block is Extract<Block, { kind: "map" }> => block.kind === "map",
  );
  if (map !== undefined) {
    const stops = map.markers.length;
    const routes = map.routes?.length ?? 0;
    return {
      kind: "diagram",
      label: "Map",
      facts: [
        `${String(stops)} ${stops === 1 ? "stop" : "stops"}`,
        ...(routes > 0 ? [`${String(routes)} ${routes === 1 ? "route" : "routes"}`] : []),
      ],
    };
  }
  const board = blocks.find(
    (block): block is Extract<Block, { kind: "whiteboard" }> => block.kind === "whiteboard",
  );
  if (board !== undefined) {
    const notes = board.items.filter((item) => item.type === "note").length;
    const sections = board.sections?.length ?? 0;
    return {
      kind: "diagram",
      label: "Whiteboard",
      facts: [
        `${String(notes)} ${notes === 1 ? "note" : "notes"}`,
        ...(sections > 0 ? [`${String(sections)} ${sections === 1 ? "section" : "sections"}`] : []),
      ],
    };
  }
  if (
    blocks.some(
      (block) =>
        block.kind === "diagram" ||
        block.kind === "sequence" ||
        block.kind === "state" ||
        block.kind === "er" ||
        block.kind === "swimlane" ||
        block.kind === "mindmap",
    )
  ) {
    return { kind: "diagram", label: "Diagram", facts: [] };
  }
  const design = blocks.find(
    (block): block is Extract<Block, { kind: "design" }> => block.kind === "design",
  );
  if (design !== undefined && design.size === "document") {
    return { kind: "document", label: "Document", facts: [] };
  }
  if (design !== undefined) {
    const count = design.frames.length;
    const slides = design.size === "slide";
    return {
      kind: "mockup",
      label: slides ? "Slides" : "Design",
      facts: [
        slides
          ? `${String(count)} ${count === 1 ? "slide" : "slides"}`
          : `${String(count)} ${design.size} ${count === 1 ? "screen" : "screens"}`,
      ],
    };
  }
  const mockup = blocks.find(
    (block): block is Extract<Block, { kind: "mockup" }> => block.kind === "mockup",
  );
  if (mockup !== undefined) {
    const device = mockup.device.replace("-", " ");
    const variants = mockup.variants?.length ?? 0;
    return {
      kind: "mockup",
      label: "Mockup",
      facts: [variants === 0 ? `${device} screen` : `${String(variants)} ${device} variants`],
    };
  }
  const table = blocks.find(
    (block): block is Extract<Block, { kind: "table" }> => block.kind === "table",
  );
  if (table !== undefined && blocks.length <= 3) {
    return {
      kind: "table",
      label: "Table",
      facts: [`${String(table.rows.length)} ${table.rows.length === 1 ? "row" : "rows"}`],
    };
  }
  const sections = blocks.filter((block) => block.kind === "heading").length;
  return {
    kind: "document",
    label: "Document",
    facts: sections > 1 ? [`${String(sections)} sections`] : [],
  };
}
