import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasMockupBlock,
} from "@octant/contracts/canvas";
import {
  alignMockupNodes,
  distributeMockupNodes,
  measureMockupSelectionGaps,
  mergeMockupAgentEdits,
  replaceMockupTokenInSelection,
  resolveMockupInstanceNodes,
  resolveMockupNodeAtWidth,
} from "./canvasMockupEditPolicy";
import { extractDesignOctantIds } from "./canvasDesignPolicy";
import { readDesignSystem } from "./designSystemPolicy";

function sampleMockup(): CanvasMockupBlock {
  const decoded = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "m1",
    kind: "mockup",
    device: "desktop",
    title: "Checkout",
    definitions: [
      {
        defId: "cta-card",
        label: "CTA Card",
        nodes: [
          { nodeId: "slot-title", component: "heading", label: "Default Heading" },
          { nodeId: "slot-btn", component: "button", label: "Continue", tone: "accent" },
        ],
      },
    ],
    nodes: [
      {
        nodeId: "root",
        component: "stack",
        label: "Main",
        layout: { direction: "column", gap: "$space-md", padding: "$space-md" },
        breakpoints: {
          compact: { layout: { gap: "$space-xs" } },
          expanded: { layout: { direction: "row", gap: "$space-lg" } },
        },
      },
      {
        nodeId: "title",
        parentId: "root",
        component: "heading",
        label: "Checkout",
        style: { fill: "$color-surface", textColor: "$color-ink" },
      },
      {
        nodeId: "pay-btn",
        parentId: "root",
        component: "button",
        label: "Pay now",
        tone: "accent",
        style: { fill: "$color-surface", radius: "$radius-md" },
      },
      {
        nodeId: "promo",
        parentId: "root",
        component: "instance",
        label: "Promo Card",
        defId: "cta-card",
        state: "loading",
        overrides: {
          "slot-title": { label: "Upgrade to Pro" },
          "slot-btn": { label: "Start trial" },
        },
      },
    ],
  });
  if (decoded.kind !== "mockup") throw new Error("expected mockup");
  return decoded;
}

describe("canvasMockupEditPolicy", () => {
  it("merges disjoint agent mockup edits while preserving manual edits and flags overlapping field conflicts", () => {
    const base = sampleMockup();
    // Person manually edited pay-btn label
    const current: CanvasMockupBlock = {
      ...base,
      nodes: base.nodes.map((node) =>
        String(node.nodeId) === "pay-btn" ? { ...node, label: "Complete order" } : node,
      ),
    };
    // Agent edits title label and pay-btn tone (disjoint fields!)
    const merged = mergeMockupAgentEdits({
      base,
      current,
      edits: [
        { op: "update-node", nodeId: "title", patch: { label: "Order summary" } },
        { op: "update-node", nodeId: "pay-btn", patch: { tone: "success" } },
      ],
    });
    expect(merged.kind).toBe("merged");
    if (merged.kind !== "merged") return;
    expect(merged.block.nodes.find((n) => String(n.nodeId) === "pay-btn")?.label).toBe(
      "Complete order",
    );
    expect(merged.block.nodes.find((n) => String(n.nodeId) === "pay-btn")?.tone).toBe("success");
    expect(merged.block.nodes.find((n) => String(n.nodeId) === "title")?.label).toBe(
      "Order summary",
    );

    // Overlapping edit on pay-btn.label fails closed with a conflict
    const conflicted = mergeMockupAgentEdits({
      base,
      current,
      edits: [{ op: "update-node", nodeId: "pay-btn", patch: { label: "Submit payment" } }],
    });
    expect(conflicted.kind).toBe("conflict");
    if (conflicted.kind === "conflict") {
      expect(conflicted.conflicts[0]).toMatchObject({
        nodeId: "pay-btn",
        field: "label",
        manualValue: "Complete order",
        agentValue: "Submit payment",
      });
    }
  });

  it("resolves responsive breakpoints and expands one-level instance slot overrides", () => {
    const mockup = sampleMockup();
    const root = mockup.nodes[0];
    if (root === undefined) throw new Error("expected root");
    expect(resolveMockupNodeAtWidth(root, 390).layout?.gap).toBe("$space-xs");
    expect(resolveMockupNodeAtWidth(root, 1280).layout?.direction).toBe("row");

    const instance = mockup.nodes.find((n) => String(n.nodeId) === "promo");
    if (instance === undefined) throw new Error("expected instance");
    const expanded = resolveMockupInstanceNodes(instance, mockup.definitions);
    expect(expanded.map((n) => n.label)).toEqual(["Upgrade to Pro", "Start trial"]);
    expect(expanded[0]?.state).toBe("loading");
  });

  it("supports precision align, distribute, gap measurement, and atomic token replacement", () => {
    const mockup = sampleMockup();
    const aligned = alignMockupNodes(mockup, ["title", "pay-btn"], "center");
    expect(aligned.nodes[0]?.layout?.align).toBe("center");

    const distributed = distributeMockupNodes(aligned, ["title", "pay-btn"], "row", "$space-lg");
    expect(distributed.nodes[0]?.layout?.direction).toBe("row");
    expect(distributed.nodes[0]?.layout?.justify).toBe("between");

    const gaps = measureMockupSelectionGaps(distributed, ["title"]);
    expect(gaps).toMatchObject({ containerId: "root", direction: "row", gapToken: "$space-lg" });

    const swapped = replaceMockupTokenInSelection(
      distributed,
      ["title", "pay-btn"],
      "$color-surface",
      "$color-accent",
    );
    expect(swapped.replacedCount).toBe(2);
    expect(swapped.block.nodes.find((n) => String(n.nodeId) === "title")?.style?.fill).toBe(
      "$color-accent",
    );
  });

  it("extracts static design data-octant-id anchors with duplicate detection and parses DESIGN.md components", () => {
    const extracted = extractDesignOctantIds(
      '<header data-octant-id="hero"><button data-octant-id="cta">Go</button><a data-octant-id="cta">Dup</a></header>',
    );
    expect(extracted.ids).toEqual(["hero", "cta"]);
    expect(extracted.duplicateIds).toEqual(["cta"]);

    const ds = readDesignSystem({
      hasFrontMatter: true,
      frontMatter: {
        name: "Acme UI",
        colors: { primary: "#1a73e8" },
        components: {
          PrimaryButton: {
            name: "Primary Button",
            description: "Main call to action",
            states: ["default", "loading", "disabled"],
            props: ["label", "tone", "icon"],
          },
        },
      },
      body: "# Acme UI\n## Buttons\nUse primary buttons sparingly.",
      fallbackName: "Acme",
    });
    expect(ds.components?.length).toBe(1);
    expect(ds.components?.[0]?.id).toBe("primary-button");
    expect(ds.components?.[0]?.states).toEqual(["default", "loading", "disabled"]);
  });
});
