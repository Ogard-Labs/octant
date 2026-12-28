import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { Markdown } from "../../markdown/Markdown";
import { ThreadReferencesContext } from "../../threadReferences/ThreadReferences";
import { listsOf } from "../../threadReferences/threadReferenceLists.test-support";
import {
  CanvasInlineReferencesContext,
  type CanvasInlineReferences,
} from "./canvasInlineReferences";

const CANVAS = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const THREAD = "7a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
const TEXT = `Read [the plan](octant:canvas/${CANVAS}) and [the review](octant:thread/${THREAD}).`;

function documentText(wrap: (children: ReactNode) => ReactNode = (children) => children) {
  return render(<>{wrap(<Markdown body={TEXT} documentFragments />)}</>);
}

describe("inline references in a document", () => {
  it("draws a Canvas the host says this window may open as a reference that opens it", async () => {
    const open = vi.fn();
    const references: CanvasInlineReferences = {
      check: vi.fn(async () => ({ kind: "open" as const, title: "Q3 plan", open })),
    };
    documentText((children) => (
      <CanvasInlineReferencesContext.Provider value={references}>
        {children}
      </CanvasInlineReferencesContext.Provider>
    ));
    const reference = await screen.findByRole("button", { name: "Open artifact Q3 plan" });
    expect(reference).toHaveTextContent("the plan");
    expect(references.check).toHaveBeenCalledWith(CANVAS);
    fireEvent.click(reference);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("draws the name alone where the host refuses the Canvas or cannot be asked", async () => {
    const references: CanvasInlineReferences = {
      check: vi.fn(async () => ({ kind: "closed" as const })),
    };
    const { container } = documentText((children) => (
      <CanvasInlineReferencesContext.Provider value={references}>
        {children}
      </CanvasInlineReferencesContext.Provider>
    ));
    await vi.waitFor(() => expect(references.check).toHaveBeenCalled());
    await vi.waitFor(() => expect(container).toHaveTextContent("Read the plan and the review."));
    expect(screen.queryByRole("button", { name: /Open artifact/ })).toBeNull();
    expect(container.querySelector('[href^="octant:"]')).toBeNull();
  });

  it("opens a Project file the text names through the tab's file surface, and is its name elsewhere", async () => {
    const body = "See [Q3 report.xlsx](octant:file/finance/Q3%20report.xlsx) for the figures.";
    const openFile = vi.fn();
    const references: CanvasInlineReferences = {
      check: vi.fn(async () => ({ kind: "closed" as const })),
      openFile,
    };
    const opening = render(
      <CanvasInlineReferencesContext.Provider value={references}>
        <Markdown body={body} documentFragments />
      </CanvasInlineReferencesContext.Provider>,
    );
    const reference = await screen.findByRole("button", {
      name: "Open file finance/Q3 report.xlsx",
    });
    expect(reference).toHaveTextContent("Q3 report.xlsx");
    fireEvent.click(reference);
    expect(openFile).toHaveBeenCalledWith("finance/Q3 report.xlsx");
    opening.unmount();

    // No file surface here: the name alone, and no address in the page.
    const { container } = render(
      <CanvasInlineReferencesContext.Provider
        value={{ check: vi.fn(async () => ({ kind: "closed" as const })) }}
      >
        <Markdown body={body} documentFragments />
      </CanvasInlineReferencesContext.Provider>,
    );
    await vi.waitFor(() =>
      expect(container).toHaveTextContent("See Q3 report.xlsx for the figures."),
    );
    expect(screen.queryByRole("button", { name: /Open file/ })).toBeNull();
    expect(container.querySelector('[href^="octant:"]')).toBeNull();
  });

  it("draws a thread the window lists as its reference, and any other as its name", async () => {
    const listed = documentText((children) => (
      <ThreadReferencesContext.Provider
        value={listsOf({ chat: [{ threadId: THREAD, title: "Pricing review" }] })}
      >
        {children}
      </ThreadReferencesContext.Provider>
    ));
    expect(
      await screen.findByRole("button", { name: /Thread: the review/ }, { timeout: 3000 }),
    ).toBeVisible();
    listed.unmount();

    const { container } = documentText();
    await vi.waitFor(() => expect(container).toHaveTextContent("Read the plan and the review."));
    expect(screen.queryByRole("button", { name: /Thread:/ })).toBeNull();
    expect(container.querySelector('[href^="octant:"]')).toBeNull();
  });

  it("is never a link outside a document", () => {
    const { container } = render(<Markdown body={TEXT} />);
    expect(container).toHaveTextContent("Read the plan and the review.");
    expect(container.querySelector("a")).toBeNull();
  });
});
