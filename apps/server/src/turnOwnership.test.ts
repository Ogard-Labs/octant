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
});
