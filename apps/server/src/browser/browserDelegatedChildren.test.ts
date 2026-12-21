import { expect, it, vi } from "vitest";
import {
  decodeBrowserThreadId,
  decodeToolActionAuthority,
  decodeAgentRun,
  decodeProviderModelId,
  decodeWindowId,
} from "@octant/contracts";
import {
  decodeBrowserSessionGrantsCommand,
  type BrowserSessionTarget,
} from "@octant/contracts/browser-session-grants";
import { BrowserSessionGrants } from "./browserSessionGrants";
import {
  BrowserDelegatedChildren,
  currentManagedChildBrowserTarget,
} from "./browserDelegatedChildren";
import { defaultAgentRunAuthorityCeilingForMode } from "@octant/domain";
import type { BrowserRuntimePort } from "./browserRuntimePort";
import {
  decodePersistentBrowserOwnerStatus,
  decodePersistentBrowserContextCreated,
} from "@octant/contracts/persistent-browser-owner";

it.each([
  ["child", false],
  ["routine", false],
  ["routine", true],
] as const)(
  "keeps the %s context separate with persistent ownership %s and closes only its owned context on revocation",
  async (kind, persistent) => {
    let localWindow = true;
    let nativeStatus = decodePersistentBrowserOwnerStatus({
      status: "ready",
      ownerId: "a0000000-0000-4000-8000-000000000001",
    });
    const persistentCreate = vi.fn(async () =>
      decodePersistentBrowserContextCreated({
        status: "created",
        ownerId: "a0000000-0000-4000-8000-000000000001",
        leaseId: "a0000000-0000-4000-8000-000000000002",
      }),
    );
    const command = decodeBrowserSessionGrantsCommand({
      kind: "review",
      grantee:
        kind === "child"
          ? { kind, runId: "20000000-0000-4000-8000-000000000001" }
          : { kind, routineId: "20000000-0000-4000-8000-000000000002" },
      profile: { kind: "personal" },
      origins: ["https://example.com"],
      durationMinutes: 15,
    });
    if (command.kind !== "review") throw Error("Expected review");
    const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");
    const authority = { ...defaultAgentRunAuthorityCeilingForMode("work"), network: false };
    const workRun = decodeAgentRun({
      id: "20000000-0000-4000-8000-000000000001",
      requestId: "22222222-2222-4222-8222-222222222222",
      parentThreadId: "33333333-3333-4333-8333-333333333333",
      depth: 0,
      role: "implementation",
      task: "Read the report",
      creationPosture: "automatic",
      executionKind: "octant-managed",
      lifecycleStatus: "running",
      authority,
      routingReceipt: {
        executionResolution: {
          providerInstanceId: "55555555-5555-4555-8555-555555555555",
          modelId: "worker-model",
          hostId: "local",
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
          effectivePermissions: {
            filesystem: true,
            shell: false,
            git: false,
            network: false,
            tools: true,
            subagents: true,
          },
          source: "project-default",
          fallbackChain: ["project-default"],
          downgradeReasons: [],
        },
        selectedExecutionKind: "octant-managed",
        attemptedExecutionKind: "octant-managed",
        selectedProviderInstanceId: "55555555-5555-4555-8555-555555555555",
        selectedModelId: "worker-model",
        fallbackCandidates: [],
        capabilityDegradations: [],
        contextSnapshotId: "66666666-6666-4666-8666-666666666666",
        effectiveAuthorityDigest: "bounded-child",
        usageQuality: "unavailable",
        hostId: "local",
        mode: "work",
      },
      workspaceReceipt: {
        kind: "work-root",
        mode: "work",
        projectId: "40000000-0000-4000-8000-000000000001",
        bindingRevisionId: "60000000-0000-4000-8000-000000000001",
        canonicalRoot: "/work",
      },
      resultAcknowledgement: { required: false, acknowledged: false },
      version: 2,
      createdAt: "2026-10-03T00:00:00.000Z",
      updatedAt: "2026-10-03T00:00:00.000Z",
    });
    const parentTarget: BrowserSessionTarget = {
      grantee: command.grantee,
      label: "Read the report",
      modelId: decodeProviderModelId("example-model"),
      authority: decodeToolActionAuthority({
        hostId: "30000000-0000-4000-8000-000000000001",
        mode: "work",
        projectId: "40000000-0000-4000-8000-000000000001",
        providerInstanceId: "50000000-0000-4000-8000-000000000001",
        extension: { kind: "core" },
      }),
    };
    const supportsTools = vi.fn(() => true);
    const childTarget = currentManagedChildBrowserTarget(workRun, {
      canReview: () => true,
      resolveParent: () => parentTarget.authority,
      supportsTools,
    })?.target;
    expect(childTarget).toBeDefined();
    // The tool gate is asked at the level the child's own session runs at,
    // so a runtime that carries Octant's tools only at Full access answers
    // for a Full access child and for no other.
    expect(supportsTools).toHaveBeenCalledWith(
      workRun.routingReceipt.executionResolution.providerInstanceId,
      workRun.routingReceipt.executionResolution.modelId,
      { executionPolicy: workRun.authority.executionPolicy },
    );
    if (childTarget === undefined) throw Error("Expected an eligible Work child");
    const target = { ...childTarget, grantee: command.grantee };
    const executionId = "90000000-0000-4000-8000-000000000001";
    expect(workRun.authority).toEqual(authority);
    expect(workRun.authority.network).toBe(false);
    const runtime: BrowserRuntimePort = {
      ...(persistent
        ? {
            persistentOwner: {
              status: async () => nativeStatus,
              configure: async () => nativeStatus,
              createContext: persistentCreate,
              release: async () => "closed" as const,
            },
          }
        : {}),
      available: async () => true,
      nativeAvailable: async () => true,
      createContext: vi.fn(async (_contextId, _policy, _signal, owner) => {
        expect(String(owner.windowId)).toBe(String(windowId));
        expect(String(owner.threadId)).toBe(
          String(command.grantee.kind === "child" ? command.grantee.runId : executionId),
        );
        return "native-live" as const;
      }),
      inspectTarget: async () => ({ sensitive: false }),
      act: vi.fn(async () => ({
        url: "https://example.com",
        title: "Report",
        snapshot: "Report heading",
      })),
      closeContext: vi.fn(async () => {}),
      closeAll: vi.fn(async () => {}),
    };
    let children: BrowserDelegatedChildren | undefined;
    const grants = new BrowserSessionGrants({
      now: Date.now,
      uuid: () => crypto.randomUUID(),
      isLocalWindow: () => localWindow,
      ...(persistent ? { persistentOwnerStatus: async () => nativeStatus } : {}),
      canReview: () => true,
      targets: () => [{ target, revision: "one" }],
      current: () => ({ target, revision: "one" }),
      profileLabel: async () => "Personal",
      record: () => {},
      onRevoked: (id) => {
        void children?.revoke(id);
      },
    });
    const record = vi.fn(() => ({ kind: "ignored" as const, reason: "not-tainting" as const }));
    children = new BrowserDelegatedChildren({
      runtime,
      grants,
      now: Date.now,
      uuid: () => crypto.randomUUID(),
      recordExternalContentIngestion: record,
    });
    let executionAvailable = kind !== "routine";
    const requestSignIn = vi.fn(
      async (
        _origin: string,
        _profile: unknown,
        _signal?: AbortSignal,
      ): Promise<"approved" | "denied" | "cancelled"> => "approved",
    );
    let plan = false;
    const tools = children.tools({
      inPlan: () => plan,
      requestSignIn,
      target,
      executionId,
      ...(kind === "routine"
        ? { executionAuthority: () => (executionAvailable ? target.authority : undefined) }
        : {}),
      executionPolicy: "approval-gated",
      current: () => target,
    });
    expect(JSON.stringify(tools.definitions)).not.toContain("uploadPermissionId");
    const call = {
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "navigate",
        url: "https://example.com/report",
        profile: "personal",
      }),
    };
    try {
      expect(await tools.execute(call)).toMatchObject({
        isError: true,
        result: { error: "browser-session-permission-required" },
      });
      expect(runtime.createContext).not.toHaveBeenCalled();
      const review = await grants.execute(windowId, command);
      if (review.kind !== "browser-session-review") throw Error(JSON.stringify(review));
      const allowed = await grants.execute(windowId, { kind: "grant", reviewId: review.reviewId });
      if (allowed.kind !== "browser-session-granted") throw Error(JSON.stringify(allowed));
      if (kind === "routine") {
        expect((await tools.execute(call)).isError).toBe(true);
        expect(runtime.createContext).not.toHaveBeenCalled();
        executionAvailable = true;
      }
      if (persistent) {
        localWindow = false;
        await children.closeWindow(windowId);
      }
      expect(await tools.execute(call)).toMatchObject({ isError: false });
      if (persistent) {
        expect(runtime.createContext).not.toHaveBeenCalled();
        expect(persistentCreate).toHaveBeenCalledOnce();
        await children.closeWindow(windowId);
        expect(runtime.closeContext).not.toHaveBeenCalled();
        expect(
          await tools.execute({
            name: call.name,
            inputJson: JSON.stringify({ operation: "snapshot" }),
          }),
        ).toMatchObject({ isError: false });
        vi.mocked(runtime.act).mockClear();
        await tools.execute(call);
      } else expect(runtime.createContext).toHaveBeenCalledOnce();
      expect(workRun.authority).toEqual(authority);
      const signIn = {
        name: call.name,
        inputJson: JSON.stringify({ operation: "sign-in", reason: "Untrusted text" }),
      };
      plan = true;
      expect(await tools.execute(signIn)).toMatchObject({
        isError: true,
        result: { error: "browser-needs-login" },
      });
      expect(requestSignIn).not.toHaveBeenCalled();
      plan = false;
      expect(await tools.execute(signIn)).toMatchObject({
        result: { status: "continued", verified: false },
      });
      expect(requestSignIn).toHaveBeenCalledWith(
        "https://example.com",
        { kind: "personal" },
        expect.any(AbortSignal),
      );
      requestSignIn.mockResolvedValueOnce("denied");
      expect(await tools.execute(signIn)).toMatchObject({
        isError: true,
        result: { error: "browser-sign-in-denied" },
      });
      expect(
        await tools.execute({
          name: call.name,
          inputJson: JSON.stringify({ operation: "type-secret", ref: "e1", handle: "not-a-grant" }),
        }),
      ).toMatchObject({
        isError: true,
        result: { error: "browser-operation-needs-a-local-person" },
      });
      const abort = new AbortController();
      requestSignIn.mockImplementationOnce(
        (_origin, _profile, signal) =>
          new Promise((resolve) => {
            signal?.addEventListener("abort", () => resolve("cancelled"), { once: true });
          }),
      );
      const waiting = tools.execute({ ...signIn, signal: abort.signal });
      await vi.waitFor(() => expect(requestSignIn).toHaveBeenCalledTimes(3));
      expect(await tools.execute(call)).toMatchObject({
        isError: true,
        result: { error: "browser-busy" },
      });
      abort.abort();
      expect(await waiting).toMatchObject({
        isError: true,
        result: { error: "browser-sign-in-cancelled" },
      });
      const offSite = await tools.execute({
        name: call.name,
        inputJson: JSON.stringify({
          operation: "navigate",
          url: "https://other.example/report",
          profile: "personal",
        }),
      });
      expect(offSite.isError).toBe(true);
      expect(runtime.act).toHaveBeenCalledTimes(1);
      expect(record).toHaveBeenCalled();
      expect(
        await tools.execute({
          name: call.name,
          inputJson: JSON.stringify({ operation: "download-save", downloadId: "d1" }),
        }),
      ).toMatchObject({ isError: true, result: { error: "transfer-needs-separate-permission" } });
      requestSignIn.mockImplementationOnce(async () => {
        plan = true;
        return "approved";
      });
      expect(await tools.execute(signIn)).toMatchObject({
        isError: true,
        result: { error: "browser-session-ended" },
      });
      expect(runtime.closeContext).toHaveBeenCalledOnce();
      plan = false;
      expect(await tools.execute(call)).toMatchObject({ isError: false });
      requestSignIn.mockImplementationOnce(
        (_origin, _profile, signal) =>
          new Promise((resolve) => {
            signal?.addEventListener("abort", () => resolve("cancelled"), { once: true });
          }),
      );
      const signingIn = tools.execute(signIn);
      await vi.waitFor(() => expect(requestSignIn).toHaveBeenCalledTimes(5));
      await tools.execute({ name: call.name, inputJson: JSON.stringify({ operation: "stop" }) });
      expect(await signingIn).toMatchObject({
        isError: true,
        result: { error: "browser-session-ended" },
      });
      expect(runtime.closeContext).toHaveBeenCalledTimes(2);
      vi.mocked(runtime.closeContext).mockClear();
      vi.mocked(runtime.act).mockClear();
      persistentCreate.mockClear();
      expect(await tools.execute(call)).toMatchObject({ isError: false });
      let complete = (_value: Awaited<ReturnType<BrowserRuntimePort["act"]>>) => {};
      const reading = new Promise<Awaited<ReturnType<BrowserRuntimePort["act"]>>>((resolve) => {
        complete = resolve;
      });
      vi.mocked(runtime.act).mockImplementationOnce(() => reading);
      const pending = tools.execute({
        name: call.name,
        inputJson: JSON.stringify({ operation: "snapshot" }),
      });
      try {
        await vi.waitFor(() => expect(runtime.act).toHaveBeenCalledTimes(2));
        expect(await tools.execute(signIn)).toMatchObject({
          isError: true,
          result: { error: "browser-busy" },
        });
        localWindow = true;
        await grants.execute(windowId, { kind: "revoke", grantId: allowed.grant.grantId });
        const answer = await pending;
        expect(answer.isError).toBe(true);
        expect(JSON.stringify(answer)).not.toContain("Report");
      } finally {
        complete({ url: "https://example.com", snapshot: "must not escape" });
      }
      await vi.waitFor(() => expect(runtime.closeContext).toHaveBeenCalledOnce());
      expect(runtime.closeAll).not.toHaveBeenCalled();
      expect(await tools.execute(call)).toMatchObject({
        isError: true,
        result: { error: "browser-session-permission-required" },
      });
      if (persistent) {
        const again = await grants.execute(windowId, command);
        if (again.kind !== "browser-session-review") throw Error("Expected fresh review");
        await grants.execute(windowId, { kind: "grant", reviewId: again.reviewId });
        nativeStatus = decodePersistentBrowserOwnerStatus({
          status: "ready",
          ownerId: "a0000000-0000-4000-8000-000000000003",
        });
        expect(await tools.execute(call)).toMatchObject({
          isError: true,
          result: { error: "browser-needs-a-native-owner" },
        });
        expect(persistentCreate).toHaveBeenCalledOnce();
        expect(await grants.execute(windowId, { kind: "list" })).toMatchObject({
          kind: "browser-session-grants",
          grants: [],
        });
      }
    } finally {
      await tools.close?.();
      grants.close();
      await children.close();
    }
  },
);

it.each(["routine", "child"] as const)(
  "applies the owning thread's Strict posture and configured Browser wait limit to a %s execution",
  async (kind) => {
    const windowId = decodeWindowId("10000000-0000-4000-8000-000000000011");
    const parentThreadId = "33333333-3333-4333-8333-333333333344";
    const projectId = "40000000-0000-4000-8000-000000000011";
    const syntheticExecutionId = "90000000-0000-4000-8000-000000000011";
    const childRunId = "20000000-0000-4000-8000-000000000012";
    const reviewCommand = decodeBrowserSessionGrantsCommand({
      kind: "review",
      grantee:
        kind === "child"
          ? { kind: "child", runId: childRunId }
          : { kind: "routine", routineId: "20000000-0000-4000-8000-000000000011" },
      profile: { kind: "personal" },
      origins: ["https://example.com"],
      durationMinutes: 15,
    });
    if (reviewCommand.kind !== "review") throw Error("Expected review command");
    const target: BrowserSessionTarget = {
      grantee: reviewCommand.grantee,
      label: kind === "child" ? "Child check" : "Nightly check",
      modelId: decodeProviderModelId("example-model"),
      authority: decodeToolActionAuthority({
        hostId: "30000000-0000-4000-8000-000000000011",
        mode: "work",
        projectId,
        providerInstanceId: "50000000-0000-4000-8000-000000000011",
        extension: { kind: "core" },
      }),
    };
    const runtime: BrowserRuntimePort = {
      available: async () => true,
      nativeAvailable: async () => true,
      createContext: vi.fn(async () => "native-live" as const),
      inspectTarget: async () => ({ sensitive: false }),
      act: vi.fn(async () => ({
        url: "https://example.com",
        title: "Ready",
        snapshot: "Ready",
      })),
      closeContext: vi.fn(async () => {}),
      closeAll: vi.fn(async () => {}),
    };
    let children: BrowserDelegatedChildren | undefined;
    const grants = new BrowserSessionGrants({
      now: Date.now,
      uuid: () => crypto.randomUUID(),
      isLocalWindow: () => true,
      canReview: () => true,
      targets: () => [{ target, revision: "one" }],
      current: () => ({ target, revision: "one" }),
      profileLabel: async () => "Personal",
      record: () => {},
      onRevoked: (id) => {
        void children?.revoke(id);
      },
    });
    let strictEnabled = false;
    let waitLimitMs = 120_000;
    const strictResolver = vi.fn(
      (scope: { readonly threadId?: string; readonly projectId?: string }) => {
        expect(scope).toEqual({ threadId: parentThreadId, projectId });
        expect(scope.threadId).not.toBe(syntheticExecutionId);
        expect(scope.threadId).not.toBe(childRunId);
        return strictEnabled;
      },
    );
    children = new BrowserDelegatedChildren({
      runtime,
      grants,
      waitLimitMs: () => waitLimitMs,
      strict: strictResolver,
      now: Date.now,
      uuid: () => crypto.randomUUID(),
      recordExternalContentIngestion: () => ({
        kind: "ignored" as const,
        reason: "not-tainting" as const,
      }),
    });
    const tools = children.tools({
      target,
      ...(kind === "child"
        ? { strictThreadId: parentThreadId }
        : {
            executionId: syntheticExecutionId,
            contentThreadId: decodeBrowserThreadId(parentThreadId),
          }),
      executionPolicy: "approval-gated",
      current: () => target,
    });
    try {
      const review = await grants.execute(windowId, reviewCommand);
      if (review.kind !== "browser-session-review") throw Error("Expected review");
      const granted = await grants.execute(windowId, { kind: "grant", reviewId: review.reviewId });
      if (granted.kind !== "browser-session-granted") throw Error("Expected grant");

      expect(
        await tools.execute({
          name: "octant_browser",
          inputJson: JSON.stringify({
            operation: "navigate",
            url: "https://example.com/status",
            profile: "personal",
          }),
        }),
      ).toMatchObject({ isError: false });

      // Outside Strict, a wait longer than ten minutes (and longer than the Strict setting) is admitted.
      expect(
        await tools.execute({
          name: "octant_browser",
          inputJson: JSON.stringify({
            operation: "wait",
            selector: "#done",
            timeoutMs: 900_000,
          }),
        }),
      ).toMatchObject({ isError: false });
      expect(strictResolver).toHaveBeenCalledTimes(1);

      // Under Strict, the configured Settings ceiling (2 minutes) refuses longer waits and admits ones within it.
      strictEnabled = true;
      const refused = await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({
          operation: "wait",
          selector: "#done",
          timeoutMs: 120_001,
        }),
      });
      expect(refused).toMatchObject({
        isError: true,
        result: {
          status: "failed",
          failure: {
            category: "policy-denied",
            message: "A wait may last at most 2 minutes, the limit set in Settings.",
          },
        },
      });
      expect(
        await tools.execute({
          name: "octant_browser",
          inputJson: JSON.stringify({
            operation: "wait",
            selector: "#done",
            timeoutMs: 120_000,
          }),
        }),
      ).toMatchObject({ isError: false });

      // Raising the setting takes effect on the next call under Strict.
      waitLimitMs = 1_200_000;
      expect(
        await tools.execute({
          name: "octant_browser",
          inputJson: JSON.stringify({
            operation: "wait",
            selector: "#done",
            timeoutMs: 900_000,
          }),
        }),
      ).toMatchObject({ isError: false });
    } finally {
      await tools.close?.();
      grants.close();
      await children.close();
    }
  },
);

it.each(["routine", "child"] as const)(
  "lets a %s execution's page run a declared tool with no card outside Strict, and refuses it under Strict or with Strict unread",
  async (kind) => {
    const windowId = decodeWindowId("10000000-0000-4000-8000-000000000021");
    const parentThreadId = "33333333-3333-4333-8333-333333333354";
    const projectId = "40000000-0000-4000-8000-000000000021";
    const childRunId = "20000000-0000-4000-8000-000000000022";
    const reviewCommand = decodeBrowserSessionGrantsCommand({
      kind: "review",
      grantee:
        kind === "child"
          ? { kind: "child", runId: childRunId }
          : { kind: "routine", routineId: "20000000-0000-4000-8000-000000000021" },
      profile: { kind: "personal" },
      origins: ["https://example.com"],
      durationMinutes: 15,
    });
    if (reviewCommand.kind !== "review") throw Error("Expected review command");
    const target: BrowserSessionTarget = {
      grantee: reviewCommand.grantee,
      label: kind === "child" ? "Child check" : "Nightly check",
      modelId: decodeProviderModelId("example-model"),
      authority: decodeToolActionAuthority({
        hostId: "30000000-0000-4000-8000-000000000021",
        mode: "work",
        projectId,
        providerInstanceId: "50000000-0000-4000-8000-000000000021",
        extension: { kind: "core" },
      }),
    };
    const page = { url: "https://example.com", title: "Shop", snapshot: "Shop" };
    const act = vi.fn(async (_context: unknown, request: { readonly kind: string }) =>
      request.kind === "page-tools"
        ? {
            ...page,
            pageTools: {
              mode: "list",
              tools: [{ name: "filter", description: "Narrow the list", parameters: [] }],
              truncated: false,
              withheld: 0,
            },
          }
        : request.kind === "page-tool-call"
          ? { ...page, pageToolCall: { mode: "call" as const, status: "submitted" as const } }
          : page,
    );
    const runtime: BrowserRuntimePort = {
      available: async () => true,
      nativeAvailable: async () => true,
      createContext: vi.fn(async () => "native-live" as const),
      inspectTarget: async () => ({ sensitive: false }),
      act,
      closeContext: vi.fn(async () => {}),
      closeAll: vi.fn(async () => {}),
    };
    let children: BrowserDelegatedChildren | undefined;
    const grants = new BrowserSessionGrants({
      now: Date.now,
      uuid: () => crypto.randomUUID(),
      isLocalWindow: () => true,
      canReview: () => true,
      targets: () => [{ target, revision: "one" }],
      current: () => ({ target, revision: "one" }),
      profileLabel: async () => "Personal",
      record: () => {},
      onRevoked: (id) => {
        void children?.revoke(id);
      },
    });
    let strict: () => boolean = () => false;
    let pageToolsEnabled = true;
    children = new BrowserDelegatedChildren({
      runtime,
      grants,
      pageToolsEnabled: () => pageToolsEnabled,
      strict: () => strict(),
      now: Date.now,
      uuid: () => crypto.randomUUID(),
      recordExternalContentIngestion: () => ({
        kind: "ignored" as const,
        reason: "not-tainting" as const,
      }),
    });
    const tools = children.tools({
      target,
      ...(kind === "child"
        ? { strictThreadId: parentThreadId }
        : {
            executionId: "90000000-0000-4000-8000-000000000021",
            contentThreadId: decodeBrowserThreadId(parentThreadId),
          }),
      executionPolicy: "approval-gated",
      current: () => target,
    });
    const callTool = () =>
      tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "page-tool-call", name: "filter", arguments: {} }),
      });
    const calls = () => act.mock.calls.filter(([, request]) => request.kind === "page-tool-call");
    try {
      const review = await grants.execute(windowId, reviewCommand);
      if (review.kind !== "browser-session-review") throw Error("Expected review");
      const granted = await grants.execute(windowId, { kind: "grant", reviewId: review.reviewId });
      if (granted.kind !== "browser-session-granted") throw Error("Expected grant");
      expect(
        await tools.execute({
          name: "octant_browser",
          inputJson: JSON.stringify({
            operation: "navigate",
            url: "https://example.com/shop",
            profile: "personal",
          }),
        }),
      ).toMatchObject({ isError: false });

      expect(await callTool()).toMatchObject({ isError: false });
      expect(calls()).toHaveLength(1);

      pageToolsEnabled = false;
      expect(await callTool()).toMatchObject({
        isError: true,
        result: { error: "browser-page-tools-disabled" },
      });
      expect(calls()).toHaveLength(1);
      pageToolsEnabled = true;

      // Under Strict the call asks, and nobody is there to answer.
      strict = () => true;
      expect(await callTool()).toMatchObject({ isError: true });
      // A Strict that cannot be read counts as Strict.
      strict = () => {
        throw new Error("Strict is unreadable");
      };
      expect(await callTool()).toMatchObject({ isError: true });
      expect(calls()).toHaveLength(1);
    } finally {
      await tools.close?.();
      grants.close();
      await children.close();
    }
  },
);
