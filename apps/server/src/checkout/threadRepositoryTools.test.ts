import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import {
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  decodeCodeCheckoutId,
  decodeThreadWithCheckout,
  decodeThreadRepositoryResult,
  decodeToolActionAuthority,
  type ThreadWithCheckout,
  type ThreadRepositoryResult,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { holdSecretValue } from "../process/secretRedaction";
import { createThreadRepositoryTools, type RepositoryAgentAction } from "./threadRepositoryTools";

const now = "2026-10-27T12:00:00.000Z";
const thread = decodeThreadWithCheckout({
  id: randomUUID(),
  projectId: randomUUID(),
  bindingRevisionId: randomUUID(),
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: randomUUID(),
  title: "Repository tools",
  lifecycle: "active",
  providerInstanceId: randomUUID(),
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/tools",
    remoteName: "origin",
    proposedBaseRepository: "octant/octant",
    proposedBaseBranch: "main",
    outcomeKind: "local-implementation",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: now,
});
const authority = decodeToolActionAuthority({
  hostId: randomUUID(),
  mode: "code",
  projectId: thread.projectId,
  rootId: thread.bindingRevisionId,
  worktreeId: thread.checkoutId,
  providerInstanceId: thread.providerInstanceId,
  extension: { kind: "core" },
});
const checkoutId = decodeCodeCheckoutId(randomUUID());
const other = decodeCodeCheckoutId(randomUUID());
const grant = { checkoutId, name: "sample", agentAccess: "edit", worktree: false } as const;
const second = { ...grant, checkoutId: other, worktree: true };
const read = { operation: "read", checkoutId, path: "src/a.ts" };
const diff = { operation: "diff", checkoutId, scope: "unstaged" };
const edit = { ...read, operation: "edit", oldText: "before", newText: "$& after" };
const identity = { device: "123", inode: "456" };
const digest = "a".repeat(64);
const name = "octant_thread_repositories";
type Options = Parameters<typeof createThreadRepositoryTools>[0];

function fixture(
  overrides: Partial<ThreadWithCheckout> = {},
  grants: ReturnType<Options["list"]> = [grant],
) {
  const state = {
    thread: { ...thread, ...overrides },
    current: true,
    grants,
    source: "\uFEFFbefore\r\nunchanged",
    tainted: false,
  };
  const execute = vi.fn(
    async (
      action: RepositoryAgentAction,
      _signal: AbortSignal,
    ): Promise<ThreadRepositoryResult> => {
      const base = { threadId: thread.id, checkoutId: action.checkoutId, selectionVersion: 1 };
      const byteLength = Buffer.byteLength(state.source);
      const metadata = { identity, byteLength, digest, modifiedNanoseconds: "1" };
      switch (action.kind) {
        case THREAD_COMMAND.checkout.openRepositoryFile:
          return decodeThreadRepositoryResult({
            ...base,
            kind: "thread-repository-file",
            relativePath: action.relativePath,
            text: state.source,
            metadata,
          });
        case THREAD_COMMAND.checkout.saveRepositoryFile:
          return decodeThreadRepositoryResult({
            ...base,
            kind: "thread-repository-file-saved",
            relativePath: action.relativePath,
            result: { status: "completed", metadata },
          });
        case THREAD_COMMAND.checkout.readRepositoryDiff:
          return decodeThreadRepositoryResult({
            ...base,
            kind: "thread-repository-diff",
            scope: action.scope,
            paths: [read.path],
            diff: { text: state.source, byteLength, truncated: false },
          });
      }
    },
  );
  const record = vi.fn<Options["recordExternalContentIngestion"]>(() => {
    state.tainted = true;
    return { kind: "ignored", reason: "not-tainting" } as const;
  });
  const ask = vi.fn<Options["askPerson"]>(async () => "approved" as const);
  const tools = createThreadRepositoryTools({
    thread: state.thread,
    readThread: () => state.thread,
    authority: () => authority,
    externalContentIngested: () => state.tainted,
    recordExternalContentIngestion: record,
    uuid: randomUUID,
    askPerson: ask,
    current: () => state.current,
    list: () => state.grants,
    execute,
  });
  const call = (args: unknown, signal = new AbortController().signal) => {
    if (!tools) throw new Error("No tool offered.");
    return tools.execute({ name, inputJson: JSON.stringify(args), signal });
  };
  return { state, tools, call, execute, ask, record };
}

describe("thread repository agent tools", () => {
  it("identifies plain folder grants and keeps Git operations out of them", async () => {
    const f = fixture({}, [{ ...grant, plainFolder: true }]);
    expect(await f.call({ operation: "list" })).toMatchObject({
      result: { repositories: [{ ...grant, plainFolder: true }] },
      isError: false,
    });
    expect(await f.call(diff)).toMatchObject({ isError: true });
    expect(f.execute).not.toHaveBeenCalled();
    expect(await f.call(read)).toMatchObject({ isError: false });
    expect(f.execute).toHaveBeenCalledOnce();
  });

  it("blocks worktree diffs and cancels pending approvals when the turn closes", async () => {
    const f = fixture({}, [second]);
    expect(await f.call({ ...diff, checkoutId: other })).toMatchObject({ isError: true });
    expect(f.execute).not.toHaveBeenCalled();
    expect(await f.call({ ...read, checkoutId: other })).toMatchObject({ isError: false });
    let closed = false;
    f.ask.mockImplementationOnce(async (_message, signal) => {
      await f.tools?.close?.();
      closed = signal?.aborted === true;
      return "approved";
    });
    expect(await f.call({ ...edit, checkoutId: other })).toMatchObject({ isError: true });
    expect(f.ask).toHaveBeenCalledOnce();
    expect(closed).toBe(true);
    expect(await f.call({ operation: "list" })).toMatchObject({ isError: true });
    expect(f.execute).toHaveBeenCalledOnce();
  });

  it("offers only the granted repositories and projects a bounded public listing", async () => {
    expect(fixture({}, []).tools).toBeUndefined();
    expect(fixture({ toolConstraints: ["edit"] }).tools).toBeUndefined();
    const first = { ...grant, name: "/private/root/sample", canonicalRoot: "/private/root" };
    const f = fixture({}, [first, second]);
    expect(f.tools?.definitions.map((tool) => tool.name)).toEqual([name]);
    expect(await f.call({ operation: "list" })).toEqual({
      result: { repositories: [grant, second] },
      isError: false,
      outsideContent: { labels: [] },
    });
    expect(await f.call({ ...read, checkoutId: thread.checkoutId })).toMatchObject({
      isError: true,
    });
    expect(f.execute).not.toHaveBeenCalled();
  });

  it.each([
    { operation: "list", root: "/home" },
    { operation: "run", command: "pwd" },
    { ...read, path: "../a" },
    { ...read, path: "/absolute" },
    { ...read, path: "C:/absolute" },
    { ...read, path: ".git/config" },
    { ...diff, scope: "all" },
    { ...edit, expectedIdentity: identity },
    { ...edit, expectedDigest: digest },
    { ...edit, newText: "\ud800" },
    { ...edit, newText: "\0" },
    { ...edit, newText: "x".repeat(MAX_PROVIDER_TOOL_RESULT_BYTES) },
  ])("rejects invalid or extra inputs before dispatch (case %#)", async (args) => {
    const f = fixture();
    expect(await f.call(args)).toMatchObject({ result: { error: "invalid-tool-input" } });
    expect(f.ask).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  });

  it.each([{ executionPolicy: "plan" }, { toolConstraints: ["read"] }] as const)(
    "keeps reads and diffs without advertising or admitting edits under %o",
    async (limits) => {
      const f = fixture(limits);
      expect(JSON.stringify(f.tools?.definitions)).not.toContain('"edit"');
      expect(await f.call(read)).toMatchObject({ result: { editable: false }, isError: false });
      expect(await f.call(diff)).toMatchObject({
        result: { checkoutId, scope: "unstaged", text: f.state.source },
        outsideContent: { labels: [] },
      });
      expect(f.record).toHaveBeenCalledTimes(2);
      expect(await f.call(edit)).toMatchObject({ isError: true });
      expect(f.execute).toHaveBeenCalledTimes(2);
      expect(f.ask).not.toHaveBeenCalled();
    },
  );

  it("never borrows a read or edit grant from another checkout or path", async () => {
    const f = fixture({}, [grant, second]);
    expect(await f.call(edit)).toMatchObject({ isError: true });
    await f.call(read);
    expect(await f.call({ ...edit, checkoutId: other })).toMatchObject({ isError: true });
    expect(await f.call({ ...edit, path: "src/b.ts" })).toMatchObject({ isError: true });
    expect(f.ask).not.toHaveBeenCalled();
    expect(f.execute).toHaveBeenCalledTimes(1);
    const limited = fixture({ executionPolicy: "full-access" }, [
      grant,
      { ...second, agentAccess: "read" },
    ]);
    await limited.call({ ...read, checkoutId: other });
    expect(await limited.call({ ...edit, checkoutId: other })).toMatchObject({ isError: true });
    expect(limited.execute).toHaveBeenCalledTimes(1);
  });

  it("requires fresh personal approval after outside content and spends the exact read once", async () => {
    const f = fixture({ executionPolicy: "auto-accept-edits" });
    const signal = new AbortController().signal;
    const opened = await f.call(read);
    expect(opened).toMatchObject({ result: { editable: true, text: f.state.source } });
    expect(JSON.stringify(opened)).not.toMatch(/device|inode|digest|metadata|selectionVersion/);
    expect(await f.call(edit, signal)).toEqual({
      isError: false,
      result: { checkoutId, path: read.path, saved: true },
    });
    const scopedSignal = f.ask.mock.calls[0]?.[1];
    expect(scopedSignal?.aborted).toBe(false);
    expect(f.ask).toHaveBeenCalledWith(expect.stringContaining(read.path), scopedSignal, {
      personOnly: true,
    });
    expect(f.execute).toHaveBeenLastCalledWith(
      {
        kind: THREAD_COMMAND.checkout.saveRepositoryFile,
        checkoutId,
        relativePath: read.path,
        expectedIdentity: identity,
        expectedDigest: digest,
        text: "\uFEFF$& after\r\nunchanged",
      },
      scopedSignal,
    );
    expect(await f.call(edit)).toMatchObject({ isError: true });
    await f.call(read);
    f.ask.mockResolvedValueOnce("denied");
    expect(await f.call(edit)).toMatchObject({ result: { error: "approval-denied" } });
    expect(f.ask).toHaveBeenCalledTimes(2);
    expect(f.execute).toHaveBeenCalledTimes(3);
  });

  it.each(["selection", "grant", "plan", "abort"])(
    "rechecks %s when approval returns",
    async (change) => {
      const f = fixture();
      const controller = new AbortController();
      await f.call(read);
      f.ask.mockImplementationOnce(async () => {
        if (change === "selection") f.state.current = false;
        if (change === "grant") f.state.grants = [{ ...grant, agentAccess: "read" }];
        if (change === "plan") f.state.thread = { ...f.state.thread, executionPolicy: "plan" };
        if (change === "abort") controller.abort();
        return "approved" as const;
      });
      expect(await f.call(edit, controller.signal)).toMatchObject({ isError: true });
      expect(f.ask).toHaveBeenCalledOnce();
      expect(f.execute).toHaveBeenCalledTimes(1);
    },
  );

  it("passes the pin to the service at Full access and requires a new read after a conflict", async () => {
    const f = fixture({ executionPolicy: "full-access" });
    await f.call(read);
    f.execute.mockResolvedValueOnce(
      decodeThreadRepositoryResult({
        kind: "thread-repository-file-saved",
        checkoutId,
        threadId: thread.id,
        selectionVersion: 1,
        relativePath: read.path,
        result: { status: "conflict", failure: { category: "conflict", code: "digest-mismatch" } },
      }),
    );
    expect(await f.call(edit)).toMatchObject({ result: { error: "conflict" }, isError: true });
    expect(await f.call(edit)).toMatchObject({ result: { error: "read-required" } });
    expect(f.execute).toHaveBeenCalledTimes(2);
    expect(f.ask).not.toHaveBeenCalled();
  });

  it("withholds a revoked or unjournaled result and never pins it", async () => {
    const f = fixture();
    const pending = f.call(read);
    f.state.current = false;
    expect(await pending).toMatchObject({ isError: true });
    expect(f.record).not.toHaveBeenCalled();
    f.state.current = true;
    f.record.mockReturnValueOnce({ kind: "refused", reason: "contended" });
    expect(await f.call(read)).toMatchObject({ isError: true });
    expect(await f.call(edit)).toMatchObject({ result: { error: "read-required" } });
    expect(f.execute).toHaveBeenCalledTimes(2);
  });

  it("does not transfer an approval to a newer read of the same file", async () => {
    const f = fixture();
    await f.call(read);
    f.ask.mockImplementationOnce(async () => {
      await f.call(read);
      return "approved" as const;
    });
    expect(await f.call(edit)).toMatchObject({ result: { error: "approval-stale" } });
    expect(f.execute).toHaveBeenCalledTimes(2);
  });

  it("does not disclose a reply from another checkout or raw service errors", async () => {
    const f = fixture();
    f.execute.mockResolvedValueOnce(
      decodeThreadRepositoryResult({
        kind: "thread-repository-diff",
        threadId: thread.id,
        selectionVersion: 1,
        checkoutId: other,
        scope: "unstaged",
        paths: [],
        diff: { text: "unrelated", byteLength: 9, truncated: false },
      }),
    );
    expect(await f.call(diff)).toEqual({
      isError: true,
      result: { error: "tool-authority-stale" },
    });
    f.execute.mockRejectedValueOnce(new Error("/private/root"));
    expect(await f.call(read)).toEqual({
      isError: true,
      result: { error: "repository-unavailable" },
    });
    expect(f.record).not.toHaveBeenCalled();
  });

  it("pages escaped text at whole characters without making a partial read editable", async () => {
    const f = fixture();
    f.state.source = "before" + '"😁'.repeat(15_000);
    const first = await f.call(read);
    expect(first).toMatchObject({
      result: { truncated: true, editable: false, nextOffset: expect.any(Number) },
    });
    expect(Buffer.byteLength(JSON.stringify(first.result))).toBeLessThan(
      MAX_PROVIDER_TOOL_RESULT_BYTES,
    );
    const { text, nextOffset } = first.result as { text: string; nextOffset: number };
    expect(text.isWellFormed()).toBe(true);
    expect(await f.call({ ...read, offset: nextOffset })).toMatchObject({
      result: { text: f.state.source.slice(text.length), editable: false },
    });
    expect(await f.call(edit)).toMatchObject({ isError: true });
    expect(f.ask).not.toHaveBeenCalled();
  });

  it("redacts secrets and refuses replacements with missing or ambiguous context", async () => {
    const f = fixture();
    const secret = "protected-repository-value";
    const release = holdSecretValue(secret);
    try {
      f.state.source = `before ${secret}`;
      const redacted = await f.call(read);
      expect(JSON.stringify(redacted)).not.toContain(secret);
      expect(redacted).toMatchObject({ result: { redacted: true, editable: false } });
      expect(await f.call(edit)).toMatchObject({ isError: true });
      f.state.source = "before before";
      await f.call(read);
      expect(await f.call(edit)).toMatchObject({ result: { error: "invalid-edit" } });
      expect(await f.call({ ...edit, oldText: "absent" })).toMatchObject({
        result: { error: "invalid-edit" },
      });
      expect(f.ask).not.toHaveBeenCalled();
    } finally {
      release();
    }
  });
});
