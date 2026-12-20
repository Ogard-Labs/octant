import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasBrandScheme,
  type CanvasDefinition,
  type CanvasLookId,
} from "@octant/contracts/canvas";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { chatProvenance } from "../canvas/test-fixtures";
import { CANVAS_DECK_PRESENT_SCENE, CANVAS_DECK_SLIDES_SCENE } from "./canvasDeckSceneList";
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

function deckDocument(
  look: CanvasLookId,
  scheme: CanvasBrandScheme,
  order: ReadonlyArray<keyof typeof SLIDES>,
): CanvasDefinition {
  const designSystem = canvasLookDesignSystem(look, scheme);
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Freight review",
    provenance: chatProvenance,
    sourceManifest: [],
    ...(designSystem === undefined ? {} : { designSystem }),
    blocks: [
      ...PLACED_BLOCKS,
      {
        ...base,
        blockId: "deck",
        kind: "deck",
        title: "Quarterly freight review",
        transition: "fade",
        header: "Freight review",
        footer: "Octant",
        slides: order.map((key) => SLIDES[key]),
      },
    ],
  });
}

const ALL_SLIDES = ["cover", "trend", "arr", "regions", "flow"] as const;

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
];
