import { describe, expect, it } from "vitest";
import { TurnOwnership } from "./turnOwnership";

describe("turn ownership", () => {
  it("never replaces a live thread or execution, even during a concurrent retry", () => {
    const turns = new TurnOwnership<string, string>();
    const a = new AbortController();
    const b = new AbortController();
    const releaseRetry = turns.admissions.hold("a");
    turns.accept("a", "first", a);
    expect(() => turns.accept("a", "second", b)).toThrow();
    expect(() => turns.accept("b", "first", b)).toThrow();
    turns.accept("b", "second", b);
    releaseRetry();
    expect(turns.current("a", "second")).toBeUndefined();
    expect(turns.current("b", "first")).toBeUndefined();
    turns.current("a", "first")?.abort();
    expect(a.signal.aborted).toBe(true);
    expect(b.signal.aborted).toBe(false);
    expect(turns.executions.size).toBe(2);
  });

  it("ignores a late release even when a replacement owns the same identities", () => {
    const turns = new TurnOwnership<string, string>();
    const first = new AbortController();
    const next = new AbortController();
    turns.accept("a", "first", first);
    expect(turns.detachAll()).toEqual([first]);
    expect(turns.executions.size).toBe(0);
    turns.accept("a", "first", next);
    turns.release("a", "first", first);
    expect(turns.current("a", "first")).toBe(next);
    turns.release("a", "first", next);
    expect(turns.active.size).toBe(0);
    expect(turns.executions.size).toBe(0);
  });

  it("keeps a replacement turn active across late releases for its predecessor and holds preparation barriers", async () => {
    const turns = new TurnOwnership<string, string>();
    const gate = Promise.withResolvers<void>();
    const preparing = turns.admissions.track("a", async () => {
      await gate.promise;
    });
    expect(turns.turnUnderWay("a")).toBe(true);
    expect(turns.active.has("a")).toBe(false);

    const turnA = new AbortController();
    turns.accept("a", "turn-a", turnA);
    gate.resolve();
    await preparing;
    expect(turns.turnUnderWay("a")).toBe(true);

    turns.release("a", "turn-a", turnA);
    const turnB = new AbortController();
    turns.accept("a", "turn-b", turnB);

    // Late release and late targeted lookup for A leave B owning the thread.
    turns.release("a", "turn-a", turnA);
    expect(turns.current("a", "turn-a")).toBeUndefined();
    expect(turns.current("a", "turn-b")).toBe(turnB);
    expect(turnB.signal.aborted).toBe(false);

    turns.release("a", "turn-b", turnB);
    expect(turns.turnUnderWay("a")).toBe(false);
  });
});
