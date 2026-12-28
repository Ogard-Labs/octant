import { describe, expect, it } from "vitest";
import { checkoutThreadBranches } from "./harness";

const threadId = "20000000-0000-4000-8000-000000000001";
const otherThreadId = "20000000-0000-4000-8000-000000000002";
const projectId = "30000000-0000-4000-8000-000000000001";

const checkoutThread = (id: string, branchIntent: string) =>
  ({ id, projectId, lifecycle: "active", deliveryTarget: { branchIntent } }) as never;

function persistence(project: unknown, threads = [checkoutThread(threadId, "feature/mine")]) {
  return {
    readThreadWithCheckout: (id: unknown) =>
      threads.find((thread: { id: string }) => thread.id === String(id)),
    readThreadsWithCheckout: () => threads,
    readProject: () => project as never,
  } as Parameters<typeof checkoutThreadBranches>[0];
}

describe("what a thread's shell may push and merge", () => {
  it("lets a checkout thread merge from its shell unless the person turned its Project's Agents may merge switch off", () => {
    expect(checkoutThreadBranches(persistence({ type: "code" }), threadId)).toMatchObject({
      ownBranch: "feature/mine",
      agentsMayMerge: true,
    });
    expect(
      checkoutThreadBranches(persistence({ type: "code", agentMerge: "enabled" }), threadId)
        .agentsMayMerge,
    ).toBe(true);
    expect(
      checkoutThreadBranches(persistence({ type: "code", agentMerge: "disabled" }), threadId)
        .agentsMayMerge,
    ).toBe(false);
  });

  it("refuses a checkout thread's shell merge when its Project cannot be read", () => {
    expect(checkoutThreadBranches(persistence(undefined), threadId).agentsMayMerge).toBe(false);
  });

  it("refuses a shell merge when the thread itself cannot be read", () => {
    const unreadable = {
      ...persistence({ type: "code" }),
      readThreadWithCheckout: () => {
        throw new Error("the thread's row could not be decoded");
      },
    } as Parameters<typeof checkoutThreadBranches>[0];
    expect(checkoutThreadBranches(unreadable, threadId)).toEqual({
      otherThreadBranches: [],
      agentsMayMerge: false,
    });
    expect(checkoutThreadBranches(persistence({ type: "code" }), "not-a-thread-id")).toEqual({
      otherThreadBranches: [],
      agentsMayMerge: false,
    });
  });

  it("holds no merge switch against a thread that is not a checkout thread, and names no branches for it", () => {
    expect(checkoutThreadBranches(persistence({ type: "code" }, []), threadId)).toEqual({
      otherThreadBranches: [],
      agentsMayMerge: true,
    });
  });

  it("names a checkout thread as one, so its shell merge is credited to Agents may merge and a folder thread's to Full access", () => {
    expect(checkoutThreadBranches(persistence({ type: "code" }), threadId).checkoutThread).toBe(
      true,
    );
    expect(checkoutThreadBranches(persistence({ type: "code" }, []), threadId)).not.toHaveProperty(
      "checkoutThread",
    );
  });

  it("names the branches the Project's other active threads work on", () => {
    const threads = [
      checkoutThread(threadId, "feature/mine"),
      checkoutThread(otherThreadId, "feature/theirs"),
    ];
    expect(
      checkoutThreadBranches(persistence({ type: "code" }, threads), threadId).otherThreadBranches,
    ).toEqual(["feature/theirs"]);
  });
});
