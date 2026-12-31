import {
  createWorkspaceViewStore,
  WorkspaceViewStateContext,
  type WorkspaceViewStore,
} from "../shell/workspaceViewState";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TranscriptWindow } from "./TranscriptWindow";
import { outlineExcerpt } from "./TranscriptOutline";
import { TurnActivityRows } from "./TurnActivityRows";
import { ReplyDetailContext } from "./replyDetail";
import { TranscriptFindSeedContext } from "./transcriptFindSeed";
import { ThreadFindContext, type ThreadFindHost } from "./threadFind";

// Indexing a 1,000-row history takes about 3 s on a loaded laptop and went past
// 5 s on merge-queue runners, failing tests that only check Find completes.
// Stay under the package's 15 s test timeout.
const FIND_INDEXED_WITHIN_MS = 12_000;

interface Row {
  readonly id: string;
  readonly label: string;
  readonly height?: number;
}

function rows(count: number, height?: number): ReadonlyArray<Row> {
  return Array.from({ length: count }, (_, index) => ({
    id: `row-${String(index)}`,
    label: `Row ${String(index)}`,
    ...(height === undefined ? {} : { height }),
  }));
}

function renderWindow(
  items: ReadonlyArray<Row>,
  extras: {
    readonly restoreKey?: string;
    readonly revealKey?: string;
    readonly align?: "start" | "end";
    readonly trail?: ReactNode;
    readonly lead?: ReactNode;
    readonly pinnedKeys?: ReadonlyArray<string>;
    readonly announceItem?: (item: Row) => string;
  } = {},
) {
  return render(
    <TranscriptWindow
      itemKey={(item) => item.id}
      items={items}
      listLabel="Transcript"
      renderItem={(item) => (
        <div {...(item.height === undefined ? {} : { "data-row-height": String(item.height) })}>
          <button type="button">{item.label}</button>
        </div>
      )}
      restoreKey={extras.restoreKey ?? "thread-a"}
      {...(extras.revealKey === undefined ? {} : { revealKey: extras.revealKey })}
      {...(extras.align === undefined ? {} : { align: extras.align })}
      {...(extras.trail === undefined ? {} : { trail: extras.trail })}
      {...(extras.lead === undefined ? {} : { lead: extras.lead })}
      {...(extras.pinnedKeys === undefined ? {} : { pinnedKeys: extras.pinnedKeys })}
      {...(extras.announceItem === undefined ? {} : { announceItem: extras.announceItem })}
    />,
  );
}

function scroller(): HTMLElement {
  const node = document.querySelector("[data-transcript-window]");
  if (!(node instanceof HTMLElement)) throw new Error("expected a transcript window");
  return node;
}

function list(): HTMLElement {
  const node = document.querySelector("[data-transcript-list]");
  if (!(node instanceof HTMLElement)) throw new Error("expected a transcript list");
  return node;
}

function liveRegion(): HTMLElement {
  const node = document.querySelector("[data-transcript-live]");
  if (!(node instanceof HTMLElement)) throw new Error("expected a transcript live region");
  return node;
}

function mountedCount(): number {
  return document.querySelectorAll("[data-transcript-row]").length;
}

function translateY(element: HTMLElement): number {
  const match = element.style.transform.match(/translateY\(([-\d.]+)px\)/);
  return match === null ? Number.NaN : Number(match[1]);
}

describe("TranscriptWindow", () => {
  it("mounts a bounded window of a 1000-row transcript", () => {
    renderWindow(rows(1000));

    expect(mountedCount()).toBeLessThan(80);
    expect(mountedCount()).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Row 0" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Row 999" })).not.toBeInTheDocument();
  });

  it("does not yank the reader to new rows after they have scrolled away from the end", () => {
    function Harness() {
      const [items, setItems] = useState(() => rows(20));
      return (
        <div>
          <button
            onClick={() =>
              setItems((current) => [
                ...current,
                {
                  id: `extra-${String(current.length)}`,
                  label: `Row ${String(current.length)}`,
                },
              ])
            }
            type="button"
          >
            Append
          </button>
          <TranscriptWindow
            itemKey={(item) => item.id}
            items={items}
            listLabel="Transcript"
            renderItem={(item) => <button type="button">{item.label}</button>}
            restoreKey="follow"
          />
        </div>
      );
    }

    render(<Harness />);
    expect(screen.getByRole("button", { name: "Row 0" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Append" }));
    expect(screen.getByRole("button", { name: "Row 0" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Row 20" })).not.toBeInTheDocument();
  });

  it("restores a persisted reading position after the first page arrives without following new output", async () => {
    let width = 0;
    const store: WorkspaceViewStore = {
      read: () => ({ kind: "transcript", offset: 640, following: false, firstKey: "row-0", width }),
      write: vi.fn(),
    };
    function Example() {
      const [loaded, setLoaded] = useState(false);
      return (
        <WorkspaceViewStateContext.Provider value={store}>
          <button onClick={() => setLoaded(true)}>Load kept transcript</button>
          <TranscriptWindow
            items={loaded ? rows(100) : []}
            itemKey={(item) => item.id}
            renderItem={(item) => <button>{item.label}</button>}
            restoreKey="persisted-async"
          />
        </WorkspaceViewStateContext.Provider>
      );
    }
    render(<Example />);
    width = scroller().clientWidth;
    fireEvent.click(screen.getByRole("button", { name: "Load kept transcript" }));
    await waitFor(() => expect(scroller().scrollTop).toBe(640));
    fireEvent.scroll(scroller());
    // The DOM offset can settle before the virtualizer commits its React range.
    await waitFor(() => {
      expect(scroller().scrollTop).toBe(640);
      expect(screen.getByRole("button", { name: "Row 8" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Row 99" })).not.toBeInTheDocument();
    });
  });

  it("restores the previous scroll offset when the same thread mounts again", async () => {
    const first = renderWindow(rows(100), { restoreKey: "restore" });
    const firstScroller = scroller();
    firstScroller.scrollTop = 640;
    fireEvent.scroll(firstScroller);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Row 8" })).toBeVisible();
    });
    first.unmount();

    renderWindow(rows(100), { restoreKey: "restore" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Row 8" })).toBeVisible();
    });
    expect(screen.queryByRole("button", { name: "Row 99" })).not.toBeInTheDocument();
  });

  it("jumps to a named row that was outside the window", async () => {
    renderWindow(rows(1000), { revealKey: "row-500" });

    expect(await screen.findByRole("button", { name: "Row 500" })).toBeVisible();
  });

  it("does not re-center an already revealed row after later renders", async () => {
    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <div>
          <button onClick={() => setTick((current) => current + 1)} type="button">
            Rerender {String(tick)}
          </button>
          <TranscriptWindow
            itemKey={(item) => item.id}
            items={rows(100)}
            listLabel="Transcript"
            renderItem={(item) => <button type="button">{item.label}</button>}
            restoreKey="reveal-once"
            revealKey="row-50"
          />
        </div>
      );
    }

    render(<Harness />);
    expect(await screen.findByRole("button", { name: "Row 50" })).toBeVisible();
    const windowNode = scroller();
    windowNode.scrollTop = 0;
    fireEvent.scroll(windowNode);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Row 0" })).toBeVisible();
    });
    fireEvent.click(screen.getByRole("button", { name: /Rerender/ }));
    expect(screen.getByRole("button", { name: "Row 0" })).toBeVisible();
  });

  describe("a one-time jump target", () => {
    function jump(revealKey: string | undefined, onRevealed: (key: string) => void) {
      return (
        <TranscriptWindow
          itemKey={(item: Row) => item.id}
          items={rows(1000)}
          listLabel="Transcript"
          onRevealed={onRevealed}
          renderItem={(item) => <button type="button">{item.label}</button>}
          restoreKey="jump-target"
          {...(revealKey === undefined ? {} : { revealKey })}
        />
      );
    }

    it("reveals the same row again when it is asked for again after being dropped", async () => {
      const onRevealed = vi.fn();
      const { rerender } = render(jump("row-500", onRevealed));
      expect(await screen.findByRole("button", { name: "Row 500" })).toBeVisible();
      await waitFor(() => expect(onRevealed).toHaveBeenCalledOnce());

      // The owner drops the spent target and the reader scrolls away.
      rerender(jump(undefined, onRevealed));
      scroller().scrollTop = 0;
      fireEvent.scroll(scroller());
      await waitFor(() => {
        expect(screen.queryByRole("button", { name: "Row 500" })).not.toBeInTheDocument();
      });

      // The same search hit is chosen again.
      rerender(jump("row-500", onRevealed));
      expect(await screen.findByRole("button", { name: "Row 500" })).toBeVisible();
      await waitFor(() => expect(onRevealed).toHaveBeenCalledTimes(2));
    });

    it("spends the target when the list goes away while the reveal settles", async () => {
      const onRevealed = vi.fn();
      const { unmount } = render(jump("row-500", onRevealed));
      expect(onRevealed).not.toHaveBeenCalled();

      unmount();

      await waitFor(() => expect(onRevealed).toHaveBeenCalledWith("row-500"));
    });

    it("does not spend the target while the frame has no size yet", async () => {
      const onRevealed = vi.fn();
      const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(0);
      try {
        render(jump("row-500", onRevealed));
        await new Promise((resolve) => setTimeout(resolve, 1_700));
        expect(onRevealed).not.toHaveBeenCalled();
      } finally {
        height.mockRestore();
      }
    });
  });

  it("keeps a long transcript windowed when Find opens and while it searches", async () => {
    renderWindow(rows(1000));
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    expect(mountedCount()).toBeLessThan(80);
    fireEvent.change(input, { target: { value: "Row 500" } });
    expect(mountedCount()).toBeLessThan(80);
    expect(
      await screen.findByText("1 of 1", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
    expect(mountedCount()).toBeLessThan(80);
    expect(screen.getByRole("button", { name: "Row 500" })).toBeInTheDocument();
  });

  it("shows the steps a quiet Reply detail level hides while Find is open, and finds them", async () => {
    const turn = {
      reasoning: "",
      rows: [
        {
          kind: "tool" as const,
          id: "call-1",
          toolName: "Bash",
          state: "completed" as const,
          summary: "migrated the schema",
        },
      ],
    };
    render(
      <ReplyDetailContext.Provider value="answers">
        <TranscriptWindow
          itemKey={(item: Row) => item.id}
          items={[{ id: "turn-1", label: "Turn" }]}
          listLabel="Transcript"
          renderItem={() => <TurnActivityRows activity={turn} running={false} settled />}
          restoreKey="thread-quiet"
        />
      </ReplyDetailContext.Provider>,
    );
    expect(screen.queryByRole("button", { name: /^Bash/ })).toBeNull();
    expect(screen.getByRole("button", { name: "1 step hidden" })).toBeVisible();

    fireEvent.keyDown(window, { key: "f", metaKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    expect(await screen.findByRole("button", { name: /^Bash/ })).toBeVisible();
    fireEvent.change(input, { target: { value: "Bash" } });
    expect(
      await screen.findByText("1 of 1", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
  });

  it("cancels an unfinished search when Find closes", async () => {
    renderWindow(rows(10000));
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    fireEvent.change(input, { target: { value: "Row 500" } });
    expect(screen.getByText("Searching…")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(mountedCount()).toBeLessThan(32));
    expect(screen.queryByRole("textbox", { name: "Find in thread" })).not.toBeInTheDocument();
  });

  it("returns focus to where the person was when Find closes", async () => {
    renderWindow(rows(10));
    const row = screen.getByRole("button", { name: "Row 3" });
    row.focus();
    fireEvent.keyDown(row, { key: "f", metaKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(row).toHaveFocus();
  });

  it("gives the find bar a line over the first turn, and leaves what is read further down where it is", async () => {
    const line = 48;
    const height = vi
      .spyOn(HTMLElement.prototype, "offsetHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("transcript-find-anchor") ? line : 0;
      });
    try {
      const { container } = renderWindow(rows(10));
      const scroll = container.querySelector<HTMLElement>("[data-transcript-scroll-margin]");
      if (scroll === null) throw new Error("No transcript");
      const margin = Number(scroll.dataset.transcriptScrollMargin);
      for (const read of [0, 150]) {
        scroll.scrollTop = read;
        fireEvent.keyDown(window, { key: "f", metaKey: true });
        const input = await screen.findByRole("textbox", { name: "Find in thread" });
        expect(scroll.scrollTop).toBe(read === 0 ? 0 : read + line);
        expect(Number(scroll.dataset.transcriptScrollMargin)).toBe(margin + line);
        fireEvent.keyDown(input, { key: "Escape" });
        expect(scroll.scrollTop).toBe(read);
        expect(Number(scroll.dataset.transcriptScrollMargin)).toBe(margin);
      }
    } finally {
      height.mockRestore();
    }
  });

  it("opens Find for the open thread while focus is still on the sidebar row that chose it", async () => {
    renderWindow(rows(10));
    const sidebar = document.createElement("div");
    sidebar.className = "sidebar-navigation";
    const threadRow = document.createElement("button");
    sidebar.append(threadRow);
    document.body.append(sidebar);
    try {
      threadRow.focus();
      fireEvent.keyDown(threadRow, { key: "f", metaKey: true });
      expect(await screen.findByRole("textbox", { name: "Find in thread" })).toHaveFocus();
    } finally {
      sidebar.remove();
    }
  });

  it("holds a pressed fold in place under a following transcript, and follows again at the end", () => {
    vi.useFakeTimers();
    try {
      const view = render(
        <TranscriptWindow
          align="end"
          itemKey={(item) => item.id}
          items={rows(20)}
          listLabel="Transcript"
          renderItem={(item) => (
            <details>
              <summary>{item.label}</summary>
            </details>
          )}
          restoreKey="fold"
        />,
      );
      const scroll = scroller();
      let height = 2_000;
      Object.defineProperty(scroll, "scrollHeight", { configurable: true, get: () => height });
      Object.defineProperty(scroll, "clientHeight", { configurable: true, get: () => 600 });
      scroll.scrollTop = 1_400;
      fireEvent.scroll(scroll);
      const summary = [...view.container.querySelectorAll("summary")].at(-1)!;
      fireEvent.click(summary);
      height = 2_363;
      act(() => vi.advanceTimersByTime(400));
      expect(scroll.scrollTop).toBe(1_400);
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
      // Shut again, the end is back in view and the list follows it.
      height = 2_000;
      fireEvent.scroll(scroll);
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers no Jump to latest where nothing can be scrolled", () => {
    renderWindow(rows(2), { align: "end" });
    const scroll = scroller();
    Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 600 });
    Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 600 });
    fireEvent.wheel(scroll, { deltaY: -120 });
    expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  });

  it("offers Jump to latest once a following transcript is scrolled away from its end", async () => {
    renderWindow(rows(1000), { align: "end" });
    expect(screen.queryByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();
    scroller().scrollTop = 0;
    fireEvent.scroll(scroller());
    const jump = await screen.findByRole("button", { name: "Jump to latest" });
    fireEvent.click(jump);
    expect(scroller().scrollTop).toBe(scroller().scrollHeight - scroller().clientHeight);
    expect(screen.queryByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();
  });

  it("stays at the end when a change of the frame's size moves the text, not the reader", async () => {
    renderWindow(rows(1000), { align: "end" });
    const frame = scroller();
    const end = () => frame.scrollHeight - frame.clientHeight;
    expect(frame.scrollTop).toBe(end());
    // A side panel closes: the wider rows are shorter, and the browser moves
    // the text up before any row has been measured again.
    Object.defineProperty(frame, "clientWidth", { configurable: true, value: 1114 });
    frame.scrollTop = end() - 48;
    fireEvent.scroll(frame);
    expect(frame.scrollTop).toBe(end());
    expect(screen.queryByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();
    // The same move at a size the list knows is the reader's own.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    frame.scrollTop = end() - 48;
    fireEvent.scroll(frame);
    expect(await screen.findByRole("button", { name: "Jump to latest" })).toBeVisible();
    expect(frame.scrollTop).toBe(end() - 48);
  });

  it("finishes indexing while streamed rows continue to refresh", async () => {
    function StreamingThread() {
      const [items, setItems] = useState(() => rows(1000));
      useEffect(() => {
        const timer = setInterval(
          () => setItems((current) => current.map((item) => ({ ...item }))),
          20,
        );
        return () => clearInterval(timer);
      }, []);
      return (
        <TranscriptWindow
          items={items}
          itemKey={(item) => item.id}
          renderItem={(item) => <button type="button">{item.label}</button>}
          restoreKey="streaming-find"
        />
      );
    }
    render(<StreamingThread />);
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    fireEvent.change(input, { target: { value: "Row 500" } });
    expect(
      await screen.findByText("1 of 1", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
    expect(mountedCount()).toBeLessThan(80);
  });

  it("reuses indexed text for a new query without mounting the history again", async () => {
    renderWindow(rows(1000));
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    fireEvent.change(input, { target: { value: "Row 500" } });
    expect(
      await screen.findByText("1 of 1", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "Row 600" } });
    expect(screen.queryByText("Searching…")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Row 600" })).toBeInTheDocument();
    expect(mountedCount()).toBeLessThan(80);
  });

  it("opens a find bar that counts matches across rows that were off-window", async () => {
    renderWindow(rows(1000));
    fireEvent.keyDown(window, { key: "f", metaKey: true });

    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    fireEvent.change(input, { target: { value: "row 5" } });

    // Row 5, 50-59, 500-599.
    expect(
      await screen.findByText("1 of 111", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("2 of 111")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(screen.getByText("111 of 111")).toBeInTheDocument();
  });

  it("opens a result at its turn with the matched words found", async () => {
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    render(
      <TranscriptFindSeedContext value={{ findText: "Row 5" }}>
        <TranscriptWindow
          itemKey={(item: Row) => item.id}
          items={rows(100)}
          listLabel="Transcript"
          renderItem={(item) => <button type="button">{item.label}</button>}
          restoreKey="thread-a"
          revealKey="row-50"
        />
      </TranscriptFindSeedContext>,
    );

    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    expect(input).toHaveValue("Row 5");
    // Row 5 and rows 50 to 59 match; the current match is the first one in the
    // revealed turn, not the first in the thread, so the reader stays there.
    expect(
      await screen.findByText("2 of 11", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
    // The person is still typing in the search that opened the thread.
    expect(field).toHaveFocus();
    field.remove();
  });

  it("opens Find again when the same result is opened after Find was closed", async () => {
    const opened = (revealKey: string | undefined) => (
      <TranscriptFindSeedContext
        value={revealKey === undefined ? undefined : { findText: "Row 5" }}
      >
        <TranscriptWindow
          itemKey={(item: Row) => item.id}
          items={rows(100)}
          listLabel="Transcript"
          renderItem={(item) => <button type="button">{item.label}</button>}
          restoreKey="thread-a"
          {...(revealKey === undefined ? {} : { revealKey })}
        />
      </TranscriptFindSeedContext>
    );
    const { rerender } = render(opened("row-50"));
    await screen.findByRole("textbox", { name: "Find in thread" });
    fireEvent.click(screen.getByRole("button", { name: "Close find" }));
    // The owner spends the jump once the turn is shown.
    rerender(opened(undefined));
    expect(screen.queryByRole("textbox", { name: "Find in thread" })).not.toBeInTheDocument();

    rerender(opened("row-50"));
    expect(await screen.findByRole("textbox", { name: "Find in thread" })).toHaveValue("Row 5");
  });

  describe("a word only an older page holds", () => {
    const olderTurn = { id: "turn-old", label: "A zebra crossed" };
    const loaded = rows(5);
    const hostFind = (turns: ReadonlyArray<Row>) => ({
      mode: "chat" as const,
      threadId: "thread-a",
      loadedTurns: new Set(turns.map((turn) => turn.id)),
    });
    const renderFind = (
      items: ReadonlyArray<Row>,
      host: ThreadFindHost,
      extras: { readonly revealKey?: string; readonly seed?: string } = {},
    ) => (
      <ThreadFindContext value={host}>
        <TranscriptFindSeedContext
          value={extras.seed === undefined ? undefined : { findText: extras.seed }}
        >
          <TranscriptWindow
            hostFind={hostFind(items)}
            itemKey={(item: Row) => item.id}
            items={items}
            listLabel="Transcript"
            renderItem={(item) => <button type="button">{item.label}</button>}
            restoreKey="thread-a"
            {...(extras.revealKey === undefined ? {} : { revealKey: extras.revealKey })}
          />
        </TranscriptFindSeedContext>
      </ThreadFindContext>
    );

    it("steps through a visual and ordinary text in order, outlines the frame and clears it on close", async () => {
      const host: ThreadFindHost = {
        turnsMatching: vi.fn(async () => ({ turns: ["row-2"], visuals: new Set(["chart"]) })),
        reveal: vi.fn(),
      };
      render(
        <ThreadFindContext value={host}>
          <TranscriptWindow
            hostFind={hostFind(loaded)}
            itemKey={(item: Row) => item.id}
            items={loaded}
            listLabel="Transcript"
            renderItem={(item) =>
              item.id === "row-2" ? (
                <>
                  <section data-transcript-canvas="chart" aria-label="Chart" />
                  <span>Forecast</span>
                  <section data-transcript-canvas="other" aria-label="Notes" />
                </>
              ) : (
                <span>{item.label}</span>
              )
            }
            restoreKey="thread-a"
          />
        </ThreadFindContext>,
      );
      fireEvent.keyDown(window, { key: "f", metaKey: true });
      const input = await screen.findByRole("textbox", { name: "Find in thread" });
      const chart = screen.getByRole("region", { name: "Chart" });
      const reveal = vi.fn();
      chart.scrollIntoView = reveal;
      fireEvent.change(input, { target: { value: "forecast" } });
      expect(
        await screen.findByText("1 of 2", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
      ).toBeInTheDocument();
      expect(chart).toHaveAttribute("data-find-visual", "current");
      expect(reveal).toHaveBeenCalledWith({ block: "center" });
      expect(screen.getByRole("region", { name: "Notes" })).not.toHaveAttribute("data-find-visual");
      fireEvent.keyDown(input, { key: "Enter" });
      expect(await screen.findByText("2 of 2")).toBeInTheDocument();
      expect(chart).toHaveAttribute("data-find-visual", "match");
      fireEvent.keyDown(input, { key: "Escape" });
      expect(chart).not.toHaveAttribute("data-find-visual");
      expect(host.reveal).not.toHaveBeenCalled();
    });

    it("jumps to the selected visual when the prompt and two visuals all match the same words", async () => {
      const host: ThreadFindHost = {
        turnsMatching: vi.fn(async () => ({
          turns: ["row-2"],
          visuals: new Set(["first", "second"]),
        })),
        reveal: vi.fn(),
      };
      const scrollFirst = vi.fn();
      const scrollSecond = vi.fn();
      const show = (focusVisualId: string, ready: boolean) => (
        <ThreadFindContext value={host}>
          <TranscriptFindSeedContext value={{ findText: "forecast", focusVisualId }}>
            <TranscriptWindow
              hostFind={hostFind(loaded)}
              itemKey={(item: Row) => item.id}
              items={loaded}
              listLabel="Transcript"
              renderItem={(item) =>
                item.id === "row-2" ? (
                  <>
                    <span>Forecast</span>
                    <section
                      aria-label="First"
                      data-transcript-canvas="first"
                      ref={(frame) => {
                        if (frame) frame.scrollIntoView = scrollFirst;
                      }}
                    />
                    {ready ? (
                      <section
                        aria-label="Second"
                        data-transcript-canvas="second"
                        ref={(frame) => {
                          if (frame) frame.scrollIntoView = scrollSecond;
                        }}
                      />
                    ) : null}
                  </>
                ) : (
                  <span>{item.label}</span>
                )
              }
              restoreKey="thread-a"
              revealKey="row-2"
            />
          </TranscriptFindSeedContext>
        </ThreadFindContext>
      );
      const { rerender } = render(show("second", false));
      await screen.findByText("1 of 2", {}, { timeout: FIND_INDEXED_WITHIN_MS });
      expect(scrollFirst).not.toHaveBeenCalled();
      rerender(show("second", true));
      await screen.findByText("3 of 3");
      expect(screen.getByRole("region", { name: "Second" })).toHaveAttribute(
        "data-find-visual",
        "current",
      );
      expect(scrollSecond).toHaveBeenCalledTimes(1);
      rerender(show("first", true));
      await screen.findByText("2 of 3");
      expect(screen.getByRole("region", { name: "First" })).toHaveAttribute(
        "data-find-visual",
        "current",
      );
      expect(scrollFirst).toHaveBeenCalledTimes(1);
    });

    it("outlines a visual that arrives after its turn on a search jump", async () => {
      const host: ThreadFindHost = {
        turnsMatching: vi.fn(async () => ({ turns: ["row-2"], visuals: new Set(["chart"]) })),
        reveal: vi.fn(),
      };
      const reveal = vi.fn();
      const show = (ready: boolean) => (
        <ThreadFindContext value={host}>
          <TranscriptFindSeedContext value={{ findText: "forecast" }}>
            <TranscriptWindow
              hostFind={hostFind(loaded)}
              itemKey={(item: Row) => item.id}
              items={loaded}
              listLabel="Transcript"
              renderItem={(item) => (
                <>
                  {ready && item.id === "row-2" ? (
                    <section
                      aria-label="Chart"
                      data-transcript-canvas="chart"
                      ref={(frame) => {
                        if (frame) frame.scrollIntoView = reveal;
                      }}
                    />
                  ) : null}
                  <span>{item.label}</span>
                </>
              )}
              restoreKey="thread-a"
              revealKey="row-2"
            />
          </TranscriptFindSeedContext>
        </ThreadFindContext>
      );
      const { rerender } = render(show(false));
      expect(
        await screen.findByText("No matches", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
      ).toBeInTheDocument();
      rerender(show(true));
      expect(await screen.findByText("1 of 1")).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Chart" })).toHaveAttribute(
        "data-find-visual",
        "current",
      );
      rerender(show(true));
      expect(reveal).toHaveBeenCalledTimes(1);
    });

    it("reads 1 of 1 and Enter shows the page that ends at that turn with the word found", async () => {
      const host: ThreadFindHost = {
        turnsMatching: vi.fn(async () => ({ turns: ["turn-old"], visuals: new Set<string>() })),
        reveal: vi.fn(),
      };
      const { rerender } = render(renderFind(loaded, host));
      fireEvent.keyDown(window, { key: "f", metaKey: true });
      const input = await screen.findByRole("textbox", { name: "Find in thread" });
      fireEvent.change(input, { target: { value: "zebra" } });
      expect(
        await screen.findByText("1 of 1", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
      ).toBeInTheDocument();
      expect(host.turnsMatching).toHaveBeenCalledWith(
        "chat",
        "thread-a",
        "zebra",
        expect.any(AbortSignal),
      );

      fireEvent.keyDown(input, { key: "Enter" });
      expect(host.reveal).toHaveBeenCalledWith("chat", "thread-a", "turn-old", "zebra");

      // The shell shows the run that ends with the turn and seeds Find on its words.
      rerender(renderFind([olderTurn, ...loaded], host, { revealKey: "turn-old", seed: "zebra" }));
      expect(await screen.findByRole("button", { name: "A zebra crossed" })).toBeVisible();
      expect(await screen.findByDisplayValue("zebra")).toBeInTheDocument();
      expect(
        await screen.findByText("1 of 1", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
      ).toBeInTheDocument();
    });

    it("starts on the loaded match, and Enter and Shift+Enter step to the newer and older host turns", async () => {
      const host: ThreadFindHost = {
        turnsMatching: vi.fn(async () => ({
          turns: ["turn-old", "row-2", "turn-new"],
          visuals: new Set<string>(),
        })),
        reveal: vi.fn(),
      };
      render(renderFind(loaded, host));
      fireEvent.keyDown(window, { key: "f", metaKey: true });
      const input = await screen.findByRole("textbox", { name: "Find in thread" });
      fireEvent.change(input, { target: { value: "Row 2" } });
      expect(
        await screen.findByText("2 of 3", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
      ).toBeInTheDocument();

      fireEvent.keyDown(input, { key: "Enter" });
      expect(host.reveal).toHaveBeenLastCalledWith("chat", "thread-a", "turn-new", "Row 2");
      expect(await screen.findByText("3 of 3")).toBeInTheDocument();
      fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
      expect(await screen.findByText("2 of 3")).toBeInTheDocument();
      expect(host.reveal).toHaveBeenCalledTimes(1);
      fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
      expect(host.reveal).toHaveBeenLastCalledWith("chat", "thread-a", "turn-old", "Row 2");
    });

    it("goes back to the loaded match when Find is opened again", async () => {
      const host: ThreadFindHost = {
        turnsMatching: vi.fn(async () => ({
          turns: ["turn-old", "row-2"],
          visuals: new Set<string>(),
        })),
        reveal: vi.fn(),
      };
      render(renderFind(loaded, host));
      fireEvent.keyDown(window, { key: "f", metaKey: true });
      const input = await screen.findByRole("textbox", { name: "Find in thread" });
      fireEvent.change(input, { target: { value: "Row 2" } });
      expect(
        await screen.findByText("2 of 2", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
      ).toBeInTheDocument();
      fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
      expect(await screen.findByText("1 of 2")).toBeInTheDocument();
      fireEvent.keyDown(input, { key: "Escape" });
      fireEvent.keyDown(window, { key: "f", metaKey: true });
      expect(
        await screen.findByText("2 of 2", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
      ).toBeInTheDocument();
    });

    it("leaves Find counting the loaded rows when the host cannot answer", async () => {
      const host: ThreadFindHost = {
        turnsMatching: vi.fn(async () => undefined),
        reveal: vi.fn(),
      };
      render(renderFind(loaded, host));
      fireEvent.keyDown(window, { key: "f", metaKey: true });
      const input = await screen.findByRole("textbox", { name: "Find in thread" });
      fireEvent.change(input, { target: { value: "zebra" } });
      expect(
        await screen.findByText("No matches", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
      ).toBeInTheDocument();
      fireEvent.keyDown(input, { key: "Enter" });
      expect(host.reveal).not.toHaveBeenCalled();
    });
  });

  it("says when nothing matches and keeps rows windowed on close", async () => {
    renderWindow(rows(1000));
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    fireEvent.change(input, { target: { value: "no such text" } });
    expect(
      await screen.findByText("No matches", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(mountedCount()).toBeLessThan(80);
    });

    fireEvent.keyDown(input, { key: "Escape" });

    await waitFor(() => {
      expect(mountedCount()).toBeLessThan(80);
    });
    expect(screen.queryByRole("textbox", { name: "Find in thread" })).not.toBeInTheDocument();
  });

  it("opens the find bar from a composer that sits outside the transcript's column", async () => {
    render(
      <section aria-label="Thread workspace">
        <div>
          <TranscriptWindow
            itemKey={(item: Row) => item.id}
            items={rows(10)}
            listLabel="Transcript"
            renderItem={(item: Row) => <button type="button">{item.label}</button>}
            restoreKey="thread-a"
          />
        </div>
        <textarea aria-label="Message" />
      </section>,
    );

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), {
      key: "f",
      metaKey: true,
    });

    expect(await screen.findByRole("textbox", { name: "Find in thread" })).toBeInTheDocument();
  });

  it("finds a phrase that spans inline formatting but not a block boundary", async () => {
    const items: ReadonlyArray<Row> = [{ id: "a", label: "x" }];
    render(
      <TranscriptWindow
        itemKey={(item: Row) => item.id}
        items={items}
        listLabel="Transcript"
        renderItem={() => (
          <div>
            <p>
              The <strong>plan</strong> is ready
            </p>
            <p>Second</p>
          </div>
        )}
        restoreKey="thread-a"
      />,
    );
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });

    fireEvent.change(input, { target: { value: "the plan is" } });
    expect(
      await screen.findByText("1 of 1", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "readysecond" } });
    expect(
      await screen.findByText("No matches", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
  });

  it("refreshes matches when a disclosure opens or closes", async () => {
    render(
      <TranscriptWindow
        items={rows(1)}
        itemKey={(item) => item.id}
        restoreKey="disclosure-find"
        renderItem={() => (
          <details>
            <summary>Thinking</summary>
            <p>Hidden phrase</p>
          </details>
        )}
      />,
    );
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    fireEvent.change(input, { target: { value: "hidden phrase" } });
    expect(
      await screen.findByText("No matches", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
    const disclosure = screen.getByText("Thinking").closest("details");
    if (disclosure === null) throw new Error("expected disclosure");
    disclosure.open = true;
    fireEvent(disclosure, new Event("toggle"));
    expect(await screen.findByText("1 of 1")).toBeInTheDocument();
    disclosure.open = false;
    fireEvent(disclosure, new Event("toggle"));
    expect(await screen.findByText("No matches")).toBeInTheDocument();
  });

  it("reveals the only match again when navigation wraps to the same index", async () => {
    renderWindow(rows(1));
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    fireEvent.change(input, { target: { value: "Row 0" } });
    expect(await screen.findByText("1 of 1")).toBeInTheDocument();
    const reveal = vi.fn();
    screen.getByRole("button", { name: "Row 0" }).scrollIntoView = reveal;
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(reveal).toHaveBeenCalled());
  });

  it("keeps a manually opened disclosure mounted until it closes", async () => {
    render(
      <TranscriptWindow
        items={rows(1000)}
        itemKey={(item) => item.id}
        align="start"
        restoreKey="manual-disclosure"
        renderItem={(item) => (
          <details>
            <summary>{item.label}</summary>
            <p>Visible detail</p>
          </details>
        )}
      />,
    );
    const disclosure = screen.getByText("Row 0").closest("details");
    if (disclosure === null) throw new Error("expected disclosure");
    disclosure.open = true;
    fireEvent(disclosure, new Event("toggle"));
    scroller().scrollTop = 40000;
    fireEvent.scroll(scroller());
    await waitFor(() =>
      expect(
        [...document.querySelectorAll<HTMLElement>("[data-transcript-row]")].some(
          (row) => Number(row.dataset.index) > 100,
        ),
      ).toBe(true),
    );
    expect(screen.getByText("Row 0")).toBeInTheDocument();
    disclosure.open = false;
    fireEvent(disclosure, new Event("toggle"));
    await waitFor(() => expect(screen.queryByText("Row 0")).not.toBeInTheDocument());
  });

  it("releases indexing rows whose disclosures start open", async () => {
    render(
      <TranscriptWindow
        items={rows(1000)}
        itemKey={(item) => item.id}
        restoreKey="open-details-find"
        renderItem={(item) => (
          <details open>
            <summary>{item.label}</summary>
            <p>Visible detail {item.id}.</p>
          </details>
        )}
      />,
    );
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in thread" });
    fireEvent.change(input, { target: { value: "detail row-500." } });
    expect(
      await screen.findByText("1 of 1", {}, { timeout: FIND_INDEXED_WITHIN_MS }),
    ).toBeInTheDocument();
    expect(mountedCount()).toBeLessThan(80);
  });

  it("leaves Cmd-F to the code editor and terminal", () => {
    renderWindow(rows(10));
    const editor = document.createElement("div");
    editor.className = "monaco-editor";
    document.body.append(editor);
    fireEvent.keyDown(editor, { key: "f", metaKey: true });
    editor.remove();
    expect(screen.queryByRole("textbox", { name: "Find in thread" })).not.toBeInTheDocument();
  });

  it("leaves thread Find closed when Find is pressed inside the Browser pane", async () => {
    render(
      <section>
        <TranscriptWindow
          itemKey={(item: Row) => item.id}
          items={rows(10)}
          listLabel="Transcript"
          renderItem={(item: Row) => <button type="button">{item.label}</button>}
          restoreKey="thread-a"
        />
        <div className="browser-workspace">
          <button type="button">Reload</button>
        </div>
        <button type="button">Beside the pane</button>
      </section>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Reload" }), {
      key: "f",
      metaKey: true,
    });
    expect(screen.queryByRole("textbox", { name: "Find in thread" })).not.toBeInTheDocument();
    // The same thread outside the pane still opens its own Find.
    fireEvent.keyDown(screen.getByRole("button", { name: "Beside the pane" }), {
      key: "f",
      metaKey: true,
    });
    expect(await screen.findByRole("textbox", { name: "Find in thread" })).toBeInTheDocument();
  });

  it("places rows of differing heights without overlapping", () => {
    const items: ReadonlyArray<Row> = [
      { id: "short", label: "Short", height: 40 },
      { id: "tall", label: "Tall", height: 200 },
      { id: "mid", label: "Mid", height: 80 },
    ];
    renderWindow(items, { restoreKey: "heights" });

    const mounted = [...document.querySelectorAll<HTMLElement>("[data-transcript-row]")];
    expect(mounted.length).toBe(3);
    const starts = mounted.map(translateY);
    expect(starts[0]).toBeLessThan(starts[1]!);
    expect(starts[1]).toBeLessThan(starts[2]!);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(40);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(200);
  });

  it("lets keyboard traversal reach a row once that row is in the window", async () => {
    renderWindow(rows(1000), { revealKey: "row-500" });

    const row = await screen.findByRole("button", { name: "Row 500" });
    row.focus();
    expect(document.activeElement).toHaveTextContent("Row 500");
  });

  it("mounts the next row when tab moves past the last mounted control", async () => {
    renderWindow(rows(1000));
    const mountedButtons = screen.getAllByRole("button");
    const last = mountedButtons[mountedButtons.length - 1];
    if (last === undefined) throw new Error("expected a mounted row");
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });

    await waitFor(() => {
      expect(document.activeElement).not.toBe(last);
    });
    expect(document.activeElement).toHaveAttribute("type", "button");
  });

  it("keeps a pinned interacting row mounted after it leaves the window", async () => {
    renderWindow(rows(1000), { pinnedKeys: ["row-0"] });
    const first = screen.getByRole("button", { name: "Row 0" });
    scroller().scrollTop = 4000;
    fireEvent.scroll(scroller());
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Row 50" })).toBeVisible();
    });
    expect(first).toBeInTheDocument();
  });

  it("keeps the focused row mounted, not the row at its old index, after history is prepended", async () => {
    const later = rows(1000);
    const { rerender } = renderWindow(later);
    screen.getByRole("button", { name: "Row 0" }).focus();
    const earlier = Array.from({ length: 50 }, (_, index) => ({
      id: `early-${String(index)}`,
      label: `Early ${String(index)}`,
    }));
    rerender(
      <TranscriptWindow
        itemKey={(item) => item.id}
        items={[...earlier, ...later]}
        listLabel="Transcript"
        renderItem={(item) => <button type="button">{item.label}</button>}
        restoreKey="thread-a"
      />,
    );
    scroller().scrollTop = 8000;
    fireEvent.scroll(scroller());
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Early 0" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Row 0" })).toBeInTheDocument();
  });

  it("does not announce recycled history through the live region", async () => {
    renderWindow(rows(1000), { announceItem: (item) => item.label });
    expect(liveRegion()).toHaveTextContent("");
    scroller().scrollTop = 640;
    fireEvent.scroll(scroller());
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Row 8" })).toBeVisible();
    });
    expect(liveRegion()).toHaveTextContent("");
  });

  it("announces a row appended at the end", () => {
    function Harness() {
      const [items, setItems] = useState(() => rows(4));
      return (
        <div>
          <button
            onClick={() =>
              setItems((current) => [
                ...current,
                { id: `row-${String(current.length)}`, label: `Row ${String(current.length)}` },
              ])
            }
            type="button"
          >
            Append
          </button>
          <TranscriptWindow
            announceItem={(item) => item.label}
            itemKey={(item) => item.id}
            items={items}
            listLabel="Transcript"
            renderItem={(item) => <button type="button">{item.label}</button>}
            restoreKey="announce"
          />
        </div>
      );
    }

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Append" }));
    expect(liveRegion()).toHaveTextContent("Row 4");
  });

  it("does not announce an older row that a removed last row exposes", () => {
    function Harness() {
      const [items, setItems] = useState(() => rows(5));
      return (
        <div>
          <button onClick={() => setItems((current) => current.slice(0, -1))} type="button">
            Remove last
          </button>
          <TranscriptWindow
            announceItem={(item) => item.label}
            itemKey={(item) => item.id}
            items={items}
            listLabel="Transcript"
            renderItem={(item) => <button type="button">{item.label}</button>}
            restoreKey="remove-last"
          />
        </div>
      );
    }

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Remove last" }));
    expect(liveRegion()).toBeEmptyDOMElement();
  });

  it("lets the caller constrain the list width", () => {
    renderWindow(rows(3));
    expect(list().style.width).toBe("");
  });

  it("includes trailing content in the scroll extent", () => {
    renderWindow(rows(3), {
      restoreKey: "trail",
      trail: <div data-row-height="80">Waiting receipt</div>,
    });
    expect(screen.getByText("Waiting receipt")).toBeInTheDocument();
    expect(scroller().scrollHeight).toBeGreaterThan(Number.parseFloat(list().style.height));
  });

  it("leaves a start-aligned transcript at the top on first mount", () => {
    renderWindow(rows(100), { align: "start", restoreKey: "code" });
    expect(screen.getByRole("button", { name: "Row 0" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Row 99" })).not.toBeInTheDocument();
  });

  it("recalculates row offset when lead content appears", async () => {
    function Harness() {
      const [showLead, setShowLead] = useState(false);
      return (
        <div>
          <button onClick={() => setShowLead(true)} type="button">
            Show lead
          </button>
          <TranscriptWindow
            itemKey={(item) => item.id}
            items={rows(3, 80)}
            lead={showLead ? <div data-row-height="80">Disconnected</div> : null}
            listLabel="Transcript"
            renderItem={(item) => (
              <div data-row-height="80">
                <button type="button">{item.label}</button>
              </div>
            )}
            restoreKey="lead"
          />
        </div>
      );
    }

    render(<Harness />);
    expect(scroller()).toHaveAttribute("data-transcript-scroll-margin", "0");
    fireEvent.click(screen.getByRole("button", { name: "Show lead" }));
    await waitFor(() => {
      expect(screen.getByText("Disconnected")).toBeInTheDocument();
      expect(scroller()).toHaveAttribute("data-transcript-scroll-margin", "80");
    });
  });

  it("evicts old thread snapshots once the session cache is full", async () => {
    const first = renderWindow(rows(100), { restoreKey: "old-thread" });
    const firstScroller = scroller();
    firstScroller.scrollTop = 4000;
    fireEvent.scroll(firstScroller);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Row 50" })).toBeVisible();
    });
    first.unmount();

    for (let index = 0; index < 20; index += 1) {
      renderWindow(rows(2), { restoreKey: `other-${String(index)}` }).unmount();
    }

    renderWindow(rows(100), { restoreKey: "old-thread" });
    expect(screen.queryByRole("button", { name: "Row 50" })).not.toBeInTheDocument();
  });

  describe("returning to a thread", () => {
    function transcript(
      thread: string,
      items: ReadonlyArray<Row>,
      revealKey?: string,
      detached = false,
    ) {
      return (
        <TranscriptWindow
          estimateSize={80}
          followOutput={!detached}
          isMessage={(row) => row.id !== "status"}
          itemKey={(item) => item.id}
          items={items}
          renderItem={(item) => <div data-row-height={item.height}>{item.label}</div>}
          restoreKey={thread}
          {...(revealKey === undefined ? {} : { revealKey })}
        />
      );
    }

    function topOf(label: string): number {
      const row = screen.getByText(label).closest("[data-transcript-row]");
      if (!(row instanceof HTMLElement)) throw new Error("Expected a transcript row");
      return translateY(row) - scroller().scrollTop;
    }

    it("returns to the first unseen row after a switch, a delayed page and a different page boundary", async () => {
      const view = render(transcript("first", rows(15).slice(5)));
      view.rerender(transcript("other", rows(4)));
      view.rerender(transcript("first", []));
      view.rerender(transcript("first", rows(100).slice(2)));
      fireEvent.scroll(scroller());
      await waitFor(() => expect(topOf("Row 15")).toBe(16));
      expect(scroller().scrollTop).toBe(13 * 80 - 16);
      view.rerender(transcript("first", rows(110)));
      fireEvent.scroll(scroller());
      expect(topOf("Row 15")).toBe(16);
      fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
      view.rerender(transcript("first", rows(120)));
      expect(scroller().scrollTop).toBe(scroller().scrollHeight - scroller().clientHeight);
    });

    it("saves even a short streaming row and resumes within it when more than a screen arrived", async () => {
      const store = createWorkspaceViewStore("stream");
      const reply = (height: number) =>
        transcript("answer", [{ id: "reply", label: "Answer", height }]);
      render(
        <WorkspaceViewStateContext.Provider value={store}>
          {reply(180)}
        </WorkspaceViewStateContext.Provider>,
      ).unmount();
      store.flush();
      const reopened = createWorkspaceViewStore("stream");
      const view = render(
        <WorkspaceViewStateContext.Provider value={reopened}>
          {reply(1050)}
        </WorkspaceViewStateContext.Provider>,
      );
      await waitFor(() => expect(topOf("Answer") + 180).toBe(16));
      fireEvent.scroll(scroller());
      view.rerender(
        <WorkspaceViewStateContext.Provider value={reopened}>
          {transcript("answer", [{ id: "reply", label: "Answer", height: 1050 }, ...rows(12)])}
        </WorkspaceViewStateContext.Provider>,
      );
      expect(topOf("Answer") + 180).toBe(16);
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
      reopened.flush();
    });

    it("keeps a screenful of new rows at the end and continues following", () => {
      render(transcript("short", rows(8))).unmount();
      const view = render(transcript("short", rows(14)));
      expect(scroller().scrollTop).toBe(8 * 80);
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
      view.rerender(transcript("short", rows(15)));
      expect(scroller().scrollTop).toBe(9 * 80);
    });

    it("measures a reply before the running indicator, even after the indicator disappears", () => {
      const indicator = { id: "status", label: "Running" };
      const reply = (height: number) => ({ id: "reply", label: "Reply", height });
      render(transcript("work", [reply(240), indicator])).unmount();
      render(transcript("work", [reply(920)]));
      fireEvent.scroll(scroller());
      expect(topOf("Reply") + 240).toBe(16);
    });

    function watchLayout() {
      const observers = new Map<Element, Set<ResizeObserverCallback>>();
      vi.stubGlobal(
        "ResizeObserver",
        class {
          readonly #callback: ResizeObserverCallback;
          constructor(callback: ResizeObserverCallback) {
            this.#callback = (entries) => callback(entries, this);
          }
          observe(target: Element) {
            const callbacks = observers.get(target) ?? new Set();
            callbacks.add(this.#callback);
            observers.set(target, callbacks);
          }
          unobserve(target: Element) {
            observers.get(target)?.delete(this.#callback);
          }
          disconnect() {
            for (const callbacks of observers.values()) callbacks.delete(this.#callback);
          }
        },
      );
      vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
      return (target: HTMLElement) => {
        const entry = {
          target,
          borderBoxSize: [{ blockSize: target.offsetHeight, inlineSize: target.offsetWidth }],
        } as unknown as ResizeObserverEntry;
        act(() => {
          for (const callback of observers.get(target) ?? [])
            callback([entry], {} as ResizeObserver);
        });
      };
    }

    function frames(count: number) {
      act(() => {
        for (let i = 0; i < count; i++) vi.advanceTimersToNextFrame();
      });
    }

    function reply(height: number, awaitingRefresh = false) {
      return (
        <TranscriptWindow
          estimateSize={80}
          itemKey={(item) => item.id}
          items={[...rows(9), { id: "reply", label: "Reply", height }]}
          lead={<div data-row-height="32" />}
          style={{ paddingTop: 12 }}
          renderItem={(item) => <div data-row-height={item.height}>{item.label}</div>}
          restoreKey="growing"
          awaitingRefresh={awaitingRefresh}
        />
      );
    }

    function replyRow() {
      const row = screen.getByText("Reply").closest("[data-transcript-row]");
      if (!(row instanceof HTMLElement)) throw new Error("Expected the reply");
      return row;
    }

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("holds the resumed passage through streaming resizes with a page control and padding", () => {
      const resize = watchLayout();
      render(reply(180)).unmount();
      const view = render(reply(680));
      fireEvent.scroll(scroller());
      frames(9);
      expect(scroller().scrollTop).toBe(9 * 80 + 44 + 180 - 16);
      for (const height of [710, 750]) {
        view.rerender(reply(height));
        resize(replyRow());
        expect(list().style.height).toBe(`${9 * 80 + height}px`);
        expect(scroller().scrollTop).toBe(9 * 80 + 44 + 180 - 16);
      }
    });

    it("keeps the entry mark through a cached page until the first fresh answer arrives", () => {
      const resize = watchLayout();
      render(reply(180)).unmount();
      const view = render(reply(180, true));
      frames(9);
      view.rerender(reply(1050));
      resize(replyRow());
      frames(9);
      expect(scroller().scrollTop).toBe(9 * 80 + 44 + 180 - 16);
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    });

    it("lets the reader choose a position before a cached page refreshes", () => {
      const resize = watchLayout();
      render(reply(180)).unmount();
      const view = render(reply(180, true));
      frames(9);
      fireEvent.wheel(scroller(), { deltaY: -20 });
      scroller().scrollTop = 110;
      fireEvent.scroll(scroller());
      view.rerender(reply(1050));
      resize(replyRow());
      frames(9);
      expect(scroller().scrollTop).toBe(110);
    });

    it.each([true, false])(
      "waits for a visible pane before restoring a following=%s position",
      (following) => {
        const resize = watchLayout();
        const first = render(transcript("late", rows(10)));
        if (!following) {
          scroller().scrollTop = 110;
          fireEvent.scroll(scroller());
        }
        first.unmount();
        const hidden = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(0);
        render(transcript("late", rows(40)));
        frames(35);
        expect(vi.getTimerCount()).toBe(0);
        hidden.mockRestore();
        resize(scroller());
        frames(9);
        expect(scroller().scrollTop).toBe(following ? 10 * 80 - 16 : 110);
      },
    );

    it.each([5, 10])(
      "counts messages that arrive while the returning pane is hidden with %i rows",
      (count) => {
        const resize = watchLayout();
        render(transcript("hidden", rows(10))).unmount();
        const hidden = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(0);
        const view = render(transcript("hidden", rows(count)));
        frames(35);
        view.rerender(transcript("hidden", rows(40)));
        hidden.mockRestore();
        resize(scroller());
        frames(9);
        expect(scroller().scrollTop).toBe(10 * 80 - 16);
        expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
      },
    );

    it("leaves the newest run at the end when returning from a detached search result", () => {
      render(transcript("latest", rows(8))).unmount();
      render(transcript("latest", rows(3), "row-1", true)).unmount();
      render(transcript("latest", rows(40)));
      expect(scroller().scrollTop).toBe(scroller().scrollHeight - scroller().clientHeight);
    });

    it("keeps a deliberate position in the same row after pagination, falling back to latest if lost", () => {
      const first = render(transcript("manual", rows(40).slice(5)));
      scroller().scrollTop = 240 + 37;
      fireEvent.scroll(scroller());
      first.unmount();
      const next = render(transcript("manual", rows(55)));
      fireEvent.scroll(scroller());
      expect(topOf("Row 8")).toBe(-37);
      next.unmount();
      render(
        transcript(
          "manual",
          rows(60).filter((item) => item.id !== "row-8"),
        ),
      );
      expect(scroller().scrollTop).toBe(scroller().scrollHeight - scroller().clientHeight);
    });

    it("honours an explicit jump instead of returning to unseen output", () => {
      render(transcript("jump", rows(8))).unmount();
      render(transcript("jump", rows(100), "row-50"));
      expect(topOf("Row 50")).toBe(200);
    });

    it("discards an in-reply pixel position when the reading width changed", () => {
      const first = render(transcript("reflow", rows(30)));
      scroller().setAttribute("data-transcript-window-width", "500");
      scroller().scrollTop = 240;
      fireEvent.scroll(scroller());
      first.unmount();
      render(transcript("reflow", rows(30)));
      expect(scroller().scrollTop).toBe(scroller().scrollHeight - scroller().clientHeight);
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
    });
  });

  describe("when earlier rows are added above", () => {
    function rowsFrom(first: number, count: number): ReadonlyArray<Row> {
      return Array.from({ length: count }, (_, offset) => ({
        id: `row-${String(first + offset)}`,
        label: `Row ${String(first + offset)}`,
      }));
    }

    function PrependHarness(props: { readonly onAnnounce?: (item: Row) => string }) {
      const [items, setItems] = useState(() => rowsFrom(100, 100));
      return (
        <div>
          <button
            onClick={() => setItems((current) => [...rowsFrom(70, 30), ...current])}
            type="button"
          >
            Load earlier
          </button>
          <TranscriptWindow
            {...(props.onAnnounce === undefined ? {} : { announceItem: props.onAnnounce })}
            estimateSize={80}
            itemKey={(item) => item.id}
            items={items}
            listLabel="Transcript"
            renderItem={(item) => <button type="button">{item.label}</button>}
            restoreKey="prepend"
          />
        </div>
      );
    }

    function rowTop(label: string): number {
      const row = screen.getByRole("button", { name: label }).closest("[data-transcript-row]");
      if (!(row instanceof HTMLElement)) throw new Error(`expected a row for ${label}`);
      return translateY(row) - scroller().scrollTop;
    }

    it("keeps the row the reader was on in place", () => {
      vi.useFakeTimers();
      try {
        render(<PrependHarness />);
        scroller().scrollTop = 800;
        fireEvent.scroll(scroller());
        const before = rowTop("Row 110");
        expect(before).toBe(0);

        fireEvent.click(screen.getByRole("button", { name: "Load earlier" }));
        expect(list().style.height).toBe(`${String(130 * 80)}px`);
        expect(rowTop("Row 110")).toBe(before);

        // jsdom doesn't fire scroll for the virtualizer's scrollTop adjustment.
        // Without that event its scroll-end timer reuses the pre-load offset.
        fireEvent.scroll(scroller());
        act(() => {
          vi.runOnlyPendingTimers();
        });
        expect(rowTop("Row 110")).toBe(before);
        expect(screen.queryByRole("button", { name: "Row 70" })).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not announce them as a new message", async () => {
      render(<PrependHarness onAnnounce={(item) => item.label} />);
      scroller().scrollTop = 800;
      fireEvent.scroll(scroller());

      fireEvent.click(screen.getByRole("button", { name: "Load earlier" }));

      await waitFor(() => {
        expect(list().style.height).toBe(`${String(130 * 80)}px`);
      });
      expect(liveRegion()).toBeEmptyDOMElement();
    });
  });

  it("opens at the end when the remembered rows are no longer the first rows", async () => {
    const first = renderWindow(rows(100), { restoreKey: "reopened" });
    scroller().scrollTop = 640;
    fireEvent.scroll(scroller());
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Row 8" })).toBeVisible();
    });
    first.unmount();

    // The thread reopens on its newest page: the rows the offset was measured
    // against are gone from the top, so the offset no longer means anything.
    renderWindow(rows(130).slice(30), { restoreKey: "reopened" });

    // 100 rows of 80px: the end is past 7000px, the remembered offset was 640.
    await waitFor(() => {
      expect(scroller().scrollTop).toBeGreaterThan(7000);
    });
  });

  describe("the turn rail", () => {
    // A jump settles by reading where its row stands against the frame. The
    // test document gives every box a zero rectangle, so the row always read
    // 16px too low and the settle scrolled up 16px a frame until its time ran
    // out, racing the virtualizer's own correction: on loaded runners the end
    // settled 912 to 1,312px away. Rows here stand where the window placed
    // them, against the frame's top.
    const rectangle = (top: number, height: number) =>
      ({
        top,
        bottom: top + height,
        left: 0,
        right: 0,
        width: 0,
        height,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    beforeEach(() => {
      const zeroRectangle = HTMLElement.prototype.getBoundingClientRect;
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this.hasAttribute("data-transcript-window")) return rectangle(0, this.clientHeight);
        if (this.hasAttribute("data-transcript-row")) {
          return rectangle(translateY(this) - scroller().scrollTop, this.clientHeight);
        }
        return zeroRectangle.call(this);
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    // Every tenth row opens a turn, as a person's message does in Work and Code.
    const opensTurn = (item: Row) => Number(item.id.slice("row-".length)) % 10 === 0;
    const preview = (items: ReadonlyArray<Row>, index: number) => ({
      prompt: `Prompt of ${items[index]?.label ?? ""}`,
      reply: `**Reply** to ${items[index]?.label ?? ""}`,
    });

    function renderRail(items: ReadonlyArray<Row>, estimateSize?: number) {
      return render(
        <TranscriptWindow
          {...(estimateSize === undefined ? {} : { estimateSize })}
          itemKey={(item) => item.id}
          items={items}
          listLabel="Transcript"
          outlineMarks={opensTurn}
          outlinePreview={preview}
          renderItem={(item) => (
            <div {...(item.height === undefined ? {} : { "data-row-height": String(item.height) })}>
              <button type="button">{item.label}</button>
            </div>
          )}
          restoreKey="rail"
        />,
      );
    }

    it("marks each turn once and takes the reader to the turn a mark names", async () => {
      renderRail(rows(1000));
      const rail = screen.getByRole("navigation", { name: "Turns in this thread" });
      const marks = rail.querySelectorAll("button");
      expect(marks).toHaveLength(100);
      // A following thread opens at its end, on its newest turn.
      expect(screen.getByRole("button", { name: "Turn 100 of 100" })).toHaveAttribute(
        "aria-current",
        "location",
      );

      fireEvent.click(screen.getByRole("button", { name: "Turn 50 of 100" }));
      // The test document does not report a scroll it was told to make.
      fireEvent.scroll(scroller());

      expect(await screen.findByRole("button", { name: "Row 490" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Turn 50 of 100" })).toHaveAttribute(
        "aria-current",
        "location",
      );
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    });

    it("previews the prompt and the reply as words when a mark is pointed at", async () => {
      renderRail(rows(1000));
      const mark = screen.getByRole("button", { name: "Turn 3 of 100" });

      fireEvent.pointerEnter(mark);

      expect(await screen.findByText("Prompt of Row 20")).toBeInTheDocument();
      expect(screen.getByText("Reply to Row 20")).toBeInTheDocument();
      expect(mark).toHaveAccessibleDescription("Prompt of Row 20 Reply to Row 20");
      fireEvent.pointerLeave(
        within(screen.getByRole("navigation", { name: "Turns in this thread" })).getByRole("list"),
      );
      expect(screen.queryByText("Prompt of Row 20")).not.toBeInTheDocument();
    });

    it("names who sent the message where it was not the person", async () => {
      render(
        <TranscriptWindow
          itemKey={(item) => item.id}
          items={rows(1000)}
          listLabel="Transcript"
          outlineMarks={opensTurn}
          outlinePreview={(items, index) => ({
            ...preview(items, index),
            sender: { kind: "outside-agent", name: "Release bot" },
          })}
          renderItem={(item) => <button type="button">{item.label}</button>}
          restoreKey="rail"
        />,
      );
      const mark = screen.getByRole("button", { name: "Turn 3 of 100" });
      fireEvent.pointerEnter(mark);
      expect(await screen.findByText("Message from Release bot · outside agent")).toBeVisible();
      expect(mark).toHaveAccessibleDescription(/Message from Release bot · outside agent/);
    });

    it("closes the card on Escape before a surrounding panel hears it", async () => {
      // A Zen panel closes on Escape from a document listener in the capture phase.
      const panelCloses = vi.fn();
      const closePanel = (event: KeyboardEvent) => {
        if (event.key === "Escape") panelCloses();
      };
      document.addEventListener("keydown", closePanel, true);
      try {
        renderRail(rows(1000));
        const mark = screen.getByRole("button", { name: "Turn 3 of 100" });
        fireEvent.pointerEnter(mark);
        expect(await screen.findByText("Prompt of Row 20")).toBeInTheDocument();

        fireEvent.keyDown(mark, { key: "Escape" });

        expect(screen.queryByText("Prompt of Row 20")).not.toBeInTheDocument();
        expect(panelCloses).not.toHaveBeenCalled();
        // With no card open, Escape is the panel's again.
        fireEvent.keyDown(mark, { key: "Escape" });
        expect(panelCloses).toHaveBeenCalledTimes(1);
      } finally {
        document.removeEventListener("keydown", closePanel, true);
      }
    });

    it("is one tab stop the arrow keys move along", () => {
      renderRail(rows(1000));
      const tabStops = screen
        .getByRole("navigation", { name: "Turns in this thread" })
        .querySelectorAll('button[tabindex="0"]');
      expect(tabStops).toHaveLength(1);
      const newest = screen.getByRole("button", { name: "Turn 100 of 100" });
      newest.focus();

      fireEvent.keyDown(newest, { key: "ArrowUp" });
      expect(screen.getByRole("button", { name: "Turn 99 of 100" })).toHaveFocus();
      fireEvent.keyDown(document.activeElement ?? newest, { key: "Home" });
      expect(screen.getByRole("button", { name: "Turn 1 of 100" })).toHaveFocus();
      expect(screen.getByRole("button", { name: "Turn 1 of 100" })).toHaveAttribute(
        "tabindex",
        "0",
      );
    });

    it("names the turn a jump shows even when the end of the thread is in view", async () => {
      // Short turns: the one before the newest fills the frame with the end
      // 16px below it, inside the margin that still counts as following.
      renderRail(rows(1000, 16), 16);

      fireEvent.click(screen.getByRole("button", { name: "Turn 98 of 100" }));
      // The test document reports no scroll it was told to make: not the jump,
      // and not where it settled once the row mounted.
      fireEvent.scroll(scroller());
      expect(await screen.findByRole("button", { name: "Row 970" })).toBeVisible();
      // Settled 16px short of the end, inside the margin that still follows.
      // A reveal settles for up to 1.5s, past waitFor's 1s default; on a busy
      // CI runner it was still 928px short when the default ran out.
      await waitFor(
        () =>
          expect(scroller().scrollHeight - scroller().scrollTop - scroller().clientHeight).toBe(16),
        { timeout: 2_500 },
      );
      fireEvent.scroll(scroller());

      expect(screen.getByRole("button", { name: "Turn 98 of 100" })).toHaveAttribute(
        "aria-current",
        "location",
      );
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    });

    it("keeps following when the turn a mark names ends the thread", async () => {
      renderRail(rows(1000, 16), 16);

      fireEvent.click(screen.getByRole("button", { name: "Turn 100 of 100" }));

      // The jump settles at the very end, which is the latest output.
      await waitFor(
        () => expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull(),
        { timeout: 2_500 },
      );
      expect(screen.getByRole("button", { name: "Turn 100 of 100" })).toHaveAttribute(
        "aria-current",
        "location",
      );
    });

    it("steps from the focused mark and keeps it the only tab stop", () => {
      renderRail(rows(1000));
      const third = screen.getByRole("button", { name: "Turn 3 of 100" });
      third.focus();
      // The reader then reads elsewhere: the current turn moves on without focus.
      fireEvent.click(screen.getByRole("button", { name: "Turn 50 of 100" }));

      const rail = screen.getByRole("navigation", { name: "Turns in this thread" });
      expect(rail.querySelectorAll('button[tabindex="0"]')).toHaveLength(1);
      expect(third).toHaveAttribute("tabindex", "0");
      fireEvent.keyDown(third, { key: "ArrowDown" });
      expect(screen.getByRole("button", { name: "Turn 4 of 100" })).toHaveFocus();
    });

    it("hands the tab stop back to the current turn once focus leaves the rail", () => {
      renderRail(rows(1000));
      const newest = screen.getByRole("button", { name: "Turn 100 of 100" });
      newest.focus();
      fireEvent.keyDown(newest, { key: "Home" });
      const first = screen.getByRole("button", { name: "Turn 1 of 100" });
      expect(first).toHaveAttribute("tabindex", "0");

      fireEvent.blur(first, { relatedTarget: scroller() });

      expect(first).toHaveAttribute("tabindex", "-1");
      expect(newest).toHaveAttribute("tabindex", "0");
    });

    it("is left out while the whole thread fits in the frame", () => {
      renderRail(rows(4));
      expect(screen.queryByRole("navigation", { name: "Turns in this thread" })).toBeNull();
    });

    it("reads a reply's Markdown as words", () => {
      expect(
        outlineExcerpt(
          "## Done\n\n- Fixed **user_id** in [the parser](https://x.test)\n```ts\nconst a = 1;\n```\nShipped `v2`.",
          200,
        ),
      ).toBe("Done Fixed user_id in the parser Shipped v2.");
      // A picture goes whole, whatever its address holds.
      expect(
        outlineExcerpt(
          '![Shot](https://x.test/Foo_(bar).png)\nIt ![A map](My maps/(old)/a_(1).png "Old (1)") works now.',
          200,
        ),
      ).toBe("It works now.");
      expect(outlineExcerpt("a".repeat(20), 10)).toBe(`${"a".repeat(9)}…`);
    });
  });
});
