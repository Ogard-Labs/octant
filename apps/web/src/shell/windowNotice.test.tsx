import { render, renderHook, screen } from "@testing-library/react";
import { lazy, Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  couldNot,
  couldNotLoadNotice,
  LazyPartBoundary,
  useNoticeLeavesWithPage,
  type WindowNotice,
  WindowNoticeContext,
} from "./windowNotice";

describe("a part of the window that loads on first use", () => {
  it("keeps page reload out of worktree preview error notices", () => {
    vi.stubGlobal("octantHost", { worktreeFrontendReady: vi.fn() });
    try {
      const notice = couldNotLoadNotice("the menu");
      expect(notice.detail).toContain("View → Reload Worktree Frontend or Restore Bundled UI");
      expect(notice.action).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says it could not load in the notice stack, and leaves the rest drawn", async () => {
    const say = vi.fn();
    const Missing = lazy(() => Promise.reject(new Error("chunk failed")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <WindowNoticeContext.Provider value={say}>
        <p>Sidebar</p>
        <LazyPartBoundary what="this thread's menu">
          <Suspense fallback={null}>
            <Missing />
          </Suspense>
        </LazyPartBoundary>
      </WindowNoticeContext.Provider>,
    );
    await vi.waitFor(() =>
      expect(say).toHaveBeenCalledWith(couldNotLoadNotice("this thread's menu")),
    );
    expect(screen.getByText("Sidebar")).toBeVisible();
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("says so again each time the person asks for a part that failed to load", async () => {
    const say = vi.fn();
    const Missing = lazy(() => Promise.reject(new Error("chunk failed")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const menu = (asked: number) => (
      <WindowNoticeContext.Provider value={say}>
        <LazyPartBoundary asked={asked} what="this Project's menu">
          <Suspense fallback={null}>
            <Missing />
          </Suspense>
        </LazyPartBoundary>
      </WindowNoticeContext.Provider>
    );
    const { rerender } = render(menu(1));
    await vi.waitFor(() => expect(say).toHaveBeenCalledTimes(1));
    rerender(menu(1));
    expect(say).toHaveBeenCalledTimes(1);
    rerender(menu(2));
    expect(say).toHaveBeenCalledTimes(2);
    expect(say).toHaveBeenLastCalledWith(couldNotLoadNotice("this Project's menu"));
  });
});

describe("a failure in the window's notice stack", () => {
  it("is titled by the act that did not happen and carries the remedy its text names", () => {
    const action = { label: "Open provider settings", onSelect: () => {} };
    expect(
      couldNot("open Storefront's conversation", "Check its provider access.", action),
    ).toEqual({
      title: "Couldn't open Storefront's conversation",
      detail: "Check its provider access.",
      tone: "danger",
      leavesWithPage: true,
      action,
    });
    expect(couldNotLoadNotice("the Undo notice").action).toMatchObject({ label: "Reload" });
  });

  function drawn(notice: WindowNotice, page: string | undefined) {
    const dismiss = vi.fn();
    const hook = renderHook(
      (props: { readonly page: string | undefined }) =>
        useNoticeLeavesWithPage(notice, props.page, dismiss),
      { initialProps: { page } },
    );
    return { dismiss, go: (next: string) => hook.rerender({ page: next }) };
  }

  it("goes when the person leaves the page it was said on", () => {
    const { dismiss, go } = drawn(couldNot("pin the thread", "Stale."), "projects");
    go("projects");
    expect(dismiss).not.toHaveBeenCalled();
    go("inbox");
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("keeps one said while the window had no page until a page has shown it", () => {
    const { dismiss, go } = drawn(couldNot("open the thread", "It is not listed."), undefined);
    go("home");
    expect(dismiss).not.toHaveBeenCalled();
    go("inbox");
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("keeps what is about the window or was only reported", () => {
    for (const notice of [
      couldNotLoadNotice("the Undo notice"),
      { title: "Approved", detail: "Storefront", tone: "success" } as const,
    ]) {
      const { dismiss, go } = drawn(notice, "projects");
      go("inbox");
      expect(dismiss).not.toHaveBeenCalled();
    }
  });
});
