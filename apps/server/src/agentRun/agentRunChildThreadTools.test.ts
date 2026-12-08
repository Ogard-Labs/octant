import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EventActor,
  SIBLING_THREADS_TOOL_NAME,
  decodeCodeThread,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeSiblingThreadId,
  decodeWorkThread,
  type CodeThread,
  type SiblingThreadId,
  type ThreadMentionTranscriptEntry,
  type WorkThread,
} from "@octant/contracts";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  SiblingThreadsService,
  createThreadsTools,
  type SiblingThreadSnapshot,
  type SiblingThreadSource,
} from "../siblingThreads/siblingThreadTools";
import type { ThreadLifecycleToolPort } from "../siblingThreads/threadLifecyclePort";
import type {
  CodeThreadsToolCaller,
  CodeThreadsToolsFor,
  WorkThreadsToolCaller,
  WorkThreadsToolsFor,
} from "../siblingThreads/threadsToolCaller";
import { childThreadsTools } from "./agentRunChildThreadTools";
import { CHILD_PARENT, CHILD_WINDOW, childHost } from "./agentRunChildTools.test-support";

const now = "2026-12-08T08:00:00.000Z";
const projectP = decodeProjectId("77777777-7777-4777-8777-777777777777");
const projectQ = decodeProjectId("88888888-8888-4888-8888-888888888888");
const provider = decodeProviderInstanceId("55555555-5555-4555-8555-555555555555");
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const sibling = (value: string): SiblingThreadId => decodeSiblingThreadId(value);
const ids = {
  parent: sibling(CHILD_PARENT),
  peer: sibling("c0000000-0000-4000-8000-000000000002"),
  otherProject: sibling("c0000000-0000-4000-8000-000000000003"),
};

function snapshot(
  threadId: SiblingThreadId,
  overrides: Partial<SiblingThreadSnapshot> = {},
): SiblingThreadSnapshot {
  return {
    threadId,
    projectId: projectP,
    mode: "code",
    closed: false,
    title: `Thread ${String(threadId).slice(-1)}`,
    state: "idle",
    stateChangedAt: "2026-12-08T07:00:00.000Z",
    windowCanReachProject: true,
    providerRuleAdmitsCaller: true,
    crossProjectThreadReadsEnabled: true,
    ...overrides,
  };
}

function codeParent(): CodeThread {
  return decodeCodeThread({
    id: CHILD_PARENT,
    projectId: projectP,
    bindingRevisionId: "60000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"d".repeat(64)}`,
    checkoutId: "00000000-0000-4000-8000-00000000a080",
    title: "Parent",
    lifecycle: "active",
    providerInstanceId: provider,
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/x",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function workParent(): WorkThread {
  return decodeWorkThread({
    id: CHILD_PARENT,
    projectId: projectP,
    title: "Parent",
    lifecycle: "active",
    providerInstanceId: provider,
    modelId: "model-a",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

/** The real threads tool over a real journal, with only the lifecycle ports faked. */
function harness(options: { readonly strict?: boolean } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "octant-child-threads-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const actor = Schema.decodeUnknownSync(EventActor)({
    kind: "system",
    actorId: "e0000000-0000-4000-8000-000000000001",
  });
  const ingestion = new ExternalContentIngestionStore({
    journal,
    connection,
    uuid: randomUUID,
    clock: () => now,
    actor,
  });
  const service = new SiblingThreadsService({
    journal,
    connection,
    uuid: randomUUID,
    clock: () => now,
    actor,
    recordExternalContentIngestion: (input) => ingestion.record(input),
  });
  const threads = new Map<string, SiblingThreadSnapshot>([
    [String(ids.parent), snapshot(ids.parent, { state: "working" })],
    [String(ids.peer), snapshot(ids.peer)],
    [String(ids.otherProject), snapshot(ids.otherProject, { projectId: projectQ })],
  ]);
  const transcript: ReadonlyArray<ThreadMentionTranscriptEntry> = [
    { role: "user", text: "Hello", occurredAt: now as never },
  ];
  const source: SiblingThreadSource = {
    widerView: true,
    thread: (threadId) => threads.get(String(threadId)),
    projectThreads: (projectId) =>
      [...threads.values()].filter((entry) => String(entry.projectId) === String(projectId)),
    allThreads: () => [...threads.values()],
    readTranscript: async () => transcript,
  };
  const launches: Array<{ readonly posture: string; readonly callerThreadId: string }> = [];
  const searched: string[] = [];
  const lifecycle: ThreadLifecycleToolPort = {
    search: async (input) => {
      for (const entry of threads.values()) {
        if (input.admitCandidate?.(`${String(entry.threadId)}@${String(entry.projectId)}`) === true)
          searched.push(String(entry.threadId));
      }
      return { result: { status: "found", threads: [] }, isError: false };
    },
    readPaginated: async () => ({ result: {}, isError: false }),
    launch: async (input) => {
      launches.push({ posture: input.posture, callerThreadId: input.callerThreadId });
      return { result: { status: "started" }, isError: false };
    },
    sendDirect: async () => ({ result: {}, isError: false }),
    interrupt: async () => ({ result: {}, isError: false }),
    organize: async () => ({ result: {}, isError: false }),
    update: async () => ({ result: {}, isError: false }),
    configure: async () => ({ result: {}, isError: false }),
    transfer: async () => ({ result: {}, isError: false }),
    queue: async () => ({ result: {}, isError: false }),
    pendingRequests: async () => ({ result: {}, isError: false }),
    attach: async () => ({ result: {}, isError: false }),
  };
  const callers: Array<CodeThreadsToolCaller | WorkThreadsToolCaller> = [];
  const compose = (
    mode: "work" | "code",
    caller: CodeThreadsToolCaller | WorkThreadsToolCaller,
  ) => {
    callers.push(caller);
    return createThreadsTools({
      mode,
      windowId: caller.windowId,
      service,
      source,
      callerThreadId: String(caller.thread.id),
      toolConstraints: [],
      profileDisplayName: "the bound profile",
      lifecycle,
      readPosture: caller.readPosture,
      recordExternalContentIngestion: (input) => ingestion.record(input),
      uuid: randomUUID,
      strict: () => options.strict ?? false,
    });
  };
  const code: CodeThreadsToolsFor = (caller) => compose("code", caller);
  const work: WorkThreadsToolsFor = (caller) => compose("work", caller);
  const tools = (host: ReturnType<typeof childHost>) =>
    childThreadsTools({
      host,
      code: { build: code, readThread: () => codeParent() },
      work: { build: work, readThread: () => workParent() },
    });
  const call = async (
    tool: NonNullable<ReturnType<typeof tools>>,
    input: Record<string, unknown>,
  ) =>
    await tool.execute({
      name: SIBLING_THREADS_TOOL_NAME,
      inputJson: JSON.stringify(input),
    });
  return { tools, call, callers, launches, searched, connection, threads };
}

const launchSpec = (level?: string) => ({
  operation: "launch",
  threads: [{ title: "Follow-up", message: "Do it", ...(level === undefined ? {} : { level }) }],
});

describe("a helper's threads tool", () => {
  it("starts a sibling thread at its own level without asking when it names no higher one", async () => {
    const { tools, call, launches } = harness();
    const ask = vi.fn(async () => "approved" as const);
    const tool = tools(childHost({ mode: "code", policy: "auto-accept-edits", ask }));

    const { isError } = await call(tool!, launchSpec());

    expect(isError).toBe(false);
    expect(launches).toEqual([{ posture: "auto-accept-edits", callerThreadId: CHILD_PARENT }]);
    expect(ask).not.toHaveBeenCalled();
  });

  it("is refused where a card would be needed when nobody attends the helper", async () => {
    const { tools, callers } = harness();
    const ask = vi.fn(async () => "approved" as const);
    tools(childHost({ mode: "code", policy: "auto-accept-edits", attended: false, ask }));

    const asked = await callers[0]?.askApproval?.("Launch 1 new thread(s)?");

    expect(asked).toBe("unavailable");
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks through the helper's own ask on the parent thread when a person attends it", async () => {
    const { tools, callers } = harness();
    const ask = vi.fn(async () => "approved" as const);
    tools(childHost({ mode: "work", policy: "auto-accept-edits", ask }));

    const asked = await callers[0]?.askApproval?.("Launch 1 new thread(s)?");

    expect(asked).toBe("approved");
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        approvalClass: "threads.manage",
        summary: "Launch 1 new thread(s)?",
      }),
    );
  });

  it("is offered no action to a helper in Plan", () => {
    const { tools } = harness();
    const tool = tools(childHost({ mode: "code", policy: "plan" }));

    const operations = JSON.stringify(tool?.definitions);

    expect(operations).not.toContain('"launch"');
    expect(operations).not.toContain('"send"');
  });

  it("acts as the parent thread, in its Project and window, at the helper's own level", () => {
    const { tools, callers } = harness();
    tools(childHost({ mode: "work", policy: "auto-accept-edits" }));

    const caller = callers[0];
    expect(String(caller?.thread.id)).toBe(CHILD_PARENT);
    expect(String(caller?.thread.projectId)).toBe(String(projectP));
    expect(String(caller?.windowId)).toBe(CHILD_WINDOW);
    expect(caller?.readPosture()).toBe("auto-accept-edits");
    expect(caller !== undefined && "callerAccess" in caller && caller.callerAccess()).toBe(
      "auto-accept-edits",
    );
  });

  it("reads hub members only when its parent turn does", () => {
    const withHub = harness();
    withHub.tools(childHost({ mode: "code", parentReadsHub: true }));
    const without = harness();
    without.tools(childHost({ mode: "code", parentReadsHub: false }));

    expect(withHub.callers[0]?.hubReads).toBe(true);
    expect(without.callers[0]?.hubReads).toBe(false);
  });

  it("lists and reads the threads its parent turn may read, and no others", async () => {
    const { tools, call, threads } = harness();
    threads.set(
      String(ids.otherProject),
      snapshot(ids.otherProject, { projectId: projectQ, crossProjectThreadReadsEnabled: false }),
    );
    const tool = tools(childHost({ mode: "code" }));

    const listed = await call(tool!, { operation: "list" });
    const text = JSON.stringify(listed.result);

    expect(text).toContain(String(ids.peer));
    // The parent itself is the caller and is never listed; the helper's own run is no thread at all.
    expect(text).not.toContain(String(ids.parent));
    expect(text).not.toContain(String(ids.otherProject));
    const refused = await call(tool!, {
      operation: "read",
      reference: `${String(ids.otherProject)}@${String(projectQ)}`,
    });
    expect(refused.isError).toBe(true);
  });

  it("searches another Project's threads for a helper only where that Project's switch is on", async () => {
    const on = harness();
    await on.call(on.tools(childHost({ mode: "code" }))!, {
      operation: "search",
      query: "migration",
    });
    const off = harness();
    off.threads.set(
      String(ids.otherProject),
      snapshot(ids.otherProject, { projectId: projectQ, crossProjectThreadReadsEnabled: false }),
    );
    await off.call(off.tools(childHost({ mode: "code" }))!, {
      operation: "search",
      query: "migration",
    });

    expect(on.searched).toContain(String(ids.otherProject));
    expect(off.searched).not.toContain(String(ids.otherProject));
  });

  it("marks the parent thread with the text a helper reads", async () => {
    const { tools, call, connection } = harness();
    const tool = tools(childHost({ mode: "code" }));

    await call(tool!, {
      operation: "read",
      reference: `${String(ids.peer)}@${String(projectP)}`,
    });

    expect(readThreadExternalContentTaint(connection, CHILD_PARENT).externalContentIngested).toBe(
      true,
    );
  });

  it("refuses a call once the helper no longer holds its grant", async () => {
    const { tools, call, launches } = harness();
    let holds = true;
    const tool = tools(
      childHost({ mode: "code", policy: "auto-accept-edits", current: () => holds }),
    );
    holds = false;

    const { result, isError } = await call(tool!, launchSpec());

    expect(isError).toBe(true);
    expect(result).toMatchObject({ error: "child-authority-changed" });
    expect(launches).toHaveLength(0);
  });

  it("is not offered to a Chat helper or one with no live window", () => {
    const { tools } = harness();

    expect(tools(childHost({ mode: "chat" }))).toBeUndefined();
    expect(tools({ ...childHost({ mode: "code" }), window: () => undefined })).toBeUndefined();
  });
});
