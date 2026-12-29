import type { WindowId, WindowWorkspace } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { describe, expect, it } from "vitest";
import { usageReach } from "./usageReach";

function workspace(folder: string | null, checkout: string | null): WindowWorkspace {
  const base = defaultWindowWorkspace("10000000-0000-4000-8000-000000000001" as WindowId);
  const { contextByMode } = base;
  return {
    ...base,
    contextByMode: {
      ...contextByMode,
      [THREAD_ROUTE.folder]: { ...contextByMode[THREAD_ROUTE.folder], projectId: folder },
      [THREAD_ROUTE.checkout]: { ...contextByMode[THREAD_ROUTE.checkout], projectId: checkout },
    },
  } as WindowWorkspace;
}

describe("the usage a window may read", () => {
  it("is that of the Projects it is in, in any mode, and of nothing else", () => {
    const reads = usageReach(workspace("papers", "harbor"));
    expect([reads("papers"), reads("harbor"), reads("other"), reads(undefined)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("is what belongs to no Project while the window is in none", () => {
    for (const window of [undefined, workspace(null, null)]) {
      const reads = usageReach(window);
      expect([reads("papers"), reads(undefined), reads(null)]).toEqual([false, true, true]);
    }
  });
});
