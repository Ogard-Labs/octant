import type { WorkTurnState } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { joinNewestWorkTurns, prependWorkTurns } from "./workTurnRun";

function turn(id: string, extra: Record<string, unknown> = {}): WorkTurnState {
  return {
    turnId: id,
    status: "completed",
    updatedAt: "2026-12-14T08:00:00.000Z",
    response: `reply ${id}`,
    ...extra,
  } as unknown as WorkTurnState;
}

describe("the Work turns the phone shows", () => {
  it("keeps the turn objects a re-read shows unchanged and sets nothing when all are", () => {
    const held = { turns: [turn("a"), turn("b")], hasEarlier: true };
    const joined = joinNewestWorkTurns(held, { turns: [turn("a"), turn("b")], hasEarlier: true });
    expect(joined).toBe(held);
  });

  it("replaces only the turn that changed", () => {
    const held = { turns: [turn("a"), turn("b", { status: "running" })], hasEarlier: false };
    const joined = joinNewestWorkTurns(held, {
      turns: [turn("a"), turn("b", { status: "completed" })],
      hasEarlier: false,
    });
    expect(joined.turns[0]).toBe(held.turns[0]);
    expect(joined.turns[1]).not.toBe(held.turns[1]);
  });

  it("shows a running turn's tool step finishing though its count and update time hold", () => {
    const running = { toolSteps: [{ id: "step-1", status: "running" }] };
    const held = { turns: [turn("a", running)], hasEarlier: false };
    const joined = joinNewestWorkTurns(held, {
      turns: [turn("a", { toolSteps: [{ id: "step-1", status: "completed" }] })],
      hasEarlier: false,
    });
    expect(joined).not.toBe(held);
    expect(joined.turns[0]).toMatchObject({ toolSteps: [{ status: "completed" }] });
  });

  it("keeps earlier pages already loaded when the newest window starts inside them", () => {
    const held = { turns: [turn("a"), turn("b"), turn("c")], hasEarlier: false };
    const joined = joinNewestWorkTurns(held, {
      turns: [turn("b"), turn("c"), turn("d")],
      hasEarlier: true,
    });
    expect(joined.turns.map((entry) => String(entry.turnId))).toEqual(["a", "b", "c", "d"]);
    expect(joined.hasEarlier).toBe(false);
  });

  it("lets a window that cannot be shown to touch the held turns replace them", () => {
    const held = { turns: [turn("a"), turn("b")], hasEarlier: false };
    const joined = joinNewestWorkTurns(held, { turns: [turn("x"), turn("y")], hasEarlier: true });
    expect(joined.turns.map((entry) => String(entry.turnId))).toEqual(["x", "y"]);
    expect(joined.hasEarlier).toBe(true);
  });

  it("puts an earlier page above the held turns", () => {
    const joined = prependWorkTurns(
      { turns: [turn("c"), turn("d")], hasEarlier: true },
      { turns: [turn("a"), turn("b")], hasEarlier: false },
    );
    expect(joined.turns.map((entry) => String(entry.turnId))).toEqual(["a", "b", "c", "d"]);
    expect(joined.hasEarlier).toBe(false);
  });
});
