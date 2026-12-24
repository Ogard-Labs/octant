import { MachineChangeBusy, MachineChangeRefused } from "@octant/client-runtime";
import type { MachineChangeClient } from "@octant/client-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type AppStateStatus = "active" | "background" | "inactive";

const { appState, appStateListeners } = vi.hoisted(() => {
  const listeners = new Set<(next: AppStateStatus) => void>();
  const state: {
    currentState: AppStateStatus;
    addEventListener: (
      event: "change",
      listener: (next: AppStateStatus) => void,
    ) => { remove: () => void };
  } = {
    currentState: "active",
    addEventListener: (_event, listener) => {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    },
  };
  return { appState: state, appStateListeners: listeners };
});

function setAppState(next: AppStateStatus): void {
  appState.currentState = next;
  for (const listener of appStateListeners) listener(next);
}

vi.mock("react-native", () => ({ AppState: appState }));

import {
  createHostChangeCoalescer,
  followHostChanges,
  SILENT_STREAM_MS,
  type HostChange,
} from "./hostChangeFollower";

const code: HostChange = { modes: new Set(["code"]), projects: false };

function frames(...topics: ReadonlyArray<ReadonlyArray<string>>): MachineChangeClient {
  let delivered = false;
  return {
    subscribe: async function* (_cursor, signal, _epoch, onOpen) {
      if (delivered) {
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        return;
      }
      delivered = true;
      onOpen?.();
      let sequence = 0;
      for (const list of topics) {
        sequence += 1;
        yield { kind: "changed", sequence, topics: list } as never;
      }
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    },
  };
}

describe("following a computer's changes", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    appState.currentState = "active";
    appStateListeners.clear();
  });

  it("re-reads only the named modes once at once and once after five seconds while a burst keeps coming", () => {
    const flush = vi.fn();
    const coalescer = createHostChangeCoalescer(flush);
    for (let notice = 0; notice < 6; notice += 1) coalescer.push(code);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(flush).toHaveBeenLastCalledWith(code);

    vi.advanceTimersByTime(4_999);
    expect(flush).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(flush).toHaveBeenCalledTimes(2);

    // Nothing more came, so nothing more is read.
    vi.advanceTimersByTime(20_000);
    expect(flush).toHaveBeenCalledTimes(2);
    coalescer.stop();
  });

  it("merges what a window held, so an approvals notice reads the computer whole", () => {
    const flush = vi.fn();
    const coalescer = createHostChangeCoalescer(flush);
    coalescer.push(code);
    coalescer.push({ modes: new Set(["chat"]), projects: false });
    coalescer.push({ modes: "all", projects: false });
    coalescer.push({ modes: new Set(["work"]), projects: true });
    vi.advanceTimersByTime(5_000);
    expect(flush).toHaveBeenLastCalledWith({ modes: "all", projects: true });
    coalescer.stop();
  });

  it("maps a notice to the modes it names, and says an ask moved only for an approvals notice", async () => {
    const controller = new AbortController();
    const changes: HostChange[] = [];
    void followHostChanges({
      client: frames(["code-navigation"], ["todos"], ["tool-approvals"], ["projects"]),
      signal: controller.signal,
      onOpen: () => undefined,
      onDrop: () => undefined,
      onRefused: () => undefined,
      onChange: (change) => changes.push(change),
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    expect(changes).toEqual([
      { modes: new Set(["code"]), projects: false, asks: false },
      { modes: "all", projects: false, asks: true },
      { modes: new Set(), projects: true, asks: false },
    ]);
  });

  it("says every ask may have moved when the computer cannot tell what was missed", async () => {
    const controller = new AbortController();
    const changes: HostChange[] = [];
    void followHostChanges({
      client: {
        subscribe: async function* () {
          yield { kind: "snapshot-required", sequence: 40 } as never;
        },
      },
      signal: controller.signal,
      onOpen: () => undefined,
      onDrop: () => undefined,
      onRefused: () => undefined,
      onChange: (change) => changes.push(change),
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    expect(changes).toEqual([{ modes: "all", projects: true, asks: true }]);
  });

  it("reopens from the position it held and says the stream resumed", async () => {
    const calls: Array<{ cursor: number; epoch: string | undefined }> = [];
    const subscribe = vi.fn(async function* (
      cursor: number,
      signal: AbortSignal,
      epoch?: string,
      onOpen?: () => void,
    ) {
      calls.push({ cursor, epoch });
      onOpen?.();
      if (calls.length === 1) {
        yield { kind: "changed", sequence: 300, topics: ["code-navigation"], epoch: "e1" } as never;
        throw new Error("The stream dropped.");
      }
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    });
    const opened: boolean[] = [];
    const position = { cursor: 0 } as { cursor: number; epoch?: string | undefined };
    const controller = new AbortController();
    void followHostChanges({
      client: { subscribe },
      signal: controller.signal,
      position,
      onOpen: (resumed) => opened.push(resumed),
      onDrop: () => undefined,
      onRefused: () => undefined,
      onChange: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    controller.abort();
    expect(calls).toEqual([
      { cursor: 0, epoch: undefined },
      { cursor: 300, epoch: "e1" },
    ]);
    expect(opened).toEqual([false, true]);
  });

  it("opens a stream again at once when it has said nothing for ninety seconds", async () => {
    const cursors: number[] = [];
    let say: (() => void) | undefined;
    const subscribe = vi.fn(async function* (
      cursor: number,
      signal: AbortSignal,
      _epoch?: string,
      onOpen?: () => void,
    ) {
      cursors.push(cursor);
      onOpen?.();
      const ended = new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      while (!signal.aborted) {
        await Promise.race([ended, new Promise<void>((resolve) => (say = resolve))]);
        if (signal.aborted) return;
        yield { kind: "changed", sequence: 7, topics: ["todos"] } as never;
      }
    });
    const heard: string[] = [];
    const controller = new AbortController();
    void followHostChanges({
      client: { subscribe },
      signal: controller.signal,
      onOpen: (resumed) => heard.push(resumed ? "resumed" : "opened"),
      onDrop: () => heard.push("dropped"),
      onRefused: () => undefined,
      onChange: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(SILENT_STREAM_MS - 1_000);
    say?.();
    // Any frame, also one that changes nothing here, says the computer is there.
    await vi.advanceTimersByTimeAsync(SILENT_STREAM_MS - 1_000);
    expect(cursors).toEqual([0]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(cursors).toEqual([0, 7]);
    expect(heard).toEqual(["opened", "dropped", "resumed"]);
    controller.abort();
    await vi.advanceTimersByTimeAsync(SILENT_STREAM_MS * 2);
    expect(cursors).toEqual([0, 7]);
  });

  it("asks again when a computer has not answered at all for ninety seconds", async () => {
    const subscribe = vi.fn(async function* (
      _cursor: number,
      signal: AbortSignal,
    ): AsyncGenerator<never> {
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    });
    const controller = new AbortController();
    void followHostChanges({
      client: { subscribe },
      signal: controller.signal,
      onOpen: () => undefined,
      onDrop: () => undefined,
      onRefused: () => undefined,
      onChange: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(SILENT_STREAM_MS - 1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(subscribe).toHaveBeenCalledTimes(2);
    controller.abort();
  });

  it("stops following a computer that refuses the feed", async () => {
    const subscribe = vi.fn(async function* (): AsyncGenerator<never> {
      throw new MachineChangeRefused();
    });
    const onRefused = vi.fn();
    const onDrop = vi.fn();
    const controller = new AbortController();
    await followHostChanges({
      client: { subscribe },
      signal: controller.signal,
      onOpen: () => undefined,
      onDrop,
      onRefused,
      onChange: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalled();
  });

  it("waits the thirty seconds a busy computer asks for", async () => {
    let calls = 0;
    const subscribe = vi.fn(async function* (): AsyncGenerator<never> {
      calls += 1;
      if (calls === 1) throw new MachineChangeBusy(30_000);
      await new Promise<void>(() => undefined);
    });
    const controller = new AbortController();
    void followHostChanges({
      client: { subscribe },
      signal: controller.signal,
      onOpen: () => undefined,
      onDrop: () => undefined,
      onRefused: () => undefined,
      onChange: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(subscribe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(subscribe).toHaveBeenCalledTimes(2);
    controller.abort();
  });

  it("follows nothing while the app is in the background, and again when it returns", async () => {
    appState.currentState = "background";
    const subscribe = vi.fn(frames(["code-navigation"]).subscribe);
    const onDrop = vi.fn();
    const controller = new AbortController();
    void followHostChanges({
      client: { subscribe },
      signal: controller.signal,
      onOpen: () => undefined,
      onDrop,
      onRefused: () => undefined,
      onChange: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(subscribe).not.toHaveBeenCalled();

    setAppState("active");
    await vi.advanceTimersByTimeAsync(0);
    expect(subscribe).toHaveBeenCalledTimes(1);

    // Leaving the foreground ends the open stream.
    setAppState("background");
    await vi.advanceTimersByTimeAsync(0);
    expect(onDrop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(subscribe).toHaveBeenCalledTimes(1);
    controller.abort();
  });
});
