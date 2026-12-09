import { describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import {
  AgentProfileId,
  DelegationRequestId,
  ProjectId,
  decodeCodeProjectDelegatedCode,
  decodeEventActor,
  type DelegatedAuthority,
} from "@octant/contracts";
import {
  createCodeDelegationHost,
  delegatedCodeBranch,
  delegationHostByProjectType,
  type CodeDelegationProjectFacts,
  type CodeDelegationServices,
} from "./codeDelegationHost";
import type { PeerDelegationHost } from "./peerDelegationService";

const PROJECT = Schema.decodeUnknownSync(ProjectId)("11111111-1111-4111-8111-111111111111");
const REQUEST = Schema.decodeUnknownSync(DelegationRequestId)(
  "22222222-2222-4222-8222-222222222222",
);
const MARK = decodeCodeProjectDelegatedCode({
  remoteName: "origin",
  baseBranch: "main",
  outcomeKind: "opened-pr",
  confirmedAt: "2026-11-20T10:00:00.000Z",
});
const CODE: DelegatedAuthority = { mode: "code", posture: "approval-gated" };

function codeProject(
  overrides: Partial<CodeDelegationProjectFacts> = {},
): CodeDelegationProjectFacts {
  return {
    type: "code",
    lifecycle: "active",
    delegatedCode: MARK,
    bindingHistory: [{ revisionId: "66666666-6666-4666-8666-666666666666" }],
    ...overrides,
  };
}

function fixture(
  project: CodeDelegationProjectFacts | undefined = codeProject(),
  repository: { readonly name: string | undefined } = { name: "acme/widget" },
  helperRunRefusal: CodeDelegationServices["helperRunRefusal"] = () => undefined,
  extra: Partial<CodeDelegationServices> = {},
) {
  let next = 0;
  const createThread = vi.fn<CodeDelegationServices["createThread"]>(async () => ({
    kind: "managed-thread-created",
    thread: { id: "33333333-3333-4333-8333-333333333333", checkoutId: "checkout-1" },
  }));
  const startTurn = vi.fn<CodeDelegationServices["startTurn"]>(async () => "accepted");
  const host = createCodeDelegationHost({
    readProject: () => project,
    defaultProvider: () => ({ providerInstanceId: "provider-1", modelId: "model-a" }),
    helperRunRefusal,
    deliveryRepository: async () => repository.name,
    createThread,
    startTurn,
    readTurn: async () => undefined,
    cancelTurn: async () => "already-finished",
    uuid: () => `00000000-0000-4000-8000-00000000000${++next}`,
    ...extra,
  });
  return { host, createThread, startTurn };
}

function start(host: PeerDelegationHost, overrides: { authority?: DelegatedAuthority } = {}) {
  return host.startThread({
    requestId: REQUEST,
    senderName: "Studio",
    projectId: PROJECT,
    task: "Fix the flaky login test\nIt fails one run in ten.",
    authority: overrides.authority ?? CODE,
    profilesRestricted: false,
    admissionCurrent: () => true,
  });
}

describe("a delegated Code thread", () => {
  it("starts no follow-up turn on a thread the person here marked Done or archived", async () => {
    const sender = decodeEventActor({
      kind: "peer-agent",
      actorId: "14141414-1414-4414-8414-141414141414",
      memberId: "15151515-1515-4515-8515-151515151515",
      threadId: "16161616-1616-4616-8616-161616161616",
    });
    for (const closed of [true, false]) {
      const startTurn = vi.fn<CodeDelegationServices["startTurn"]>(async () => "accepted");
      const host = createCodeDelegationHost({
        readProject: () => codeProject(),
        defaultProvider: () => ({ providerInstanceId: "provider-1", modelId: "model-a" }),
        helperRunRefusal: () => undefined,
        deliveryRepository: async () => "acme/widget",
        createThread: async () => ({ kind: "refused" }),
        startTurn,
        readTurn: async () => undefined,
        cancelTurn: async () => "already-finished",
        readThread: async () => ({
          checkoutId: "checkout-1",
          level: "approval-gated",
          latestOperationId: "turn-1",
          latestActive: false,
          providerInstanceId: "provider-1",
          closed,
        }),
        uuid: () => "00000000-0000-4000-8000-000000000009",
      });

      const continued = await host.continueThread?.({
        threadId: "33333333-3333-4333-8333-333333333333",
        turnId: "turn-1",
        message: "Now the April notes.",
        authority: { mode: "code", posture: "approval-gated" },
        sender,
        admissionCurrent: () => true,
        roomForTurn: async () => true,
      });

      expect(continued).toEqual(
        closed
          ? { status: "refused", kind: "thread-closed" }
          : { status: "started", turnId: "00000000-0000-4000-8000-000000000009" },
      );
      expect(startTurn).toHaveBeenCalledTimes(closed ? 0 : 1);
    }
  });

  it("is offered in every active Code Project up to Full access, and only asking first under Strict", () => {
    expect(fixture().host.projectAuthority(PROJECT)).toEqual({
      projectId: PROJECT,
      modes: ["code"],
      ceiling: "full-access",
    });
    expect(
      fixture(codeProject({ delegatedCode: undefined })).host.projectAuthority(PROJECT),
    ).toMatchObject({ modes: ["code"] });
    expect(
      fixture(codeProject(), { name: "acme/widget" }, () => undefined, {
        strict: () => true,
      }).host.projectAuthority(PROJECT),
    ).toMatchObject({ ceiling: "approval-gated" });
    expect(
      fixture(codeProject({ lifecycle: "archived" })).host.projectAuthority(PROJECT),
    ).toBeUndefined();
  });

  it("starts on its own branch from the confirmed target, approval-gated and marked as outside content", async () => {
    const { host, createThread, startTurn } = fixture();
    expect(await start(host)).toEqual({
      status: "started",
      threadId: "33333333-3333-4333-8333-333333333333",
      turnId: "00000000-0000-4000-8000-000000000002",
    });
    const [command, mark] = createThread.mock.calls[0] ?? [];
    expect(command).toMatchObject({
      kind: "create-managed-code-thread",
      executionPolicy: "approval-gated",
      title: "Studio: Fix the flaky login test",
      deliveryTarget: {
        branchIntent: delegatedCodeBranch(REQUEST, "Fix the flaky login test"),
        remoteName: "origin",
        proposedBaseRepository: "acme/widget",
        proposedBaseBranch: "main",
        outcomeKind: "opened-pr",
      },
      sourceBranch: "main",
    });
    expect(mark).toEqual({
      sourceLabel: "Task delegated by Studio",
      contentReference: `delegation:${String(REQUEST)}`,
    });
    expect(startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        checkoutId: "checkout-1",
        prompt: expect.stringContaining("flaky"),
      }),
    );
  });

  it("delivers the branch itself in an unmarked Project, from its default remote and base branch", async () => {
    const { host, createThread } = fixture(
      codeProject({ delegatedCode: undefined }),
      { name: "acme/widget" },
      () => undefined,
      { defaultDelivery: async () => ({ remoteName: "upstream", baseBranch: "trunk" }) },
    );
    expect(await start(host)).toMatchObject({ status: "started" });
    expect(createThread.mock.calls[0]?.[0]).toMatchObject({
      deliveryTarget: {
        branchIntent: delegatedCodeBranch(REQUEST, "Fix the flaky login test"),
        remoteName: "upstream",
        proposedBaseRepository: String(PROJECT),
        proposedBaseBranch: "trunk",
        outcomeKind: "local-implementation",
      },
      sourceBranch: "trunk",
    });
  });

  it("runs at the level the grant allowed and on this host's provider of the named kind", async () => {
    const { host, createThread } = fixture(
      codeProject(),
      { name: "acme/widget" },
      () => undefined,
      {
        chooseProvider: () => ({
          providerInstanceId: "provider-2",
          modelId: "model-b",
          modelOptionValues: { effort: "high" },
        }),
      },
    );
    await start(host, { authority: { mode: "code", posture: "auto" } });
    expect(createThread.mock.calls[0]?.[0]).toMatchObject({
      executionPolicy: "approval-gated",
      autoApprove: true,
      providerInstanceId: "provider-1",
    });
    await host.startThread({
      requestId: REQUEST,
      senderName: "Studio",
      projectId: PROJECT,
      task: "Fix the flaky login test",
      authority: { mode: "code", posture: "plan" },
      model: { providerKind: "claude", modelId: "model-b", reasoning: "high" },
      profilesRestricted: false,
      admissionCurrent: () => true,
    });
    expect(createThread.mock.calls[1]?.[0]).toMatchObject({
      executionPolicy: "plan",
      providerInstanceId: "provider-2",
      modelId: "model-b",
      modelOptionValues: { effort: "high" },
    });
  });

  it("refuses an unmarked Project with no default remote, a model no provider here may run, and a named profile before creating anything", async () => {
    const unmarked = fixture(codeProject({ delegatedCode: undefined }));
    expect(await start(unmarked.host)).toEqual({ status: "refused", kind: "project-unavailable" });
    const marked = fixture(codeProject(), { name: "acme/widget" }, () => undefined, {
      chooseProvider: () => undefined,
    });
    expect(
      await marked.host.startThread({
        requestId: REQUEST,
        senderName: "Studio",
        projectId: PROJECT,
        task: "Fix the flaky login test",
        authority: CODE,
        model: { providerKind: "claude", modelId: "model-z" },
        profilesRestricted: false,
        admissionCurrent: () => true,
      }),
    ).toEqual({ status: "refused", kind: "provider-unavailable" });
    expect(
      await start(marked.host, {
        authority: {
          ...CODE,
          profileId: Schema.decodeUnknownSync(AgentProfileId)(
            "44444444-4444-4444-8444-444444444444",
          ),
        },
      }),
    ).toEqual({ status: "refused", kind: "provider-unavailable" });
    expect(unmarked.createThread).not.toHaveBeenCalled();
    expect(marked.createThread).not.toHaveBeenCalled();
  });

  it("runs a named model on whichever provider here offers it under the full-member grant, and keeps a grant that names its profiles on the default provider", async () => {
    // provider-1 is the Project's default; only provider-2 offers model-x.
    const chooseProvider: CodeDelegationServices["chooseProvider"] = (
      _projectId,
      _choice,
      instanceId,
    ) =>
      instanceId === undefined || instanceId === "provider-2"
        ? { providerInstanceId: "provider-2", modelId: "model-x" }
        : undefined;
    const run = (host: PeerDelegationHost, profilesRestricted: boolean) =>
      host.startThread({
        requestId: REQUEST,
        senderName: "Studio",
        projectId: PROJECT,
        task: "Fix the flaky login test",
        authority: CODE,
        model: { providerKind: "codex", modelId: "model-x" },
        profilesRestricted,
        admissionCurrent: () => true,
      });

    const full = fixture(codeProject(), { name: "acme/widget" }, () => undefined, {
      chooseProvider,
    });
    expect(await run(full.host, false)).toMatchObject({ status: "started" });
    expect(full.createThread.mock.calls[0]?.[0]).toMatchObject({
      providerInstanceId: "provider-2",
      modelId: "model-x",
    });

    // That provider still has to take helper runs.
    const refusesHelpers = fixture(
      codeProject(),
      { name: "acme/widget" },
      (id) => (id === "provider-2" ? "No helper runs." : undefined),
      { chooseProvider },
    );
    expect(await run(refusesHelpers.host, false)).toEqual({
      status: "refused",
      kind: "provider-unavailable",
    });
    expect(refusesHelpers.createThread).not.toHaveBeenCalled();

    // A grant that names its provider profiles keeps the helper on the default.
    const named = fixture(codeProject(), { name: "acme/widget" }, () => undefined, {
      chooseProvider,
    });
    expect(await run(named.host, true)).toEqual({
      status: "refused",
      kind: "profile-not-granted",
    });
    expect(named.createThread).not.toHaveBeenCalled();
  });

  it("starts no thread when the Project's first provider refuses helper runs, as Google Antigravity does", async () => {
    const { host, createThread, startTurn } = fixture(
      codeProject(),
      { name: "acme/widget" },
      (id) =>
        id === "provider-1"
          ? "Google doesn't support Google Antigravity as a helper agent."
          : undefined,
    );
    expect(await start(host)).toEqual({ status: "refused", kind: "provider-unavailable" });
    expect(createThread).not.toHaveBeenCalled();
    expect(startTurn).not.toHaveBeenCalled();
  });

  it("refuses a pull-request outcome before creating anything when the confirmed remote names no repository", async () => {
    const { host, createThread } = fixture(codeProject(), { name: undefined });
    expect(await start(host)).toEqual({ status: "refused", kind: "start-failed" });
    expect(createThread).not.toHaveBeenCalled();
  });

  it("keeps the Project's own identity as the base for an outcome that opens no pull request", async () => {
    const { host, createThread } = fixture(
      codeProject({ delegatedCode: { ...MARK, outcomeKind: "local-implementation" } }),
    );
    await start(host);
    expect(createThread.mock.calls[0]?.[0]).toMatchObject({
      deliveryTarget: { proposedBaseRepository: String(PROJECT) },
    });
  });

  it("refuses as not granted when the grant ends before the provider turn starts", async () => {
    const { host, startTurn } = fixture();
    let granted = true;
    startTurn.mockImplementation(async (turn) => {
      granted = false;
      return turn.admissionCurrent() ? "accepted" : "refused";
    });
    expect(
      await host.startThread({
        requestId: REQUEST,
        senderName: "Studio",
        projectId: PROJECT,
        task: "Fix the flaky login test",
        authority: CODE,
        profilesRestricted: false,
        admissionCurrent: () => granted,
      }),
    ).toEqual({ status: "refused", kind: "delegation-not-granted" });
  });

  it("names its branch from the task and the request, under a prefix of its own", () => {
    expect(delegatedCodeBranch(REQUEST, "Fix the flaky login test!")).toBe(
      "octant/delegated/fix-the-flaky-login-test-222222222222",
    );
    expect(delegatedCodeBranch(REQUEST, "???")).toBe("octant/delegated/task-222222222222");
  });
});

describe("the delegation host for each Project type", () => {
  it("sends a Code Project to the Code host and a Work Project to the Work host, and reads go back to the host that started the thread", async () => {
    const host = (name: string): PeerDelegationHost => ({
      projectAuthority: (projectId) => ({ projectId, modes: [], ceiling: name as never }),
      startThread: async () => ({ status: "refused", kind: "start-failed" }),
      readThread: async () => ({ state: "running", summary: name, artifacts: [] }),
      interrupt: async () => "unavailable",
    });
    const types = new Map([["code-project", "code" as const]]);
    const combined = delegationHostByProjectType({
      readType: (projectId) => types.get(String(projectId)) ?? "work",
      work: host("work"),
      code: host("code"),
      codeThreads: { has: (threadId) => threadId === "code-thread" },
    });
    expect(combined.projectAuthority("code-project" as never)?.ceiling).toBe("code");
    expect(combined.projectAuthority("work-project" as never)?.ceiling).toBe("work");
    expect((await combined.readThread("code-thread", "turn"))?.summary).toBe("code");
    expect((await combined.readThread("work-thread", "turn"))?.summary).toBe("work");
  });
});
