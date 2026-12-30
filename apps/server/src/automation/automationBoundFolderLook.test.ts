import { decodeCodeCheckoutId, decodeProjectId } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import { createBoundFolderLook } from "./automationBoundFolderLook";

const boundTo = (id: string) => ({
  kind: THREAD_ROUTE.checkout,
  projectId: decodeProjectId("11111111-1111-4111-8111-111111111111"),
  checkoutId: decodeCodeCheckoutId(id),
});
const first = boundTo("22222222-2222-4222-8222-222222222222");
const second = boundTo("33333333-3333-4333-8333-333333333333");

describe("the host's own look at an automation's folder", () => {
  it("counts a folder as not looked at until its own look, also when the folder is gone", async () => {
    const folder = createBoundFolderLook({ look: async () => undefined, isWaiting: () => true });
    expect(folder.notLookedAt(first)).toBe(true);

    await folder.recheck(first);

    expect(folder.notLookedAt(first)).toBe(false);
    expect(folder.notLookedAt(second)).toBe(true);
  });

  it("counts a look that failed, and still says that it failed", async () => {
    const look = vi.fn().mockRejectedValue(new Error("The disk is not there."));
    const folder = createBoundFolderLook({ look, isWaiting: () => true });

    await expect(folder.recheck(first)).rejects.toThrow("The disk is not there.");

    expect(folder.notLookedAt(first)).toBe(false);
  });

  it("holds nothing back for a folder the host already knows", () => {
    const folder = createBoundFolderLook({ look: async () => undefined, isWaiting: () => false });
    expect(folder.notLookedAt(first)).toBe(false);
  });
});
