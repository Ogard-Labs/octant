import {
  canvasTableRowCells,
  canvasTableRowId,
  type CanvasBlock,
  type CanvasDeckBlock,
  type CanvasDeckBuild,
  type CanvasDeckBuildEntrance,
  type CanvasDeckSlide,
  type CanvasDeckSlideLayout,
} from "@octant/contracts/canvas";
import { readDesignFrameLayers } from "./canvasDesignLayerPolicy";

/**
 * The slide kit's pure half: what a slide may reveal step by step, what each
 * step shows, the rules a design slide's frame is drawn with, and the words a
 * slide asks its reader to read. Present, the picture exports, the share
 * viewer, and the preview checks all draw from these, so a slide reveals and
 * counts the same wherever it is shown.
 */

/** A slide is drawn at this size and scaled as one picture wherever it is shown. */
export const CANVAS_DECK_SLIDE_SIZE = { width: 1920, height: 1080 } as const;

/**
 * The words a slide may ask its reader to read before it stops being a slide
 * and starts being a page. Notes are the presenter's and never count.
 */
export const CANVAS_DECK_SLIDE_WORD_BUDGET = 60;

/** The smallest body text a slide may hold, in its own 1920x1080 pixels. */
export const CANVAS_DECK_MIN_BODY_TEXT_PX = 32;

/**
 * The safe margins of a slide, inside which every word sits: a projector or
 * a shared screen may crop the edge, and text against the edge reads as cut.
 */
export const CANVAS_DECK_SAFE_MARGIN = { x: 96, y: 72 } as const;

/** Where a reveal lands in the drawn block: the attribute and value that name it. */
export type CanvasDeckBuildAttribute =
  | "data-node-id"
  | "data-edge-id"
  | "data-group-id"
  | "data-series-id"
  | "data-row-id";

/** One element of a typed slide and the step at which it is shown. */
export interface CanvasDeckRevealTarget {
  readonly attribute: CanvasDeckBuildAttribute;
  readonly id: string;
  /** The build that shows it, counted from 1; an element no build names is never managed. */
  readonly step: number;
  readonly entrance: CanvasDeckBuildEntrance;
}

/** The chart types whose series are drawn as their own marks and can arrive one by one. */
const BUILDABLE_CHART_TYPES: ReadonlySet<string> = new Set([
  "line",
  "area",
  "scatter",
  "bar",
  "grouped-bar",
]);

/**
 * Everything a slide showing this block may name as a build: a design
 * frame's `data-octant-id` layers, a diagram's nodes, edges, and groups, the
 * other diagram kinds' nodes and edges, a chart's series, or a table's rows.
 * Any other kind reveals nothing step by step.
 */
export function canvasDeckBuildAnchors(
  block: CanvasBlock,
  frameHtml?: string,
): ReadonlySet<string> {
  switch (block.kind) {
    case "design":
      return new Set(
        frameHtml === undefined ? [] : readDesignFrameLayers(frameHtml).map((layer) => layer.id),
      );
    case "diagram":
      return new Set([
        ...block.nodes.map((node) => String(node.nodeId)),
        ...block.edges.map((edge) => String(edge.edgeId)),
        ...(block.groups ?? []).map((group) => String(group.groupId)),
      ]);
    case "sequence":
      return new Set([
        ...block.participants.map((participant) => String(participant.participantId)),
        ...block.messages.map((message) => String(message.messageId)),
      ]);
    case "state":
      return new Set([
        ...block.states.map((state) => String(state.stateId)),
        ...block.transitions.map((transition) => String(transition.transitionId)),
      ]);
    case "er":
      return new Set([
        ...block.entities.map((entity) => String(entity.entityId)),
        ...block.relationships.map((relationship) => String(relationship.relationshipId)),
      ]);
    case "swimlane":
      return new Set([
        ...block.steps.map((step) => String(step.stepId)),
        ...block.connections.map((connection) => String(connection.connectionId)),
      ]);
    case "mindmap":
      return new Set(block.nodes.map((node) => String(node.nodeId)));
    case "chart":
      return BUILDABLE_CHART_TYPES.has(block.chartType)
        ? new Set(block.series.map((series) => String(series.seriesId)))
        : new Set();
    case "table":
      return new Set(
        block.rows.flatMap((row) => {
          const id = canvasTableRowId(row);
          return id === undefined ? [] : [String(id)];
        }),
      );
    default:
      return new Set();
  }
}

/** Each anchor's step, counted from 1, and the entrance its build names. */
function buildSteps(
  builds: ReadonlyArray<CanvasDeckBuild>,
): ReadonlyMap<string, { readonly step: number; readonly entrance: CanvasDeckBuildEntrance }> {
  return new Map(
    builds.map((build, index) => [
      build.anchor,
      { step: index + 1, entrance: build.entrance ?? "appear" },
    ]),
  );
}

interface Connection {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

/**
 * Nodes and the edges between them. A node is shown at its own build. An
 * edge no build names is shown once both of its ends are, so an architecture
 * revealed tier by tier never draws a line to nothing.
 */
function graphTargets(
  nodes: ReadonlyArray<{ readonly id: string; readonly within?: string }>,
  edges: ReadonlyArray<Connection>,
  steps: ReturnType<typeof buildSteps>,
  groupStep: (groupId: string | undefined) => { step: number; entrance: CanvasDeckBuildEntrance },
): ReadonlyArray<CanvasDeckRevealTarget> {
  const nodeStep = new Map<string, { step: number; entrance: CanvasDeckBuildEntrance }>();
  for (const node of nodes) {
    nodeStep.set(node.id, steps.get(node.id) ?? groupStep(node.within));
  }
  const targets: CanvasDeckRevealTarget[] = [];
  for (const [id, reveal] of nodeStep) {
    if (reveal.step > 0) targets.push({ attribute: "data-node-id", id, ...reveal });
  }
  for (const edge of edges) {
    const own = steps.get(edge.id);
    const from = nodeStep.get(edge.from) ?? { step: 0, entrance: "appear" };
    const to = nodeStep.get(edge.to) ?? { step: 0, entrance: "appear" };
    const reveal = own ?? (from.step >= to.step ? from : to);
    if (reveal.step > 0) targets.push({ attribute: "data-edge-id", id: edge.id, ...reveal });
  }
  return targets;
}

/**
 * A drawn block reduced to what a reveal reads: its nodes (each with the
 * group it sits in), the edges between them, and its groups (each with the
 * group around it), or the series or branches a build shows on its own. A
 * shared block, which carries the same ids in its own shape, is read
 * through this too, so a share reveals exactly what Present does.
 */
export type CanvasDeckRevealShape =
  | {
      readonly kind: "graph";
      readonly nodes: ReadonlyArray<{ readonly id: string; readonly within?: string }>;
      readonly edges: ReadonlyArray<{
        readonly id: string;
        readonly from: string;
        readonly to: string;
      }>;
      readonly groups?: ReadonlyArray<{ readonly id: string; readonly parent?: string }>;
    }
  | { readonly kind: "branches"; readonly nodes: ReadonlyArray<string> }
  | { readonly kind: "series"; readonly series: ReadonlyArray<string> };

/**
 * The elements a reveal manages in a block of this shape, each with the
 * build that shows it. A group shown by a build shows what it holds and the
 * groups inside it; an edge no build names is shown once both its ends are;
 * a mind map's branch arrives with its topic.
 */
export function canvasDeckShapeRevealTargets(
  shape: CanvasDeckRevealShape,
  builds: ReadonlyArray<CanvasDeckBuild>,
): ReadonlyArray<CanvasDeckRevealTarget> {
  const steps = buildSteps(builds);
  const never = { step: 0, entrance: "appear" as const };
  switch (shape.kind) {
    case "graph": {
      const groups = shape.groups ?? [];
      const parentOf = new Map<string, string | undefined>(
        groups.map((group) => [group.id, group.parent]),
      );
      const groupStep = (groupId: string | undefined) => {
        let current = groupId;
        for (let depth = 0; current !== undefined && depth < 8; depth += 1) {
          const own = steps.get(current);
          if (own !== undefined) return own;
          current = parentOf.get(current);
        }
        return never;
      };
      const targets: CanvasDeckRevealTarget[] = [
        ...graphTargets(shape.nodes, shape.edges, steps, groupStep),
      ];
      for (const group of groups) {
        const reveal = groupStep(group.id);
        if (reveal.step > 0) targets.push({ attribute: "data-group-id", id: group.id, ...reveal });
      }
      return targets;
    }
    case "branches": {
      const targets: CanvasDeckRevealTarget[] = [];
      for (const id of shape.nodes) {
        const reveal = steps.get(id);
        if (reveal === undefined) continue;
        targets.push({ attribute: "data-node-id", id, ...reveal });
        targets.push({ attribute: "data-edge-id", id, ...reveal });
      }
      return targets;
    }
    case "series":
      return shape.series.flatMap((id) => {
        const reveal = steps.get(id);
        return reveal === undefined
          ? []
          : [{ attribute: "data-series-id" as const, id, ...reveal }];
      });
  }
}

/**
 * The elements of a typed slide a reveal manages, each with the build that
 * shows it. An element no build reaches is always shown, so a slide with
 * three builds over a dozen nodes reveals three and draws the rest at once.
 */
export function canvasDeckRevealTargets(
  block: CanvasBlock,
  builds: ReadonlyArray<CanvasDeckBuild>,
): ReadonlyArray<CanvasDeckRevealTarget> {
  const steps = buildSteps(builds);
  switch (block.kind) {
    case "diagram": {
      const groups = block.groups ?? [];
      const groupOf = new Map<string, string>();
      for (const group of groups)
        for (const nodeId of group.nodeIds) groupOf.set(nodeId, group.groupId);
      return canvasDeckShapeRevealTargets(
        {
          kind: "graph",
          nodes: block.nodes.map((node) => {
            const within = groupOf.get(node.nodeId);
            return within === undefined ? { id: node.nodeId } : { id: node.nodeId, within };
          }),
          edges: block.edges.map((edge) => ({
            id: edge.edgeId,
            from: edge.source,
            to: edge.target,
          })),
          groups: groups.map((group) =>
            group.parentGroupId === undefined
              ? { id: group.groupId }
              : { id: group.groupId, parent: group.parentGroupId },
          ),
        },
        builds,
      );
    }
    case "sequence":
      return canvasDeckShapeRevealTargets(
        {
          kind: "graph",
          nodes: block.participants.map((participant) => ({ id: participant.participantId })),
          edges: block.messages.map((message) => ({
            id: message.messageId,
            from: message.from,
            to: message.to,
          })),
        },
        builds,
      );
    case "state":
      return canvasDeckShapeRevealTargets(
        {
          kind: "graph",
          nodes: block.states.map((state) => ({ id: state.stateId })),
          edges: block.transitions.map((transition) => ({
            id: transition.transitionId,
            from: transition.source,
            to: transition.target,
          })),
        },
        builds,
      );
    case "er":
      return canvasDeckShapeRevealTargets(
        {
          kind: "graph",
          nodes: block.entities.map((entity) => ({ id: entity.entityId })),
          edges: block.relationships.map((relationship) => ({
            id: relationship.relationshipId,
            from: relationship.source,
            to: relationship.target,
          })),
        },
        builds,
      );
    case "swimlane":
      return canvasDeckShapeRevealTargets(
        {
          kind: "graph",
          nodes: block.steps.map((step) => ({ id: step.stepId })),
          edges: block.connections.map((connection) => ({
            id: connection.connectionId,
            from: connection.source,
            to: connection.target,
          })),
        },
        builds,
      );
    case "mindmap":
      return canvasDeckShapeRevealTargets(
        { kind: "branches", nodes: block.nodes.map((node) => node.nodeId) },
        builds,
      );
    case "chart":
      return canvasDeckShapeRevealTargets(
        { kind: "series", series: block.series.map((series) => series.seriesId) },
        builds,
      );
    case "table":
      return block.rows.flatMap((row) => {
        const id = canvasTableRowId(row);
        const reveal = id === undefined ? undefined : steps.get(id);
        return id === undefined || reveal === undefined
          ? []
          : [{ attribute: "data-row-id" as const, id: String(id), ...reveal }];
      });
    default:
      return [];
  }
}

/** How an element stands at a step: still hidden, arriving with this step, or already shown. */
export type CanvasDeckRevealState = "hidden" | "entering" | "shown";

/**
 * Where a target stands once `step` builds are shown. The step a picture or a
 * share draws is the last one, so nothing is hidden there.
 */
export function canvasDeckRevealState(
  target: CanvasDeckRevealTarget,
  step: number,
): CanvasDeckRevealState {
  if (target.step > step) return "hidden";
  return target.step === step ? "entering" : "shown";
}

/** How many steps a slide takes before Present moves on: one per build. */
export function canvasDeckSlideSteps(slide: Pick<CanvasDeckSlide, "builds">): number {
  return slide.builds?.length ?? 0;
}

// An anchor is a token of letters, digits, `.`, `_`, `:`, and `-`, so it needs
// no escaping inside a quoted attribute selector; anything else is left out.
const SAFE_ANCHOR = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * The rules a design slide's frame is drawn with when it has builds. The host
 * sets `data-octant-step` on the frame's root as Present steps, and each
 * anchor is hidden until its step is reached; the kit's keyframes draw its
 * entrance. With no step set, as in a picture, a PDF, or a share, every
 * anchor is shown, so the slide's final state is what every export draws.
 */
export function canvasDeckBuildStyles(builds: ReadonlyArray<CanvasDeckBuild>): string {
  const rules: string[] = [];
  builds.forEach((build, index) => {
    if (!SAFE_ANCHOR.test(build.anchor)) return;
    const step = index + 1;
    const anchor = `[data-octant-id="${build.anchor}"]`;
    const before = Array.from({ length: step }, (_, at) => `[data-octant-step="${String(at)}"]`);
    rules.push(`:root:is(${before.join(", ")}) ${anchor} { visibility: hidden; animation: none; }`);
    rules.push(
      `:root[data-octant-step="${String(step)}"] ${anchor} { animation: oct-build-${build.entrance ?? "appear"} var(--oct-build-duration) var(--oct-build-ease) both; }`,
    );
  });
  return rules.join("\n");
}

/**
 * The slide's position as the page's `--oct-slide-label` token: "3 / 12".
 * Digits, spaces, and a slash only, so it is safe in a declaration.
 */
export function canvasDeckSlideLabel(position: number, count: number): string {
  const at = Math.max(1, Math.trunc(position));
  const of = Math.max(at, Math.trunc(count));
  return `${String(at)} / ${String(of)}`;
}

/** The token declaration a design slide's page is given, so its footer counts without script. */
export function canvasDeckSlideLabelStyle(position: number, count: number): string {
  return `:root { --oct-slide-label: "${canvasDeckSlideLabel(position, count)}"; }`;
}

/** The layout a slide of this kind suits best when the author names none. */
export function canvasDeckDefaultLayout(kind: string): CanvasDeckSlideLayout | undefined {
  if (kind === "design") return undefined;
  if (kind === "metric") return "big-number";
  if (kind === "image") return "full-bleed";
  return "headline";
}

/** The layout a typed slide is drawn in: its own, else the one its kind suits. */
export function canvasDeckSlideLayout(
  slide: Pick<CanvasDeckSlide, "layout">,
  kind: string,
): CanvasDeckSlideLayout | undefined {
  return kind === "design" ? undefined : (slide.layout ?? canvasDeckDefaultLayout(kind));
}

function words(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/**
 * The words a slide asks its reader to read: a design frame's text, or a
 * typed slide's title and takeaway with the text its block writes out. Notes
 * are the presenter's and never count.
 */
export function canvasDeckSlideWords(
  slide: Pick<CanvasDeckSlide, "title" | "takeaway" | "frameId">,
  block: CanvasBlock,
): number {
  if (block.kind === "design") {
    const frame = block.frames.find(
      (candidate) => String(candidate.frameId) === String(slide.frameId),
    );
    if (frame === undefined) return 0;
    const text = frame.html
      .replace(/<(style|script)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&[a-z#0-9]+;/gi, " ");
    return words(text);
  }
  const own = words(`${slide.title ?? ""} ${slide.takeaway ?? ""}`);
  return own + words(slideBlockText(block).join(" "));
}

type Shown = string | number | boolean | null | undefined;

/**
 * The text a typed slide's block draws for its reader: a table's headings and
 * cells, a chart's titles and series, a diagram's labels, a metric's label,
 * value, and caption, and so on. Ids, tones, and an image's alt text, which
 * is read aloud rather than seen, are not counted.
 */
function slideBlockText(block: CanvasBlock): ReadonlyArray<Shown> {
  switch (block.kind) {
    case "rich-text":
      return [block.text];
    case "metric":
      return [block.label, block.value, block.unit, block.caption];
    case "progress":
      return [block.label, block.detail];
    case "status":
      return [block.label, block.value];
    case "table":
      return [
        ...block.columns.map((column) => column.label),
        ...block.rows.flatMap((row) => canvasTableRowCells(row)),
      ];
    case "chart":
      return [
        block.title,
        block.subtitle,
        block.unit,
        ...block.series.flatMap((series) => [
          series.label,
          ...series.points.map((point) => point.note),
        ]),
        // A category is drawn once on its axis, however many series it holds.
        ...new Set(
          block.series.flatMap((series) =>
            series.points.flatMap((point) => (typeof point.x === "string" ? [point.x] : [])),
          ),
        ),
        ...(block.referenceLines ?? []).map((line) => line.label),
      ];
    case "diagram":
      return [
        ...block.nodes.flatMap((node) => [node.label, node.detail]),
        ...block.edges.map((edge) => edge.label),
        ...(block.groups ?? []).map((group) => group.label),
      ];
    case "sequence":
      return [
        ...block.participants.map((participant) => participant.label),
        ...block.messages.map((message) => message.label),
        ...(block.notes ?? []).map((note) => note.text),
      ];
    case "state":
      return [
        ...block.states.map((state) => state.label),
        ...block.transitions.map((transition) => transition.label),
      ];
    case "er":
      return [
        ...block.entities.flatMap((entity) => [
          entity.label,
          ...entity.attributes.flatMap((attribute) => [attribute.name, attribute.type]),
        ]),
        ...block.relationships.map((relationship) => relationship.label),
      ];
    case "swimlane":
      return [
        ...block.lanes.map((lane) => lane.label),
        ...block.steps.map((step) => step.label),
        ...block.connections.map((connection) => connection.label),
      ];
    case "mindmap":
      return block.nodes.map((node) => node.label);
    case "whiteboard":
      return [
        block.title,
        ...(block.sections ?? []).map((section) => section.label),
        ...block.items.map((item) =>
          item.type === "image" ? undefined : item.type === "shape" ? item.label : item.text,
        ),
        ...(block.connectors ?? []).map((connector) => connector.label),
      ];
    case "mockup":
      return [block.title, ...block.nodes.flatMap((node) => [node.label, node.value])];
    case "plan":
      return [
        block.title,
        ...block.phases.map((phase) => phase.title),
        ...block.tasks.map((task) => task.title),
      ];
    case "map":
      return [
        block.title,
        block.subtitle,
        ...block.markers.map((marker) => marker.label),
        ...(block.routes ?? []).map((route) => route.label),
      ];
    case "image":
      return [block.title, block.caption];
    case "math":
      return block.layout === "display"
        ? [block.caption]
        : block.runs.map((run) => ("text" in run ? run.text : undefined));
    default:
      return [];
  }
}

/** A deck's slides in order, each with the block it shows, skipping any that name nothing. */
export function canvasDeckSlideBlocks(
  deck: Pick<CanvasDeckBlock, "slides">,
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<{ readonly slide: CanvasDeckSlide; readonly block: CanvasBlock }> {
  const byId = new Map(blocks.map((candidate) => [String(candidate.blockId), candidate]));
  return deck.slides.flatMap((slide) => {
    const block = byId.get(String(slide.blockId));
    return block === undefined ? [] : [{ slide, block }];
  });
}

/**
 * The name a slide goes by where it is listed rather than seen: a PowerPoint
 * file's outline and a screen reader. Its own title, else its frame's or its
 * block's (a heading's text, a metric's label), else its place in the deck.
 */
export function canvasDeckSlideTitle(
  entry: { readonly slide: CanvasDeckSlide; readonly block: CanvasBlock },
  position: number,
): string {
  const { slide, block } = entry;
  if (slide.title !== undefined) return slide.title;
  if (block.kind === "design") {
    const frame =
      block.frames.find((candidate) => String(candidate.frameId) === String(slide.frameId)) ??
      block.frames[0];
    if (frame !== undefined) return frame.title;
  }
  if (block.kind === "heading") return block.text;
  if (block.kind === "metric") return block.label;
  const own = (block as { readonly title?: unknown }).title;
  if (typeof own === "string" && own.trim().length > 0) return own;
  return `Slide ${String(position)}`;
}

/** The most nodes a diagram slide carries before it reads as a chart of everything. */
export const CANVAS_DECK_DIAGRAM_MAX_NODES = 12;

/** The most crossing lines a diagram slide carries before the eye loses the path. */
export const CANVAS_DECK_DIAGRAM_MAX_CROSSINGS = 2;

/** The most nodes a diagram in a document keeps readable at its drawn size. */
export const CANVAS_DIAGRAM_READABLE_NODES = 30;

/** The most crossing lines a diagram in a document carries before it wants splitting or regrouping. */
export const CANVAS_DIAGRAM_MAX_CROSSINGS = 6;

type Point = { readonly x: number; readonly y: number };

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const turn = (p: Point, q: Point, r: Point) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = turn(c, d, a);
  const d2 = turn(c, d, b);
  const d3 = turn(a, b, c);
  const d4 = turn(a, b, d);
  // Proper crossings only: lines that meet at a shared end or touch are not counted.
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * How many times the drawn lines of a laid-out diagram cross one another. Two
 * lines that share an end never count, since they meet at a node by design.
 */
export function canvasDiagramCrossings(
  edges: ReadonlyArray<{
    readonly source: string;
    readonly target: string;
    readonly points: ReadonlyArray<Point>;
  }>,
): number {
  let crossings = 0;
  for (let first = 0; first < edges.length; first += 1) {
    const a = edges[first];
    if (a === undefined) continue;
    for (let second = first + 1; second < edges.length; second += 1) {
      const b = edges[second];
      if (b === undefined) continue;
      if (
        a.source === b.source ||
        a.source === b.target ||
        a.target === b.source ||
        a.target === b.target
      ) {
        continue;
      }
      let crossed = false;
      for (let i = 0; i + 1 < a.points.length && !crossed; i += 1) {
        for (let j = 0; j + 1 < b.points.length && !crossed; j += 1) {
          const [p, q, r, s] = [a.points[i], a.points[i + 1], b.points[j], b.points[j + 1]];
          if (p !== undefined && q !== undefined && r !== undefined && s !== undefined) {
            crossed = segmentsCross(p, q, r, s);
          }
        }
      }
      if (crossed) crossings += 1;
    }
  }
  return crossings;
}
