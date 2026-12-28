import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { onboardingWorkshopWhiteboardExample } from "@octant/domain";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { folderlessProvenance } from "../canvas/test-fixtures";
import type { DesignAssetRuntime } from "../canvas/blocks/designDocument";
import {
  CANVAS_WHITEBOARD_PICTURES_SCENE,
  CANVAS_WHITEBOARD_SCENE,
  CANVAS_WHITEBOARD_TURN_SCENE,
} from "./canvasWhiteboardSceneList";
import { drawn } from "./surfaceScenes";

/**
 * The worked workshop board on a Canvas: three tinted sections, notes, a
 * diamond, and connectors, one dashed. One scene picks a note so its words
 * panel shows beside Add note; the other picks a section so the board offers
 * to turn it into a diagram, an outline, or a deck. A third board places two
 * image blocks: one picture drawn whole in its box and picked, so the panel
 * offers to take it off the board, and one the host cannot give, framed as
 * unavailable.
 */

const definition = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Onboarding workshop",
  provenance: folderlessProvenance,
  sourceManifest: [],
  blocks: [onboardingWorkshopWhiteboardExample()],
});

const noop = (): void => undefined;

/**
 * A screen sketch at twice the size the board draws it, so it stays sharp: a
 * header bar, a card with three lines, and a button.
 */
const SKETCH =
  "iVBORw0KGgoAAAANSUhEUgAAAgAAAAFACAIAAABFqlNcAAAFsUlEQVR42u3duxFAUBRFUR3J6UIfuhSJBIR6EDBCSvCdwbXOrAp8ZmfvJWleAPBDiUcAIAAACAAAAgCAAAAgAAAIAAACAIAAACAAAAgAAAIAgAAA8LEALDfNawAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAABAAAAQAQAAEAEAABABAAAQAQAAEAEAABABAAAQAQAAEAEAABAIgeAAAEAAABAEAAABAAAAQAAAEAQAAAEAAABAAAAQBAAAAQAAAEAIAjARinGYAfEgAAAQBAAAAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAABAAAAQBAAAAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAAAQBAAAAQAAAEAAABAEAAABAAAATgmqbrAUISgO0ALGZm4SYAAmBmAiAAAmBmAiAAAmBmAiAAAmBmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmJgACIABmJgACIABmJgACIABmJgACYGYmAAJgZiYAAmBmJgACcH5V3QIPEgABEAAQAAEQAAEAARAAARAAEAABEAABAAEQAAEQABAAARAAAQABEAABEAAQAAEQAAEAARAAARAAEAABEAABAAEQAAEQABAAARAAvx8IgAAIACAAAuA4aDMzARAAMzMBEAAzMwEQADMzARAAMzMBEAAzMwEQADMzARAAMzMBEAAzMwEQADMTAAEQADMTAAEQADMTAAEQADMTAAHwoZiZAAiAmZkACICZmQAIgJmZAAiAmZkACMC+uZAPVySaAAgACIAJgACAAJgACAAIgAmAAIAAmAAIAAiACYAAgACYAAgACIAJgACAAJgACAAIgAmAAIAAmAAIAAiAAAiAAIAACIAACAAIgAAIgOOgzUwABMCHYmYCIABmZgIgAGZmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmZgIgAGZmAiAAZmYCIABmZgLgSkhwFaUJgACAAJgACAAIgAmAAIAACIAACAAIgAAIgACAAAiAAAgACIAACIAAgAAIgAAIAAiAAAiAAIAACIAACAAIgAAIgACAAAiAAAgACIAACIAAgAAIgACYmQmAAJiZCYAAmJkJgACYmQmAAJiZCYAAmJkJgACYmQmAAJiZCYAAmJkJgACYmQmAAJiZCYAAmJkJgACYmQAIgACYmQAIgACYmQAIgACYmQAIgJmZAAiAmZkACICZmQAIgJmZAAiAmZkACICZmQAIgJmZAAiAmZkACICZmQAIgJmZAAiAmZkACICZmQAIgJmZAAiAmZkACICZmQAIgJmZAAiAmZkACICZmQAIgJmZAAiAmZkACICZCYAACICZCYAACICZCYAACICZCYAAmJkJgACYmQmAAJiZCYAAmJkJgACYmQmAAJiZCYAAmJkJgACYmQmAAJiZCcBbAwAQkgAAIAAACAAAAgCAAAAgAAAIAAACAIAAACAAAAgAAAIAgAAAIAAAAgCAAAAgAAAIAAACAIAAACAAAAgAAAJwUFYOBOaXAwEQAAEABEAABAAQAAEQAEAAEABAABAAQAAQAEAAEABAABAAQAAQAEAAEABAABAAQAAQAEAAEAAQAAFAAEAABAABAAEQAAQABEAAEAAQAAFAAEAABAABAAEQAAQABEAAEAAQAAFAAEAABAABAAEQAAEABEAABAAQAAEQAEAAEABAABAAQAAQAEAAEABAABAAQAAQAEAAEABAABAAQAAQAODNAQBAAAAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAAAQBAAAAQAAAEAAABAEAAABAAAAQAAAEAQAAAEAAAHrcCzW6met0HiTAAAAAASUVORK5CYII=";

const pictured = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Sign-up flow",
  provenance: folderlessProvenance,
  sourceManifest: [],
  blocks: [
    {
      blockId: "sketch",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      generatedImageId: "11111111-1111-4111-8111-111111111111",
      alt: "A sketch of the sign-up screen",
    },
    {
      blockId: "prototype",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      generatedImageId: "22222222-2222-4222-8222-222222222222",
      alt: "A photo of the paper prototype",
    },
    {
      blockId: "flow",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "whiteboard",
      title: "Sign-up flow",
      items: [
        { itemId: "start", type: "note", text: "Open the app", x: 20, y: 60 },
        {
          itemId: "screen",
          type: "image",
          imageBlockId: "sketch",
          x: 260,
          y: 40,
          width: 256,
          height: 160,
        },
        {
          itemId: "photo",
          type: "image",
          imageBlockId: "prototype",
          x: 680,
          y: 40,
          width: 200,
          height: 160,
        },
      ],
      connectors: [
        { connectorId: "to-screen", from: "start", to: "screen" },
        { connectorId: "to-photo", from: "screen", to: "photo", label: "tried on paper" },
      ],
    },
  ],
});

const pictures: DesignAssetRuntime = {
  resolve: async (blockId) =>
    blockId === "sketch"
      ? [{ assetId: "image" as never, status: "resolved", mediaType: "image/png", data: SKETCH }]
      : [{ assetId: "image" as never, status: "unavailable", reason: "missing" }],
};

export const CANVAS_WHITEBOARD_RENDERERS = [
  {
    id: CANVAS_WHITEBOARD_SCENE,
    render: () => (
      <CanvasDocument definition={definition} documentEditRuntime={{ onUpdateBlock: noop }} />
    ),
    settled: drawn(".canvas-whiteboard__svg .canvas-whiteboard__item"),
  },
  {
    id: CANVAS_WHITEBOARD_TURN_SCENE,
    render: () => (
      <CanvasDocument
        definition={definition}
        whiteboardRuntime={{ turnSection: async () => ({ status: "sent" as const }) }}
      />
    ),
    settled: drawn(".canvas-whiteboard__svg .canvas-whiteboard__section"),
  },
  {
    id: CANVAS_WHITEBOARD_PICTURES_SCENE,
    render: () => (
      <CanvasDocument
        definition={pictured}
        designAssetRuntime={pictures}
        documentEditRuntime={{ onUpdateBlock: noop }}
      />
    ),
    settled: drawn(".canvas-whiteboard__svg image.canvas-whiteboard__picture"),
  },
];
