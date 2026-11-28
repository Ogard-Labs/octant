import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  decodeCanvasVersionId,
} from "@octant/contracts/canvas";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  adoptCanvasDirectionChanges,
  branchCanvasDirection,
  setCanvasDirectionStatus,
} from "./canvasDirectionPolicy";

function sampleDefinition() {
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Checkout Exploration",
    sourceManifest: [],
    provenance: {
      hostId: "33333333-3333-4333-8333-333333333333",
      mode: "chat",
      projectId: null,
      threadId: "44444444-4444-4444-8444-444444444444",
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
      providerInstanceId: "55555555-5555-4555-8555-555555555555",
      modelId: "model-1",
      createdAt: "2026-11-28T12:00:00.000Z",
    },
    blocks: [
      {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        blockId: "checkout",
        kind: "mockup",
        device: "phone",
        title: "Checkout",
        nodes: [
          {
            nodeId: "cta",
            component: "button",
            label: "Pay now",
            tone: "accent",
            layout: { gap: "$space-sm" },
          },
        ],
      },
    ],
  });
}

describe("canvasDirectionPolicy", () => {
  it("branches blocks into named directions preserving internal nodeIds and selectively adopts copy without clobbering style or layout", () => {
    const base = sampleDefinition();
    const versionId = decodeCanvasVersionId("11111111-1111-4111-8111-111111111111");
    const now = decodeUtcTimestamp("2026-11-28T13:00:00.000Z");

    const dirA = branchCanvasDirection({
      definition: base,
      sourceBlockIds: ["checkout"],
      directionId: "dir-a",
      name: "Compact",
      originVersionId: versionId,
      originSequence: 1,
      createdAt: now,
    });
    expect(dirA.ok).toBe(true);
    if (!dirA.ok) return;

    const dirB = branchCanvasDirection({
      definition: dirA.definition,
      sourceBlockIds: ["checkout"],
      directionId: "dir-b",
      name: "Expressive",
      originVersionId: versionId,
      originSequence: 1,
      createdAt: now,
    });
    expect(dirB.ok).toBe(true);
    if (!dirB.ok) return;

    // Modify dir-b copy, tone, and layout
    const dirBBlockId = String(dirB.direction.blockIds[0]);
    const modified = {
      ...dirB.definition,
      blocks: dirB.definition.blocks.map((block) =>
        block.kind === "mockup" && String(block.blockId) === dirBBlockId
          ? {
              ...block,
              nodes: block.nodes.map((node) => ({
                ...node,
                label: "Complete purchase",
                tone: "success" as const,
                layout: { gap: "$space-lg" as const },
              })),
            }
          : block,
      ),
    };

    // Adopt ONLY copy from dir-b into dir-a
    const adopted = adoptCanvasDirectionChanges({
      definition: modified,
      fromDirectionId: "dir-b",
      toDirectionId: "dir-a",
      scope: "copy",
    });
    expect(adopted.ok).toBe(true);
    if (!adopted.ok) return;
    expect(adopted.adoptedCount).toBe(1);

    const dirABlockId = String(dirA.direction.blockIds[0]);
    const dirABlock = adopted.definition.blocks.find((b) => String(b.blockId) === dirABlockId);
    expect(dirABlock?.kind).toBe("mockup");
    if (dirABlock?.kind === "mockup") {
      expect(dirABlock.nodes[0]?.label).toBe("Complete purchase");
      // Style & layout stayed untouched!
      expect(dirABlock.nodes[0]?.tone).toBe("accent");
      expect(dirABlock.nodes[0]?.layout?.gap).toBe("$space-sm");
    }

    const chosen = setCanvasDirectionStatus(adopted.definition, "dir-a", "chosen", now);
    expect(chosen.directions?.find((d) => String(d.directionId) === "dir-a")?.status).toBe(
      "chosen",
    );
  });
});
