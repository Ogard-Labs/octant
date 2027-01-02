import type { CodeBoardView, WorkBoardView } from "@octant/contracts";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BoardEntry } from "../threadBoard/readThreadBoard";
import { codeBoardCard, workBoardCard } from "../threadBoard/boardCards.test-fixtures";
import { useHomeBoard } from "./useHomeBoard";

function codeView(cards: CodeBoardView["cards"]): CodeBoardView {
  return { version: 1, query: { version: 1 }, cards } as unknown as CodeBoardView;
}

function workView(cards: WorkBoardView["cards"]): WorkBoardView {
  return { version: 1, query: { version: 1 }, cards } as unknown as WorkBoardView;
}

const older = codeBoardCard("01", "Older", {
  lastMeaningfulActivityAt: "2026-09-01T09:00:00.000Z",
});
const newer = codeBoardCard("02", "Newer", {
  lastMeaningfulActivityAt: "2026-09-08T09:00:00.000Z",
});
const brief = workBoardCard("03", "Brief", {
  lastMeaningfulActivityAt: "2026-09-04T09:00:00.000Z",
});

const titles = (entries: ReadonlyArray<BoardEntry>) => entries.map(({ card }) => card.title);

describe("the one board read behind Home", () => {
  it("is loading until the answer lands, never ready and empty, then lists the latest first", async () => {
    let answer: (view: CodeBoardView) => void = () => undefined;
    const loadCheckout = vi.fn(() => new Promise<CodeBoardView>((done) => (answer = done)));
    const frames: string[] = [];
    const { result } = renderHook(() => {
      const board = useHomeBoard({ loadCheckout, revision: "0" });
      frames.push(`${board.status}:${String(board.entries.length)}`);
      return board;
    });
    expect(result.current.status).toBe("loading");
    await act(async () => answer(codeView([older, newer])));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(titles(result.current.entries)).toEqual(["Newer", "Older"]);
    expect(frames).not.toContain("ready:0");
  });

  it("lists Work's threads with Code's, by when each last moved", async () => {
    const { result } = renderHook(() =>
      useHomeBoard({ loadCheckout: loadBoth, loadFolder: loadBrief, revision: "0" }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(titles(result.current.entries)).toEqual(["Newer", "Brief", "Older"]);
  });

  it("reads once across renders that change nothing, and again when a thread moved or on Refresh", async () => {
    const loadCheckout = vi.fn(async () => codeView([newer]));
    const { result, rerender } = renderHook(
      ({ revision }: { readonly revision: string }) => useHomeBoard({ loadCheckout, revision }),
      { initialProps: { revision: "0" } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const first = result.current;
    rerender({ revision: "0" });
    expect(result.current).toBe(first);
    expect(loadCheckout).toHaveBeenCalledTimes(1);
    rerender({ revision: "1" });
    await waitFor(() => expect(loadCheckout).toHaveBeenCalledTimes(2));
    act(() => result.current.reread());
    await waitFor(() => expect(loadCheckout).toHaveBeenCalledTimes(3));
  });

  it("keeps what it read while it reads again, and when the later read is refused", async () => {
    let refuse: (error: Error) => void = () => undefined;
    const loadCheckout = vi
      .fn<() => Promise<CodeBoardView>>()
      .mockResolvedValueOnce(codeView([newer]))
      .mockImplementation(() => new Promise((_, reject) => (refuse = reject)));
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const { result } = renderHook(() => useHomeBoard({ loadCheckout, revision: "0" }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    clock.mockReturnValue(9_000);
    act(() => result.current.reread());
    await waitFor(() => expect(loadCheckout).toHaveBeenCalledTimes(2));
    expect(titles(result.current.entries)).toEqual(["Newer"]);
    await act(async () => refuse(new Error("offline")));
    expect(result.current.status).toBe("failed");
    expect(titles(result.current.entries)).toEqual(["Newer"]);
    // They are as old as the answer they came with.
    expect(result.current.readAt).toBe(1_000);
    clock.mockRestore();
  });

  it("says it failed when half the board was refused, and shows the half it has", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const { result } = renderHook(() =>
      useHomeBoard({ loadCheckout: loadBoth, loadFolder: refuseWork, revision: "0" }),
    );
    await waitFor(() => expect(result.current.status).toBe("failed"));
    expect(titles(result.current.entries)).toEqual(["Newer", "Older"]);
    expect(result.current.readAt).toBe(1_000);

    // Another half leaves the first one drawn, and as old as it was.
    clock.mockReturnValue(9_000);
    act(() => result.current.reread());
    await act(async () => undefined);
    expect(result.current.readAt).toBe(1_000);
    clock.mockRestore();
  });
});

// Kept by identity, as the window hands them over.
const loadBoth = async () => codeView([older, newer]);
const loadBrief = async () => workView([brief]);
const refuseWork = async (): Promise<WorkBoardView> => {
  throw new Error("offline");
};
