import type { CodeCheckoutId, CodeThreadId } from "@octant/contracts";
import type { CodeFileListingClient } from "@octant/client-runtime";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAppleProjects } from "./useAppleProjects";

const threadId = "c5b0e039-ee21-40cb-a8b7-7c8d6da68354" as CodeThreadId;
const checkoutId = "c86ab8b6-7cd4-4ecf-8ea8-bbcd78bfabce" as CodeCheckoutId;

function listingClient() {
  const list = vi.fn(
    async (): Promise<unknown> => ({
      status: "listed" as const,
      listing: {
        kind: "code-file-listing" as const,
        threadId,
        checkoutId,
        entries: [
          { kind: "directory" as const, path: "SimulatorFixture" },
          { kind: "directory" as const, path: "SimulatorFixture.xcodeproj" },
          { kind: "directory" as const, path: "SimulatorFixture.xcodeproj/project.xcworkspace" },
          { kind: "directory" as const, path: "SimulatorFixtureTests" },
        ],
        truncated: false,
      },
    }),
  );
  const client = {
    list,
    watch: vi.fn(),
    search: vi.fn(),
  } as unknown as CodeFileListingClient;
  return { client, list };
}

describe("useAppleProjects", () => {
  it("only reads and watches visible checkouts, retaining the same project's entry while hidden", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const setVisibility = (value: DocumentVisibilityState) => {
      act(() => {
        visibility.mockReturnValue(value);
        document.dispatchEvent(new Event("visibilitychange"));
      });
    };
    try {
      const { client, list } = listingClient();
      const watch = vi.mocked(client.watch);
      const { result, rerender, unmount } = renderHook(
        (current: CodeCheckoutId) => useAppleProjects({ client, threadId, checkoutId: current }),
        { initialProps: checkoutId },
      );
      expect(list).not.toHaveBeenCalled();
      expect(watch).not.toHaveBeenCalled();
      setVisibility("visible");
      await waitFor(() => expect(result.current).toHaveLength(1));
      expect(list).toHaveBeenCalledWith(
        { threadId, checkoutId, rootOnly: true },
        expect.anything(),
      );
      expect(watch).toHaveBeenCalledOnce();
      expect(watch.mock.calls[0]?.[0]).toMatchObject({ threadId, checkoutId, rootOnly: true });
      setVisibility("hidden");
      expect(watch.mock.calls[0]?.[1].aborted).toBe(true);
      expect(result.current).toHaveLength(1);
      const other = "ba7962df-f652-4c9a-974f-c7610319d706" as CodeCheckoutId;
      rerender(other);
      expect(result.current).toEqual([]);
      expect(list).toHaveBeenCalledOnce();
      expect(watch).toHaveBeenCalledOnce();
      setVisibility("visible");
      await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
      expect(list).toHaveBeenLastCalledWith(
        { threadId, checkoutId: other, rootOnly: true },
        expect.anything(),
      );
      expect(watch).toHaveBeenCalledTimes(2);
      unmount();
    } finally {
      visibility.mockRestore();
    }
  });

  it("pauses discovery while a page covers the thread and refreshes on return", async () => {
    const { client, list } = listingClient();
    const watch = vi.mocked(client.watch);
    const { result, rerender, unmount } = renderHook(
      (covered: boolean) => useAppleProjects({ client, threadId, checkoutId, covered }),
      { initialProps: true },
    );
    expect(list).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
    rerender(false);
    await waitFor(() => expect(result.current).toHaveLength(1));
    rerender(true);
    expect(watch.mock.calls[0]?.[1].aborted).toBe(true);
    expect(result.current).toHaveLength(1);
    expect(list).toHaveBeenCalledOnce();
    rerender(false);
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(watch).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("lists while the view still reports the checkout waiting, and names the Xcode project at the root", async () => {
    // Observed 2026-09-19: after a relaunch the thread view kept reporting
    // the checkout waiting although the listing endpoint resolved it fine —
    // gating on that answer hid the Simulator tool and the workbench palette
    // entry for the life of the view.
    const { client, list } = listingClient();
    const { result } = renderHook(
      (props: { readonly availability: "waiting" | "available" }) =>
        useAppleProjects({
          client,
          threadId,
          checkoutId,
          checkoutAvailability: props.availability,
        }),
      { initialProps: { availability: "waiting" } },
    );

    await waitFor(() =>
      expect(result.current).toEqual([
        { projectPath: "SimulatorFixture.xcodeproj", name: "SimulatorFixture.xcodeproj" },
      ]),
    );
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("lists again when the host says the checkout's files changed, so a new project file needs no reload", async () => {
    const { client, list } = listingClient();
    let notify: (() => void) | undefined;
    (client.watch as ReturnType<typeof vi.fn>).mockImplementation(async function* () {
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
      yield { kind: "code-file-change", threadId, checkoutId, paths: ["Demo.xcodeproj"] };
    });
    renderHook(() => useAppleProjects({ client, threadId, checkoutId }));

    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(notify).toBeDefined());
    notify?.();

    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it("ignores ordinary source edits but refreshes incomplete change notices", async () => {
    const { client, list } = listingClient();
    const seen = Promise.withResolvers<void>();
    const next = Promise.withResolvers<void>();
    (client.watch as ReturnType<typeof vi.fn>).mockImplementation(async function* () {
      const change = { kind: "code-file-change", threadId, checkoutId, paths: ["src/page.ts"] };
      yield { ...change, truncated: false };
      seen.resolve();
      await next.promise;
      yield { ...change, truncated: true };
    });
    const { unmount } = renderHook(() => useAppleProjects({ client, threadId, checkoutId }));
    await act(() => seen.promise);
    expect(list).toHaveBeenCalledOnce();
    next.resolve();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    unmount();
  });

  it("retries a listing refused while the checkout was waiting once the view reports it available", async () => {
    // The failure the original availability gate was added for: a one-shot
    // read taken while the host resolves the checkout keeps its refusal for
    // the life of the view. The retry is what replaces the gate.
    const { client, list } = listingClient();
    list.mockResolvedValueOnce({
      status: "failed",
      failure: { category: "unavailable", message: "Code checkout is unavailable." },
    });
    const { result, rerender } = renderHook(
      (props: { readonly availability: "waiting" | "available" }) =>
        useAppleProjects({
          client,
          threadId,
          checkoutId,
          checkoutAvailability: props.availability,
        }),
      { initialProps: { availability: "waiting" } },
    );

    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    expect(result.current).toEqual([]);

    rerender({ availability: "available" });

    await waitFor(() =>
      expect(result.current).toEqual([
        { projectPath: "SimulatorFixture.xcodeproj", name: "SimulatorFixture.xcodeproj" },
      ]),
    );
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("retries a listing that fails after availability changes while the request is in flight", async () => {
    let resolveFirst: ((value: unknown) => void) | undefined;
    const { client, list } = listingClient();
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      (props: { readonly availability: "waiting" | "available" }) =>
        useAppleProjects({
          client,
          threadId,
          checkoutId,
          checkoutAvailability: props.availability,
        }),
      { initialProps: { availability: "waiting" } },
    );

    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    rerender({ availability: "available" });
    expect(list).toHaveBeenCalledTimes(1);

    resolveFirst?.({
      status: "failed",
      failure: { category: "unavailable", message: "Code checkout is unavailable." },
    });

    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(result.current).toEqual([
        { projectPath: "SimulatorFixture.xcodeproj", name: "SimulatorFixture.xcodeproj" },
      ]),
    );
  });
});
