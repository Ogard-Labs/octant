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
        <button
          aria-label="Show side panel"
          data-panel-toggle="side"
          ref={placed(box(868, 4, 28, 28))}
          type="button"
        />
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
    // No thread is open, so there is no side panel to point at: Settings is
    // the third card instead.
    expect(label()).toBe("1 of 3 · Start");
    expect(screen.getByRole("dialog")).toHaveTextContent("what it may do");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("2 of 3 · Threads");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("3 of 3 · Settings");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(readGuidedTourRecord()).toBe("seen");
    rerender(<Window blocked={false} firstRunStatus="completed" />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("rings only the box the person types in on the first card, not the queue above it", async () => {
    render(<Window blocked={false} firstRunStatus="completed" />);
    act(() => openGuidedTour());
    await screen.findByRole("dialog");
    expect(label()).toBe("1 of 3 · Start");

    const ring = document.querySelector<HTMLElement>(".guided-tour__ring");
    expect(ring?.style.top).toBe("646px");
    expect(ring?.style.height).toBe("72px");
  });

  it("rings the head of the thread list and sets the card beside it, level with the ring", async () => {
    render(<Window blocked={false} firstRunStatus="completed" />);
    act(() => openGuidedTour());
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("2 of 3 · Threads");

    const ring = document.querySelector<HTMLElement>(".guided-tour__ring");
    const card = screen.getByRole("dialog", { name: "Every thread stays in the list" });
    // The ring stands 4px off the 312x32 row, not off the 600px-tall panel.
    expect(ring?.style.top).toBe("52px");
    expect(ring?.style.height).toBe("40px");
    // The card sits right of the sidebar, 16px clear of the ring, with its top on the ring's top.
    expect(card.style.left).toBe("384px");
    expect(card.style.top).toBe("52px");
  });

  it("moves clear of a notice that arrives over the card, and back when it leaves", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(180);
    const notice = (shown: boolean) => (
      <>
        <Window blocked={false} firstRunStatus="completed" />
        <div className="toast-stack">
          {shown ? <div className="toast" ref={placed(box(700, 440, 360, 90))} /> : null}
        </div>
      </>
    );
    const { rerender } = render(notice(false));
    act(() => openGuidedTour());
    const card = await screen.findByRole("dialog", { name: "Say what you want done" });
    const spot = () => ({ left: parseFloat(card.style.left), top: parseFloat(card.style.top) });
    const alone = spot();
    expect(alone.top).toBeGreaterThan(260);

    rerender(notice(true));
    await vi.waitFor(() => {
      const { left, top } = spot();
      const clear = left >= 1060 || left + 320 <= 700 || top >= 530 || top + 180 <= 440;
      expect(clear).toBe(true);
    });
    rerender(notice(false));
    await vi.waitFor(() => expect(spot()).toEqual(alone));
  });

  it("ends on the tools once a thread's header has the side panel's button", async () => {
    render(<Window blocked={false} firstRunStatus="completed" withTools />);
    act(() => openGuidedTour());
    await screen.findByRole("dialog");

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("3 of 3 · Tools");
    expect(screen.getByRole("button", { name: "Done" })).toBeVisible();
  });

  it("sets the tools card beside an open panel, not over the tools it names", async () => {
    const empty = box(window.innerWidth - 400, 44, 400, window.innerHeight - 44);
    render(
      <>
        <Window blocked={false} firstRunStatus="completed" withTools />
        <div className="right-utility-dock__content" ref={placed(empty)}>
          <div className="side-panel-empty" />
        </div>
      </>,
    );
    act(() => openGuidedTour());
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(label()).toBe("3 of 3 · Tools");
    const card = screen.getByRole("dialog");
    expect(parseFloat(card.style.left) + card.offsetWidth).toBeLessThanOrEqual(empty.x);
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
    render(<NewThreadFoot />);
    fireEvent.click(screen.getByRole("button", { name: "Take the tour" }));
    expect(await screen.findByRole("dialog", { name: "Say what you want done" })).toBeVisible();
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
    const card = await screen.findByRole("dialog", { name: "Say what you want done" });
    // Any change to the window makes the tour look again for a surface over it.
    await act(async () => void document.body.append(document.createElement("div")));
    expect(card).toBeInTheDocument();
    expect(label()).toBe("1 of 3 · Start");

    const prompt = document.createElement("div");
    prompt.setAttribute("role", "alertdialog");
    draw(prompt, box(400, 200, 420, 240));
    await act(async () => void document.body.append(prompt));
    prompt.remove();
    expect(isGuidedTourOpen()).toBe(false);
  });

  it("leaves Settings when the person starts the tour from there, and gives way when Settings opens over it", async () => {
    const onLeaveSettings = vi.fn();
    const inSettings = (
      <Window blocked firstRunStatus="completed" onLeaveSettings={onLeaveSettings} />
    );
    const outside = <Window blocked={false} firstRunStatus="completed" />;
    const { rerender } = render(inSettings);
    act(() => openGuidedTour());
    expect(onLeaveSettings).toHaveBeenCalledOnce();
    expect(isGuidedTourOpen()).toBe(true);
    rerender(outside);
    expect(await screen.findByRole("dialog", { name: "Say what you want done" })).toBeVisible();

    rerender(inSettings);
    expect(onLeaveSettings).toHaveBeenCalledOnce();
    expect(isGuidedTourOpen()).toBe(false);
  });

  it("stands clear of a request that arrives above the composer while the tour is open", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(180);
    const ask = (shown: boolean) => (
      <>
        <Window blocked={false} firstRunStatus="completed" />
        {shown ? (
          <section data-ask-kind="permission" ref={placed(box(600, 440, 580, 180))} />
        ) : null}
      </>
    );
    const { rerender } = render(ask(false));
    act(() => openGuidedTour());
    const card = await screen.findByRole("dialog", { name: "Say what you want done" });
    const covers = () => {
      const left = parseFloat(card.style.left);
      const top = parseFloat(card.style.top);
      return left < 1180 && left + 320 > 600 && top < 620 && top + 180 > 440;
    };
    expect(covers()).toBe(true);
    rerender(ask(true));
    await vi.waitFor(() => expect(covers()).toBe(false));
  });

  it("moves with the arrow keys, closes on Escape and returns focus to where it was", async () => {
    render(<Window blocked={false} firstRunStatus="completed" />);
    const opener = screen.getByRole("button", { name: "Account menu, Test" });
    opener.focus();

    act(() => openGuidedTour());
    await screen.findByRole("dialog");
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(label()).toBe("2 of 3 · Threads");
    fireEvent.keyDown(screen.getByRole("button", { name: "Next" }), { key: "ArrowLeft" });
    expect(label()).toBe("1 of 3 · Start");

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(readGuidedTourRecord()).toBe("seen");
  });
});
