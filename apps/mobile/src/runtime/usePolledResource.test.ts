// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askFollow, HostNoticeBoard } from "./hostNotices";
import { usePolledResource, type PolledResource } from "./usePolledResource";

const { appState, listeners } = vi.hoisted(() => {
  const listeners = new Set<(next: string) => void>();
  return {
    listeners,
    appState: {
      currentState: "active",
      addEventListener: (_event: string, listener: (next: string) => void) => {
        listeners.add(listener);
        return { remove: () => void listeners.delete(listener) };
      },
    },
  };
});

vi.mock("react-native", () => ({ AppState: appState }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const studio = "studio";
const ask = { asks: true, modes: "all" } as const;
let root: Root;

/** Mounts one resource read every two seconds, followed through `board`. */
async function watch(load: () => Promise<string>, board: HostNoticeBoard) {
  const follow = askFollow(board, studio);
  const shown: Array<string | undefined> = [];
  let resource: PolledResource<string> | undefined;
  const Card = () => {
    resource = usePolledResource(load, { intervalMs: 2_000, follow });
    shown.push(resource.value);
    return null;
  };
  await act(async () => root.render(createElement(Card)));
  return { shown, resource: () => resource };
}

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const front = (next: string) =>
  act(async () => {
    appState.currentState = next;
    for (const listener of listeners) listener(next);
  });

beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  appState.currentState = "active";
  listeners.clear();
});

describe("a resource that follows a computer's stream", () => {
  it("reads as it is shown and then only every thirty seconds while the stream is quiet", async () => {
    const board = new HostNoticeBoard();
    board.opened(studio, true);
    const load = vi.fn(async () => "none");
    await watch(load, board);
    await pass(28_000);
    expect(load).toHaveBeenCalledTimes(1);
    await pass(2_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("reads at once on a notice, and once a tick while notices keep coming", async () => {
    const board = new HostNoticeBoard();
    board.opened(studio, true);
    const load = vi.fn(async () => "none");
    await watch(load, board);
    await pass(5_000);
    await act(async () => board.told(studio, ask));
    expect(load).toHaveBeenCalledTimes(2);

    for (let notice = 0; notice < 100; notice += 1) {
      await act(async () => board.told(studio, ask));
      await pass(100);
    }
    expect(load).toHaveBeenCalledTimes(7);
    await pass(2_000);
    const reads = load.mock.calls.length;
    await pass(20_000);
    expect(load).toHaveBeenCalledTimes(reads);
  });

  it("owes one more read for notices that land while a read is running", async () => {
    const board = new HostNoticeBoard();
    board.opened(studio, true);
    const answers: Array<(value: string) => void> = [];
    const load = vi.fn(() => new Promise<string>((resolve) => answers.push(resolve)));
    const { resource } = await watch(load, board);
    await pass(3_000);
    await act(async () => {
      board.told(studio, ask);
      board.told(studio, ask);
    });
    await pass(4_000);
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => answers[0]?.("before the ask"));
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => answers[1]?.("the ask"));
    expect(resource()?.value).toBe("the ask");
    await pass(10_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("goes back to its own timer when the stream drops, without blanking what is shown", async () => {
    const board = new HostNoticeBoard();
    board.opened(studio, true);
    const load = vi.fn(async () => "the ask");
    const { shown } = await watch(load, board);
    await pass(11_000);
    expect(load).toHaveBeenCalledTimes(1);

    board.dropped(studio);
    await pass(6_000);
    expect(load).toHaveBeenCalledTimes(4);

    // One read says what a stream that could not resume may have missed.
    await pass(1_900);
    await act(async () => board.opened(studio, false));
    await pass(2_000);
    const reads = load.mock.calls.length;
    await pass(20_000);
    expect(load).toHaveBeenCalledTimes(reads);
    const first = shown.indexOf("the ask");
    expect(shown.slice(first)).not.toContain(undefined);
  });

  it("keeps its own pace after a failed read until one answers", async () => {
    const board = new HostNoticeBoard();
    board.opened(studio, true);
    let offline = true;
    const load = vi.fn(async () => {
      if (offline) throw new Error("offline");
      return "the ask";
    });
    const { resource } = await watch(load, board);
    await pass(4_000);
    expect(load).toHaveBeenCalledTimes(3);
    expect(resource()?.error).toBeInstanceOf(Error);

    offline = false;
    await pass(2_000);
    expect(resource()?.value).toBe("the ask");
    await pass(20_000);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("reads once when the app returns to the front, and nothing while it is away", async () => {
    const board = new HostNoticeBoard();
    board.opened(studio, true);
    const load = vi.fn(async () => "none");
    await watch(load, board);
    await front("background");
    board.dropped(studio);
    await pass(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    await front("active");
    board.opened(studio, true);
    await pass(10_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("reads on its own timer where no stream is held", async () => {
    const load = vi.fn(async () => "none");
    await watch(load, new HostNoticeBoard());
    await pass(10_000);
    expect(load).toHaveBeenCalledTimes(6);
  });
});
