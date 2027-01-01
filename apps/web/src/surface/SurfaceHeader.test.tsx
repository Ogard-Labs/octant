import { OctantEmpty } from "../ui/base/OctantEmpty";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Surface, SurfaceHeader, SurfaceSection, useAnsweredAt } from "./SurfaceHeader";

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

  it("names every reader route with one landmark and one title, and draws no Back on a page the rail opens", () => {
    render(
      <Surface ariaLabel="Inbox" header={<SurfaceHeader title="Inbox" />}>
        {null}
      </Surface>,
    );

    expect(screen.getByRole("region", { name: "Inbox" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Inbox" })).toHaveClass("oct-page-title");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("gives a page opened from another page one way back, named by where it leads", () => {
    const onBack = vi.fn();
    const { rerender } = render(<SurfaceHeader onBack={onBack} title="To review" />);
    fireEvent.click(screen.getByRole("button", { name: "Back to workspace" }));
    expect(onBack).toHaveBeenCalledOnce();

    rerender(
      <SurfaceHeader backLabel="Back to Artifacts" onBack={onBack} title="Image generator" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Back to Artifacts" }));
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it("keeps a page's header out of what scrolls, so rows are cut where it ends", () => {
    const { container } = render(
      <Surface
        ariaLabel="Inbox"
        foot="Counted for harbor only."
        header={<SurfaceHeader title="Inbox" />}
      >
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
    // So is its line of state, which stays in view under the rows.
    const foot = screen.getByText("Counted for harbor only.");
    expect(page).toContainElement(foot);
    expect(scrolled).not.toContainElement(foot);
  });

  it("reads in one order: Back, title, detail, what is shown, freshness, Refresh, then the page's action", () => {
    render(
      <SurfaceHeader
        actions={<button type="button">Mark all seen</button>}
        detail="3 finished threads"
        onBack={vi.fn()}
        refresh={{ label: "Refresh list", updatedAt: Date.now(), onRefresh: vi.fn() }}
        scope={<button type="button">Repository</button>}
        title="To review"
      />,
    );

    const back = screen.getByRole("button", { name: "Back to workspace" });
    const inOrder = [
      back,
      screen.getByRole("heading", { level: 1, name: "To review" }),
      screen.getByText("3 finished threads"),
      screen.getByRole("button", { name: "Repository" }),
      screen.getByRole("status"),
      screen.getByRole("button", { name: "Refresh list" }),
      screen.getByRole("button", { name: "Mark all seen" }),
    ];
    for (const [index, element] of inOrder.entries()) {
      const next = inOrder[index + 1];
      if (next === undefined) continue;
      expect(element.compareDocumentPosition(next)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
    // The name is the tooltip too, because the control shows only a glyph.
    expect(back).toHaveAttribute("title", "Back to workspace");
    expect(back).not.toHaveTextContent("Back");
    expect(screen.getByText("3 finished threads")).toHaveClass("oct-meta");
  });

  it("keeps boards on the full width while lists end on the list measure", () => {
    const { container, unmount } = render(
      <Surface ariaLabel="Projects" header={<SurfaceHeader title="Projects" />}>
        {null}
      </Surface>,
    );
    expect(container.querySelector(".surface")).not.toHaveClass("surface--wide");
    unmount();

    const board = render(
      <Surface ariaLabel="Threads" measure="wide">
        <OctantEmpty layout="line" detail="Create one to see it here." title="No threads yet" />
      </Surface>,
    );

    expect(board.container.querySelector(".surface")).toHaveClass("surface--wide");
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

describe("the header's Refresh", () => {
  afterEach(() => vi.useRealTimers());

  it("says when the page last read on Refresh, and counts on from there", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T10:00:00.000Z"));
    render(
      <SurfaceHeader
        refresh={{ label: "Refresh Inbox", updatedAt: Date.now(), onRefresh: vi.fn() }}
        title="Inbox"
      />,
    );
    const refresh = screen.getByRole("button", { name: "Refresh Inbox" });
    expect(refresh).toHaveAttribute("title", "Refresh Inbox · Updated just now");
    // The bar itself says nothing while all is well.
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    act(() => vi.advanceTimersByTime(3 * 60_000));
    expect(refresh).toHaveAttribute("title", "Refresh Inbox · Updated 3m ago");
  });

  it("says in words only that the last read failed, and that it checks again", () => {
    const { rerender } = render(
      <SurfaceHeader refresh={{ label: "Refresh board", onRefresh: vi.fn() }} title="Board" />,
    );
    const refresh = screen.getByRole("button", { name: "Refresh board" });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(refresh).toHaveAttribute("title", "Refresh board");

    rerender(
      <SurfaceHeader
        refresh={{ label: "Refresh board", busy: true, onRefresh: vi.fn() }}
        title="Board"
      />,
    );
    // The page draws its own outline while the first answer is on its way.
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(refresh).toHaveAttribute("aria-busy", "true");

    rerender(
      <SurfaceHeader
        refresh={{
          label: "Refresh board",
          failed: true,
          updatedAt: Date.now() - 5.5 * 60_000,
          onRefresh: vi.fn(),
        }}
        title="Board"
      />,
    );
    // The age is of what the page still shows, not of the read that failed.
    expect(screen.getByRole("status")).toHaveTextContent(/^Couldn't refresh · Updated 5m ago$/);

    rerender(
      <SurfaceHeader
        refresh={{ label: "Refresh board", failed: true, onRefresh: vi.fn() }}
        title="Board"
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/^Couldn't refresh$/);

    rerender(
      <SurfaceHeader
        refresh={{ label: "Refresh board", failed: true, busy: true, onRefresh: vi.fn() }}
        title="Board"
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Checking…");
  });

  it("ignores a press while it reads, and keeps the focus the press put on it", () => {
    const onRefresh = vi.fn();
    const header = (busy: boolean) => (
      <SurfaceHeader
        refresh={{ label: "Refresh board", updatedAt: Date.now(), busy, onRefresh }}
        title="Board"
      />
    );
    const { rerender } = render(header(false));
    const button = screen.getByRole("button", { name: "Refresh board" });
    button.focus();
    fireEvent.click(button);
    expect(onRefresh).toHaveBeenCalledOnce();

    rerender(header(true));
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
    // The rows on screen are still from the last read, and it says how old.
    expect(button).toHaveAttribute("title", "Refresh board · Updated just now");
    fireEvent.click(button);
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("draws no button where there is nothing to read again", () => {
    render(<SurfaceHeader refresh={{ label: "Refresh issues" }} title="Issues" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("counts from the last answer, not from the render after it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    function Page(props: { readonly settled: boolean; readonly answer: string }) {
      return <output>{useAnsweredAt(props.settled, [props.answer]) ?? "never"}</output>;
    }
    const { rerender } = render(<Page answer="" settled={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("never");

    rerender(<Page answer="first" settled />);
    expect(screen.getByRole("status")).toHaveTextContent("1000");

    vi.setSystemTime(2_000);
    rerender(<Page answer="first" settled />);
    expect(screen.getByRole("status")).toHaveTextContent("1000");

    rerender(<Page answer="second" settled />);
    expect(screen.getByRole("status")).toHaveTextContent("2000");
  });
});
