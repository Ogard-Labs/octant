import { describe, expect, it } from "vitest";
import { codeThreadBranches } from "./harness";

const threadId = "20000000-0000-4000-8000-000000000001";
const otherThreadId = "20000000-0000-4000-8000-000000000002";
const projectId = "30000000-0000-4000-8000-000000000001";

const codeThread = (id: string, branchIntent: string) =>
  ({ id, projectId, lifecycle: "active", deliveryTarget: { branchIntent } }) as never;

function persistence(project: unknown, threads = [codeThread(threadId, "feature/mine")]) {
  return {
    readThreadWithCheckout: (id: unknown) =>
      threads.find((thread: { id: string }) => thread.id === String(id)),
    readThreadsWithCheckout: () => threads,
    readProject: () => project as never,
  } as Parameters<typeof codeThreadBranches>[0];
}

describe("what a thread's shell may push and merge", () => {
  it("lets a Code thread merge from its shell unless the person turned its Project's Agents may merge switch off", () => {
    expect(codeThreadBranches(persistence({ type: "code" }), threadId)).toMatchObject({
      ownBranch: "feature/mine",
      agentsMayMerge: true,
    });
    expect(
      codeThreadBranches(persistence({ type: "code", agentMerge: "enabled" }), threadId)
        .agentsMayMerge,
    ).toBe(true);
    expect(
      codeThreadBranches(persistence({ type: "code", agentMerge: "disabled" }), threadId)
        .agentsMayMerge,
    ).toBe(false);
  });

  it("refuses a Code thread's shell merge when its Project cannot be read", () => {
    expect(codeThreadBranches(persistence(undefined), threadId).agentsMayMerge).toBe(false);
  });

  it("refuses a shell merge when the thread itself cannot be read", () => {
    const unreadable = {
      ...persistence({ type: "code" }),
      readThreadWithCheckout: () => {
        throw new Error("the thread's row could not be decoded");
      },
    } as Parameters<typeof codeThreadBranches>[0];
    expect(codeThreadBranches(unreadable, threadId)).toEqual({
      otherThreadBranches: [],
      agentsMayMerge: false,
    });
    expect(codeThreadBranches(persistence({ type: "code" }), "not-a-thread-id")).toEqual({
      otherThreadBranches: [],
      agentsMayMerge: false,
    });
  });

  it("holds no merge switch against a thread that is not a Code thread, and names no branches for it", () => {
    expect(codeThreadBranches(persistence({ type: "code" }, []), threadId)).toEqual({
      otherThreadBranches: [],
      agentsMayMerge: true,
    });
  });

  it("names a Code thread as one, so its shell merge is credited to Agents may merge and a Work thread's to Full access", () => {
    expect(codeThreadBranches(persistence({ type: "code" }), threadId).codeThread).toBe(true);
    expect(codeThreadBranches(persistence({ type: "code" }, []), threadId)).not.toHaveProperty(
      "codeThread",
    );
  });

  it("names the branches the Project's other active threads work on", () => {
    const threads = [
      codeThread(threadId, "feature/mine"),
      codeThread(otherThreadId, "feature/theirs"),
    ];
    expect(
      codeThreadBranches(persistence({ type: "code" }, threads), threadId).otherThreadBranches,
    ).toEqual(["feature/theirs"]);
  });
});
