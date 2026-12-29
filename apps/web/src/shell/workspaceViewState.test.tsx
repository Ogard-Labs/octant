import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceViewStore } from "./workspaceViewState";
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});
describe("kept workspace presentation", () => {
  it("upgrades saved folder transcript positions in place and prefers the current position", () => {
    const key = "octant.workspace.views.v1:host:window";
    const view = { kind: "transcript", offset: 24, following: false, firstKey: "a", width: 400 };
    localStorage.setItem(
      key,
      JSON.stringify([
        { key: "project:transcript:work:a", value: view },
        { key: "project:transcript:thread.folder:b", value: { ...view, offset: 48 } },
        { key: "project:transcript:work:b", value: view },
      ]),
    );
    const store = createWorkspaceViewStore("host:window");
    expect(store.read("project:transcript:thread.folder:a")).toEqual(view);
    expect(store.read("project:transcript:thread.folder:b")).toEqual({ ...view, offset: 48 });
    store.flush();
    expect(localStorage.getItem(key)).not.toContain("transcript:work:");
  });

  it("restores only bounded references for the same endpoint, window and exact content version", () => {
    vi.useFakeTimers();
    const first = createWorkspaceViewStore("host-a:window-a");
    first.write("project-root:editor:file-a:digest-a", {
      kind: "editor",
      lineNumber: 25,
      column: 3,
      scrollTop: 400,
      scrollLeft: 0,
    });
    first.write("project-root:review:digest-b", {
      kind: "review",
      path: "src/second.ts",
      scrollTop: 80,
    });
    first.flush();
    const restored = createWorkspaceViewStore("host-a:window-a");
    expect(restored.read("project-root:editor:file-a:digest-a")).toMatchObject({
      kind: "editor",
      lineNumber: 25,
      scrollTop: 400,
    });
    expect(restored.read("project-root:editor:file-a:digest-new")).toBeUndefined();
    expect(
      createWorkspaceViewStore("host-a:window-b").read("project-root:review:digest-b"),
    ).toBeUndefined();
    expect(
      createWorkspaceViewStore("host-b:window-a").read("project-root:review:digest-b"),
    ).toBeUndefined();
  });
  it("bounds retained views and refuses impossible scroll positions", () => {
    vi.useFakeTimers();
    const store = createWorkspaceViewStore("bounded");
    for (let n = 0; n < 70; n++) store.write(`view-${n}`, { kind: "review", scrollTop: n });
    store.write("invalid", { kind: "review", scrollTop: Number.POSITIVE_INFINITY });
    store.flush();
    const restored = createWorkspaceViewStore("bounded");
    expect(restored.read("view-0")).toBeUndefined();
    expect(restored.read("view-69")).toMatchObject({ scrollTop: 69 });
    expect(restored.read("invalid")).toBeUndefined();
  });

  it("saves a scrolling view once it has been still for a moment", () => {
    vi.useFakeTimers();
    const store = createWorkspaceViewStore("idle");
    for (let n = 1; n <= 5; n++) {
      store.write("view", { kind: "review", scrollTop: n });
      vi.advanceTimersByTime(200);
    }
    expect(createWorkspaceViewStore("idle").read("view")).toBeUndefined();
    vi.advanceTimersByTime(300);
    expect(createWorkspaceViewStore("idle").read("view")).toMatchObject({ scrollTop: 5 });
    vi.useRealTimers();
  });
});
