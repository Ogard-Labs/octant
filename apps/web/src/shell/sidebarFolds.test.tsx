import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSidebarFolds, useSidebarFolds } from "./sidebarFolds";

const KEPT = "octant.sidebar.folds.v1";
const EARLIER = "octant.sidebar.folded-status-groups.v1";

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("sidebar folds", () => {
  it("starts with the put-away groups folded and every other group open", () => {
    const { result } = renderHook(() => useSidebarFolds("code", "status"));
    expect(result.current.folded("snoozed")).toBe(true);
    expect(result.current.folded("completed")).toBe(true);
    expect(result.current.folded("archived-projects")).toBe(true);
    for (const id of ["pinned", "needs-input", "working", "idle", "unfiled", "project-1"]) {
      expect(result.current.folded(id), id).toBe(false);
    }
  });

  it("keeps what was folded and unfolded on this device, for each list and arrangement apart", () => {
    const first = renderHook(() => useSidebarFolds("code", "status"));
    act(() => first.result.current.setFolded(["idle"], true));
    act(() => first.result.current.setFolded(["snoozed"], false));
    first.unmount();
    // The window's own storage does not outlive a restart.
    window.sessionStorage.clear();

    const again = renderHook(() => useSidebarFolds("code", "status"));
    expect(again.result.current.folded("idle")).toBe(true);
    expect(again.result.current.folded("snoozed")).toBe(false);
    for (const [mode, arrangement] of [
      ["code", "projects"],
      ["chat", "status"],
      ["all", "status"],
    ] as const) {
      const other = renderHook(() => useSidebarFolds(mode, arrangement));
      expect(other.result.current.folded("idle")).toBe(false);
      expect(other.result.current.folded("snoozed")).toBe(true);
    }
  });

  it("follows the list to another mode or arrangement and back", () => {
    const { result, rerender } = renderHook(
      ({ arrangement }: { readonly arrangement: "status" | "projects" }) =>
        useSidebarFolds("all", arrangement),
      { initialProps: { arrangement: "projects" } },
    );
    act(() => result.current.setFolded(["project-1"], true));
    rerender({ arrangement: "status" });
    expect(result.current.folded("project-1")).toBe(false);
    rerender({ arrangement: "projects" });
    expect(result.current.folded("project-1")).toBe(true);
  });

  it.each(["not json", "{}", "null", "12", '"idle"'])(
    "stands every group as it starts when the stored folds read %s",
    (stored) => {
      window.localStorage.setItem(`${KEPT}.code.status`, stored);
      const { result } = renderHook(() => useSidebarFolds("code", "status"));
      expect(result.current.folded("idle")).toBe(false);
      expect(result.current.folded("completed")).toBe(true);
    },
  );

  it("keeps the readable entries of a damaged list and drops the rest", () => {
    window.localStorage.setItem(
      `${KEPT}.code.status`,
      JSON.stringify(["idle", 4, null, { id: "working" }, "x".repeat(400)]),
    );
    expect([...readSidebarFolds("code", "status")]).toEqual(["idle"]);
  });

  it("keeps a bounded number of folds, the newest", () => {
    const { result } = renderHook(() => useSidebarFolds("code", "projects"));
    const ids = Array.from({ length: 340 }, (_, index) => `project-${String(index)}`);
    act(() => result.current.setFolded(ids, true));
    const kept = readSidebarFolds("code", "projects");
    expect(kept.size).toBe(300);
    expect(kept.has("project-339")).toBe(true);
    expect(kept.has("project-0")).toBe(false);
  });

  it("carries over the folds an open window kept for itself, once", () => {
    window.sessionStorage.setItem(`${EARLIER}.code`, JSON.stringify(["pinned", "idle"]));
    const first = renderHook(() => useSidebarFolds("code", "status"));
    expect(first.result.current.folded("pinned")).toBe(true);
    expect(first.result.current.folded("idle")).toBe(true);
    act(() => first.result.current.setFolded(["pinned"], false));
    first.unmount();

    const again = renderHook(() => useSidebarFolds("code", "status"));
    expect(again.result.current.folded("pinned")).toBe(false);
    expect(again.result.current.folded("idle")).toBe(true);
  });

  it("opens every group while a filter is on and keeps nothing folded under it", () => {
    const { result, rerender } = renderHook(
      ({ filter }: { readonly filter: string | undefined }) =>
        useSidebarFolds("code", "status", filter),
      { initialProps: { filter: undefined as string | undefined } },
    );
    act(() => result.current.setFolded(["idle"], true));
    rerender({ filter: "waiting on you" });
    expect(result.current.folded("idle")).toBe(false);
    act(() => result.current.setFolded(["working"], true));
    expect(result.current.folded("working")).toBe(true);

    rerender({ filter: undefined });
    expect(result.current.folded("idle")).toBe(true);
    expect(result.current.folded("working")).toBe(false);
  });

  it("does not undo a fold another window of this device made since", () => {
    const first = renderHook(() => useSidebarFolds("code", "status"));
    const second = renderHook(() => useSidebarFolds("code", "status"));
    act(() => first.result.current.setFolded(["idle"], true));
    act(() => second.result.current.setFolded(["pinned"], true));
    expect([...readSidebarFolds("code", "status")]).toEqual(["idle", "pinned"]);
  });

  it("still folds in this window when the device keeps nothing", () => {
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    try {
      const { result } = renderHook(() => useSidebarFolds("code", "status"));
      act(() => result.current.setFolded(["idle"], true));
      expect(result.current.folded("idle")).toBe(true);
    } finally {
      refuse.mockRestore();
    }
  });
});
