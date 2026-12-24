import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NewThreadFoot } from "../shell/NewThreadFoot";
import { GuidedTour, type GuidedTourProps } from "./GuidedTour";
import {
  GUIDED_TOUR_STORAGE_KEY,
  isGuidedTourOpen,
  openGuidedTour,
  readGuidedTourRecord,
  resetGuidedTour,
} from "./guidedTourState";

/** jsdom lays nothing out, so a control is "on screen" once it is given a box. */
function draw(element: Element, box: { x: number; y: number; width: number; height: number }) {
  element.getBoundingClientRect = () =>
    ({
      ...box,
      left: box.x,
      top: box.y,
      right: box.x + box.width,
      bottom: box.y + box.height,
      toJSON: () => ({}),
    }) as DOMRect;
}

function Window(props: GuidedTourProps & { readonly withTools?: boolean }) {
  const { withTools = false, ...tour } = props;
  return (
    <>
      <button aria-label="New thread" ref={placed(box(240, 8, 28, 28))} type="button" />
      <nav aria-label="Projects" ref={placed(box(52, 56, 312, 600))}>
        <div className="project-nav__list">
          <div className="project-nav__toolbar" ref={placed(box(52, 56, 312, 32))} />
        </div>
      </nav>
      {withTools ? (
        <div aria-label="Tools" ref={placed(box(700, 4, 196, 36))} role="toolbar" />
      ) : null}
      <div className="composer" ref={placed(box(392, 600, 1024, 114))}>
        <div className="thread-composer__surface" ref={placed(box(392, 650, 1024, 64))} />
      </div>
      <button aria-label="Settings" ref={placed(box(6, 700, 32, 32))} type="button" />
      <button aria-label="Account menu, Test" type="button">
        Opener
      </button>
      <GuidedTour {...tour} />
    </>
  );
}

function placed(rect: { x: number; y: number; width: number; height: number }) {
  return (element: Element | null) => {
    if (element !== null) draw(element, rect);
  };
}

function box(x: number, y: number, width: number, height: number) {
  return { x, y, width, height };
}

const label = () => screen.getByText(/^\d of \d · /).textContent;

describe("GuidedTour", () => {
  // The card is its own chunk; a cold transform of it can outlast a query's wait.
  beforeAll(() => import("./GuidedTourSurface"));
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    globalThis.localStorage.clear();
    resetGuidedTour();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("waits until the window is free after setup completes and skips unavailable controls", async () => {
    const { rerender } = render(<Window blocked={false} firstRunStatus="pending" />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(globalThis.localStorage.getItem(GUIDED_TOUR_STORAGE_KEY)).toBe("due");

    rerender(<Window blocked firstRunStatus="completed" />);
    expect(isGuidedTourOpen()).toBe(false);
    rerender(<Window blocked={false} firstRunStatus="completed" />);

    await screen.findByRole("dialog");
    // The Tools step has no control in this window, so four steps remain, in order.
    expect(label()).toBe("1 of 4 · New thread");
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Choose a Project or start with No Project",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("2 of 4 · Projects");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("3 of 4 · Composer");
    expect(screen.getByRole("dialog")).toHaveTextContent("check what the agent can do");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("4 of 4 · Settings");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(readGuidedTourRecord()).toBe("seen");
    rerender(<Window blocked={false} firstRunStatus="completed" />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("rings only the box the person types in on the Composer step, not the queue above it", async () => {
    render(<Window blocked={false} firstRunStatus="completed" />);
    act(() => openGuidedTour());
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("3 of 4 · Composer");

    const ring = document.querySelector<HTMLElement>(".guided-tour__ring");
    expect(ring?.style.top).toBe("646px");
    expect(ring?.style.height).toBe("72px");
  });

  it("rings the row of Project controls and sets the card beside it, level with the ring", async () => {
    render(<Window blocked={false} firstRunStatus="completed" />);
    act(() => openGuidedTour());
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("2 of 4 · Projects");

    const ring = document.querySelector<HTMLElement>(".guided-tour__ring");
    const card = screen.getByRole("dialog", { name: "Projects keep work together" });
    // The ring stands 4px off the 312x32 row, not off the 600px-tall panel.
    expect(ring?.style.top).toBe("52px");
    expect(ring?.style.height).toBe("40px");
    // The card sits right of the sidebar, 16px clear of the ring, with its top on the ring's top.
    expect(card.style.left).toBe("384px");
    expect(card.style.top).toBe("52px");
  });

  it("sets the first card beside the sidebar clear of the rows under New thread", async () => {
    render(<Window blocked={false} firstRunStatus="completed" />);
    act(() => openGuidedTour());
    await screen.findByRole("dialog");
    const card = screen.getByRole("dialog", { name: "Start work in a new thread" });
    // Right of the 28px New thread button, 16px clear of its ring, its top level
    // with the ring and kept 12px inside the window.
    expect(card.style.left).toBe("288px");
    expect(card.style.top).toBe("12px");
  });

  it("moves clear of a notice that arrives over the card, and back when it leaves", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(180);
    const notice = (shown: boolean) => (
      <>
        <Window blocked={false} firstRunStatus="completed" />
        <div className="toast-stack">
          {shown ? <div className="toast" ref={placed(box(280, 8, 360, 90))} /> : null}
        </div>
      </>
    );
    const { rerender } = render(notice(false));
    act(() => openGuidedTour());
    const card = await screen.findByRole("dialog", { name: "Start work in a new thread" });
    const spot = () => ({ left: parseFloat(card.style.left), top: parseFloat(card.style.top) });
    const alone = spot();
    expect(alone.top).toBeLessThan(98);

    rerender(notice(true));
    await vi.waitFor(() => {
      const { left, top } = spot();
      const clear = left >= 640 || left + 320 <= 280 || top >= 98 || top + 180 <= 8;
      expect(clear).toBe(true);
    });
    rerender(notice(false));
    await vi.waitFor(() => expect(spot()).toEqual(alone));
  });

  it("includes the Tools step when its buttons are drawn", async () => {
    render(<Window blocked={false} firstRunStatus="completed" withTools />);
    act(() => openGuidedTour());
    await screen.findByRole("dialog");

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("3 of 5 · Tools");
  });

  it("is never offered to an installation that answered first-run setup before the tour existed", async () => {
    render(<Window blocked={false} firstRunStatus="completed" />);
    // The card loads after the tour opens, so a missing dialog alone proves nothing.
    expect(isGuidedTourOpen()).toBe(false);
    expect(readGuidedTourRecord()).toBeUndefined();
  });

  it("keeps the tour optional after Skip, including when tools become available", async () => {
    const { rerender } = render(<Window blocked firstRunStatus="pending" />);
    rerender(<Window blocked firstRunStatus="skipped" />);
    rerender(<Window blocked={false} firstRunStatus="skipped" withTools />);
    expect(isGuidedTourOpen()).toBe(false);
    render(<NewThreadFoot needYou={0} working={0} onOpenHome={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Take the tour" }));
    expect(await screen.findByRole("dialog", { name: "Start work in a new thread" })).toBeVisible();
  });

  it("opens from the menu beside popovers that stay mounted while closed, and gives way to one that opens", async () => {
    render(
      <>
        <div hidden>
          <div aria-label="Choose a branch" role="dialog" />
        </div>
        <Window blocked={false} firstRunStatus="completed" />
      </>,
    );
    act(() => openGuidedTour());
    const card = await screen.findByRole("dialog", { name: "Start work in a new thread" });
    // Any change to the window makes the tour look again for a surface over it.
    await act(async () => void document.body.append(document.createElement("div")));
    expect(card).toBeInTheDocument();
    expect(label()).toBe("1 of 4 · New thread");

    const prompt = document.createElement("div");
    prompt.setAttribute("role", "alertdialog");
    draw(prompt, box(400, 200, 420, 240));
    await act(async () => void document.body.append(prompt));
    prompt.remove();
    expect(isGuidedTourOpen()).toBe(false);
  });

  it("moves with the arrow keys, closes on Escape and returns focus to where it was", async () => {
    render(<Window blocked={false} firstRunStatus="completed" />);
    const opener = screen.getByRole("button", { name: "Account menu, Test" });
    opener.focus();

    act(() => openGuidedTour());
    await screen.findByRole("dialog");
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(label()).toBe("2 of 4 · Projects");
    fireEvent.keyDown(screen.getByRole("button", { name: "Next" }), { key: "ArrowLeft" });
    expect(label()).toBe("1 of 4 · New thread");

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(readGuidedTourRecord()).toBe("seen");
  });
});
