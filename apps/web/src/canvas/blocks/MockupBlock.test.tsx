import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
  type CanvasMockupBlock,
} from "@octant/contracts/canvas";
import { MockupBlock } from "./MockupBlock";

function makeMockup(): CanvasMockupBlock {
  const block = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "m-1",
    kind: "mockup",
    device: "phone",
    title: "Login",
    nodes: [
      { nodeId: "root", component: "stack", label: "Container", layout: { gap: "$space-sm" } },
      { nodeId: "cta", parentId: "root", component: "button", label: "Sign in", tone: "accent" },
    ],
  });
  if (block.kind !== "mockup") throw new Error("expected mockup");
  return block;
}

describe("MockupBlock", () => {
  it("selects a node on click, opens the inspector, edits copy via editRuntime, and attaches to the thread", () => {
    const edits: CanvasBlock[] = [];
    const attached: Array<{ readonly nodeId: string; readonly label: string }> = [];
    const { container, getByLabelText, getByRole, getByTestId } = render(
      <MockupBlock
        block={makeMockup()}
        editRuntime={{
          onUpdateBlock: (next) => {
            edits.push(next);
          },
        }}
        onAttachElement={(target) => {
          attached.push({ nodeId: target.nodeId, label: target.label });
        }}
      />,
    );
    const ctaEl = container.querySelector('[data-node-id="cta"]');
    if (ctaEl === null) throw new Error("expected cta node");
    fireEvent.click(ctaEl);

    expect(getByTestId("canvas-mockup-inspector")).toBeTruthy();
    expect(getByTestId("canvas-mockup-gap-ruler").textContent).toContain("gap $space-sm");

    const labelInput = getByLabelText("Mockup node label");
    fireEvent.change(labelInput, { target: { value: "Continue" } });
    expect(edits.length).toBe(1);
    const updated = edits[0];
    expect(updated?.kind).toBe("mockup");
    if (updated?.kind === "mockup") {
      expect(updated.nodes.find((n) => String(n.nodeId) === "cta")?.label).toBe("Continue");
    }

    fireEvent.click(getByRole("button", { name: "Attach to thread" }));
    expect(attached).toEqual([{ nodeId: "cta", label: "Sign in" }]);
  });

  it("applies non-destructive previewStress long labels without mutating the source block", () => {
    const source = makeMockup();
    const { getByText } = render(
      <MockupBlock
        block={source}
        previewStress={{ viewportWidth: 320, textScale: 1.25, longLabels: true, emptyData: false }}
      />,
    );
    expect(getByText("Sign in — extended localization preview")).toBeTruthy();
    expect(source.nodes.find((n) => String(n.nodeId) === "cta")?.label).toBe("Sign in");
  });
});
