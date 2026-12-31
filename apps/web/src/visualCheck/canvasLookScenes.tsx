import { THREAD_ROUTE, THREAD_WORKSPACE } from "@octant/contracts/thread-protocol";
import {
  CANVAS_BRAND_SCHEMES,
  CANVAS_LOOK_IDS,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlockId,
  decodeCanvasDefinition,
  type CanvasBrandScheme,
  type CanvasDefinition,
  type CanvasLookId,
} from "@octant/contracts/canvas";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { chartExampleBlocks } from "@octant/domain";
import type { CanvasOriginThreadId } from "@octant/contracts/canvas-cards";
import type { ImageGenerationScopeId, ImageJob } from "@octant/contracts";
import type { ThreadImageResults } from "@octant/client-runtime/image-generation-client";
import type { HostId } from "@octant/contracts/host";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { useRef, type ReactNode } from "react";
import { CanvasDocumentImport } from "../canvas/CanvasDocumentImport";
import {
  CANVAS_IMAGE_PICKER_DESCRIPTION_ID,
  CANVAS_IMAGE_PICKER_TITLE_ID,
  CanvasImagePicker,
} from "../canvas/CanvasImagePicker";
import {
  CANVAS_PAGE_SETUP_DESCRIPTION_ID,
  CANVAS_PAGE_SETUP_TITLE_ID,
  CanvasPageSetupPanel,
} from "../canvas/CanvasPageSetupPanel";
import { CreateCanvasDraft, type CanvasCreationContext } from "../canvas/CreateCanvasDraft";
import { CANVAS_RECIPES } from "./canvasRecipeFixtures";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { CanvasPaperContext } from "../canvas/canvasPaper";
import { RichTextEditor } from "../canvas/editor/RichTextEditor";
import { CanvasCommentsPanel } from "../canvas/CanvasCommentsPanel";
import { CanvasWorkspaceTab } from "../canvas/CanvasWorkspaceTab";
import {
  CanvasInlineReferencesContext,
  type CanvasInlineReferences,
} from "../canvas/references/canvasInlineReferences";
import {
  CanvasSelectionAskContext,
  type CanvasSelectionAsk,
} from "../canvas/selectionAsk/canvasSelectionAsk";
import { canvasFixture, folderlessProvenance } from "../canvas/test-fixtures";
import {
  CANVAS_SUGGESTION_REVIEW_DESCRIPTION_ID,
  CANVAS_SUGGESTION_REVIEW_TITLE_ID,
  CanvasSuggestionNotice,
  CanvasSuggestionReview,
} from "../canvas/CanvasSuggestionReview";
import {
  decodeCanvasSuggestionView,
  type CanvasSuggestionView,
} from "@octant/contracts/canvas-suggestion";
import {
  CANVAS_COMMENT_LONG_PARTS_SCENE,
  CANVAS_COMMENT_PARTS_SCENE,
  CANVAS_COMMENT_SAME_NAMES_SCENE,
  CANVAS_TAB_SCENE,
  CANVAS_DOCUMENT_EDITOR_SCENE,
  CANVAS_FINISHED_DOCUMENT_SCENE,
  CANVAS_LOOK_BOARDS_SCENE,
  CANVAS_LOOK_CHARTS_SCENE,
  CANVAS_LOOK_PLANS_SCENE,
  CANVAS_SHEET_TOOLS_SCENE,
  CANVAS_DASHBOARD_TOOLS_SCENE,
  CANVAS_SHEET_READINGS_SCENE,
  CANVAS_CREATE_STARTS_SCENE,
  CANVAS_DOCUMENT_IMPORT_SCENE,
  CANVAS_SHEET_PAPER_SCENE,
  CANVAS_SHEET_SUMMARIES_SCENE,
  CANVAS_PAGE_SETUP_SCENE,
  CANVAS_IMAGE_PICKER_SCENE,
  CANVAS_DOCUMENT_REORDER_SCENE,
  CANVAS_SHEET_FORMAT_SCENE,
  CANVAS_FILE_REFERENCES_SCENE,
  CANVAS_SELECTION_ASK_SCENE,
  CANVAS_SUGGESTION_NOTICES_SCENE,
  CANVAS_SUGGESTION_REFUSED_SCENE,
  CANVAS_SUGGESTION_REPLACED_SCENE,
  CANVAS_SUGGESTION_REVIEW_SCENE,
} from "./canvasLookSceneList";
import { drawn } from "./surfaceScenes";

/**
 * StrictMode runs a scene's settle twice at once (`main.tsx`). What a person
 * does in the scene, such as opening a toggle, runs once for the element it
 * is done in, and both runs wait for it: a second click would shut what the
 * first opened.
 */
const settledActs = new WeakMap<Element, Promise<void>>();
function actOnce(within: Element | null, act: () => Promise<void>): Promise<void> {
  if (within === null) return act();
  const running = settledActs.get(within) ?? act();
  settledActs.set(within, running);
  return running;
}

/**
 * Each look drawn on one short document in its light and dark schemes, side
 * by side: the heading ladder, running text and a list, a callout, a metric,
 * progress and status, a chart, and a table, so every role a look sets is in
 * the picture whatever the window's own theme. Two more scenes draw the
 * figures that paint their own pictures in a light look beside a dark one.
 */

const base = { schemaVersion: CANVAS_SCHEMA_VERSION } as const;

function lookDocument(
  look: CanvasLookId,
  scheme: CanvasBrandScheme,
  blocks: ReadonlyArray<unknown>,
  document?: unknown,
): CanvasDefinition {
  const designSystem = canvasLookDesignSystem(look, scheme);
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: `${designSystem?.name ?? look}, ${scheme}`,
    provenance: folderlessProvenance,
    sourceManifest: [],
    ...(designSystem === undefined ? {} : { designSystem }),
    ...(document === undefined ? {} : { document }),
    blocks,
  });
}

const TYPED_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "summary",
    kind: "rich-text",
    text: "Volumes grew for the third quarter running, and the new region carried most of it.\n\n## What changed\n\n- Two carriers joined in August.\n- Returns fell below target.",
  },
  {
    ...base,
    blockId: "note",
    kind: "callout",
    tone: "warning",
    title: "Preliminary",
    text: "September closes on the 4th.",
  },
  { ...base, blockId: "volume", kind: "metric", label: "Volume", value: 421, unit: "k" },
  { ...base, blockId: "done", kind: "progress", label: "Rollout", value: 0.75 },
  {
    ...base,
    blockId: "state",
    kind: "status",
    label: "Region",
    value: "On track",
    tone: "success",
  },
  {
    ...base,
    blockId: "trend",
    kind: "chart",
    chartType: "line",
    series: ["North", "South", "West"].map((label, index) => ({
      seriesId: label.toLowerCase(),
      label,
      points: [1, 2, 3, 4].map((x) => ({ x, y: 4 + ((x * (index + 2)) % 5) })),
    })),
  },
  {
    ...base,
    blockId: "regions",
    kind: "table",
    columns: [
      { id: "region", label: "Region", type: "text" },
      { id: "volume", label: "Volume", type: "number" },
    ],
    rows: [
      ["North", 182],
      ["South", 239],
    ],
  },
];

/** A diagram's group and edge tones, and a map on its offline projection. */
const BOARD_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "flow",
    kind: "diagram",
    nodes: [
      { nodeId: "app", label: "App", icon: "client" },
      { nodeId: "api", label: "API", icon: "server" },
      { nodeId: "store", label: "Store", icon: "database" },
    ],
    edges: [
      { edgeId: "app-api", source: "app", target: "api", style: "arrow", tone: "accent" },
      { edgeId: "api-store", source: "api", target: "store", style: "dashed", tone: "warning" },
    ],
    groups: [
      { groupId: "edge", label: "Device", nodeIds: ["app"], tone: "accent" },
      { groupId: "core", label: "Service", nodeIds: ["api", "store"], tone: "success" },
    ],
  },
  {
    ...base,
    blockId: "depots",
    kind: "map",
    title: "Depots",
    height: 180,
    markers: [
      {
        markerId: "north",
        label: "North depot",
        lat: 59.95,
        lng: 10.75,
        order: 1,
        tone: "success",
      },
      { markerId: "south", label: "South depot", lat: 58.15, lng: 8.0, order: 2, tone: "info" },
    ],
    routes: [{ routeId: "trunk", label: "Trunk", markerIds: ["north", "south"], style: "solid" }],
  },
];

/**
 * Charts whose marks cover the look's series: stacked and grouped bars, bars
 * with a line, a donut, a radar, and a sankey. Every hue is the look's, and
 * the axis, grid, and labels keep their roles.
 */
const CHART_TYPES_IN_A_LOOK = new Set(["stacked-bar", "bar-line", "donut", "radar", "sankey"]);
const CHART_BLOCKS: ReadonlyArray<unknown> = chartExampleBlocks().filter((block) =>
  CHART_TYPES_IN_A_LOOK.has(block.chartType),
);

/** A plan's Gantt bars and links, and display math. */
const PLAN_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "rollout",
    kind: "plan",
    title: "Rollout",
    view: "gantt",
    phases: [{ phaseId: "ship", title: "Ship" }],
    tasks: [
      {
        taskId: "pilot",
        phaseId: "ship",
        title: "Pilot",
        status: "done",
        startAt: "2026-06-01T09:00:00.000Z",
        dueAt: "2026-06-05T17:00:00.000Z",
      },
      {
        taskId: "regions",
        phaseId: "ship",
        title: "Regions",
        status: "doing",
        startAt: "2026-06-08T09:00:00.000Z",
        dueAt: "2026-06-19T17:00:00.000Z",
        dependsOn: ["pilot"],
      },
      {
        taskId: "returns",
        phaseId: "ship",
        title: "Returns",
        status: "blocked",
        startAt: "2026-06-10T09:00:00.000Z",
        dueAt: "2026-06-24T17:00:00.000Z",
        dependsOn: ["pilot"],
      },
    ],
  },
  {
    ...base,
    blockId: "growth",
    kind: "math",
    layout: "display",
    source: "g = \\frac{V_{t} - V_{t-1}}{V_{t-1}}",
    caption: "Quarterly growth",
  },
];

function CanvasLookPair(props: {
  readonly pair: ReadonlyArray<readonly [CanvasLookId, CanvasBrandScheme]>;
  readonly blocks: ReadonlyArray<unknown>;
  readonly document?: unknown;
}) {
  return (
    <div aria-label="Artifact look" className="visual-check__looks" role="group">
      {props.pair.map(([look, scheme]) => (
        <div className="visual-check__look" key={`${look}-${scheme}`}>
          <CanvasDocument definition={lookDocument(look, scheme, props.blocks, props.document)} />
        </div>
      ))}
    </div>
  );
}

/**
 * A finished document: its header with a status, a contents list, a
 * paragraph that refers to a numbered chart and a numbered table and calls a
 * footnote, coloured code and pseudocode, and the notes at its end.
 */
const FINISHED_SETUP = {
  subtitle: "What changed in the third quarter, and what we do next",
  byline: "Operations",
  date: "2026-10-04",
  status: { label: "Draft", tone: "info" },
  contents: true,
};

const FINISHED_BLOCKS: ReadonlyArray<unknown> = [
  { ...base, blockId: "summary", kind: "heading", level: 2, text: "Summary" },
  {
    ...base,
    blockId: "intro",
    kind: "rich-text",
    text: "Volumes grew in every region ([the regional chart](#block-trend)), and costs fell where the new carriers took over ([the cost table](#block-costs)).[^fx]\n\n[^fx]: At constant exchange rates.",
  },
  {
    ...base,
    blockId: "trend",
    kind: "chart",
    chartType: "line",
    title: "Every region grew",
    series: ["North", "South"].map((label, index) => ({
      seriesId: label.toLowerCase(),
      label,
      points: [1, 2, 3, 4].map((x) => ({ x, y: 4 + ((x * (index + 2)) % 5) })),
    })),
    figure: { caption: "Volume by region, by month" },
  },
  { ...base, blockId: "detail", kind: "heading", level: 3, text: "Costs" },
  {
    ...base,
    blockId: "costs",
    kind: "table",
    columns: [
      { id: "region", label: "Region", type: "text" },
      { id: "cost", label: "Cost per parcel", type: "number" },
    ],
    rows: [
      ["North", 2.4],
      ["South", 2.1],
    ],
    figure: { caption: "Cost per parcel after the change" },
  },
  {
    ...base,
    blockId: "rule",
    kind: "code-excerpt",
    language: "typescript",
    code: "const cost = parcels > 0 ? total / parcels : 0;",
  },
  {
    ...base,
    blockId: "steps",
    kind: "pseudocode",
    code: 'for each region in regions\n  if cost > target then flag(region, "review") // weekly',
  },
];

/** Text in the document editor: every form it edits, and a Canvas named inline. */
const EDITOR_TEXT = [
  "## Rollout",
  "Ship **behind a flag**, watch *errors*, and drop ~~the old path~~ with `cleanup()`. The plan is in [Q3 plan](octant:canvas/6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b).",
  "- Enable for staff\n- Enable for everyone",
  "- [x] Write the migration\n- [ ] Remove the flag",
  "> Keep the old path until the numbers hold.",
  "| Stage | Share |\n| :---- | ----: |\n| Staff | 2% |\n| Everyone | 100% |",
].join("\n\n");

/**
 * A note that names a file of its Project and a Canvas inline. Here the window
 * may open both, so each is drawn as a reference that opens it.
 */
const FILE_REFERENCE_BLOCKS: ReadonlyArray<unknown> = [
  { ...base, blockId: "handover", kind: "heading", level: 2, text: "Handover" },
  {
    ...base,
    blockId: "where",
    kind: "rich-text",
    text: "The figures come from [Q3 report.xlsx](octant:file/finance/Q3%20report.xlsx), and the steps are in [runbook.md](octant:file/docs/runbook.md). What we agreed is in [Q3 plan](octant:canvas/6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b).",
  },
];

const OPENS_FILES: CanvasInlineReferences = {
  check: async () => ({ kind: "open", title: "Q3 plan", open: () => undefined }),
  openFile: () => undefined,
};

function DocumentEditorScene() {
  return (
    <div aria-label="Document editor" className="visual-check__looks" role="group">
      <div className="visual-check__look">
        <div className="canvas-view">
          <div className="canvas-block__rich-text-editor">
            <RichTextEditor
              label="Edit text"
              onChange={() => undefined}
              onDone={() => undefined}
              onEditSource={() => undefined}
              text={EDITOR_TEXT}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A working sheet: a frozen first column, a date, currency, and percent
 * column, banded rows, data bars that run both ways from zero, a value
 * outside its column's list, and the totals row.
 */
const SHEET_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "budget",
    kind: "spreadsheet",
    title: "Quarter budget",
    sheets: [
      {
        sheetId: "costs",
        name: "Costs",
        columns: [
          {
            id: "team",
            label: "Team",
            type: "text",
            widthPx: 132,
            validation: { kind: "list", values: ["Design", "Platform", "Support"] },
          },
          { id: "due", label: "Due", type: "date" },
          {
            id: "cost",
            label: "Cost",
            type: "currency",
            currencyCode: "EUR",
            total: "sum",
            validation: { kind: "range", minimum: 0 },
          },
          { id: "change", label: "Change", type: "percent", total: "average" },
        ],
        rows: [
          { id: "r1", cells: ["Design", "2026-10-02", 18_400, 0.12] },
          { id: "r2", cells: ["Platform", "2026-10-16", 42_250, -0.08] },
          { id: "r3", cells: ["Sales", "2026-11-04", 9_800, 0.31] },
          { id: "r4", cells: ["Support", "2026-11-20", { formula: "=C1*0.4" }, -0.15] },
        ],
        frozenColumns: 1,
        banded: true,
        dataBars: [{ ruleId: "change-bars", range: "D1:D4" }],
      },
    ],
  },
];

/**
 * A sheet of seats with a named range and two summaries under it: cost and
 * hours by team, with a blank team as its own group, and seats counted by
 * team and plan. The scene sorts it by cost, as a view, before the picture.
 */
const SUMMARY_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "seats",
    kind: "spreadsheet",
    title: "Seats by team",
    names: [{ name: "Costs", sheetId: "seats", range: "C1:C5" }],
    sheets: [
      {
        sheetId: "seats",
        name: "Seats",
        columns: [
          { id: "team", label: "Team", type: "text" },
          { id: "plan", label: "Plan", type: "text" },
          { id: "cost", label: "Cost", type: "currency", currencyCode: "EUR" },
          { id: "hours", label: "Hours", type: "number" },
        ],
        rows: [
          { id: "r1", cells: ["North", "Pro", 120, 4] },
          { id: "r2", cells: ["South", "Team", 80, 2] },
          { id: "r3", cells: ["North", "Team", 60, 3] },
          { id: "r4", cells: [null, "Pro", 40, null] },
          { id: "r5", cells: ["South", "Pro", 110, 6] },
        ],
        summaries: [
          {
            summaryId: "by-team",
            groupBy: ["team"],
            values: [
              { columnId: "cost", total: "sum" },
              { columnId: "hours", total: "average" },
            ],
          },
          {
            summaryId: "by-plan",
            title: "Seats by team and plan",
            groupBy: ["team", "plan"],
            values: [{ columnId: "plan", total: "count" }],
          },
        ],
      },
    ],
  },
];

/**
 * A dashboard over one sheet: its filters at All under the title, a bar chart
 * drawn from the sheet, a metric the filters do not reach, and a line chart
 * of three regions drawn as small multiples on one axis.
 */
const DASHBOARD_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "orders",
    kind: "spreadsheet",
    title: "Orders",
    sheets: [
      {
        sheetId: "q4",
        name: "Q4",
        columns: [
          { id: "month", label: "Month", type: "text" },
          { id: "region", label: "Region", type: "text" },
          { id: "amount", label: "Amount", type: "number" },
        ],
        rows: [
          { id: "r1", cells: ["Oct", "North", 120] },
          { id: "r2", cells: ["Nov", "South", 260] },
          { id: "r3", cells: ["Dec", "North", 180] },
        ],
      },
    ],
  },
  {
    ...base,
    blockId: "by-month",
    kind: "chart",
    chartType: "bar",
    title: "November sold most",
    series: [],
    sourceSheet: {
      blockId: "orders",
      sheetId: "q4",
      categoryRange: "A1:A3",
      series: [{ label: "Amount", valueRange: "C1:C3" }],
    },
  },
  { ...base, blockId: "open", kind: "metric", label: "Open orders", value: 42 },
  {
    ...base,
    blockId: "regions",
    kind: "chart",
    chartType: "line",
    title: "Every region grew through the quarter",
    smallMultiples: true,
    series: ["North", "South", "East"].map((label, index) => ({
      seriesId: label.toLowerCase(),
      label,
      points: ["Oct", "Nov", "Dec"].map((x, step) => ({ x, y: 40 + index * 25 + step * 18 })),
    })),
  },
  {
    ...base,
    blockId: "board",
    kind: "dashboard",
    title: "Quarter orders",
    columns: 2,
    cells: [{ blockId: "by-month" }, { blockId: "open", span: 1 }, { blockId: "regions" }],
    filters: ["region"],
  },
];

/**
 * Two metrics and a table drawn from one sheet: a total over a range, one
 * cell, and a range as a table, whose tools show in the light look. The scene
 * opens the first metric's rows, which span the tile row under it with every
 * column of the sheet. A
 * dashboard then sets a metric read from the sheet beside a taller chart,
 * and the scene opens its rows too: the row of cells grows to hold them, so
 * nothing runs under the next cell.
 */
const SHEET_READING_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "pipeline",
    kind: "spreadsheet",
    title: "Pipeline",
    sheets: [
      {
        sheetId: "deals",
        name: "Deals",
        columns: [
          { id: "account", label: "Account", type: "text" },
          { id: "stage", label: "Stage", type: "text" },
          { id: "value", label: "Value", type: "currency", currencyCode: "EUR" },
          { id: "chance", label: "Chance", type: "percent" },
        ],
        rows: [
          { id: "d1", cells: ["Harbor Labs", "Proposal", 48_000, 0.6] },
          { id: "d2", cells: ["Northwind", "Won", 32_500, 1] },
          { id: "d3", cells: ["Juniper", "Discovery", 12_000, 0.2] },
        ],
      },
    ],
  },
  {
    ...base,
    blockId: "pipeline-value",
    kind: "metric",
    label: "Pipeline value",
    value: 0,
    format: "compact",
    sourceSheet: { blockId: "pipeline", sheetId: "deals", range: "C1:C3", total: "sum" },
  },
  {
    ...base,
    blockId: "largest-deal",
    kind: "metric",
    label: "Harbor Labs",
    value: 0,
    format: "compact",
    sourceSheet: { blockId: "pipeline", sheetId: "deals", range: "C1" },
  },
  {
    ...base,
    blockId: "open-deals",
    kind: "table",
    columns: [{ id: "account", label: "Account", type: "text" }],
    rows: [],
    sourceSheet: { blockId: "pipeline", sheetId: "deals", range: "A1:C3" },
  },
  {
    ...base,
    blockId: "deal-sizes",
    kind: "chart",
    chartType: "bar",
    title: "Harbor Labs leads",
    series: [],
    sourceSheet: {
      blockId: "pipeline",
      sheetId: "deals",
      categoryRange: "A1:A3",
      series: [{ label: "Value", valueRange: "C1:C3" }],
    },
  },
  {
    ...base,
    blockId: "largest-value",
    kind: "metric",
    label: "Largest deal",
    value: 0,
    format: "compact",
    sourceSheet: { blockId: "pipeline", sheetId: "deals", range: "C1:C3", total: "max" },
  },
  {
    ...base,
    blockId: "pipeline-board",
    kind: "dashboard",
    title: "Pipeline board",
    columns: 2,
    cells: [
      { blockId: "deal-sizes", span: 1 },
      { blockId: "largest-value", span: 1 },
    ],
  },
];

/** Where the create scenes stand: a text thread with no Project. */
const CREATE_CONTEXT: CanvasCreationContext = {
  hostId: "local" as HostId,
  mode: THREAD_ROUTE.text,
  workspace: { kind: THREAD_WORKSPACE.text, projectId: null },
  originThreadId: "11111111-1111-4111-8111-111111111111" as CanvasOriginThreadId,
  requestedAuthority: {
    filesystem: false,
    shell: false,
    git: false,
    network: false,
    tools: true,
    subagents: false,
    executionPolicy: "plan",
    permissionPersistence: "current-session",
  },
  sourceManifest: [],
};

/**
 * The New Canvas dialog as a thread opens it: the dialog's surface, its
 * title, and the create panel, which holds the create form or the import
 * form in turn.
 */
function NewCanvasDialog(props: { readonly children: ReactNode }) {
  return (
    <OctantDialog
      className="conversation-workspace__canvas-dialog"
      label="New"
      labelledBy="visual-new-canvas-title"
      onClose={() => undefined}
      open
    >
      <section aria-label="Artifact tools" className="conversation-workspace__canvas">
        <OctantDialogHeader title="New" titleId="visual-new-canvas-title" />
        <section aria-label="Create artifact" className="canvas-create-panel">
          {props.children}
        </section>
      </section>
    </OctantDialog>
  );
}

/**
 * New Canvas: the host's templates as drawn tiles in their groups, New
 * document chosen, and Import document… at the start of the footer.
 */
function CreateStartsScene() {
  return (
    <NewCanvasDialog>
      <CreateCanvasDraft
        context={CREATE_CONTEXT}
        leadingAction={
          <OctantButton type="button" variant="ghost">
            Import document…
          </OctantButton>
        }
        onCancel={() => undefined}
        onCreate={async () => null}
        sources={{ recipes: CANVAS_RECIPES, libraryTemplates: [] }}
      />
    </NewCanvasDialog>
  );
}

function DocumentImportScene() {
  return (
    <NewCanvasDialog>
      <CanvasDocumentImport
        context={CREATE_CONTEXT}
        onClose={() => undefined}
        onImport={async () => ({
          kind: "refused",
          reason: "empty",
          message: "This file holds nothing to import.",
        })}
      />
    </NewCanvasDialog>
  );
}

/**
 * A plan the agent was asked to tighten: a passage reworded, a cost changed
 * and a row added, a slide retitled, one added and one taken out, a closing
 * heading added, and the title. The person rejected the title and accepted
 * the passage so far.
 */
function suggestionDefinition(
  title: string,
  intro: string,
  rows: ReadonlyArray<readonly [string, string, number]>,
  slides: ReadonlyArray<readonly [string, string, string]>,
  closing?: string,
): CanvasDefinition {
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title,
    provenance: folderlessProvenance,
    sourceManifest: [],
    blocks: [
      { ...base, blockId: "intro", kind: "rich-text", text: intro },
      { ...base, blockId: "goal", kind: "rich-text", text: "Two hundred sign-ups by May." },
      { ...base, blockId: "crew", kind: "rich-text", text: "Ada, Bo, and Chen travel." },
      {
        ...base,
        blockId: "budget",
        kind: "spreadsheet",
        title: "Launch budget",
        sheets: [
          {
            sheetId: "costs",
            name: "Costs",
            columns: [
              { id: "item", label: "Item", type: "text" },
              { id: "cost", label: "Cost", type: "currency", currencyCode: "EUR" },
            ],
            rows: rows.map(([id, item, cost]) => ({ id, cells: [item, cost] })),
          },
        ],
      },
      {
        ...base,
        blockId: "talk",
        kind: "deck",
        title: "Launch review",
        slides: slides.map(([slideId, blockId, slideTitle]) => ({
          slideId,
          blockId,
          title: slideTitle,
        })),
      },
      ...(closing === undefined
        ? []
        : [{ ...base, blockId: "closing", kind: "heading", level: 2, text: closing }]),
    ],
  });
}

const SUGGESTION_BASE = suggestionDefinition(
  "Launch plan",
  "We launch in the spring with a small team and a careful budget for travel.",
  [
    ["r1", "Venue", 4_800],
    ["r2", "Travel", 2_100],
  ],
  [
    ["why", "intro", "Why we launch"],
    ["goal", "goal", "What we aim for"],
  ],
);

function suggestionView(
  stale: boolean,
  replaced: "replaced-after-decisions" | undefined = undefined,
): CanvasSuggestionView {
  return decodeCanvasSuggestionView({
    suggestionId: "a5000000-0000-4000-8000-000000000001",
    baseVersionId: "a5000000-0000-4000-8000-000000000002",
    baseSequence: 4,
    author: { kind: "agent", actorId: "a5000000-0000-4000-8000-000000000003" },
    turnId: "turn-tighten",
    prompt: "Tighten the plan",
    proposedAt: "2026-12-21T10:00:00.000Z",
    definition: suggestionDefinition(
      "Spring launch plan",
      "We launch in April with a small team and a lean budget for travel.",
      [
        ["r1", "Venue", 5_200],
        ["r2", "Travel", 2_100],
        ["r3", "Printing", 650],
      ],
      [
        ["why", "intro", "Why April"],
        ["team", "crew", "Who goes"],
      ],
      "Next steps",
    ),
    changes: [
      { changeId: "canvas", kind: "canvas" },
      { changeId: "block:intro", kind: "changed", blockId: "intro" },
      { changeId: "block:budget", kind: "changed", blockId: "budget" },
      { changeId: "block:talk", kind: "changed", blockId: "talk" },
      { changeId: "block:closing", kind: "added", blockId: "closing" },
    ],
    decisions:
      stale || replaced !== undefined
        ? []
        : [
            { changeId: "canvas", decision: "rejected" },
            { changeId: "block:intro", decision: "accepted" },
          ],
    stale,
    ...(replaced === undefined ? {} : { earlierDecisionsCleared: true }),
  });
}

/**
 * The same suggestion with a sheet the agent added and a metric that reads
 * it. The person rejected the sheet, accepted the metric, and decided every
 * other change but the closing heading. Deciding that one would have closed
 * the suggestion with the metric reading a sheet it no longer has, so the
 * host refused it and recorded nothing: the count stays one short.
 */
function refusedSuggestionView(): CanvasSuggestionView {
  const waiting = suggestionView(false);
  return decodeCanvasSuggestionView({
    ...waiting,
    definition: {
      ...waiting.definition,
      blocks: [
        ...waiting.definition.blocks,
        {
          ...base,
          blockId: "trips",
          kind: "spreadsheet",
          title: "Travel costs",
          sheets: [
            {
              sheetId: "travel",
              name: "Travel",
              columns: [
                { id: "trip", label: "Trip", type: "text" },
                { id: "cost", label: "Cost", type: "currency", currencyCode: "EUR" },
              ],
              rows: [
                { id: "t1", cells: ["Berlin", 1_200] },
                { id: "t2", cells: ["Oslo", 900] },
              ],
            },
          ],
        },
        {
          ...base,
          blockId: "travel-total",
          kind: "metric",
          label: "Travel total",
          value: 2_100,
          sourceSheet: { blockId: "trips", sheetId: "travel", range: "B1:B2", total: "sum" },
        },
      ],
    },
    changes: [
      ...waiting.changes,
      { changeId: "block:trips", kind: "added", blockId: "trips" },
      { changeId: "block:travel-total", kind: "added", blockId: "travel-total" },
    ],
    decisions: [
      { changeId: "canvas", decision: "rejected" },
      { changeId: "block:intro", decision: "accepted" },
      { changeId: "block:budget", decision: "accepted" },
      { changeId: "block:talk", decision: "accepted" },
      { changeId: "block:trips", decision: "rejected" },
      { changeId: "block:travel-total", decision: "accepted" },
    ],
  });
}

function SuggestionReviewScene(props: {
  readonly replaced?: "replaced-after-decisions";
  readonly refused?: "refused-closing-decision";
}) {
  return (
    <OctantDialog
      className="canvas-suggestion-dialog"
      describedBy={CANVAS_SUGGESTION_REVIEW_DESCRIPTION_ID}
      label="Suggested changes"
      labelledBy={CANVAS_SUGGESTION_REVIEW_TITLE_ID}
      onClose={() => undefined}
      open
    >
      <CanvasSuggestionReview
        base={SUGGESTION_BASE}
        busy={false}
        onClose={() => undefined}
        message={
          props.refused === undefined
            ? undefined
            : "Travel total reads Travel costs, which you rejected. Accept both or reject both."
        }
        onDecide={() => undefined}
        suggestion={
          props.refused === undefined
            ? suggestionView(false, props.replaced)
            : refusedSuggestionView()
        }
      />
    </OctantDialog>
  );
}

/**
 * The two lines as the Canvas tab's bar holds them, one under the other, and
 * the first as the side panel draws it: a row of its own under the panel's bar.
 */
function SuggestionNoticesScene() {
  return (
    <div className="visual-check__suggestion-notices">
      <header className="canvas-bar canvas-workspace-tab__toolbar" data-scene-part="waiting">
        <CanvasSuggestionNotice onReview={() => undefined} suggestion={suggestionView(false)} />
      </header>
      <header className="canvas-bar canvas-workspace-tab__toolbar" data-scene-part="stale">
        <CanvasSuggestionNotice onReview={() => undefined} suggestion={suggestionView(true)} />
      </header>
      <div className="visual-check__side-canvas" data-scene-part="side-panel">
        <div className="canvas-workspace-tab">
          <div className="canvas-bar">
            <span className="canvas-bar__name">{SUGGESTION_BASE.title}</span>
          </div>
          <CanvasSuggestionNotice onReview={() => undefined} suggestion={suggestionView(false)} />
          <div className="canvas-workspace-tab__body">
            <div className="canvas-workspace-tab__document">
              <CanvasDocument definition={SUGGESTION_BASE} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Page setup as the Canvas tab opens it, on a letter page with a footer and numbers. */
function PageSetupScene() {
  const chosenPaperRef = useRef<HTMLButtonElement>(null);
  return (
    <OctantDialog
      describedBy={CANVAS_PAGE_SETUP_DESCRIPTION_ID}
      initialFocus={chosenPaperRef}
      label="Page setup"
      labelledBy={CANVAS_PAGE_SETUP_TITLE_ID}
      onClose={() => undefined}
      open
    >
      <CanvasPageSetupPanel
        chosenPaperRef={chosenPaperRef}
        onApply={() => undefined}
        onClose={() => undefined}
        page={{ size: "letter", margins: "narrow", footer: "Draft", pageNumbers: true }}
      />
    </OctantDialog>
  );
}

/** Three pictures the thread made, each a flat field of colour so the picture holds still. */
const PICTURE_FILLS = ["steelblue", "darkseagreen", "sienna"] as const;

const PICTURE_JOBS: ReadonlyArray<ImageJob> = PICTURE_FILLS.map((_fill, index): ImageJob => ({
  id: `a3000000-0000-4000-8000-00000000010${String(index)}` as never,
  status: "completed",
  threadKind: "thread.text",
  scopeId: "a3000000-0000-4000-8000-000000000002" as never,
  profileInstanceId: "a3000000-0000-4000-8000-000000000005" as never,
  modelId: "image-model" as never,
  promptHash: "a".repeat(64) as never,
  artifacts: [
    {
      attachmentId: `a3000000-0000-4000-8000-00000000020${String(index)}` as never,
      hash: "b".repeat(64) as never,
      size: 128 as never,
      mime: "image/svg+xml" as never,
      evidence: {} as never,
    },
  ],
  version: 1 as never,
  createdAt: `2026-08-3${String(index)}T00:00:00.000Z` as never,
  updatedAt: `2026-08-3${String(index)}T00:00:00.000Z` as never,
}));

const PICTURE_RESULTS: ThreadImageResults = {
  list: async () => ({ jobs: PICTURE_JOBS }),
  artifact: async (jobId) => {
    const index = PICTURE_JOBS.findIndex((job) => job.id === jobId);
    const fill = PICTURE_FILLS[index] ?? PICTURE_FILLS[0];
    return new Blob(
      [
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="${fill}"/><circle cx="48" cy="40" r="18" fill="white" fill-opacity="0.6"/></svg>`,
      ],
      { type: "image/svg+xml" },
    );
  },
};

function ImagePickerScene() {
  return (
    <OctantDialog
      describedBy={CANVAS_IMAGE_PICKER_DESCRIPTION_ID}
      label="Insert a picture"
      labelledBy={CANVAS_IMAGE_PICKER_TITLE_ID}
      onClose={() => undefined}
      open
    >
      <CanvasImagePicker
        onClose={() => undefined}
        onPick={() => undefined}
        results={PICTURE_RESULTS}
        scopeId={"a3000000-0000-4000-8000-000000000002" as ImageGenerationScopeId}
        threadKind="thread.text"
      />
    </OctantDialog>
  );
}

/** A short document as a person edits it, so each top-level block has its grip. */
const REORDER_BLOCKS: ReadonlyArray<unknown> = [
  { ...base, blockId: "intro", kind: "heading", level: 2, text: "Rollout" },
  {
    ...base,
    blockId: "plan",
    kind: "rich-text",
    text: "Ship behind a flag, watch errors, and drop the old path once the numbers hold.",
  },
  {
    ...base,
    blockId: "risk",
    kind: "callout",
    tone: "info",
    title: "Keep the old path",
    text: "Until a week of numbers holds.",
  },
];

function DocumentReorderScene() {
  return (
    <div aria-label="Moving blocks" className="visual-check__looks" role="group">
      <div className="visual-check__look">
        <CanvasDocument
          definition={lookDocument("technical", "light", REORDER_BLOCKS)}
          documentEditRuntime={{ onUpdateBlock: () => undefined, onMoveBlockTo: () => undefined }}
        />
      </div>
    </div>
  );
}

/**
 * A sheet of plain numbers, some cells read in formats of their own: two
 * costs in kroner, a share as a percentage, and a size in bytes, each over a
 * column that reads as numbers.
 */
const FORMAT_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "usage",
    kind: "spreadsheet",
    title: "Usage",
    sheets: [
      {
        sheetId: "usage",
        name: "Usage",
        columns: [
          { id: "item", label: "Item", type: "text", widthPx: 132 },
          { id: "value", label: "Value", type: "number" },
          { id: "note", label: "Note", type: "text" },
        ],
        rows: [
          { id: "r1", cells: ["Licences", 18_400, "Yearly"] },
          { id: "r2", cells: ["Hosting", 4_250, "Monthly"] },
          { id: "r3", cells: ["Share of budget", 0.18, ""] },
          { id: "r4", cells: ["Storage", 52_428_800, "Backups"] },
          { id: "r5", cells: ["Seats", 42, ""] },
        ],
        cellFormats: [
          { range: "B1:B2", format: "currency", currencyCode: "NOK" },
          { range: "B3", format: "percent" },
          { range: "B4", format: "bytes" },
        ],
      },
    ],
  },
];

function SheetFormatScene() {
  return (
    <div aria-label="Formatting cells" className="visual-check__looks" role="group">
      <div className="visual-check__look">
        <CanvasDocument
          definition={lookDocument("technical", "light", FORMAT_BLOCKS)}
          documentEditRuntime={{ onUpdateBlock: () => undefined }}
        />
      </div>
    </div>
  );
}

/**
 * The tools a sheet, a chart, or a table offers show while its block holds
 * focus, so a scene that draws them focuses one in its light look; the same
 * block in the dark look stays at rest beside it.
 */
function focusInLightLook(selector: string): void {
  document
    .querySelector<HTMLElement>(`.canvas-view[data-look="light"] ${selector}`)
    ?.focus({ preventScroll: true });
}

/** The figures are drawn in a light look beside a dark one with other faces. */
const FIGURE_PAIR: ReadonlyArray<readonly [CanvasLookId, CanvasBrandScheme]> = [
  ["technical", "light"],
  ["editorial", "dark"],
];

/** Charts in a warm light look beside a dark one with a vivid accent. */
const CHART_PAIR: ReadonlyArray<readonly [CanvasLookId, CanvasBrandScheme]> = [
  ["studio", "light"],
  ["stage", "dark"],
];

/** The look's faces load on first use; a picture waits for them. */
async function facesLoaded() {
  await document.fonts.ready;
}

/** The board's nodes under names that part ways only at the last word. */
const LONG_PART_NAMES: CanvasDefinition = {
  ...canvasFixture,
  blocks: canvasFixture.blocks.map((block) =>
    block.kind === "diagram"
      ? {
          ...block,
          nodes: block.nodes.map((node) => ({
            ...node,
            label: `Payment service authorizes the ${String(node.nodeId) === "a" ? "card" : "refund"}`,
          })),
        }
      : block,
  ),
};

/** Three nodes named by one identifier, which has no space to wrap at. */
const SAME_PART_NAMES: CanvasDefinition = {
  ...canvasFixture,
  blocks: canvasFixture.blocks.map((block) =>
    block.kind === "diagram"
      ? {
          ...block,
          nodes: ["a", "b", "c"].map((nodeId) => ({
            nodeId: nodeId as never,
            label: "OCTANT_EXPERIMENTAL_LANGUAGE_SERVER_EGRESS_DECISION_TIMEOUT_MS",
          })),
        }
      : block,
  ),
};

/**
 * The comments drawer at its width beside a wide Canvas: a comment on a
 * heading and a board node together, one on another node the drawer holds
 * back, and a new comment on the node that has gained the heading as a further
 * part.
 */
function CommentPartsScene(props: {
  readonly definition: CanvasDefinition;
  /** The board's node the drawer was opened on; every comment is listed when null. */
  readonly on?: string | null;
}) {
  const on = props.on === undefined ? "b" : props.on;
  const author = {
    kind: "local-user" as const,
    actorId: "88888888-8888-4888-8888-888888888888" as never,
  };
  return (
    <div className="visual-check__drawer">
      <CanvasCommentsPanel
        author={author}
        canvasId={"11111111-1111-4111-8111-111111111111" as never}
        definition={props.definition}
        {...(on === null
          ? {}
          : { focusedBlockId: "diagram-1", focusedPart: { kind: "node" as const, id: on } })}
        onShowAllBlocks={() => undefined}
        load={async () => ({
          kind: "ready",
          canvasId: "11111111-1111-4111-8111-111111111111" as never,
          sequence: 1,
          threads: [
            {
              comment: {
                commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1" as never,
                anchor: {
                  kind: "parts",
                  blockId: "heading-1" as never,
                  parts: [
                    { kind: "block", blockId: "heading-1" as never },
                    { kind: "node", blockId: "diagram-1" as never, nodeId: "b" as never },
                  ],
                },
                author,
                body: "The heading promises a weekly report; the board says monthly.",
                createdAt: "2026-12-01T09:00:00.000Z" as never,
              },
              replies: [
                {
                  replyId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1" as never,
                  commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1" as never,
                  author: {
                    kind: "agent",
                    actorId: "99999999-9999-4999-8999-999999999999" as never,
                  },
                  body: "The board is right: the report goes out monthly.",
                  createdAt: "2026-12-01T10:00:00.000Z" as never,
                },
              ],
            },
            {
              comment: {
                commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2" as never,
                anchor: { kind: "node", blockId: "diagram-1" as never, nodeId: "a" as never },
                author,
                body: "Is Ingest batched?",
                createdAt: "2026-12-01T09:30:00.000Z" as never,
              },
              replies: [],
            },
          ],
        })}
        send={async () => ({
          kind: "denied",
          denialCode: "unavailable",
          message: "The scene sends nothing.",
        })}
      />
    </div>
  );
}

/** Adds a further part to the new comment, as from the picker. */
async function addCommentPart(label: string) {
  await actOnce(document.querySelector('[aria-label="Comment threads"]'), async () => {
    document.querySelector<HTMLElement>('[aria-label="Add a part"]')?.click();
    await drawn('[role="option"]')();
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (candidate) => candidate.textContent?.trim() === label,
    );
    option?.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        buttons: 1,
        pointerType: "mouse",
      }),
    );
    option?.click();
    await drawn('[aria-label="Also on"] li')();
  });
}

const TAB_CANVAS_ID = "11111111-1111-4111-8111-111111111111" as never;
const TAB_PERSON = {
  kind: "local-user" as const,
  actorId: "88888888-8888-4888-8888-888888888888" as never,
};
const TAB_AGENT = {
  kind: "agent" as const,
  actorId: "99999999-9999-4999-8999-999999999999" as never,
};
const TAB_HEAD = "33333333-3333-4333-8333-333333333333" as never;
const TAB_DEFINITION = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Autumn launch plan",
  provenance: folderlessProvenance,
  sourceManifest: [],
  blocks: [
    {
      ...base,
      blockId: "intro",
      kind: "rich-text",
      text: "The launch moves to **14 October** so the booking flow gets a full week of testing. Two teams carry it; the budget below covers both.",
    },
    { ...base, blockId: "where", kind: "heading", level: 2, text: "Where the money goes" },
    ...SHEET_BLOCKS,
    { ...base, blockId: "next", kind: "heading", level: 2, text: "What happens next" },
    {
      ...base,
      blockId: "steps",
      kind: "rich-text",
      text: "- Design hands over the last screens on Friday.\n- Platform opens the booking flow to the test group on Monday.\n- Sales writes to the first forty customers when the test group is done.",
    },
  ],
});

const TAB_ROUTES: Pick<CanvasClient, "get" | "history" | "comments" | "comment"> = {
  get: async () => ({
    kind: "ready",
    workspace: { kind: THREAD_WORKSPACE.text, projectId: null },
    version: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: TAB_CANVAS_ID,
      versionId: TAB_HEAD,
      sequence: 3,
      definition: TAB_DEFINITION,
      createdBy: TAB_AGENT,
      createdAt: "2026-12-01T09:00:00.000Z" as never,
    },
  }),
  history: async () => ({
    kind: "ready",
    history: {
      canvasId: TAB_CANVAS_ID,
      currentVersionId: TAB_HEAD,
      entries: [
        {
          versionId: TAB_HEAD,
          sequence: 3,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          title: TAB_DEFINITION.title,
          createdAt: "2026-12-01T09:00:00.000Z" as never,
          createdBy: TAB_AGENT,
          providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
          modelId: "octant-test-model" as never,
        },
      ],
    },
  }),
  comments: async () => ({
    kind: "ready",
    canvasId: TAB_CANVAS_ID,
    sequence: 1,
    threads: [
      {
        comment: {
          commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1" as never,
          anchor: { kind: "block", blockId: "intro" as never },
          author: TAB_PERSON,
          body: "Does the test group have a full week with the new date?",
          createdAt: "2026-12-01T09:00:00.000Z" as never,
        },
        replies: [
          {
            replyId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1" as never,
            commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1" as never,
            author: TAB_AGENT,
            body: "Yes, from Monday the 5th to Friday the 9th.",
            createdAt: "2026-12-01T10:00:00.000Z" as never,
          },
        ],
      },
      {
        comment: {
          commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2" as never,
          anchor: { kind: "block", blockId: "steps" as never },
          author: TAB_PERSON,
          body: "Name who writes to the customers.",
          createdAt: "2026-12-01T09:00:00.000Z" as never,
        },
        replies: [],
      },
    ],
  }),
  comment: async () => ({
    kind: "denied",
    denialCode: "unavailable",
    message: "The scene sends nothing.",
  }),
};
const TAB_CLIENT = TAB_ROUTES as CanvasClient;

/** The tab as a person meets it, under a bar of its own and with the drawer beside it. */
function CanvasTabScene() {
  return (
    <div className="visual-check__canvas-tab">
      <CanvasWorkspaceTab
        client={TAB_CLIENT}
        tab={{
          kind: "canvas",
          id: "55555555-5555-4555-8555-555555555555" as never,
          mode: THREAD_ROUTE.text,
          title: TAB_DEFINITION.title,
          canvasId: TAB_CANVAS_ID,
          projectId: "22222222-2222-4222-8222-222222222222" as never,
        }}
      />
    </div>
  );
}

/**
 * The bar that asks the agent about a selection, where a person meets it: under
 * a passage chosen in the document editor, under a range chosen in a sheet
 * being worked, and under a slide whose ask button is pressed.
 */
const ASK_TEXT = [
  "## Third quarter",
  "Signups grew twelve percent, most of it from the new plan.",
  "Churn held steady.",
].join("\n\n");

const ASK_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "pipeline",
    kind: "spreadsheet",
    title: "Pipeline",
    sheets: [
      {
        sheetId: "deals",
        name: "Deals",
        columns: [
          { id: "stage", label: "Stage", type: "text", widthPx: 120 },
          { id: "count", label: "Deals", type: "number" },
          { id: "value", label: "Value", type: "number" },
        ],
        rows: [
          { id: "r1", cells: ["Lead", 42, 310] },
          { id: "r2", cells: ["Trial", 18, 204] },
          { id: "r3", cells: ["Won", 9, 151] },
          { id: "r4", cells: ["Total", { formula: "=SUM(B1:B3)" }, { formula: "=SUM(C1:C3)" }] },
        ],
      },
    ],
  },
  { ...base, blockId: "signups", kind: "metric", label: "Signups", value: 12, unit: "%" },
  {
    ...base,
    blockId: "mix",
    kind: "table",
    columns: [
      { id: "plan", label: "Plan", type: "text" },
      { id: "share", label: "Share", type: "number" },
    ],
    rows: [
      ["New", 64],
      ["Old", 36],
    ],
  },
  {
    ...base,
    blockId: "review",
    kind: "deck",
    title: "Quarter review",
    slides: [
      {
        slideId: "signups",
        blockId: "signups",
        title: "Signups grew",
        takeaway: "Twelve percent in a quarter.",
        layout: "big-number",
      },
      {
        slideId: "mix",
        blockId: "mix",
        title: "The new plan carried it",
        takeaway: "Two signups in three.",
        layout: "split",
      },
    ],
  },
];

/** The scene asks nothing of a thread: each action reads as sent. */
const SCENE_ASKS: CanvasSelectionAsk = async () => ({ status: "sent" });

function SelectionAskScene() {
  return (
    <CanvasSelectionAskContext.Provider value={SCENE_ASKS}>
      <div aria-label="Asking about a selection" className="visual-check__looks" role="group">
        <div className="visual-check__look" data-scene-part="text">
          <div className="canvas-view">
            <div className="canvas-block__rich-text-editor">
              <RichTextEditor
                askBlockId={decodeCanvasBlockId("summary")}
                label="Edit text"
                onChange={() => undefined}
                onDone={() => undefined}
                text={ASK_TEXT}
              />
            </div>
          </div>
        </div>
        <div className="visual-check__look" data-scene-part="blocks">
          <CanvasDocument
            definition={lookDocument("technical", "light", ASK_BLOCKS)}
            documentEditRuntime={{ onUpdateBlock: () => undefined }}
          />
        </div>
      </div>
    </CanvasSelectionAskContext.Provider>
  );
}

export const CANVAS_LOOK_RENDERERS = [
  ...CANVAS_LOOK_IDS.map((look) => ({
    id: `canvas-look-${look}`,
    render: () => (
      <CanvasLookPair
        blocks={TYPED_BLOCKS}
        pair={CANVAS_BRAND_SCHEMES.map((scheme) => [look, scheme] as const)}
      />
    ),
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] [data-block-kind="chart"] svg')();
      await facesLoaded();
    },
  })),
  {
    id: CANVAS_LOOK_BOARDS_SCENE,
    render: () => <CanvasLookPair blocks={BOARD_BLOCKS} pair={FIGURE_PAIR} />,
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] [data-block-kind="diagram"] svg')();
      await drawn('.canvas-view[data-look="dark"] [data-block-kind="map"] svg')();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_LOOK_CHARTS_SCENE,
    render: () => <CanvasLookPair blocks={CHART_BLOCKS} pair={CHART_PAIR} />,
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] [data-block-kind="chart"] svg')();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_FINISHED_DOCUMENT_SCENE,
    render: () => (
      <CanvasLookPair blocks={FINISHED_BLOCKS} document={FINISHED_SETUP} pair={FIGURE_PAIR} />
    ),
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] [data-block-kind="chart"] svg')();
      await drawn('.canvas-view[data-look="dark"] .canvas-view__notes')();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_DOCUMENT_EDITOR_SCENE,
    render: () => <DocumentEditorScene />,
    settled: drawn(".rich-text-editor__content table"),
  },
  {
    id: CANVAS_SHEET_TOOLS_SCENE,
    render: () => <CanvasLookPair blocks={SHEET_BLOCKS} pair={FIGURE_PAIR} />,
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] .canvas-spreadsheet__totals')();
      // The cell with a formula is worked in: the bar shows the formula, and
      // the cell it reads is outlined.
      document
        .querySelector<HTMLElement>('.canvas-view[data-look="light"] [data-cell="C4"]')
        ?.click();
      focusInLightLook('[data-cell="C4"]');
      await facesLoaded();
    },
  },
  {
    id: CANVAS_DASHBOARD_TOOLS_SCENE,
    render: () => <CanvasLookPair blocks={DASHBOARD_BLOCKS} pair={FIGURE_PAIR} />,
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] .canvas-chart__multiples svg')();
      focusInLightLook(".canvas-dashboard .canvas-block__chart-data summary");
      await facesLoaded();
    },
  },
  {
    id: CANVAS_SHEET_READINGS_SCENE,
    render: () => <CanvasLookPair blocks={SHEET_READING_BLOCKS} pair={FIGURE_PAIR} />,
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] .canvas-sheet-reading__toggle')();
      await drawn('.canvas-view[data-look="dark"] .canvas-dashboard svg')();
      // Each look's first metric opens the rows behind it, as a reader would,
      // and so does the metric in its dashboard.
      await actOnce(document.querySelector(".visual-check__looks"), async () => {
        for (const metrics of document.querySelectorAll(".canvas-metrics, .canvas-dashboard")) {
          metrics.querySelector<HTMLButtonElement>(".canvas-sheet-reading__toggle")?.click();
        }
        await drawn('.canvas-view[data-look="dark"] .canvas-dashboard .canvas-chart-drill')();
      });
      // The table is below the window's edge: the light look is scrolled to it.
      document
        .querySelector('.canvas-view[data-look="light"] .canvas-block__table')
        ?.scrollIntoView({ block: "center" });
      focusInLightLook('.canvas-block__table [aria-label="Filter rows"]');
      await facesLoaded();
    },
  },
  {
    id: CANVAS_CREATE_STARTS_SCENE,
    render: () => <CreateStartsScene />,
    settled: drawn(".canvas-start-from .picture-tile"),
  },
  {
    id: CANVAS_SHEET_PAPER_SCENE,
    render: () => (
      <CanvasPaperContext.Provider value={true}>
        <CanvasLookPair blocks={SHEET_BLOCKS} pair={FIGURE_PAIR} />
      </CanvasPaperContext.Provider>
    ),
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] .canvas-spreadsheet__grid--paper')();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_SHEET_SUMMARIES_SCENE,
    render: () => <CanvasLookPair blocks={SUMMARY_BLOCKS} pair={FIGURE_PAIR} />,
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] .canvas-spreadsheet__summary-table')();
      // Each look's sheet is sorted by cost, highest first, as a person would.
      for (const sort of document.querySelectorAll<HTMLButtonElement>(
        ".canvas-spreadsheet__sort",
      )) {
        if (sort.textContent === "Cost") {
          sort.click();
          sort.click();
        }
      }
      await drawn('.canvas-view[data-look="dark"] .canvas-spreadsheet__view')();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_DOCUMENT_IMPORT_SCENE,
    render: () => <DocumentImportScene />,
    settled: drawn('[data-testid="canvas-import-document-form"]'),
  },
  {
    id: CANVAS_PAGE_SETUP_SCENE,
    render: () => <PageSetupScene />,
    settled: drawn('[aria-label="Page setup"] .artifact-field'),
  },
  {
    id: CANVAS_SUGGESTION_REVIEW_SCENE,
    render: () => <SuggestionReviewScene />,
    settled: drawn(".canvas-suggestion-review__cells"),
  },
  {
    id: CANVAS_SUGGESTION_NOTICES_SCENE,
    render: () => <SuggestionNoticesScene />,
    settled: drawn('[data-scene-part="side-panel"] .canvas-deck__slide'),
  },
  {
    id: CANVAS_SUGGESTION_REPLACED_SCENE,
    render: () => <SuggestionReviewScene replaced="replaced-after-decisions" />,
    settled: drawn(".canvas-suggestion-review__cells"),
  },
  {
    id: CANVAS_SUGGESTION_REFUSED_SCENE,
    render: () => <SuggestionReviewScene refused="refused-closing-decision" />,
    settled: drawn(".canvas-suggestion-review__message"),
  },
  {
    id: CANVAS_IMAGE_PICKER_SCENE,
    render: () => <ImagePickerScene />,
    settled: drawn(".canvas-image-picker__grid img"),
  },
  {
    id: CANVAS_SHEET_FORMAT_SCENE,
    render: () => <SheetFormatScene />,
    settled: async () => {
      await drawn(".canvas-spreadsheet__actions button[aria-haspopup='menu']")();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_TAB_SCENE,
    render: () => <CanvasTabScene />,
    settled: async () => {
      await drawn('button[aria-label^="Comments"]')();
      await actOnce(document.querySelector('button[aria-label^="Comments"]'), async () =>
        document.querySelector<HTMLElement>('button[aria-label^="Comments"]')?.click(),
      );
      await drawn('[aria-label="Comment threads"]')();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_COMMENT_PARTS_SCENE,
    render: () => <CommentPartsScene definition={canvasFixture} />,
    settled: async () => {
      await drawn('[aria-label="Comment threads"]')();
      // A person adds the heading as a further part, as from the picker.
      await addCommentPart("Q3 Overview");
    },
  },
  {
    id: CANVAS_COMMENT_LONG_PARTS_SCENE,
    render: () => <CommentPartsScene definition={LONG_PART_NAMES} />,
    settled: async () => {
      await drawn('[aria-label="Comment threads"]')();
      await addCommentPart("Board · Payment service authorizes the card");
    },
  },
  {
    id: CANVAS_COMMENT_SAME_NAMES_SCENE,
    render: () => (
      <div className="flex h-full">
        <CommentPartsScene definition={SAME_PART_NAMES} on="c" />
        <CommentPartsScene definition={SAME_PART_NAMES} on={null} />
      </div>
    ),
    settled: drawn('[aria-label="Comment threads"]'),
  },
  {
    id: CANVAS_FILE_REFERENCES_SCENE,
    render: () => (
      <CanvasInlineReferencesContext.Provider value={OPENS_FILES}>
        <CanvasLookPair blocks={FILE_REFERENCE_BLOCKS} pair={FIGURE_PAIR} />
      </CanvasInlineReferencesContext.Provider>
    ),
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] [aria-label="Open file docs/runbook.md"]')();
      await drawn('.canvas-view[data-look="dark"] [aria-label="Open artifact Q3 plan"]')();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_SELECTION_ASK_SCENE,
    render: () => <SelectionAskScene />,
    settled: async () => {
      await drawn('[data-scene-part="text"] [contenteditable="true"] p')();
      await drawn('[data-scene-part="blocks"] [data-cell="C4"]')();
      await drawn('[aria-label="Ask the agent about slide 2"]')();
      // A person opens the second slide's bar, chooses a range of the sheet,
      // and last selects a passage, so the editor keeps the focus.
      await actOnce(document.querySelector(".visual-check__looks"), async () => {
        document
          .querySelector<HTMLButtonElement>('[aria-label="Ask the agent about slide 2"]')
          ?.click();
        document.querySelector<HTMLElement>('[data-scene-part="blocks"] [data-cell="B2"]')?.click();
        document
          .querySelector('[data-scene-part="blocks"] [data-cell="C4"]')
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const editor = document.querySelector('[data-scene-part="text"] [contenteditable="true"]');
        const passage = editor?.querySelector("p")?.firstChild;
        if (editor instanceof HTMLElement && passage instanceof Text) {
          editor.focus();
          document.getSelection()?.setBaseAndExtent(passage, 0, passage, passage.length);
        }
        await drawn('[data-scene-part="text"] .canvas-selection-ask')();
      });
      await drawn(
        '[data-scene-part="blocks"] [data-block-kind="spreadsheet"] .canvas-selection-ask',
      )();
      await drawn(".canvas-deck__asking > .canvas-selection-ask")();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_DOCUMENT_REORDER_SCENE,
    render: () => <DocumentReorderScene />,
    settled: async () => {
      await drawn('[data-grip-for="plan"]')();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_LOOK_PLANS_SCENE,
    render: () => <CanvasLookPair blocks={PLAN_BLOCKS} pair={FIGURE_PAIR} />,
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] .canvas-plan__gantt-svg')();
      await drawn('.canvas-view[data-look="dark"] .canvas-block__math-display')();
      await facesLoaded();
    },
  },
];
