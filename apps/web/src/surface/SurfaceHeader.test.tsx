import { OctantEmpty } from "../ui/base/OctantEmpty";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Surface, SurfaceHeader, SurfaceSection } from "./SurfaceHeader";

describe("Surface", () => {
  it("says an empty column is empty more quietly than an empty page", () => {
    const { rerender } = render(<OctantEmpty layout="line" title="No threads" />);
    // A page with nothing on it: the sentence is the only thing to read.
    expect(screen.getByText("No threads")).toHaveClass("oct-row-label");

    rerender(<OctantEmpty layout="line" title="No threads" tone="lane" />);
    // One empty column beside full ones: the same sentence in the same ink
    // shouted louder than the real cards next to it.
    expect(screen.getByText("No threads")).toHaveClass("oct-meta");
    expect(screen.getByRole("status")).toHaveAttribute("data-tone", "lane");
  });

  it("names every reader route with one landmark, one title, and one way back", () => {
    const onBack = vi.fn();
    render(
      <Surface ariaLabel="Inbox" header={<SurfaceHeader onBack={onBack} title="Inbox" />}>
        {null}
      </Surface>,
    );

    expect(screen.getByRole("region", { name: "Inbox" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Inbox" })).toHaveClass("oct-page-title");
    screen.getByRole("button", { name: "Back to workspace" }).click();
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("keeps a page's header out of what scrolls, so rows are cut where it ends", () => {
    const { container } = render(
      <Surface ariaLabel="Inbox" header={<SurfaceHeader onBack={vi.fn()} title="Inbox" />}>
        <ul className="surface-list">
          <li>Fix composer focus after send</li>
        </ul>
      </Surface>,
    );

    const page = screen.getByRole("region", { name: "Inbox" });
    const heading = screen.getByRole("heading", { level: 1, name: "Inbox" });
    const scrolled = container.querySelector(".surface__body");
    // The header is still the page's own, and comes before what scrolls.
    expect(page).toContainElement(heading);
    expect(scrolled).not.toContainElement(heading);
    expect(scrolled).toContainElement(screen.getByText("Fix composer focus after send"));
    expect(heading.compareDocumentPosition(scrolled as Element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("opens on one toolbar row: Back leads, then the title, and actions take the trailing edge", () => {
    render(
      <SurfaceHeader
        actions={<button type="button">Refresh</button>}
        detail="3 finished threads"
        onBack={vi.fn()}
        title="To review"
      />,
    );

    const back = screen.getByRole("button", { name: "Back to workspace" });
    const heading = screen.getByRole("heading", { level: 1, name: "To review" });
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(back.compareDocumentPosition(heading)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(heading.compareDocumentPosition(refresh)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // The name is the tooltip too, because the control shows only a glyph.
    expect(back).toHaveAttribute("title", "Back to workspace");
    expect(back).not.toHaveTextContent("Back");
    expect(screen.getByText("3 finished threads")).toHaveClass("oct-meta");
  });

  it("keeps boards on the full width while lists keep the reading measure", () => {
    const { container } = render(
      <Surface ariaLabel="Threads" measure="wide">
        <OctantEmpty layout="line" detail="Create one to see it here." title="No threads yet" />
      </Surface>,
    );

    expect(container.querySelector(".surface")).toHaveClass("surface--wide");
    expect(screen.getByRole("status")).toHaveTextContent("No threads yet");
  });

  it("can use navigation as the surface landmark", () => {
    render(
      <Surface ariaLabel="Projects" header={<SurfaceHeader title="Projects" />} landmark="nav">
        {null}
      </Surface>,
    );

    expect(screen.getByRole("navigation", { name: "Projects" })).toBeInTheDocument();
  });

  it("labels a section with the shared hairline heading", () => {
    render(
      <SurfaceSection label="Needs you" note="Nothing is waiting.">
        <ul className="surface-list" />
      </SurfaceSection>,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Needs you" })).toHaveClass(
      "oct-section-label",
    );
  });
});
