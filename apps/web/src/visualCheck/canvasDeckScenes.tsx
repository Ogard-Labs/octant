import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasDefinition,
  type CanvasBrandScheme,
  type CanvasDefinition,
  type CanvasLookId,
} from "@octant/contracts/canvas";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { designDocument, type DesignAssetRuntime } from "../canvas/blocks/designDocument";
import type { DesignRunRuntime } from "../canvas/blocks/designRunningFrame";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { folderlessProvenance } from "../canvas/test-fixtures";
import {
  CANVAS_DECK_COPY_BUTTON,
  CANVAS_DECK_COPY_SCENE,
  CANVAS_DECK_PRESENT_BUTTON,
  CANVAS_DECK_PRESENT_SCENE,
  CANVAS_DECK_RUN_BUTTON,
  CANVAS_DECK_RUNNING_SCENE,
  CANVAS_DECK_SLIDES_SCENE,
} from "./canvasDeckSceneList";
import { RUNNING_PAGE_HEARTBEAT } from "./runningPageStub";
import { drawn } from "./surfaceScenes";

/**
 * One deck in a look: a title slide built from the frame kit, then typed
 * blocks in each layout with their titles and takeaways and the deck's
 * footer. The document lists them as thumbnails; Present opens on the first
 * typed slide.
 */

const base = { schemaVersion: CANVAS_SCHEMA_VERSION } as const;

const COVER = `<section class="oct-slide oct-slide--title"><header class="oct-slide__header"><span>Freight review</span><span>Q3</span></header><div class="oct-slide__body"><p class="oct-slide__eyebrow">Quarterly review</p><h1 class="oct-slide__display">Three regions, one network</h1><p class="oct-slide__subtitle">What grew this quarter, and what we do next</p></div><footer class="oct-slide__footer"><span>Octant</span><span class="oct-slide__count"></span></footer></section>`;

const PLACED_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "cover",
    kind: "design",
    title: "Cover",
    size: "slide",
    theme: "workspace",
    frames: [{ frameId: "title", title: "Title", html: COVER }],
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
  { ...base, blockId: "arr", kind: "metric", label: "Annual revenue", value: 12, unit: "M" },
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
      ["West", 121],
    ],
  },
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
      { edgeId: "app-api", source: "app", target: "api", style: "arrow" },
      { edgeId: "api-store", source: "api", target: "store", style: "arrow" },
    ],
  },
];

const SLIDES = {
  cover: { slideId: "cover", blockId: "cover", frameId: "title" },
  trend: {
    slideId: "trend",
    blockId: "trend",
    title: "Volume grew three quarters running",
    takeaway: "The new region carried most of it.",
    layout: "headline",
  },
  arr: {
    slideId: "arr",
    blockId: "arr",
    title: "Revenue doubled",
    takeaway: "Twelve million a year, from six.",
    layout: "big-number",
  },
  regions: {
    slideId: "regions",
    blockId: "regions",
    title: "South leads on volume",
    takeaway: "West is the next to grow.",
    layout: "split",
  },
  flow: {
    slideId: "flow",
    blockId: "flow",
    title: "Every order takes one path",
    takeaway: "Only the store holds state.",
    layout: "headline",
    builds: [
      { anchor: "app" },
      { anchor: "api", entrance: "fade" },
      { anchor: "store", entrance: "fade" },
    ],
  },
} as const;

function deckBlock(order: ReadonlyArray<keyof typeof SLIDES>) {
  return {
    ...base,
    blockId: "deck",
    kind: "deck",
    title: "Quarterly freight review",
    transition: "fade",
    header: "Freight review",
    footer: "Octant",
    slides: order.map((key) => SLIDES[key]),
  };
}

function deckDocument(
  look: CanvasLookId,
  scheme: CanvasBrandScheme,
  order: ReadonlyArray<keyof typeof SLIDES>,
): CanvasDefinition {
  const designSystem = canvasLookDesignSystem(look, scheme);
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Freight review",
    provenance: folderlessProvenance,
    sourceManifest: [],
    ...(designSystem === undefined ? {} : { designSystem }),
    blocks: [...PLACED_BLOCKS, deckBlock(order)],
  });
}

/**
 * The deck alone, in the workspace theme: the document holds only the blocks
 * its slides show, which it draws in the deck rather than again beside it,
 * so the picture is the deck's list, and a dark window draws it dark.
 */
function deckOnlyDocument(order: ReadonlyArray<keyof typeof SLIDES>): CanvasDefinition {
  const shown = new Set<string>(order.map((key) => SLIDES[key].blockId));
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Freight review",
    provenance: folderlessProvenance,
    sourceManifest: [],
    blocks: [
      ...PLACED_BLOCKS.filter((block) =>
        shown.has((block as { readonly blockId: string }).blockId),
      ),
      deckBlock(order),
    ],
  });
}

const ALL_SLIDES = ["cover", "trend", "arr", "regions", "flow"] as const;

/**
 * An interactive slide: a route map whose script lights the busiest lane. The
 * stand-in page is the design's own, its script allowed, beating every second
 * as a running page must, so the picture shows it running. Nothing in it
 * moves, so two pictures agree.
 */
const ROUTES_PAGE = `<section class="oct-slide"><header class="oct-slide__header"><span>Freight review</span><span>Live</span></header><div class="oct-slide__body"><h2 class="oct-slide__title">Where the volume moves</h2><ul class="oct-slide__list routes"><li data-lane="north">North to South</li><li data-lane="south">South to West</li><li data-lane="west">West to North</li></ul></div><footer class="oct-slide__footer"><span>Octant</span><span class="oct-slide__count"></span></footer></section><script>document.querySelector('[data-lane="south"]').dataset.busiest = "true";</script>`;

const ROUTES = decodeCanvasBlock({
  ...base,
  blockId: "routes",
  kind: "design",
  title: "Routes",
  size: "slide",
  theme: "workspace",
  runsScript: true,
  styles: ".routes [data-busiest] { color: var(--oct-accent); font-weight: 700; }",
  frames: [{ frameId: "map", title: "Map", html: ROUTES_PAGE }],
});

const routesRun: DesignRunRuntime = {
  start: async (_blockId, _frameId, frameTheme) => {
    if (ROUTES.kind !== "design") return { kind: "refused", reason: "No page." };
    const page = designDocument(ROUTES, frameTheme === undefined ? {} : { theme: frameTheme })
      .replace("default-src 'none';", "default-src 'none'; script-src 'unsafe-inline';")
      .replace("</body>", `<script>${RUNNING_PAGE_HEARTBEAT}</script></body>`);
    return { kind: "ready", url: `data:text/html;charset=utf-8,${encodeURIComponent(page)}` };
  },
  contained: true,
  drawnIn: "frame",
  runsOnOpen: false,
};

function runningDeckDocument(): CanvasDefinition {
  const designSystem = canvasLookDesignSystem("technical", "light");
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Freight review",
    provenance: folderlessProvenance,
    sourceManifest: [],
    ...(designSystem === undefined ? {} : { designSystem }),
    blocks: [
      ...PLACED_BLOCKS,
      ROUTES,
      {
        ...base,
        blockId: "deck",
        kind: "deck",
        title: "Quarterly freight review",
        header: "Freight review",
        footer: "Octant",
        slides: [{ slideId: "routes", blockId: "routes", frameId: "map" }, SLIDES.arr],
      },
    ],
  });
}

/** A host that draws slides: the scene shows the copy it offers, and copies nothing. */
const slidesDrawnByTheHost: DesignAssetRuntime = {
  resolve: async () => undefined,
  slidePicture: async () => new Blob([], { type: "image/png" }),
};

/**
 * Opens Present on the deck, once: StrictMode runs a scene's `settled` twice,
 * and a second press of Present while the player loads asks for the same
 * player again. Run is pressed by the scene's `open`, which only the live run
 * clicks, so the first run's press cannot turn it into Stop before the second
 * run looks for it.
 */
async function presentOpened(): Promise<void> {
  await drawn(CANVAS_DECK_PRESENT_BUTTON)();
  if (document.querySelector(".canvas-deck-player") === null) {
    document.querySelector<HTMLElement>(CANVAS_DECK_PRESENT_BUTTON)?.click();
  }
  await drawn(CANVAS_DECK_RUN_BUTTON)();
}

/** The look's faces load on first use; a picture waits for them. */
async function facesLoaded() {
  await document.fonts.ready;
}

export const CANVAS_DECK_RENDERERS = [
  {
    id: CANVAS_DECK_SLIDES_SCENE,
    render: () => (
      <div aria-label="Deck in a look" className="visual-check__looks" role="group">
        {(
          [
            ["technical", "light"],
            ["editorial", "dark"],
          ] as const
        ).map(([look, scheme]) => (
          <div className="visual-check__look" key={`${look}-${scheme}`}>
            <CanvasDocument definition={deckDocument(look, scheme, ALL_SLIDES)} />
          </div>
        ))}
      </div>
    ),
    settled: async () => {
      await drawn(
        '.visual-check__look:last-child .canvas-deck__thumb [data-layout="split"] table',
      )();
      await drawn(
        '.visual-check__look:last-child .canvas-deck__thumb [data-layout="headline"] svg',
      )();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_DECK_PRESENT_SCENE,
    // Present opens on the first slide: a typed one, in its layout.
    render: () => (
      <div className="visual-check__look">
        <CanvasDocument
          definition={deckDocument("technical", "light", ["trend", "arr", "regions", "cover"])}
        />
      </div>
    ),
    settled: facesLoaded,
  },
  {
    id: CANVAS_DECK_RUNNING_SCENE,
    // Present opens on the interactive slide, and the presenter chose Run.
    render: () => (
      <div className="visual-check__look">
        <CanvasDocument definition={runningDeckDocument()} designRunRuntime={routesRun} />
      </div>
    ),
    settled: async () => {
      await presentOpened();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_DECK_COPY_SCENE,
    // Where the host draws slides, a slide's Copy as PNG shows on its picture
    // while the slide is pointed at or holds focus. No scripted event can
    // point at it, so the scene puts focus on the first slide's.
    render: () => (
      <div className="visual-check__look">
        <CanvasDocument
          definition={deckOnlyDocument(["trend", "arr", "regions"])}
          designAssetRuntime={slidesDrawnByTheHost}
        />
      </div>
    ),
    settled: async () => {
      await drawn(".canvas-deck__tools button")();
      await drawn('.canvas-deck__thumb [data-layout="split"] table')();
      await drawn('.canvas-deck__thumb [data-layout="headline"] svg')();
      document.querySelector<HTMLElement>(CANVAS_DECK_COPY_BUTTON)?.focus();
    },
  },
];
