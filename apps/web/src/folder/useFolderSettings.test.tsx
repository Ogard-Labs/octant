import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FolderThreadClientFailure } from "@octant/client-runtime/folder-thread-client";
import { useFolderSettings } from "./useFolderSettings";

const settings = {
  defaultAccess: "ask-first",
  version: 3,
  updatedAt: "2026-09-25T12:00:00.000Z",
} as const;

function client(overrides: { settings?: unknown; execute?: () => Promise<unknown> } = {}) {
  return {
    bootstrap: vi.fn(async () =>
      "settings" in overrides ? { settings: overrides.settings } : { settings },
    ),
    execute: vi.fn(
      overrides.execute ??
        (async () => ({ kind: "settings-updated", settings: { ...settings, version: 4 } })),
    ),
  } as never as Parameters<typeof useFolderSettings>[0] & {
    readonly bootstrap: ReturnType<typeof vi.fn>;
    readonly execute: ReturnType<typeof vi.fn>;
  };
}

describe("useFolderSettings", () => {
  it("says Work settings are unavailable when the host has none, instead of loading forever", async () => {
    const work = client({ settings: undefined });
    const { result } = renderHook(() => useFolderSettings(work));

    await waitFor(() => expect(result.current.status).toBe("unsupported"));
    expect(result.current.message).toBe(
      "Settings for folder threads are unavailable on this computer.",
    );
  });

  it("refreshes defaults without listing threads and ignores reads older than the latest save", async () => {
    const pending = Promise.withResolvers<typeof settings>();
    const work = {
      ...client(),
      settings: vi.fn().mockResolvedValueOnce(settings).mockReturnValueOnce(pending.promise),
    };
    const { result, rerender } = renderHook(({ revision }) => useFolderSettings(work, revision), {
      initialProps: { revision: 1 },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    rerender({ revision: 2 });
    expect(work.settings).toHaveBeenCalledTimes(2);
    expect(work.bootstrap).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.update({ defaultAccess: "auto-accept-edits" });
      pending.resolve(settings);
    });
    expect(result.current.settings?.version).toBe(4);
  });

  it("reads the settings again when another window's save is announced", async () => {
    const work = client();
    const { result, rerender } = renderHook(({ revision }) => useFolderSettings(work, revision), {
      initialProps: { revision: 1 },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));

    rerender({ revision: 2 });
    await waitFor(() => expect(work.bootstrap).toHaveBeenCalledTimes(2));
  });

  it("preserves the defaults on unrelated changes and accepts a newer save from another window", async () => {
    const save = Promise.withResolvers<unknown>();
    const refresh = Promise.withResolvers<unknown>();
    const work = {
      ...client({ execute: () => save.promise }),
      settings: vi
        .fn()
        .mockResolvedValueOnce(settings)
        .mockResolvedValueOnce({ ...settings })
        .mockReturnValueOnce(refresh.promise),
    };
    const { result, rerender } = renderHook(({ revision }) => useFolderSettings(work, revision), {
      initialProps: { revision: 1 },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => rerender({ revision: 2 }));
    expect(result.current.settings).toBe(settings);
    act(() => {
      void result.current.update({ defaultAccess: "auto-accept-edits" });
    });
    rerender({ revision: 3 });
    await act(async () => {
      save.resolve({ kind: "settings-updated", settings: { ...settings, version: 4 } });
    });
    await act(async () => {
      refresh.resolve({ ...settings, version: 5 });
    });
    expect(result.current.settings?.version).toBe(5);
  });

  it("sends one save at a time, so a quick second change cannot reuse a stale version", async () => {
    let finish: (value: unknown) => void = () => {};
    const work = client({
      execute: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const { result } = renderHook(() => useFolderSettings(work));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let second: Promise<boolean> | undefined;
    act(() => {
      void result.current.update({ defaultAccess: "auto-accept-edits" });
      second = result.current.update({ defaultAccess: "ask-first" });
    });
    await expect(second).resolves.toBe(false);
    expect(work.execute).toHaveBeenCalledOnce();
    await act(async () => {
      finish({ kind: "settings-updated", settings: { ...settings, version: 4 } });
    });
  });

  it("puts a change on what another window saved first, instead of dropping it", async () => {
    const theirs = { ...settings, defaultAccess: "plan", version: 4 };
    const work = client();
    work.bootstrap.mockResolvedValueOnce({ settings }).mockResolvedValue({ settings: theirs });
    work.execute.mockRejectedValueOnce(new FolderThreadClientFailure("Reload first.", 409));
    work.execute.mockResolvedValueOnce({
      kind: "settings-updated",
      settings: { ...theirs, defaultStrict: true, version: 5 },
    });
    const { result } = renderHook(() => useFolderSettings(work));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      expect(await result.current.update({ defaultStrict: true })).toBe(true);
    });
    expect(work.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedVersion: 4, defaultAccess: "plan", defaultStrict: true }),
    );
    expect(result.current.settings?.version).toBe(5);
    expect(result.current.message).toBeUndefined();
  });
});
