import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchShortThread } from "./shortThread";

/** A thread's scroll frame, 700px tall from y 40, holding text down to `end`. */
function thread(options: { readonly panes?: number; readonly ground?: "welcome" | "shell" } = {}) {
  document.body.innerHTML = `
    <div class="shell-frame">
      <div class="app-backdrop" data-placement="${options.ground ?? "welcome"}"></div>
      <main class="workspace">${'<section class="workspace-pane"></section>'.repeat(options.panes ?? 1)}</main>
    </div>`;
  const scroll = document.createElement("div");
  const list = document.createElement("div");
  scroll.append(list);
  document.querySelector(".workspace-pane")?.append(scroll);
  let end = 300;
  let height = 700;
  scroll.getBoundingClientRect = () => new DOMRect(0, 40, 800, height);
  list.getBoundingClientRect = () => new DOMRect(0, 60, 800, end - 60);
  Object.defineProperty(scroll, "clientHeight", { get: () => height });
  Object.defineProperty(scroll, "scrollHeight", { get: () => Math.max(height, end - 40) });
  const edge = (name: string) =>
    document
      .querySelector<HTMLElement>(".app-backdrop")
      ?.style.getPropertyValue(`--oct-thread-${name}`);
  return {
    scroll,
    list,
    grow(to: number) {
      end = to;
    },
    /** What stands under the transcript takes this much of the pane from it. */
    shorten(by: number) {
      height = 700 - by;
    },
    get marked() {
      return document.querySelector("main.workspace")?.hasAttribute("data-octant-short-thread");
    },
    get start() {
      return edge("end");
    },
    get foot() {
      return edge("foot");
    },
  };
}

describe("the ground under a short thread", () => {
  let resized: (() => void) | undefined;
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("keeps the empty room under the text, and closes it as the thread fills its pane", () => {
    const view = thread();
    const stop = watchShortThread(view.scroll, [view.list, null]);
    expect(view.marked).toBe(true);
    // Read in 24px steps, never above the text's end.
    expect(view.start).toBe("312px");

    view.grow(500);
    resized?.();
    expect(view.start).toBe("504px");

    // Under 160px of room is no room, and neither is a thread that scrolls.
    view.grow(600);
    resized?.();
    expect(view.marked).toBe(false);
    view.grow(2_000);
    resized?.();
    expect(view.marked).toBe(false);

    view.grow(300);
    resized?.();
    expect(view.marked).toBe(true);
    stop();
    expect(view.marked).toBe(false);
  });

  it("ends the ground above what stands under the transcript, whichever that is", () => {
    const view = thread();
    // The frame's foot padding is the room it keeps clear: more of it where the
    // transcript runs on behind the composer.
    view.scroll.style.paddingBottom = "32px";
    const stop = watchShortThread(view.scroll, [view.list, null]);
    expect(view.foot).toBe("708px");
    view.scroll.style.paddingBottom = "120px";
    resized?.();
    expect(view.foot).toBe("620px");

    // A note field, then a card, stand between the transcript and the composer.
    view.scroll.style.paddingBottom = "32px";
    view.shorten(48);
    resized?.();
    expect(view.foot).toBe("660px");
    view.shorten(200);
    resized?.();
    expect(view.foot).toBe("508px");
    // A card that leaves under 160px between the text and itself leaves no room.
    view.shorten(260);
    resized?.();
    expect(view.marked).toBe(false);
    stop();
  });

  it("leaves a split, and a ground shown behind everything, as they are", () => {
    const split = thread({ panes: 2 });
    watchShortThread(split.scroll, [split.list]);
    expect(split.marked).toBe(false);

    const everywhere = thread({ ground: "shell" });
    watchShortThread(everywhere.scroll, [everywhere.list]);
    expect(everywhere.marked).toBe(false);
  });

  it("tells the light over a card that asks how much of the room there is empty", () => {
    const view = thread();
    const stack = document.createElement("div");
    stack.className = "ask-stack";
    stack.innerHTML = '<div class="scenery"></div>';
    view.scroll.after(stack);
    const light = () =>
      stack.querySelector<HTMLElement>(".scenery")!.style.getPropertyValue("--oct-light-room");
    const stop = watchShortThread(view.scroll, [view.list, null]);
    expect(light()).toBe("156px");

    // The last line keeps 24px of it, and the rest is read in 12px steps.
    view.grow(650);
    resized?.();
    expect(light()).toBe("60px");
    view.grow(710);
    resized?.();
    expect(light()).toBe("0px");
    view.grow(2_000);
    resized?.();
    expect(light()).toBe("0px");
    stop();
  });

  it("follows a ground chosen while the thread is open", async () => {
    const view = thread();
    document.querySelector(".app-backdrop")?.remove();
    const stop = watchShortThread(view.scroll, [view.list]);
    expect(view.marked).toBe(false);

    const chosen = document.createElement("div");
    chosen.className = "app-backdrop";
    chosen.dataset.placement = "welcome";
    document.querySelector(".shell-frame")?.prepend(chosen);
    await vi.waitFor(() => expect(view.marked).toBe(true));
    expect(view.start).toBe("312px");

    chosen.remove();
    await vi.waitFor(() => expect(view.marked).toBe(false));
    stop();
  });

  it("marks nothing for a transcript outside the stage's panes", () => {
    const view = thread();
    document.querySelector("main.workspace")?.append(view.scroll);
    watchShortThread(view.scroll, [view.list]);
    expect(view.marked).toBe(false);
  });
});
