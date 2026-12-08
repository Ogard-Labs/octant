import { describe, expect, it } from "vitest";
import { announceStopsOncePerClient } from "./announcedStops";
import { evaluateThreadAttention, type ThreadStopSignal } from "./threadAttention";

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

const workFailure = (turnId: string): ThreadStopSignal => ({
  threadId: "work-a",
  title: "Release notes",
  source: "work",
  reason: "turn-failed",
  turnId,
});

/** One window load: a fresh evaluation that has raised nothing yet. */
function load(
  stops: ReadonlyArray<ThreadStopSignal>,
  storage: Pick<Storage, "getItem" | "setItem">,
) {
  const outcome = evaluateThreadAttention({ signals: [], stops, windowFocused: false });
  return announceStopsOncePerClient(outcome.announce, storage);
}

describe("announcing a stopped turn once per client", () => {
  it("announces a standing Work failure on the first load only, and a newer failed turn once more", () => {
    const storage = memoryStorage();
    expect(load([workFailure("turn-1")], storage)).toEqual([workFailure("turn-1")]);
    expect(load([workFailure("turn-1")], storage)).toEqual([]);
    expect(load([workFailure("turn-2")], storage)).toEqual([workFailure("turn-2")]);
    expect(load([workFailure("turn-2")], storage)).toEqual([]);
  });

  it("announces a stop the host names no turn for, and every signal, as before", () => {
    const storage = memoryStorage();
    const { turnId: _turnId, ...older } = workFailure("turn-1");
    expect(load([older], storage)).toEqual([older]);
    expect(load([older], storage)).toEqual([older]);
  });

  it("announces as before when this browser will not store what it announced", () => {
    const refusing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(load([workFailure("turn-1")], refusing)).toEqual([workFailure("turn-1")]);
    expect(load([workFailure("turn-1")], refusing)).toEqual([workFailure("turn-1")]);
  });
});
