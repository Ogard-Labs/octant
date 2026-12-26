import { CanvasDocumentRecipe } from "@octant/contracts/canvas-document-recipe";
import { Schema } from "effect";

/**
 * The host's own recipes as the chooser reads them: id, name, line and the
 * kinds each one opens with. Kept here because the renderer imports no host code.
 */
const RECIPE_ROWS: ReadonlyArray<
  readonly [id: string, title: string, summary: string, skeleton: string]
> = [
  [
    "implementation-plan",
    "Implementation plan",
    "Goal, phased tasks with status, risks, and what done means.",
    "heading rich-text heading plan heading rich-text callout",
  ],
  [
    "memo",
    "Memo",
    "A one-page memo or report: the summary, the facts, the detail, and the ask.",
    "heading rich-text heading key-value heading table heading callout",
  ],
  [
    "audit-report",
    "Audit report",
    "Scope, the overall result, findings with evidence, and what remains open.",
    "heading rich-text heading status heading table rich-text",
  ],
  [
    "code-review",
    "Code review",
    "What a change does, findings by severity, the diff, and follow-ups.",
    "heading rich-text heading table heading diff heading rich-text",
  ],
  [
    "research-brief",
    "Research brief",
    "The question, sources, an options matrix, and a recommendation.",
    "heading rich-text heading table heading comparison-matrix heading rich-text",
  ],
  [
    "postmortem",
    "Postmortem",
    "What happened, a timeline, impact, causes, and the actions that follow.",
    "heading rich-text heading timeline heading metric heading diagram heading plan",
  ],
  [
    "repository-map",
    "Repository map",
    "A treemap of the codebase by size and recent edits, with notes.",
    "heading treemap heading rich-text",
  ],
  [
    "design-prototype",
    "Design prototype",
    "Clickable screens at phone, tablet, or desktop size, with notes.",
    "design heading rich-text",
  ],
  [
    "data-deck",
    "Data deck",
    "A presentation that mixes the key numbers and screens as slides, in order.",
    "metric chart deck",
  ],
  [
    "app-flow",
    "App flow",
    "Screens of an app or site connected by their transitions on a board.",
    "mockup flow",
  ],
  [
    "website-redesign",
    "Website redesign",
    "The current page as captured, beside a redesigned version, with the reasons.",
    "design heading rich-text",
  ],
  ["slide-deck", "Slide deck", "One slide-size frame per slide, in order.", "design"],
  [
    "data-model",
    "Data model",
    "Entities, attributes, and relationships, with what is out of scope.",
    "heading rich-text er rich-text",
  ],
  [
    "spreadsheet-model",
    "Spreadsheet model",
    "Multi-sheet formula workbook with assumptions, linked charts, and summary notes.",
    "heading rich-text spreadsheet chart",
  ],
  [
    "architecture-review",
    "Architecture review",
    "Context, the options weighed in a matrix, the decision, and its consequences.",
    "heading rich-text heading comparison-matrix heading status rich-text heading rich-text",
  ],
  [
    "design-spec",
    "Design spec",
    "The problem, goals and non-goals, the design, and its open questions.",
    "heading rich-text heading key-value heading rich-text diagram heading table",
  ],
  [
    "architecture-diagram",
    "Architecture diagram",
    "The system as grouped tiers, one flow through it, and the decisions that shaped it.",
    "heading rich-text diagram heading sequence heading table",
  ],
  [
    "dashboard",
    "Dashboard",
    "Headline metrics, a trend chart, a ranking, and what needs attention.",
    "metric metric chart bar-list status callout",
  ],
  [
    "article",
    "Article",
    "A finished article in the workspace theme: a title, a lede, and sections.",
    "design:document",
  ],
  [
    "design-brief",
    "Design brief",
    "A product or game brief: the pitch, then its areas in tabs with numbers, flows, and a plan.",
    "design:document tabs metric diagram table plan callout",
  ],
  [
    "design-system",
    "Design system",
    "Colour, type, spacing, and components shown as a themed document, with a token table.",
    "design:document heading table heading rich-text",
  ],
  [
    "ui-kit",
    "UI kit",
    "Design tokens as a table, and a component sheet in the kit's own palette with every state.",
    "heading table heading design:document heading rich-text",
  ],
  [
    "clickable-prototype",
    "Clickable prototype",
    "A prototype that reacts and keeps state as you click, with notes on what is real.",
    "design heading rich-text",
  ],
  [
    "app-redesign-prototype",
    "App redesign prototype",
    "A whole app window you can click through, with real navigation and a live accent.",
    "design:desktop heading rich-text",
  ],
  [
    "design-studio",
    "Design Studio",
    "A blank pan/zoom artboard for UI, layouts, and editorial visuals.",
    "design:desktop",
  ],
  [
    "route-itinerary",
    "Route and itinerary",
    "A geographic map with numbered stops and routes, key totals, an optional plan, and quick follow-up choices.",
    "map metric plan choice",
  ],
  [
    "workshop-board",
    "Workshop board",
    "A whiteboard of notes clustered in labelled sections, with connectors between related ideas.",
    "whiteboard",
  ],
];

/** What a host offers in New Canvas and From a template. */
export const CANVAS_RECIPES: ReadonlyArray<CanvasDocumentRecipe> = Schema.decodeUnknownSync(
  Schema.Array(CanvasDocumentRecipe),
)(
  RECIPE_ROWS.map(([id, title, summary, skeleton]) => ({
    id,
    title,
    summary,
    whenToUse: summary,
    skeleton: skeleton.split(" ").map((slot) => {
      const [kind, size] = slot.split(":");
      return { kind, role: title, ...(size === undefined ? {} : { size }) };
    }),
  })),
);
