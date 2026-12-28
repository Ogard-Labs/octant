import { decodeCanvasDefinition, decodeCanvasId } from "@octant/contracts/canvas";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CanvasSaveTemplatePanel } from "./CanvasSaveTemplatePanel";
import { canvasFixture } from "./test-fixtures";

const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");

describe("saving a Canvas as a template", () => {
  it("names what stays with the Canvas before it is saved", () => {
    const definition = decodeCanvasDefinition(canvasFixture);
    const withCitation = {
      ...definition,
      blocks: [
        ...definition.blocks,
        {
          kind: "citation" as const,
          blockId: "cite-1" as never,
          sourceId: "source-1" as never,
          label: "Board minutes",
          quote: "Approved.",
        },
      ],
    } as typeof definition;
    render(
      <CanvasSaveTemplatePanel
        canvasId={canvasId}
        client={{ changeLibrary: vi.fn() }}
        definition={withCitation}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("list", { name: "Left out of the template" })).toHaveTextContent(
      "Board minutes (cited source)",
    );
    // What a template keeps is the title's line, above the name it asks for.
    const title = screen.getByRole("heading", { level: 2, name: "Save as template" });
    expect(title).toHaveClass("octant-dialog__title");
    expect(title.closest(".octant-dialog__header")).toHaveTextContent(
      "A template keeps this artifact's blocks, slide designs, and look",
    );
  });

  it("says why the host refused, and keeps the form open", async () => {
    const changeLibrary = vi.fn(async () => ({
      kind: "canvas-library-refused" as const,
      reason: "full" as const,
      message: "Your library holds 64 templates. Remove one first.",
    }));
    render(
      <CanvasSaveTemplatePanel
        canvasId={canvasId}
        client={{ changeLibrary }}
        definition={decodeCanvasDefinition(canvasFixture)}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save template" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Remove one first");
    expect(screen.getByRole("button", { name: "Save template" })).toBeEnabled();
  });
});
