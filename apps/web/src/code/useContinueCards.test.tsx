import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CodeBoardCard, CodeBoardView } from "@octant/contracts";
import { useContinueCards } from "./useContinueCards";
import { boardSources } from "../home/board/HomeBoard.test-fixtures";
import { useRecentThreadsReading } from "../home/board/reads/threads";

function card(title: string, lastMeaningfulActivityAt: string): CodeBoardCard {
  return { title, lastMeaningfulActivityAt } as unknown as CodeBoardCard;
}

function view(cards: ReadonlyArray<CodeBoardCard>): CodeBoardView {
  return {
    version: 1,
    query: { version: 1 },
    cards,
    generatedAt: "2026-09-08T03:00:00.000Z",
  } as unknown as CodeBoardView;
}

function titles(cards: ReadonlyArray<CodeBoardCard>): ReadonlyArray<string> {
  return cards.map((entry) => entry.title);
}

describe("the threads a Code start screen offers to continue", () => {
  it("holds Recent work as loading on every frame until the board's answer lands, never as empty", async () => {
    let resolve: (value: CodeBoardView) => void = () => undefined;
    const loadBoard = vi.fn(
      () =>
        new Promise<CodeBoardView>((done) => {
          resolve = done;
        }),
    );
    const frames: Array<string> = [];
    const sources = boardSources();
    const { result } = renderHook(() => {
      const cards = useContinueCards(loadBoard, 0);
      const read = useRecentThreadsReading({
        ...sources,
        recentWork: { ...sources.recentWork, continueCards: cards },
      });
      frames.push(read.status === "ready" ? `ready:${String(read.rows.length)}` : read.status);
      return read;
    });
    expect(result.current.status).toBe("loading");
    resolve(
      view([
        {
          threadId: "thread-1",
          title: "Newest",
          lastMeaningfulActivityAt: "2026-09-08T09:00:00.000Z",
          changedFiles: { kind: "unavailable" },
          worktree: { kind: "unavailable" },
          executing: false,
          status: "ready",
          statusReason: "idle-unmet-delivery",
        } as unknown as CodeBoardCard,
      ]),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    // Every frame before the rows is the loading placeholder; none is a ready, empty list.
    expect(frames).not.toContain("ready:0");
    expect(frames.at(-1)).toBe("ready:1");
    expect(new Set(frames.slice(0, -1))).toEqual(new Set(["loading"]));
  });

  it("offers the six most recently active threads, newest first", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card("Oldest", "2026-09-01T09:00:00.000Z"),
        card("Newest", "2026-09-08T09:00:00.000Z"),
        card("Sixth", "2026-09-02T09:00:00.000Z"),
        card("Fifth", "2026-09-03T09:00:00.000Z"),
        card("Fourth", "2026-09-04T09:00:00.000Z"),
        card("Third", "2026-09-05T09:00:00.000Z"),
        card("Second", "2026-09-06T09:00:00.000Z"),
      ]),
    );
    const { result } = renderHook(() => useContinueCards(loadBoard, 0));

    await waitFor(() => expect(result.current.kind).toBe("ready"));
    expect(result.current.kind === "ready" ? titles(result.current.cards) : []).toEqual([
      "Newest",
      "Second",
      "Third",
      "Fourth",
      "Fifth",
      "Sixth",
    ]);
  });

  it("keeps running threads out of Continue and chooses them before its limit", async () => {
    const running = (title: string, at: string) =>
      ({ title, lastMeaningfulActivityAt: at, executing: true }) as unknown as CodeBoardCard;
    const loadBoard = vi.fn(async () =>
      view([
        running("Running but quiet", "2026-08-01T09:00:00.000Z"),
        card("Sixth", "2026-09-02T09:00:00.000Z"),
        card("Fifth", "2026-09-03T09:00:00.000Z"),
        card("Fourth", "2026-09-04T09:00:00.000Z"),
        card("Third", "2026-09-05T09:00:00.000Z"),
        card("Second", "2026-09-06T09:00:00.000Z"),
        card("First", "2026-09-07T09:00:00.000Z"),
      ]),
    );
    const { result } = renderHook(() => useContinueCards(loadBoard, 0));

    await waitFor(() => expect(result.current.kind).toBe("ready"));
    const ready = result.current.kind === "ready" ? result.current : undefined;
    expect(titles(ready?.running ?? [])).toEqual(["Running but quiet"]);
    expect(ready?.runningTotal).toBe(1);
    expect(titles(ready?.cards ?? [])).not.toContain("Running but quiet");
    expect(ready?.cards).toHaveLength(6);
  });

  it("reads the board once while its loader keeps its identity across rerenders", async () => {
    const loadBoard = vi.fn(async () =>
      view([card("Ai slop callouts", "2026-09-06T01:00:00.000Z")]),
    );
    const { rerender } = renderHook(() => useContinueCards(loadBoard, 0));

    await waitFor(() => expect(loadBoard).toHaveBeenCalledTimes(1));
    // A rerender the board has nothing to do with must not re-query it. The
    // shell renders on every streamed turn chunk.
    rerender();
    rerender();
    await waitFor(() => expect(loadBoard).toHaveBeenCalledTimes(1));
  });

  it("keeps the threads on screen while the board is read again", async () => {
    let pending: ((board: CodeBoardView) => void) | undefined;
    const loadBoard = vi.fn(async () =>
      view([card("Ai slop callouts", "2026-09-06T01:00:00.000Z")]),
    );
    const { result, rerender } = renderHook(
      ({ revision }: { readonly revision: number }) => useContinueCards(loadBoard, revision),
      { initialProps: { revision: 0 } },
    );
    await waitFor(() => expect(result.current.kind).toBe("ready"));

    // A read that has not landed yet leaves the section nothing new to say, so
    // it keeps saying what it already said rather than emptying.
    loadBoard.mockImplementation(
      () => new Promise<CodeBoardView>((resolve) => (pending = resolve)),
    );
    rerender({ revision: 1 });

    await waitFor(() => expect(loadBoard).toHaveBeenCalledTimes(2));
    expect(result.current.kind === "ready" ? titles(result.current.cards) : []).toEqual([
      "Ai slop callouts",
    ]);

    pending?.(view([card("Open PRs merge order", "2026-09-07T01:00:00.000Z")]));
    await waitFor(() =>
      expect(result.current.kind === "ready" ? titles(result.current.cards) : []).toEqual([
        "Open PRs merge order",
      ]),
    );
  });

  it("keeps the threads on screen when a later read is refused", async () => {
    const loadBoard = vi.fn(async () =>
      view([card("Ai slop callouts", "2026-09-06T01:00:00.000Z")]),
    );
    const { result, rerender } = renderHook(
      ({ revision }: { readonly revision: number }) => useContinueCards(loadBoard, revision),
      { initialProps: { revision: 0 } },
    );
    await waitFor(() => expect(result.current.kind).toBe("ready"));

    loadBoard.mockRejectedValue(new Error("board refused"));
    rerender({ revision: 1 });

    await waitFor(() => expect(loadBoard).toHaveBeenCalledTimes(2));
    expect(result.current.kind === "ready" ? titles(result.current.cards) : []).toEqual([
      "Ai slop callouts",
    ]);
  });

  it("has nothing to continue without a board to read", () => {
    const { result } = renderHook(() => useContinueCards(undefined, 0));
    expect(result.current).toEqual({ kind: "idle" });
  });
});
