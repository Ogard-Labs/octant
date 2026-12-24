import type { ArtifactSyncedDetail } from "@octant/contracts/artifact-library";
import { decodeCanvasId } from "@octant/contracts/canvas";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useSyncedArtifacts } from "./useSyncedArtifacts";

const canvasId = decodeCanvasId("10000000-0000-4000-8000-00000000000d");

function detail(state: "running" | "finished"): ArtifactSyncedDetail {
  return {
    kind: "artifact-synced-detail",
    canvasId,
    title: "Interview log",
    projectName: "Field notes",
    mode: "work",
    status: "current",
    versions: [],
    threads: [],
    openHere: false,
    publication: {
      destination: "Library",
      instanceId: null,
      previewToken: "a".repeat(64),
      available: true,
      versions: [],
      truncated: false,
      deletionPending: false,
      deletionAvailable: false,
      deletionConflict: false,
      backfill: {
        id: "30000000-0000-4000-8000-00000000000d",
        state,
        done: state === "finished" ? 1 : 0,
        total: 1,
      },
    },
  };
}

it("pauses publication progress while hidden and reads the final state immediately on return", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  try {
    const execute = vi.fn(async () => detail("running"));
    const { result, unmount } = renderHook(() =>
      useSyncedArtifacts({
        execute,
        serverUrl: "http://127.0.0.1:4319",
        windowCapability: "capability",
        onChanged: vi.fn(),
        onOpened: vi.fn(),
      }),
    );
    await act(() => result.current.select(canvasId));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(execute).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(execute).toHaveBeenCalledTimes(2);
    execute.mockResolvedValueOnce(detail("finished"));
    visibility.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current.detail?.publication?.backfill?.state).toBe("finished");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(execute).toHaveBeenCalledTimes(3);
    unmount();
  } finally {
    visibility.mockRestore();
    vi.useRealTimers();
  }
});
