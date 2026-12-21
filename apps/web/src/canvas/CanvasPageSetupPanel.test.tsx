import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  CanvasPageSetupPanel,
  canvasDocumentWithPage,
  canvasPageSetupForm,
  canvasPageSetupFromForm,
} from "./CanvasPageSetupPanel";

describe("the page setup a person sets in the tab", () => {
  it("writes only what differs from a plain page", () => {
    expect(canvasPageSetupFromForm(canvasPageSetupForm(undefined))).toEqual({ size: "a4" });
    expect(
      canvasPageSetupFromForm({
        size: "letter",
        margins: "wide",
        cover: true,
        header: "  Quarterly review  ",
        footer: "",
        pageNumbers: true,
      }),
    ).toEqual({
      size: "letter",
      margins: "wide",
      cover: true,
      header: "Quarterly review",
      pageNumbers: true,
    });
  });

  it("keeps the agent's header fields and takes away a setup left empty", () => {
    expect(
      canvasDocumentWithPage({ subtitle: "Plan", page: { size: "a4" } }, { size: "letter" }),
    ).toEqual({ subtitle: "Plan", page: { size: "letter" } });
    expect(canvasDocumentWithPage({ subtitle: "Plan", page: { size: "a4" } }, undefined)).toEqual({
      subtitle: "Plan",
    });
    expect(canvasDocumentWithPage({ page: { size: "a4" } }, undefined)).toBeUndefined();
  });

  it("applies the paper, margins, running text, and page numbers chosen", async () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(<CanvasPageSetupPanel onApply={onApply} onClose={onClose} page={undefined} />);
    await userEvent.click(screen.getByRole("button", { name: "Letter" }));
    await userEvent.click(screen.getByRole("button", { name: "Narrow" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Footer" }), "Draft");
    await userEvent.click(screen.getByRole("checkbox", { name: "Page numbers" }));
    // A page without a setup has nothing to remove.
    expect(screen.queryByRole("button", { name: "Remove page setup" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith({
      size: "letter",
      margins: "narrow",
      footer: "Draft",
      pageNumbers: true,
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("holds the paper the page is set to, for the dialog to open on", async () => {
    const chosen = createRef<HTMLButtonElement>();
    render(
      <CanvasPageSetupPanel
        chosenPaperRef={chosen}
        onApply={vi.fn()}
        onClose={vi.fn()}
        page={{ size: "letter" }}
      />,
    );
    const letter = screen.getByRole("button", { name: "Letter" });
    expect(chosen.current).toBe(letter);
    expect(letter).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "A4" }));
    expect(chosen.current).toBe(screen.getByRole("button", { name: "A4" }));
  });

  it("takes a setup away", async () => {
    const onApply = vi.fn();
    render(
      <CanvasPageSetupPanel
        onApply={onApply}
        onClose={vi.fn()}
        page={{ size: "letter", cover: true }}
      />,
    );
    expect(screen.getByRole("checkbox", { name: /Cover page/u })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Remove page setup" }));
    expect(onApply).toHaveBeenCalledWith(undefined);
  });
});
