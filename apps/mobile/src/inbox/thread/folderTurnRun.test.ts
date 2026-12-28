import type { FolderTurnState, FolderTurnStreamFrame } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  adoptsWorkRead,
  appendSentFolderTurn,
  endedFolderTurn,
  growFolderTurnRun,
  joinNewestFolderTurns,
  prependFolderTurns,
  reachesHeldTurns,
} from "./folderTurnRun";

function turn(id: string, extra: Record<string, unknown> = {}): FolderTurnState {
  return {
    turnId: id,
    requestId: `req-${id}`,
    transcript: [],
    status: "completed",
    updatedAt: "2026-12-14T08:00:00.000Z",
    response: `reply ${id}`,
    ...extra,
  } as unknown as FolderTurnState;
}

describe("the folder turns the phone shows", () => {
  it("keeps the turn objects a re-read shows unchanged and sets nothing when all are", () => {
    const held = { turns: [turn("a"), turn("b")], hasEarlier: true };
    const joined = joinNewestFolderTurns(held, { turns: [turn("a"), turn("b")], hasEarlier: true });
    expect(joined).toBe(held);
  });

  it("replaces only the turn that changed", () => {
    const held = { turns: [turn("a"), turn("b", { status: "running" })], hasEarlier: false };
    const joined = joinNewestFolderTurns(held, {
      turns: [turn("a"), turn("b", { status: "completed" })],
      hasEarlier: false,
    });
    expect(joined.turns[0]).toBe(held.turns[0]);
    expect(joined.turns[1]).not.toBe(held.turns[1]);
  });

  it("shows a running turn's tool step finishing though its count and update time hold", () => {
    const running = { toolSteps: [{ id: "step-1", status: "running" }] };
    const held = { turns: [turn("a", running)], hasEarlier: false };
    const joined = joinNewestFolderTurns(held, {
      turns: [turn("a", { toolSteps: [{ id: "step-1", status: "completed" }] })],
      hasEarlier: false,
    });
    expect(joined).not.toBe(held);
    expect(joined.turns[0]).toMatchObject({ toolSteps: [{ status: "completed" }] });
  });

  it("keeps earlier pages already loaded when the newest window starts inside them", () => {
    const held = { turns: [turn("a"), turn("b"), turn("c")], hasEarlier: false };
    const joined = joinNewestFolderTurns(held, {
      turns: [turn("b"), turn("c"), turn("d")],
      hasEarlier: true,
    });
    expect(joined.turns.map((entry) => String(entry.turnId))).toEqual(["a", "b", "c", "d"]);
    expect(joined.hasEarlier).toBe(false);
  });

  it("lets a window that cannot be shown to touch the held turns replace them", () => {
    const held = { turns: [turn("a"), turn("b")], hasEarlier: false };
    const joined = joinNewestFolderTurns(held, { turns: [turn("x"), turn("y")], hasEarlier: true });
    expect(joined.turns.map((entry) => String(entry.turnId))).toEqual(["x", "y"]);
    expect(joined.hasEarlier).toBe(true);
  });

  it("puts an earlier page above the held turns", () => {
    const joined = prependFolderTurns(
      { turns: [turn("c"), turn("d")], hasEarlier: true },
      { turns: [turn("a"), turn("b")], hasEarlier: false },
    );
    expect(joined.turns.map((entry) => String(entry.turnId))).toEqual(["a", "b", "c", "d"]);
    expect(joined.hasEarlier).toBe(false);
  });
});

const frame = (sequence: number, kind: string, extra: Record<string, unknown> = {}) =>
  ({ sequence, kind, threadId: "work-1", ...extra }) as unknown as FolderTurnStreamFrame;
const words = (sequence: number, text: string, id = "b") =>
  frame(sequence, "response-delta", { requestId: `req-${id}`, text });

describe("live frames on the folder turns the phone shows", () => {
  const held = {
    turns: [turn("a"), turn("b", { status: "running", response: "Hel" })],
    hasEarlier: true,
  };

  it("grows the running turn alone, by the frames after the ones it holds", () => {
    const grown = growFolderTurnRun(held, 4, [words(3, "Hel"), words(5, "lo"), words(6, " you")]);
    expect(grown).toMatchObject({ place: 6, settled: false, lost: false });
    expect(grown.run.turns[0]).toBe(held.turns[0]);
    expect(grown.run.turns[1]).toMatchObject({ response: "Hello you", status: "running" });
    expect(grown.run.hasEarlier).toBe(true);
  });

  it("moves on past frames that change no turn without setting anything", () => {
    const grown = growFolderTurnRun(held, 4, [frame(5, "provider-retry", { requestId: "req-b" })]);
    expect(grown).toEqual({ run: held, place: 5, settled: false, lost: false });
    expect(grown.run).toBe(held);
  });

  it("puts the settled turn in place whole", () => {
    const settled = turn("b", { response: "Hello you." });
    const grown = growFolderTurnRun(held, 4, [
      words(5, "lo"),
      frame(6, "turn-settled", { turn: settled }),
    ]);
    expect(grown).toMatchObject({ place: 6, settled: true, lost: false });
    expect(grown.run.turns[1]).toBe(settled);
  });

  it("keeps what came before a frame the turns cannot follow, and stops there", () => {
    const sentBack = growFolderTurnRun(held, 4, [
      words(5, "lo"),
      // The computer names its own place, which may lie before the one held.
      frame(1, "snapshot-required"),
      words(6, "!"),
    ]);
    expect(sentBack).toMatchObject({ place: 5, lost: true });
    expect(sentBack.run.turns[1]).toMatchObject({ response: "Hello" });

    const startedElsewhere = growFolderTurnRun(held, 4, [words(5, "Hi", "c")]);
    expect(startedElsewhere).toEqual({ run: held, place: 4, settled: false, lost: true });

    // The turns were put back to an older read, so the words between are missing.
    const gap = growFolderTurnRun(held, 4, [words(5, "lo"), words(8, "?")]);
    expect(gap).toMatchObject({ place: 5, lost: true });
    expect(gap.run.turns[1]).toMatchObject({ response: "Hello" });
  });

  it("adds a sent message's turn once", () => {
    const sent = turn("c", { status: "accepted" });
    const appended = appendSentFolderTurn(held, sent);
    expect(appended.turns.map((entry) => String(entry.turnId))).toEqual(["a", "b", "c"]);
    expect(appendSentFolderTurn(appended, sent).turns).toBe(appended.turns);
    expect(appendSentFolderTurn(undefined, sent)).toEqual({ turns: [sent], hasEarlier: false });
  });
});

describe("a read of the last few folder turns", () => {
  const read = (hasEarlier: boolean, ...ids: ReadonlyArray<string>) => ({
    turns: ids.map((id) => turn(id)),
    hasEarlier,
  });

  it("joins the turns held when it starts at one of them, or is the whole thread", () => {
    const held = { turns: [turn("a"), turn("b"), turn("c")], hasEarlier: true };
    expect(reachesHeldTurns(held, read(true, "b", "c", "d"))).toBe(true);
    expect(reachesHeldTurns(held, read(true, "d", "e", "f"))).toBe(false);
    expect(reachesHeldTurns(held, read(false, "d"))).toBe(true);
  });

  it("does not reach a turn under way before it, which would show as running for good", () => {
    const held = {
      turns: [turn("a", { status: "running" }), turn("b", { status: "waiting" }), turn("c")],
      hasEarlier: true,
    };
    expect(reachesHeldTurns(held, read(true, "b", "c", "d"))).toBe(false);
    expect(reachesHeldTurns(held, read(true, "a", "b", "c"))).toBe(true);
  });

  it("tells that a turn under way has ended, and not that one waits or fell out of the read", () => {
    const running = { turns: [turn("a"), turn("b", { status: "running" })], hasEarlier: false };
    const becomes = (...turns: ReadonlyArray<FolderTurnState>) =>
      endedFolderTurn(running, { turns, hasEarlier: false });
    expect(becomes(turn("a"), turn("b"))).toBe(true);
    expect(becomes(turn("a"), turn("b", { status: "failed" }))).toBe(true);
    expect(becomes(turn("a"), turn("b", { status: "running" }))).toBe(false);
    expect(becomes(turn("a"), turn("b", { status: "waiting" }))).toBe(false);
    expect(becomes(turn("a"))).toBe(false);
    expect(endedFolderTurn(undefined, running)).toBe(false);
  });
});

describe("a read of the folder turns beside their live frames", () => {
  it.each([
    ["one that started before the words on the screen and lacks them", false, 7, 5, false],
    ["one that started before them and holds them", false, 7, 7, true],
    ["one that started before the stream broke", false, "unknown", 9, false],
    ["one that started after them", true, 7, 7, true],
    ["one of a computer that started again and counts anew", true, 7, 2, true],
    ["one after the stream broke", true, "unknown", 2, true],
    ["one of a computer without the feed", true, "none", undefined, true],
  ] as const)("%s", (_which, startedAfterFrames, held, read, adopted) => {
    expect(adoptsWorkRead({ startedAfterFrames, held, read })).toBe(adopted);
  });
});
