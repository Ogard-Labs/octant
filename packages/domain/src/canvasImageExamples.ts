import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";

/**
 * A visual review's evidence an agent is shown when it asks how to draw
 * images: two screenshots it saved in the thread's folder, side by side in a
 * columns block, each with the finding as a badge, a title, and a caption.
 * Written as an agent writes them, naming each picture by `file`: the host
 * keeps a copy when the Canvas is written and the stored block names it as
 * `keptImage`. Describe returns these objects as-is.
 */
export const reviewGalleryExample = [
  {
    blockId: "captures",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "columns" as const,
    tracks: [{ blockIds: ["workspace-dark"] }, { blockIds: ["invoice-table"] }],
  },
  {
    blockId: "workspace-dark",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "image" as const,
    file: "review/workspace-dark.png",
    alt: "The full workspace in dark mode with the inbox, reader, and inspector open",
    title: "Full workspace (dark)",
    badge: { label: "P1", tone: "danger" as const },
    caption:
      "Toolbar pills break after a late width change, and the inspector leaves a 230 pt gap.",
  },
  {
    blockId: "invoice-table",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "image" as const,
    file: "review/invoice-table.png",
    alt: "An invoice email whose quarterly table keeps its header row and grid lines",
    title: "Data tables in mail",
    badge: { label: "Fixed", tone: "success" as const },
    caption: "Real header cells and bold summary rows are kept.",
  },
];
