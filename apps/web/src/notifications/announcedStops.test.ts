import { afterEach, describe, expect, it } from "vitest";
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

const folderThreadFailure = (turnId: string): ThreadStopSignal => ({
  threadId: "work-a",
  title: "Release notes",
  source: "work",
  reason: "turn-failed",
  stopId: turnId,
});

/** One window load: a fresh evaluation that has raised nothing yet. */
function load(
  stops: ReadonlyArray<ThreadStopSignal>,
  storage: Pick<Storage, "getItem" | "setItem">,
  watchedThreadId?: string,
) {
  const windowFocused = watchedThreadId !== undefined;
  const outcome = evaluateThreadAttention({
    signals: [],
    stops,
    windowFocused,
    ...(watchedThreadId === undefined ? {} : { watchedThreadKey: `work:${watchedThreadId}` }),
  });
  return announceStopsOncePerClient(outcome.announce, {
    watched: stops.filter((stop) => windowFocused && stop.threadId === watchedThreadId),
    storage,
  });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("announcing a stopped turn once per client", () => {
  it("announces a standing Work failure on the first load only, and a newer failed turn once more", () => {
    const storage = memoryStorage();
    expect(load([folderThreadFailure("turn-1")], storage)).toEqual([folderThreadFailure("turn-1")]);
    expect(load([folderThreadFailure("turn-1")], storage)).toEqual([]);
    expect(load([folderThreadFailure("turn-2")], storage)).toEqual([folderThreadFailure("turn-2")]);
    expect(load([folderThreadFailure("turn-2")], storage)).toEqual([]);
  });

  it("announces a stop the host names no turn for, and every signal, as before", () => {
    const storage = memoryStorage();
    const { stopId: _stopId, ...older } = folderThreadFailure("turn-1");
    expect(load([older], storage)).toEqual([older]);
    expect(load([older], storage)).toEqual([older]);
  });

  it("does not announce on a later load a stop the person watched happen", () => {
    const storage = memoryStorage();
    expect(load([folderThreadFailure("turn-1")], storage, "work-a")).toEqual([]);
    expect(load([folderThreadFailure("turn-1")], storage)).toEqual([]);
    expect(load([folderThreadFailure("turn-2")], storage)).toEqual([folderThreadFailure("turn-2")]);
  });

  it("remembers stops by mode while honoring older per-thread records", () => {
    const storage = memoryStorage();
    storage.setItem(
      "octant.notifications.announced-stops.v1",
      JSON.stringify([["work-a", "turn-failed:old"]]),
    );
    expect(load([folderThreadFailure("old")], storage)).toEqual([]);
    const work = folderThreadFailure("turn-1");
    const chat = { ...work, source: "chat" as const };
    expect(load([work], storage)).toEqual([work]);
    expect(load([chat], storage)).toEqual([chat]);
    expect(load([work, chat], storage)).toEqual([]);
  });

  it("starts remembering again over a stored record it cannot read", () => {
    const storage = memoryStorage();
    storage.setItem("octant.notifications.announced-stops.v1", "not json");
    expect(load([folderThreadFailure("turn-1")], storage)).toEqual([folderThreadFailure("turn-1")]);
    expect(load([folderThreadFailure("turn-1")], storage)).toEqual([]);
  });

  it("announces as before when this browser blocks reading its storage at all", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("The operation is insecure.");
      },
    });
    const outcome = evaluateThreadAttention({
      signals: [],
      stops: [folderThreadFailure("turn-1")],
      windowFocused: false,
    });
    expect(announceStopsOncePerClient(outcome.announce)).toEqual([folderThreadFailure("turn-1")]);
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
    expect(load([folderThreadFailure("turn-1")], refusing)).toEqual([
      folderThreadFailure("turn-1"),
    ]);
    expect(load([folderThreadFailure("turn-1")], refusing)).toEqual([
      folderThreadFailure("turn-1"),
    ]);
  });
});
