import { describe, expect, it, vi } from "vitest";
import { createRuntimeForgeChangeObserver } from "./runtimeForgeChanges";

const branches = () => ({ ownBranch: "feature/mine", otherThreadBranches: ["feature/theirs"] });

describe("pushes and pull-request changes a provider runtime starts", () => {
  it("records each one seen after it started, flagging a hard line only at Full access", () => {
    const record = vi.fn();
    const observer = createRuntimeForgeChangeObserver({ branches, record });
    observer.observe({
      threadId: "t",
      command: "git push origin feature/theirs",
      fullAccess: true,
    });
    observer.observe({ threadId: "t", command: "gh pr merge 3", fullAccess: false });
    observer.observe({ threadId: "t", command: "bun test", fullAccess: true });
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        via: "provider-runtime",
        outcome: "seen-after-start",
        hardLine: "other-thread-branch",
      }),
    );
    expect(record.mock.calls[1]?.[0]).not.toHaveProperty("hardLine");
  });

  it("attributes plain force-pushes to the checkout Project's forge even below Full access", async () => {
    const record = vi.fn();
    const projectForge = vi.fn(async () => "gitlab" as const);
    const observer = createRuntimeForgeChangeObserver({ branches, record, projectForge });
    await observer.observe({
      threadId: "t",
      command: "git push --force-with-lease origin feature/mine",
      fullAccess: false,
    });
    expect(projectForge).toHaveBeenCalledWith("t");
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: [expect.objectContaining({ kind: "push", forge: "gitlab" })],
      }),
    );
    await observer.observe({ threadId: "t", command: "gh pr merge 3", fullAccess: false });
    expect(projectForge).toHaveBeenCalledOnce();
    expect(record.mock.calls[1]?.[0].changes[0]).not.toHaveProperty("forge");
  });

  it("keeps the forge a rebase names, in a Project on the other one", async () => {
    const record = vi.fn();
    const projectForge = vi.fn(async () => "gitlab" as const);
    const observer = createRuntimeForgeChangeObserver({ branches, record, projectForge });
    await observer.observe({
      threadId: "t",
      command: "gh pr update-branch 12 --rebase",
      fullAccess: true,
    });
    expect(projectForge).not.toHaveBeenCalled();
    await observer.observe({
      threadId: "t",
      command: "git push --force && gh pr update-branch 12 --rebase",
      fullAccess: true,
    });
    const rebase = [
      expect.objectContaining({ kind: "push", force: "plain", forge: "github" }),
      expect.objectContaining({ kind: "pull-request" }),
    ];
    expect(record.mock.calls.map(([input]) => [input.hardLine, input.changes])).toEqual([
      ["force-push-not-asked", rebase],
      [
        "force-push-not-asked",
        [expect.objectContaining({ kind: "push", forge: "gitlab" }), ...rebase],
      ],
    ]);
  });

  it("flags a Full access merge only where the Project does not let agents merge", () => {
    const record = vi.fn();
    const observe = (agentsMayMerge: boolean) =>
      createRuntimeForgeChangeObserver({
        branches: () => ({ ...branches(), agentsMayMerge }),
        record,
      }).observe({ threadId: "t", command: "gh pr merge 3 --squash", fullAccess: true });
    observe(false);
    observe(true);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0]?.[0]).toMatchObject({ hardLine: "merge-not-asked" });
    expect(record.mock.calls[1]?.[0]).not.toHaveProperty("hardLine");
  });

  it("records a merge through a GitHub connector tool, flagged at Full access where agents may not merge", () => {
    const record = vi.fn();
    const observe = (agentsMayMerge: boolean, toolName: string) =>
      createRuntimeForgeChangeObserver({
        branches: () => ({ ...branches(), agentsMayMerge }),
        record,
      }).observe({ threadId: "t", toolName, fullAccess: true });
    observe(false, "mcp__github__merge_pull_request");
    observe(true, "MCP github/merge_pull_request");
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      via: "provider-runtime",
      outcome: "seen-after-start",
      hardLine: "merge-not-asked",
      changes: [{ kind: "merge", unreadable: false }],
      command: "mcp__github__merge_pull_request",
    });
    expect(record.mock.calls[1]?.[0]).not.toHaveProperty("hardLine");
  });

  it("leaves a GitHub connector tool that does not merge unrecorded", () => {
    const record = vi.fn();
    const observer = createRuntimeForgeChangeObserver({
      branches: () => ({ ...branches(), agentsMayMerge: false }),
      record,
    });
    observer.observe({
      threadId: "t",
      toolName: "mcp__github__create_pull_request",
      fullAccess: true,
    });
    observer.observe({
      threadId: "t",
      toolName: "mcp__github__pull_request_read",
      fullAccess: true,
    });
    expect(record).not.toHaveBeenCalled();
  });

  it("a shell merge is journaled with who allowed it", () => {
    const record = vi.fn();
    const observer = createRuntimeForgeChangeObserver({
      branches: () => ({ ...branches(), agentsMayMerge: true, checkoutThread: true }),
      record,
    });
    observer.observe({
      threadId: "t",
      command: "glab mr merge 12",
      toolCallId: "call-1",
      fullAccess: true,
    });
    observer.observe({
      threadId: "t",
      command: "glab mr merge 12",
      toolCallId: "call-2",
      fullAccess: false,
    });
    observer.observe({
      threadId: "t",
      command: "git push --force origin feature/mine",
      toolCallId: "call-3",
      fullAccess: true,
    });
    observer.observe({
      threadId: "t",
      command: "git push --force-with-lease origin feature/mine",
      toolCallId: "call-4",
      fullAccess: true,
    });
    observer.observe({
      threadId: "t",
      command: "git push --force-with-lease origin feature/mine",
      toolCallId: "call-5",
      fullAccess: false,
    });
    expect(record.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({ allowedBy: "agents-may-merge" }),
      expect.objectContaining({ allowedBy: "runtime-ask", toolCallId: "call-2" }),
      expect.objectContaining({ hardLine: "force-push-not-asked" }),
      expect.objectContaining({ hardLine: "force-push-not-asked" }),
      expect.objectContaining({ allowedBy: "runtime-ask", toolCallId: "call-5" }),
    ]);
    expect(record.mock.calls[0]?.[0]).not.toHaveProperty("toolCallId");
    expect(record.mock.calls[2]?.[0]).not.toHaveProperty("allowedBy");
    expect(record.mock.calls[3]?.[0]).not.toHaveProperty("allowedBy");
    expect(record.mock.calls[4]?.[0]).not.toHaveProperty("hardLine");
  });

  it("a folder thread's shell merge is journaled as allowed by Full access", () => {
    const record = vi.fn();
    createRuntimeForgeChangeObserver({
      // A folder thread has no Agents may merge switch, so its merge is not refused.
      branches: () => ({ otherThreadBranches: [], agentsMayMerge: true, checkoutThread: false }),
      record,
    }).observe({ threadId: "t", command: "gh pr merge 3", toolCallId: "call-1", fullAccess: true });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ allowedBy: "full-access", outcome: "seen-after-start" }),
    );
  });

  it("leaves the turn alone when the record cannot be kept", () => {
    const observer = createRuntimeForgeChangeObserver({
      branches,
      record: () => {
        throw new Error("journal closed");
      },
    });
    expect(() =>
      observer.observe({ threadId: "t", command: "git push", fullAccess: true }),
    ).not.toThrow();
  });
});
