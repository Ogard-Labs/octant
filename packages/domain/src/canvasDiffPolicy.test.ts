import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { decodeCanvasContextSelection } from "@octant/contracts/canvasContext";
import {
  canvasSelectionDisplayName,
  diffCanvasDefinitions,
  formatCanvasContextSelection,
} from "./canvasDiffPolicy";

const baseProvenance = {
  mode: "work" as const,
  hostId: "local",
  projectId: "11111111-1111-4111-8111-111111111111",
  threadId: "22222222-2222-4222-8222-222222222222",
  actor: { kind: "local-user" as const, actorId: "33333333-3333-4333-8333-333333333333" },
  providerInstanceId: "44444444-4444-4444-8444-444444444444",
  modelId: "model-a",
  createdAt: "2026-11-28T12:00:00.000Z",
};

describe("canvasDiffPolicy", () => {
  it("matches reordered blocks by id and reports nested design frame and mockup node changes", () => {
    const earlier = decodeCanvasDefinition({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Checkout v1",
      provenance: baseProvenance,
      sourceManifest: [],
      blocks: [
        {
          blockId: "intro",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "heading",
          level: 1,
          text: "Checkout",
        },
        {
          blockId: "screens",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "design",
          title: "Screens",
          size: "phone",
          frames: [
            { frameId: "cart", title: "Cart", html: "<main>Cart v1</main>" },
            { frameId: "pay", title: "Pay", html: "<main>Pay v1</main>" },
          ],
        },
        {
          blockId: "wire",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "mockup",
          device: "phone",
          title: "Wireframe",
          nodes: [
            { nodeId: "root", component: "stack", label: "Root" },
            { nodeId: "cta", component: "button", label: "Continue", parentId: "root" },
          ],
        },
      ],
    });

    const later = decodeCanvasDefinition({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Checkout v2",
      provenance: baseProvenance,
      sourceManifest: [],
      blocks: [
        {
          blockId: "wire",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "mockup",
          device: "phone",
          title: "Wireframe",
          nodes: [
            { nodeId: "root", component: "stack", label: "Root" },
            { nodeId: "cta", component: "button", label: "Pay now", parentId: "root" },
          ],
        },
        {
          blockId: "intro",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "heading",
          level: 1,
          text: "Checkout",
        },
        {
          blockId: "screens",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "design",
          title: "Screens",
          size: "phone",
          frames: [
            { frameId: "cart", title: "Cart", html: "<main>Cart v2</main>" },
            { frameId: "done", title: "Done", html: "<main>Done</main>" },
          ],
        },
      ],
    });

    const diff = diffCanvasDefinitions(earlier, later);
    expect(diff.titleChanged).toBe(true);
    // Reordered unchanged heading is not reported as changed.
    expect(diff.blocks.map((block) => block.blockId)).toEqual(["wire", "screens"]);
    expect(diff.blocks[0]?.children).toEqual([
      { kind: "modified", elementKind: "node", id: "cta", label: "Pay now" },
    ]);
    expect(diff.blocks[1]?.children).toEqual([
      { kind: "modified", elementKind: "frame", id: "cart", label: "Cart" },
      { kind: "added", elementKind: "frame", id: "done", label: "Done" },
      { kind: "removed", elementKind: "frame", id: "pay", label: "Pay" },
    ]);
  });

  it("formats whole-canvas and element-scoped context selections clearly", () => {
    const selection = decodeCanvasContextSelection({
      id: "55555555-5555-4555-8555-555555555555",
      canvasId: "66666666-6666-4666-8666-666666666666",
      versionId: "77777777-7777-4777-8777-777777777777",
      sequence: 4,
      displayName: "Checkout flow",
      scope: "element",
      target: {
        kind: "frame",
        blockId: "screens",
        frameId: "cart",
        label: "Cart screen",
      },
    });
    expect(formatCanvasContextSelection(selection)).toBe("Checkout flow (v4) · Cart screen");
  });

  it("names a selection from any title a Canvas may have", () => {
    const named = (title: string) =>
      decodeCanvasContextSelection({
        id: "55555555-5555-4555-8555-555555555555",
        canvasId: "66666666-6666-4666-8666-666666666666",
        versionId: "77777777-7777-4777-8777-777777777777",
        sequence: 1,
        scope: "whole-canvas",
        displayName: canvasSelectionDisplayName(title),
      }).displayName;
    expect(named("Checkout flow")).toBe("Checkout flow");
    expect(named("Home / landing")).toBe("Home - landing");
    expect(named("C:\\plans\\launch")).toBe("C:-plans-launch");
    expect(named("a".repeat(512))).toBe("a".repeat(256));
    expect(named(`${"a".repeat(255)} tail`)).toBe("a".repeat(255));
    expect(named("   ")).toBe("Canvas");
    expect(canvasSelectionDisplayName("   ", "Design")).toBe("Design");
  });
});
