// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasId,
  decodeCanvasPlanPhaseId,
  decodeCanvasPlanTaskId,
  decodeCanvasVersion,
  type CanvasPlanBlock,
} from "@octant/contracts";
import { onboardingWorkshopWhiteboardExample, supportFlowBlock } from "@octant/domain";
import { ThemeProvider } from "../../design-system/theme";
import { darkColors } from "../../design-system/tokens";
import { canvasDrawing, numberedStops } from "./canvasDrawing";
import { readingAnchor } from "./canvasReadingPlace";
import {
  addBoardCard,
  addBoardColumn,
  editBoardCard,
  moveBoardCard,
  moveBoardColumn,
  removeBoardCard,
  removeBoardColumn,
  renameBoardColumn,
} from "./canvasBoardEdits";
import { OnWorkbenchStage } from "../navigation/stageBar";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { artifactPreviewImage } from "./ArtifactRows";
import { ArtifactScroll, OnArtifactPage } from "./ArtifactScroll";
import { CanvasDetailView } from "./CanvasDetailView";
import { CanvasWhiteboardView } from "./CanvasWhiteboardView";
import { formatCanvasSnapshot } from "./canvasSnapshot";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
const clipboardMock = vi.hoisted(() => ({
  copied: [] as string[],
}));
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async (value: string) => {
    clipboardMock.copied.push(value);
  }),
  getStringAsync: vi.fn(async () => ""),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const canvasId = decodeCanvasId("20000000-0000-4000-8000-000000000101");
const versionId = "20000000-0000-4000-8000-000000000102";
const approvalId = "20000000-0000-4000-8000-000000000103";
const shareId = "a".repeat(22);
const now = "2026-11-24T12:00:00.000Z";
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
  clipboardMock.copied.length = 0;
});

function sampleVersion(sequence = 1, planOverride?: CanvasPlanBlock) {
  const planBlock = planOverride ?? {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "plan-1",
    kind: "plan",
    title: "Launch board",
    view: "kanban",
    phases: [
      { phaseId: "phase-1", title: "Ready" },
      { phaseId: "phase-2", title: "Done" },
    ],
    tasks: [
      {
        taskId: "task-1",
        phaseId: "phase-1",
        title: "Draft announcement",
        status: "todo",
        notes: "Keep it short",
      },
    ],
  };

  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId,
    versionId,
    sequence,
    createdBy: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
    createdAt: now,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Release overview",
      sourceManifest: [],
      provenance: {
        hostId: "local",
        mode: "chat",
        projectId: null,
        threadId: "40000000-0000-4000-8000-000000000001",
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
        modelId: "gpt-5",
        createdAt: now,
      },
      blocks: [
        planBlock,
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blockId: "design-1",
          kind: "design",
          title: "Landing preview",
          size: "phone",
          runsScript: true,
          frames: [{ frameId: "frame-1", title: "Hero", html: "<div>Hello</div>" }],
        },
      ],
    },
  });
}

async function renderView(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: element,
      }),
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  return root;
}

function query(id: string): HTMLElement | null {
  const node = document.querySelector(`[data-testid="${id}"]`);
  return node instanceof HTMLElement ? node : null;
}

function byTestId(id: string): HTMLElement {
  const node = query(id);
  if (node === null) throw new Error(`No element with testID ${id}.`);
  return node;
}

/** The choices of how long the link on the card lasts, as the phone shows them. */
function offeredDays(): ReadonlyArray<string> {
  const before = "mobile-canvas-public-link-expiry-";
  return [...document.querySelectorAll(`[data-testid^="${before}"]`)].map((node) =>
    String(node.getAttribute("data-testid")).slice(before.length),
  );
}

async function press(id: string) {
  await act(async () => {
    byTestId(id).click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

async function typeInto(id: string, value: string) {
  const field = byTestId(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Canvas board edit helpers and snapshot formatting", () => {
  it("adds, renames, moves, and removes board columns and cards while preserving valid references", () => {
    const base = sampleVersion().definition.blocks[0];
    if (base?.kind !== "plan") throw new Error("Expected plan block");

    const addedCol = addBoardColumn(base, "Review", "phase-3");
    expect(addedCol.ok).toBe(true);
    if (!addedCol.ok) return;
    expect(addedCol.block.phases.map((p) => p.title)).toEqual(["Ready", "Done", "Review"]);

    const renamedCol = renameBoardColumn(addedCol.block, decodeCanvasPlanPhaseId("phase-3"), "QA");
    expect(renamedCol.ok).toBe(true);
    if (!renamedCol.ok) return;
    expect(renamedCol.block.phases[2]?.title).toBe("QA");

    const movedCol = moveBoardColumn(renamedCol.block, decodeCanvasPlanPhaseId("phase-3"), "left");
    expect(movedCol.ok).toBe(true);
    if (!movedCol.ok) return;
    expect(movedCol.block.phases.map((p) => p.title)).toEqual(["Ready", "QA", "Done"]);

    const addedCard = addBoardCard(movedCol.block, {
      phaseId: decodeCanvasPlanPhaseId("phase-3"),
      title: "Verify links",
      notes: "Test mobile clipboard",
      taskId: "task-2",
    });
    expect(addedCard.ok).toBe(true);
    if (!addedCard.ok) return;

    const editedCard = editBoardCard(addedCard.block, decodeCanvasPlanTaskId("task-2"), {
      title: "Verify public links",
      status: "doing",
    });
    expect(editedCard.ok).toBe(true);
    if (!editedCard.ok) return;
    expect(editedCard.block.tasks[1]).toMatchObject({
      title: "Verify public links",
      status: "doing",
    });

    const movedCard = moveBoardCard(editedCard.block, decodeCanvasPlanTaskId("task-2"), {
      phaseId: decodeCanvasPlanPhaseId("phase-2"),
    });
    expect(movedCard.ok).toBe(true);
    if (!movedCard.ok) return;
    expect(String(movedCard.block.tasks[1]?.phaseId)).toBe("phase-2");

    // Removing a column keeps its cards by moving them to the nearest column.
    const removedCol = removeBoardColumn(movedCard.block, decodeCanvasPlanPhaseId("phase-2"));
    expect(removedCol.ok).toBe(true);
    if (!removedCol.ok) return;
    expect(String(removedCol.block.tasks[1]?.phaseId)).toBe("phase-3");

    const removedCard = removeBoardCard(removedCol.block, decodeCanvasPlanTaskId("task-2"));
    expect(removedCard.ok).toBe(true);
    if (!removedCard.ok) return;
    expect(removedCard.block.tasks).toHaveLength(1);

    // Refuses removing the last column.
    const oneCol = removeBoardColumn(removedCard.block, decodeCanvasPlanPhaseId("phase-3"));
    expect(oneCol.ok).toBe(true);
    if (!oneCol.ok) return;
    expect(removeBoardColumn(oneCol.block, decodeCanvasPlanPhaseId("phase-1")).ok).toBe(false);
  });

  it("writes a whiteboard into the snapshot as its sections' notes and its connections", () => {
    const base = sampleVersion();
    const snapshot = formatCanvasSnapshot({
      ...base,
      definition: { ...base.definition, blocks: [onboardingWorkshopWhiteboardExample()] },
    });
    expect(snapshot).toContain("### Onboarding workshop");
    expect(snapshot).toContain("#### Where people stall");
    expect(snapshot).toContain("- Nobody finds the import button");
    expect(snapshot).toContain("#### Connections");
  });

  it("draws a whiteboard on the phone with every note readable in a list below it", async () => {
    await renderView(
      createElement(CanvasWhiteboardView, { block: onboardingWorkshopWhiteboardExample() }),
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain("Where people stall");
    expect(text).toContain("Show a finished artifact while the first one is written");
    expect(text).toContain("Start from a sample Project → Test with five people");
  });

  it("formats a portable Markdown snapshot of blocks without internal host paths", () => {
    const snapshot = formatCanvasSnapshot(sampleVersion());
    expect(snapshot).toContain("# Release overview");
    expect(snapshot).toContain("Version 1");
    expect(snapshot).toContain("## Launch board");
    expect(snapshot).toContain("- [ ] Draft announcement — Keep it short");
    expect(snapshot).toContain("### Landing preview");
  });
});

describe("artifact reading on a paired phone", () => {
  function versionWith(blocks: ReadonlyArray<Record<string, unknown>>) {
    const version = sampleVersion(2);
    return decodeCanvasVersion({
      ...version,
      definition: {
        ...version.definition,
        blocks: blocks.map((block) => ({ schemaVersion: CANVAS_SCHEMA_VERSION, ...block })),
      },
    });
  }
  function reader(
    version: ReturnType<typeof sampleVersion>,
    respond?: (path: string, body?: string) => Response | undefined,
  ) {
    const requests: string[] = [];
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: async ({ path, body }) => {
        requests.push(path);
        const specific = respond?.(path, typeof body === "string" ? body : undefined);
        if (specific) return specific;
        if (path.startsWith("/api/canvas/get?")) return Response.json({ kind: "ready", version });
        return new Response(null, { status: 403 });
      },
    };
    const open = (offlineDemo = false) =>
      renderView(
        createElement(CanvasDetailView, {
          transport,
          canvasId,
          offlineDemo,
          origin: "https://host.example",
          actsAsHostPerson: false,
          watchingOnly: true,
          stale: false,
          initialTags: [],
        }),
      );
    return { transport, requests, open };
  }

  it("keeps decision forms read-only if answers cannot be read on this connection", async () => {
    const version = versionWith([
      {
        kind: "choice",
        blockId: "plan",
        prompt: "Plan",
        questions: [
          {
            id: "scope",
            prompt: "How far?",
            selection: "single",
            options: [
              { id: "one", label: "One" },
              { id: "many", label: "Many" },
            ],
          },
        ],
      },
    ]);
    const { transport, requests } = reader(version, (path) =>
      path.startsWith("/api/canvas/choice-answers?")
        ? Response.json({ kind: "unauthorized", canvasId })
        : undefined,
    );
    await renderView(
      createElement(CanvasDetailView, {
        transport,
        canvasId,
        initialTags: [],
        actsAsHostPerson: true,
        watchingOnly: false,
        stale: false,
      }),
    );
    expect(query("mobile-canvas-answers-unavailable")).not.toBeNull();
    expect(query("mobile-canvas-choice-submit-plan")).toBeNull();
    expect(document.body.textContent).toContain("Read only");
    expect(requests.some((path) => path.includes("answers-revise"))).toBe(false);
  });

  it("keeps versions separate and read only, compares their actual blocks, and never posts choices or approvals", async () => {
    const version = sampleVersion(2);
    const latency = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "ops-latency",
      kind: "metric",
      label: "p95 latency",
      value: 212,
      unit: "ms",
    };
    const current = decodeCanvasVersion({
      ...version,
      definition: { ...version.definition, blocks: [...version.definition.blocks, latency] },
    });
    const earlierId = "20000000-0000-4000-8000-000000000605";
    const earlier = decodeCanvasVersion({
      ...current,
      sequence: 1,
      versionId: earlierId,
      definition: {
        ...current.definition,
        title: "Earlier brief",
        blocks: [...current.definition.blocks.slice(0, 1), { ...latency, value: 230 }],
      },
    });
    const { open, requests } = reader(current, (path) => {
      if (path.startsWith("/api/canvas/history?"))
        return Response.json({
          kind: "ready",
          history: {
            canvasId,
            currentVersionId: versionId,
            entries: [
              {
                versionId: earlierId,
                sequence: 1,
                schemaVersion: CANVAS_SCHEMA_VERSION,
                title: earlier.definition.title,
                createdAt: now,
                createdBy: current.createdBy,
                providerInstanceId: current.definition.provenance.providerInstanceId,
                modelId: "gpt-5",
              },
            ],
          },
        });
      if (path.includes("versionId=" + earlierId))
        return Response.json({ kind: "ready", version: earlier });
    });
    await open();
    expect(requests.some((path) => path.includes("history"))).toBe(false);
    await press("mobile-canvas-open-history");
    await press("mobile-canvas-version-1");
    const view = byTestId("mobile-canvas-full-view");
    expect(view.textContent).toContain("Version 1 · Read only");
    expect(view.textContent).toContain("What changed");
    expect(view.textContent).toContain("p95 latency · 230 ms → 212 ms");
    expect(view.textContent).not.toContain("ops-latency");
    expect(view.textContent).toContain("Release overview");
    expect(view.textContent).toContain("Earlier brief");
    expect(view.textContent).toContain("Draft announcement");
    expect(
      view.querySelector('[data-testid="mobile-canvas-board-rename-column-phase-1"]'),
    ).toBeNull();
    expect(view.querySelector('[data-testid="mobile-canvas-public-links-section"]')).toBeNull();
    await press("mobile-canvas-all-versions");
    await press("mobile-canvas-close-full");
    expect(byTestId("mobile-canvas-title").textContent).toBe("Release overview");
    expect(requests.every((path) => !path.includes("revise") && !path.includes("export-"))).toBe(
      true,
    );
  });

  it("places each dashboard panel once, respects percentages and suppresses offline link requests", async () => {
    const version = versionWith([
      { kind: "metric", blockId: "err", label: "Error rate", format: "percent", value: 0.004 },
      {
        kind: "dashboard",
        blockId: "service",
        title: "Service",
        cells: [{ blockId: "api" }, { blockId: "err" }],
      },
      { kind: "status", blockId: "api", label: "Gateway", tone: "success", value: "Healthy" },
    ]);
    const { open, requests } = reader(version);
    await open(true);
    const content = byTestId("mobile-canvas-blocks").textContent ?? "";
    expect(content).toMatch(/Service · 2 panels.*Gateway.*Healthy.*Error rate.*0.4%/u);
    expect(content.match(/Error rate/g)).toHaveLength(1);
    expect(content).not.toContain("no mobile preview");
    expect(query("mobile-canvas-tags-section")).toBeNull();
    expect(query("mobile-canvas-public-links-section")).toBeNull();
    expect(requests.some((path) => path.includes("/public-shares"))).toBe(false);
  });

  it("restores a selected slide on the same connection and forgets it for another connection", async () => {
    const version = versionWith([
      { kind: "metric", blockId: "cost", label: "Cost", value: 57 },
      { kind: "metric", blockId: "visits", label: "Visits", value: 224 },
      {
        kind: "deck",
        blockId: "results",
        title: "Numbers",
        slides: [
          { slideId: "first", blockId: "cost" },
          { slideId: "second", blockId: "visits" },
        ],
      },
    ]);
    const { open } = reader(version);
    const first = await open();
    await press("mobile-canvas-deck-next-results");
    expect(byTestId("mobile-canvas-deck-position-results").textContent).toBe("Slide 2 of 2");
    await act(async () => first.render(null));
    const second = await open();
    expect(byTestId("mobile-canvas-deck-position-results").textContent).toBe("Slide 2 of 2");
    await act(async () => second.render(null));
    await reader(version).open();
    expect(byTestId("mobile-canvas-deck-position-results").textContent).toBe("Slide 1 of 2");
  });

  it("places a single inert thumbnail image over measured rows and leaves private or absent previews as icons", () => {
    const card = (label: string) => ({
      preview: {
        format: "svg" as const,
        markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="320" height="200"><text x="8" y="24">${label}</text></svg>`,
      },
    });
    const entries = [card("First"), {}, card("/Users/reader/private/file"), card("Last")];
    expect(artifactPreviewImage(entries, [24])).toBeUndefined();
    const image = artifactPreviewImage(entries, [24, 76, 142, 205]);
    expect(image?.height).toBe(220);
    expect(image?.uri).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    const svg = decodeURIComponent(image!.uri);
    expect(svg).toContain('<svg y="9" width="48" height="30"');
    expect(svg).toContain('<svg y="190" width="48" height="30"');
    expect(svg).toContain("First");
    expect(svg).toContain("Last");
    expect(svg).not.toContain("/Users/reader");
    expect(artifactPreviewImage([{}, card("/Users/reader/private")], [19, 68])).toBeUndefined();
  });

  it.each([
    { page: true, stage: false, bottom: NEW_BUTTON_CLEARANCE },
    { page: true, stage: true, bottom: 12 },
    { page: false, stage: false, bottom: 12 },
  ])(
    "clears the floating tabs only on the phone page ($page, $stage)",
    async ({ page, stage, bottom }) => {
      await renderView(
        createElement(
          OnWorkbenchStage.Provider,
          { value: stage },
          createElement(
            OnArtifactPage.Provider,
            { value: page },
            createElement(ArtifactScroll, {
              testID: "reading",
              contentContainerStyle: { paddingBottom: 12 },
            }),
          ),
        ),
      );
      const content = byTestId("reading").firstElementChild;
      expect(content && getComputedStyle(content).paddingBottom).toBe(`${bottom}px`);
    },
  );

  it("handles refused history without changing the current document", async () => {
    await reader(sampleVersion(2)).open();
    await press("mobile-canvas-open-history");
    expect(byTestId("mobile-canvas-full-view").textContent).toContain(
      "Version history isn’t available",
    );
    expect(byTestId("mobile-canvas-title").textContent).toBe("Release overview");
    expect(byTestId("mobile-canvas-full-view").textContent).not.toContain(
      "Open an earlier version",
    );
  });

  it("pages beyond the first 25 rows with column labels and reopens on the same page", async () => {
    const version = versionWith([
      {
        kind: "table",
        blockId: "inventory",
        columns: [
          { id: "fruit", label: "Fruit", type: "text" },
          { id: "count", label: "Available", type: "number" },
        ],
        rows: Array.from({ length: 26 }, (_, index) => ({
          id: "row-" + index,
          cells: ["Batch " + (index + 1), 100 - index],
        })),
      },
    ]);
    const { open } = reader(version);
    await open();
    await press("mobile-canvas-table-open-inventory");
    const view = () => byTestId("mobile-canvas-full-view");
    expect(view().textContent).toContain("Batch 25");
    expect(view().textContent).not.toContain("Batch 26");
    await press("mobile-canvas-next-page");
    expect(view().textContent).toContain("Row 26 of 26");
    expect(view().textContent).toContain("Batch 26");
    expect(view().textContent).toContain("Fruit");
    expect(view().querySelector('[aria-label="Row 26, Available, 75"]')).not.toBeNull();
    await press("mobile-canvas-close-full");
    await press("mobile-canvas-table-open-inventory");
    expect(view().textContent).toContain("Batch 26");
    await press("mobile-canvas-previous-page");
    expect(view().textContent).toContain("Batch 1");
  });

  it("switches worksheets and shows only stored values, declared errors or inert expressions", async () => {
    const version = versionWith([
      {
        kind: "spreadsheet",
        blockId: "sales",
        title: "Orders",
        sheets: [
          {
            sheetId: "first",
            name: "First",
            columns: [{ id: "a", label: "Estimate", type: "number" }],
            rows: [{ id: "row-a", cells: [{ formula: "=5+5", cached: 93 }] }],
          },
          {
            sheetId: "next",
            name: "Next",
            columns: [{ id: "b", label: "Target", type: "text" }],
            rows: [{ id: "row-b", cells: [{ formula: '=HYPERLINK("https://example.test")' }] }],
          },
        ],
      },
    ]);
    const { open, requests } = reader(version);
    await open();
    expect(document.body.textContent).toContain("93");
    await press("mobile-canvas-sheet-next");
    expect(document.body.textContent).toContain('=HYPERLINK("https://example.test")');
    expect(document.querySelector("a[href]")).toBeNull();
    expect(requests.some((path) => path.includes("example.test"))).toBe(false);
  });

  it("matches numbered keys to clustered stops without putting names over one another", () => {
    const markers = [
      { markerId: "a", lat: 55, lng: 12, label: "Museum" },
      { markerId: "b", lat: 55, lng: 12, label: "Square", order: 1 },
      { markerId: "c", lat: 55, lng: 12, label: "Cafe" },
    ];
    const block = versionWith([{ kind: "map", blockId: "route", markers }]).definition.blocks[0];
    if (block?.kind !== "map") throw new Error("Expected map");
    expect(
      numberedStops(block.markers).map(({ marker, number }) => [marker.label, number]),
    ).toEqual([
      ["Square", 1],
      ["Museum", 2],
      ["Cafe", 3],
    ]);
    const svg = decodeURIComponent(canvasDrawing(block, darkColors, "dark")?.uri ?? "");
    const pins = [...svg.matchAll(/<circle cx="[^"]+" cy="[^"]+"/gu)];
    expect(new Set(pins.map(([tag]) => tag)).size).toBe(3);
  });

  it("offers each visual with its real data and draws local routes and labels as text", async () => {
    const version = versionWith([
      {
        kind: "chart",
        blockId: "chart",
        chartType: "line",
        unit: "ms",
        series: [
          {
            seriesId: "units",
            label: "Output",
            points: [
              { x: "Mar", y: 3.45678 },
              { x: "Apr", y: 30 },
            ],
          },
        ],
      },
      {
        kind: "diagram",
        blockId: "flow",
        nodes: [
          { nodeId: "client", label: "<b>A</b>" },
          { nodeId: "store", label: "Store" },
        ],
        edges: [
          { edgeId: "e", source: "client", target: "store", style: "arrow", label: "Writes" },
        ],
      },
      {
        kind: "map",
        blockId: "map",
        markers: [
          { markerId: "a", lat: 59.9, lng: 10.7, label: "Oslo" },
          { markerId: "b", lat: 59.3, lng: 18.1, label: "Stockholm" },
        ],
        routes: [{ routeId: "r", markerIds: ["a", "b"] }],
      },
      supportFlowBlock(),
    ]);
    const { open, requests } = reader(version);
    await open();
    for (const block of version.definition.blocks) {
      if (
        block.kind !== "chart" &&
        block.kind !== "diagram" &&
        block.kind !== "map" &&
        block.kind !== "swimlane"
      )
        throw new Error("Expected visual");
      const picture = canvasDrawing(block, darkColors, "dark");
      const svg = decodeURIComponent(picture?.uri ?? "");
      expect(svg).toContain("data:image/svg+xml");
      if (block.kind === "chart") expect(svg).toContain("Mar");
      if (block.kind === "diagram") expect(svg).toContain("&lt;b&gt;A&lt;/b&gt;");
      if (block.kind === "swimlane") {
        expect(svg).toContain("Engineering");
        expect(svg).toContain("Is it a defect?");
        expect(svg).toContain("rotate(");
      }
      if (block.kind === "map") {
        expect(svg).toContain("<polyline");
        expect(svg).toContain("Stockholm");
      }
      expect(svg).not.toContain("<b>");
      expect(byTestId("mobile-canvas-picture-" + block.blockId)).toBeTruthy();
    }
    await press("mobile-canvas-picture-chart");
    const chart = byTestId("mobile-canvas-full-view");
    expect(chart.textContent).toContain("Output");
    expect(chart.textContent).toContain("ms");
    expect(chart.contains(byTestId("mobile-canvas-table-open-chart"))).toBe(true);
    await press("mobile-canvas-table-open-chart");
    const table = document.querySelectorAll<HTMLElement>(
      '[data-testid="mobile-canvas-full-view"]',
    )[1];
    expect(table?.textContent).toContain("3.45678");
    await act(async () =>
      table?.querySelector<HTMLElement>('[data-testid="mobile-canvas-close-full"]')?.click(),
    );
    expect(byTestId("mobile-canvas-full-view")).toBe(chart);
    await press("mobile-canvas-close-full");
    await press("mobile-canvas-table-open-support-flow");
    expect(byTestId("mobile-canvas-full-view").textContent).toContain("Answer the question");
    await press("mobile-canvas-close-full");
    await press("mobile-canvas-table-open-chart");
    expect(byTestId("mobile-canvas-full-view").textContent).toContain("3.45678");
    await press("mobile-canvas-close-full");
    await press("mobile-canvas-table-open-flow");
    expect(byTestId("mobile-canvas-full-view").textContent).toContain("Writes");
    await press("mobile-canvas-close-full");
    expect(document.body.textContent).toContain("2. Stockholm");
    await press("mobile-canvas-picture-map");
    expect(byTestId("mobile-canvas-full-view").textContent).toContain("1. Oslo");
    await press("mobile-canvas-zoom-in");
    expect(byTestId("mobile-canvas-full-view").textContent).toContain("200%");
    await press("mobile-canvas-close-full");
    await press("mobile-canvas-picture-map");
    expect(byTestId("mobile-canvas-full-view").textContent).toContain("200%");
    expect(requests.every((path) => path.startsWith("/api/"))).toBe(true);
  });

  it("loads only recorded images and leaves embedded clips closed until requested", async () => {
    const version = versionWith([
      {
        kind: "image",
        blockId: "hero",
        generatedImageId: "20000000-0000-4000-8000-000000000606",
        alt: "Sunset",
      },
      {
        kind: "image",
        blockId: "source",
        sourceId: "20000000-0000-4000-8000-000000000608",
        alt: "A cited image",
      },
      {
        kind: "video",
        blockId: "clip",
        generatedVideoJobId: "20000000-0000-4000-8000-000000000607",
        alt: "Flight",
      },
    ]);
    const { open, requests } = reader(version, (path) =>
      path.startsWith("/api/canvas/design-assets?")
        ? Response.json({
            kind: "ready",
            canvasId,
            versionId,
            blockId: "hero",
            assets: [
              { status: "resolved", assetId: "image", mediaType: "image/png", data: "AQID" },
            ],
          })
        : undefined,
    );
    await open();
    expect(byTestId("mobile-canvas-image-hero")).toBeTruthy();
    await press("mobile-canvas-image-hero");
    await press("mobile-canvas-zoom-in");
    expect(byTestId("mobile-canvas-full-view").textContent).toContain("200%");
    await press("mobile-canvas-close-full");
    expect(document.body.textContent).toContain("A cited image");
    expect(requests.filter((path) => path.includes("design-assets"))).toHaveLength(1);
    expect(requests.some((path) => path.includes("video-ticket"))).toBe(false);
    expect(query("mobile-canvas-video-clip")).toBeNull();
    expect(document.body.textContent).toContain("Open this video in the mobile app");
  });

  it("reopens the selected frame without spending another run ticket", async () => {
    const version = versionWith([
      {
        kind: "design",
        blockId: "design",
        title: "Views",
        size: "phone",
        frames: [
          { frameId: "first", title: "Start", html: "<p>First</p>" },
          { frameId: "next", title: "Finish", html: "<p>Next</p>" },
        ],
      },
    ]);
    const asked: unknown[] = [];
    const { open } = reader(version, (path, body) => {
      if (path !== "/api/canvas/design-run") return;
      asked.push(JSON.parse(body ?? "{}"));
      return Response.json({ kind: "unauthorized", canvasId });
    });
    const root = await open();
    await press("mobile-canvas-design-select-next");
    expect(asked).toHaveLength(0);
    await act(async () => root.render(null));
    await open();
    await press("mobile-canvas-visual-run-design");
    expect(asked).toEqual([
      expect.objectContaining({ canvasId, versionId, blockId: "design", frameId: "next" }),
    ]);
  });

  it("restores the leading block by id and relative offset regardless of event order", () => {
    const tops = new Map([
      ["later", 320],
      ["first", 10],
      ["middle", 80],
    ]);
    expect(readingAnchor(-10, tops)).toBeUndefined();
    expect(readingAnchor(170, tops)).toEqual({ blockId: "middle", offset: 90 });
    expect(readingAnchor(320, tops)).toEqual({ blockId: "later", offset: 0 });
  });
});

describe("mobile Canvas detail parity", () => {
  it("discards a replaced reader's response and stops after denied access", async () => {
    const late = Promise.withResolvers<Response>();
    const onTitle = vi.fn();
    const old = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async () => late.promise);
    const sameComputer = "11111111-1111-4111-8111-111111111111";
    const detail = (authenticatedFetch: MobileRemoteTransport["authenticatedFetch"]) =>
      createElement(CanvasDetailView, {
        transport: { hostId: sameComputer, authenticatedFetch },
        canvasId,
        actsAsHostPerson: false,
        watchingOnly: true,
        stale: false,
        onTitle,
      });
    const root = await renderView(detail(old));
    const denied = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async () =>
      Response.json({ kind: "unauthorized", canvasId }),
    );
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: detail(denied),
        }),
      ),
    );
    expect(old.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    await act(async () =>
      late.resolve(Response.json({ kind: "ready", version: sampleVersion(1) })),
    );
    expect(query("mobile-canvas-blocks")).toBeNull();
    expect(query("mobile-canvas-retry")).not.toBeNull();
    expect(onTitle).not.toHaveBeenCalled();
    expect(denied).toHaveBeenCalledOnce();
    await press("mobile-canvas-retry");
    expect(denied).toHaveBeenCalledTimes(2);
  });

  it("shows the document while optional host features are still loading", async () => {
    const pending = Promise.withResolvers<Response>();
    const transport: MobileRemoteTransport = {
      hostId: "host",
      authenticatedFetch: async ({ path }) =>
        path.startsWith("/api/canvas/get")
          ? Response.json({ kind: "ready", version: sampleVersion(1) })
          : pending.promise,
    };
    await renderView(
      createElement(CanvasDetailView, {
        transport,
        canvasId,
        actsAsHostPerson: false,
        watchingOnly: true,
        stale: false,
        initialTags: [],
      }),
    );
    expect(query("mobile-canvas-blocks")).not.toBeNull();
    await act(async () => pending.resolve(new Response(null, { status: 404 })));
    expect(query("mobile-canvas-blocks")).not.toBeNull();
    expect(query("mobile-canvas-public-link-create")).toBeNull();
  });

  it("supports board edits, tags, snapshot copy, public links, and design network toggle for a host-person session", async () => {
    let currentVersion = sampleVersion(1);
    let tags: ReadonlyArray<string> = ["release"];
    let networkAllowed = false;
    let mostLinkDays: number | undefined;
    let published: Record<string, unknown> = {
      kind: "refused",
      code: "refused",
      message: "Your computers have 5 public links together.",
    };
    let shares: Array<Record<string, unknown>> = [
      {
        publicShareId: shareId,
        canvasId: String(canvasId),
        url: "https://share.example.test/s/abc",
        serviceUrl: "https://share.example.test",
        versionId,
        sequence: 1,
        publishedAt: now,
        updatedAt: now,
        expiresAt: "2026-12-01T12:00:00.000Z",
        passwordProtected: false,
        status: "active",
      },
    ];
    const calls: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [];

    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ method, path, body }) => {
        const parsed =
          body === undefined ? undefined : (JSON.parse(String(body)) as Record<string, unknown>);
        calls.push({ method, path, body: parsed });

        if (path.startsWith("/api/canvas/get")) {
          return Response.json({ kind: "ready", version: currentVersion });
        }
        if (path.startsWith("/api/canvas/public-shares")) {
          return Response.json({
            schemaVersion: 1,
            kind: "canvas-public-share-list",
            canvasId: String(canvasId),
            enabled: true,
            serviceUrl: "https://share.example.test",
            shares,
          });
        }
        if (path.startsWith("/api/canvas/network-access") && method === "GET") {
          return Response.json({
            kind: "canvas-network-access",
            canvasId: String(canvasId),
            allowed: networkAllowed,
          });
        }
        if (path === "/api/canvas/network-access" && method === "POST") {
          networkAllowed = Boolean(parsed?.allowed);
          return Response.json({
            kind: "canvas-network-access",
            canvasId: String(canvasId),
            allowed: networkAllowed,
          });
        }
        if (path === "/api/canvas/document-revise") {
          const nextBlocks = parsed?.blocks as CanvasPlanBlock[];
          const nextPlan = nextBlocks.find((b) => b.kind === "plan");
          currentVersion = sampleVersion(currentVersion.sequence + 1, nextPlan);
          return Response.json({
            kind: "accepted",
            canvasId: String(canvasId),
            versionId: String(parsed?.versionId),
            sequence: currentVersion.sequence,
          });
        }
        if (path === "/api/artifacts/tag") {
          const tag = String(parsed?.tag ?? "");
          tags =
            parsed?.kind === "canvas-tag-add"
              ? [...tags, tag]
              : tags.filter((entry) => entry !== tag);
          return Response.json({
            kind: "accepted",
            canvasId: String(canvasId),
            sequence: 1,
            tags,
          });
        }
        if (path === "/api/canvas/export-prepare") {
          return Response.json({
            kind: "approval",
            ...(mostLinkDays === undefined ? {} : { mostLinkDays }),
            card: {
              schemaVersion: 1,
              kind: "canvas-export-approval",
              approvalId,
              canvasId: String(canvasId),
              versionId: String(currentVersion.versionId),
              sequence: currentVersion.sequence,
              targetId: "public-link",
              destinationLabel: "Public link",
              format: "share-document",
              title: "Release overview",
              payload: '{"title":"Release overview"}',
              payloadDigest: `sha256:${"a".repeat(64)}`,
              byteLength: 28,
              expiresAt: "2026-11-24T12:10:00.000Z",
              destinationNote: "It counts as one of your 5 public links.",
              destinationLinkTerms: {
                defaultExpiryDays: 7,
                allowsPassword: true,
              },
            },
          });
        }
        if (path === "/api/canvas/export-decide") {
          if (parsed?.decision === "denied") {
            return Response.json({ kind: "denied", message: "Nothing was published." });
          }
          return Response.json({
            kind: "exported",
            record: {
              schemaVersion: 1,
              kind: "canvas-export",
              exportId: "20000000-0000-4000-8000-000000000199",
              canvasId: String(canvasId),
              versionId: String(currentVersion.versionId),
              sequence: currentVersion.sequence,
              targetId: "public-link",
              destinationLabel: "Public link",
              format: "share-document",
              payloadDigest: `sha256:${"a".repeat(64)}`,
              approvalId,
              outcome: published,
            },
          });
        }
        if (path === "/api/canvas/public-share-revoke") {
          shares = shares.map((share) => ({ ...share, status: "revoked" }));
          return Response.json({
            kind: "revoked",
            share: shares[0],
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    };

    await renderView(
      createElement(CanvasDetailView, {
        transport,
        canvasId: String(canvasId),
        initialTags: tags,
        actsAsHostPerson: true,
        watchingOnly: false,
        stale: false,
      }),
    );

    // 1. Copy snapshot
    await press("mobile-canvas-copy-snapshot");
    expect(clipboardMock.copied[0]).toContain("# Release overview");
    expect(byTestId("mobile-canvas-notice").textContent).toBe("Snapshot copied.");

    // 2. Board edit: add column, add card, move card across columns, remove card
    await typeInto("mobile-canvas-board-add-column-input", "Blocked");
    await press("mobile-canvas-board-add-column-submit");
    expect(
      calls.some(
        (call) =>
          call.path === "/api/canvas/document-revise" &&
          JSON.stringify(call.body).includes("Blocked"),
      ),
    ).toBe(true);

    await typeInto("mobile-canvas-board-add-card-input-phase-1", "Check analytics");
    await press("mobile-canvas-board-add-card-submit-phase-1");
    expect(
      calls.some(
        (call) =>
          call.path === "/api/canvas/document-revise" &&
          JSON.stringify(call.body).includes("Check analytics"),
      ),
    ).toBe(true);

    await press("mobile-canvas-board-move-card-next-task-1");
    await press("mobile-canvas-board-remove-card-task-1");

    // 3. Tag add & remove
    await typeInto("mobile-canvas-tag-input", "launch");
    await press("mobile-canvas-tag-add");
    expect(byTestId("mobile-canvas-tag-launch")).toBeTruthy();
    await press("mobile-canvas-tag-remove-release");
    expect(query("mobile-canvas-tag-release")).toBeNull();

    // 4. Public-link copy, create/update, and revoke
    await press(`mobile-canvas-public-link-copy-${shareId}`);
    expect(clipboardMock.copied).toContain("https://share.example.test/s/abc");

    await press("mobile-canvas-public-link-create");
    expect(byTestId("mobile-canvas-public-link-approval")).toBeTruthy();
    const review = byTestId("mobile-canvas-public-review");
    expect(review.textContent).toContain("Version " + currentVersion.sequence);
    expect(review.textContent).toContain("https://share.example.test");
    expect(review.textContent).toContain("Anyone with the link can view");
    expect(review.textContent).toContain("It counts as one of your 5 public links.");
    expect(calls.some((call) => call.path === "/api/canvas/export-decide")).toBe(false);
    await press("mobile-canvas-review-content");
    expect(byTestId("mobile-canvas-full-view").textContent).toContain(
      '{"title":"Release overview"}',
    );
    await press("mobile-canvas-close-full");
    expect(offeredDays()).toEqual(["1", "7", "30", "90", "365", "never"]);
    await press("mobile-canvas-public-link-deny");
    // The same card where the account's links may last 30 days at most.
    mostLinkDays = 30;
    await press("mobile-canvas-public-link-create");
    expect(offeredDays()).toEqual(["1", "7", "30"]);
    const notice = () => byTestId("mobile-canvas-public-link-notice").textContent;
    await press("mobile-canvas-public-link-approve");
    expect(notice()).toBe("Your computers have 5 public links together.");
    published = {
      kind: "receipt",
      receipt: { kind: "link", href: "https://share.example.test/s/new" },
    };
    await press("mobile-canvas-public-link-create");
    await press("mobile-canvas-public-link-approve");
    expect(notice()).toBe("Published https://share.example.test/s/new");
    for (const [expiresAt, ends] of [
      ["2027-01-27T10:00:00.000Z", "Expires 2027-01-27"],
      [null, "Never expires"],
    ] as const) {
      const href = "https://share.example.test/s/new";
      published = { kind: "receipt", receipt: { kind: "link", href, expiresAt } };
      await press("mobile-canvas-public-link-create");
      await press("mobile-canvas-public-link-approve");
      expect(notice()).toBe(`Published ${href} · ${ends}`);
    }

    await press(`mobile-canvas-public-link-revoke-${shareId}`);
    await press(`mobile-canvas-public-link-revoke-confirm-${shareId}`);
    expect(calls.some((call) => call.path === "/api/canvas/public-share-revoke")).toBe(true);

    // 5. Design network switch
    const networkToggle = byTestId("mobile-canvas-network-switch");
    const networkInput = networkToggle.querySelector("input");
    await act(async () => {
      (networkInput instanceof HTMLElement ? networkInput : networkToggle).click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      calls.some(
        (call) =>
          call.method === "POST" &&
          call.path === "/api/canvas/network-access" &&
          (call.body as { allowed?: boolean }).allowed === true,
      ),
    ).toBe(true);
  });

  it("hides all Canvas mutation controls for watching, restricted, and stale sessions while preserving read-only snapshot and link copy", async () => {
    const calls: Array<{ readonly method: string; readonly path: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ method, path }) => {
        calls.push({ method, path });
        if (path.startsWith("/api/canvas/get")) {
          return Response.json({ kind: "ready", version: sampleVersion(1) });
        }
        if (path.startsWith("/api/canvas/public-shares")) {
          return Response.json({
            schemaVersion: 1,
            kind: "canvas-public-share-list",
            canvasId: String(canvasId),
            enabled: true,
            serviceUrl: "https://share.example.test",
            shares: [
              {
                publicShareId: shareId,
                canvasId: String(canvasId),
                url: "https://share.example.test/s/abc",
                serviceUrl: "https://share.example.test",
                versionId,
                sequence: 1,
                publishedAt: now,
                updatedAt: now,
                expiresAt: null,
                passwordProtected: false,
                status: "active",
              },
            ],
          });
        }
        return new Response("Forbidden", { status: 403 });
      }),
    };

    for (const standing of [
      { actsAsHostPerson: false, watchingOnly: false, stale: false },
      { actsAsHostPerson: true, watchingOnly: true, stale: false },
      { actsAsHostPerson: true, watchingOnly: false, stale: true },
    ]) {
      calls.length = 0;
      const root = await renderView(
        createElement(CanvasDetailView, {
          transport,
          canvasId: String(canvasId),
          initialTags: ["release"],
          ...standing,
        }),
      );
      expect(query("mobile-canvas-copy-snapshot")).not.toBeNull();
      expect(query(`mobile-canvas-public-link-copy-${shareId}`)).not.toBeNull();
      expect(query("mobile-canvas-board-add-column-input")).toBeNull();
      expect(query("mobile-canvas-board-add-card-input-phase-1")).toBeNull();
      expect(query("mobile-canvas-board-remove-card-task-1")).toBeNull();
      expect(query("mobile-canvas-tag-input")).toBeNull();
      expect(query("mobile-canvas-tag-remove-release")).toBeNull();
      expect(query("mobile-canvas-public-link-create")).toBeNull();
      expect(query(`mobile-canvas-public-link-revoke-${shareId}`)).toBeNull();
      expect(query("mobile-canvas-network-section")).toBeNull();
      expect(calls.some((call) => call.path.includes("network-access"))).toBe(false);
      act(() => root.unmount());
      document.body.replaceChildren();
    }
  });

  it("opens at a design sent from the computer and names the Canvas it read", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ path }) =>
        path.startsWith("/api/canvas/get")
          ? Response.json({ kind: "ready", version: sampleVersion(1) })
          : new Response("Forbidden", { status: 403 }),
      ),
    };
    const onTitle = vi.fn();
    await renderView(
      createElement(CanvasDetailView, {
        transport,
        canvasId: String(canvasId),
        actsAsHostPerson: false,
        watchingOnly: false,
        stale: false,
        focusBlockId: "design-1",
        onTitle,
      }),
    );
    expect(byTestId("mobile-canvas-focused-block").textContent).toContain("Landing preview");
    expect(onTitle).toHaveBeenCalledWith(String(canvasId), "Release overview");
  });

  it("preserves exact Artifact tag case and retains board drafts when the host rejects a save", async () => {
    let tags: ReadonlyArray<string> = ["Release"];
    const tagRequests: Array<{ readonly kind?: unknown; readonly tag?: unknown }> = [];
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ path, body }) => {
        const parsed =
          body === undefined ? undefined : (JSON.parse(String(body)) as Record<string, unknown>);
        if (path.startsWith("/api/canvas/get")) {
          return Response.json({ kind: "ready", version: sampleVersion(1) });
        }
        if (path.startsWith("/api/canvas/public-shares")) {
          return Response.json({
            schemaVersion: 1,
            kind: "canvas-public-share-list",
            canvasId: String(canvasId),
            enabled: false,
            shares: [],
          });
        }
        if (path.startsWith("/api/canvas/network-access")) {
          return Response.json({
            kind: "canvas-network-access",
            canvasId: String(canvasId),
            allowed: false,
          });
        }
        if (path === "/api/canvas/document-revise") {
          return Response.json({
            kind: "denied",
            denialCode: "stale-version",
            message: "This board changed on the host.",
          });
        }
        if (path === "/api/artifacts/tag") {
          tagRequests.push({ kind: parsed?.kind, tag: parsed?.tag });
          const tag = String(parsed?.tag ?? "");
          tags =
            parsed?.kind === "canvas-tag-add"
              ? [...tags, tag]
              : tags.filter((entry) => entry !== tag);
          return Response.json({
            kind: "accepted",
            canvasId: String(canvasId),
            sequence: 1,
            tags,
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    };

    await renderView(
      createElement(CanvasDetailView, {
        transport,
        canvasId: String(canvasId),
        initialTags: tags,
        actsAsHostPerson: true,
        watchingOnly: false,
        stale: false,
      }),
    );

    // Removing a mixed-case desktop tag preserves its exact case, and adding a mixed-case tag keeps its case.
    await press("mobile-canvas-tag-remove-Release");
    expect(query("mobile-canvas-tag-Release")).toBeNull();
    await typeInto("mobile-canvas-tag-input", "  Launch-QA  ");
    await press("mobile-canvas-tag-add");
    expect(byTestId("mobile-canvas-tag-Launch-QA")).toBeTruthy();
    expect(tagRequests).toEqual([
      { kind: "canvas-tag-remove", tag: "Release" },
      { kind: "canvas-tag-add", tag: "Launch-QA" },
    ]);

    // When the host refuses a board save, the new-column and new-card drafts remain intact.
    await typeInto("mobile-canvas-board-add-column-input", "Blocked");
    await press("mobile-canvas-board-add-column-submit");
    expect(byTestId("mobile-canvas-notice").textContent).toBe("This board changed on the host.");
    expect((byTestId("mobile-canvas-board-add-column-input") as HTMLInputElement).value).toBe(
      "Blocked",
    );

    await typeInto("mobile-canvas-board-add-card-input-phase-1", "Check analytics");
    await press("mobile-canvas-board-add-card-submit-phase-1");
    expect((byTestId("mobile-canvas-board-add-card-input-phase-1") as HTMLInputElement).value).toBe(
      "Check analytics",
    );
  });
});
