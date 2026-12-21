import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { onboardingWorkshopWhiteboardExample } from "@octant/domain";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { chatProvenance } from "../canvas/test-fixtures";
import { CANVAS_WHITEBOARD_SCENE, CANVAS_WHITEBOARD_TURN_SCENE } from "./canvasWhiteboardSceneList";
import { drawn } from "./surfaceScenes";

/**
 * The worked workshop board on a Canvas: three tinted sections, notes, a
 * diamond, and connectors, one dashed. One scene picks a note so its words
 * panel shows beside Add note; the other picks a section so the board offers
 * to turn it into a diagram, an outline, or a deck.
 */

const definition = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Onboarding workshop",
  provenance: chatProvenance,
  sourceManifest: [],
  blocks: [onboardingWorkshopWhiteboardExample()],
});

const noop = (): void => undefined;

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
];
