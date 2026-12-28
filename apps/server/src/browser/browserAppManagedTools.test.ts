import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserProfileChoice } from "@octant/contracts/project-browser";
import { browserAgentAvailability, browserTransferRemembered } from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import {
  decodeToolActionAuthority,
  type BrowserAutomationSnapshot,
  type ToolActionAuthority,
} from "@octant/contracts";
import { createBrowserAppManagedTools, type BrowserModelBinding } from "./browserAppManagedTools";
import { BrowserToolApprovalService } from "./browserToolApprovalService";
import { BROWSER_TOOL_DEFINITION, BROWSER_TOOL_HELP } from "./browserToolDefinition";
import { BrowserFlowRecorder, browserToolInputRecord, flowDecision } from "./browserFlows";
import {
  BROWSER_OPERATION_EFFECT,
  parseBrowserToolInput,
  runBrowserToolSteps,
} from "./browserToolOperations";
import { BROWSER_CALL_OF_EACH_OPERATION } from "./browserToolPlanCalls.test-support";

const windowId = "10000000-0000-4000-8000-000000000001" as never;
const threadId = "20000000-0000-4000-8000-000000000001" as never;
const modelId = "model-a";
const authority = {
  hostId: "30000000-0000-4000-8000-000000000001",
  mode: "chat",
  providerInstanceId: "40000000-0000-4000-8000-000000000001",
  extension: { kind: "core" },
} as unknown as ToolActionAuthority;

function snapshot(overrides: Partial<BrowserAutomationSnapshot> = {}): BrowserAutomationSnapshot {
  return { status: "ready", threadId, evidence: [], ...overrides } as BrowserAutomationSnapshot;
}

describe("createBrowserAppManagedTools", () => {
  it.each([[], ["octant_browser"], ["octant_terminal"]])(
    "offers Browser exactly when its reported constraints admit it: %j",
    (...toolConstraints) => {
      const tools = createBrowserAppManagedTools({
        windowId,
        threadId,
        mode: "work",
        modelId,
        resolveModelId: () => modelId,
        modelBindings: new Map(),
        executionPolicy: "approval-gated",
        toolConstraints,
        resolveAuthority: () => authority,
        browser: {
          inspectThread: () => snapshot(),
          create: vi.fn(),
          act: vi.fn(),
          releaseThread: vi.fn(),
        },
        uuid: () => "80000000-0000-4000-8000-000000000001",
      });
      const reported = browserAgentAvailability({
        toolTransport: true,
        hostLendsBrowser: true,
        toolConstraints,
        readOnly: false,
      });
      expect(tools.definitions.some((definition) => definition.name === "octant_browser")).toBe(
        reported.status === "available",
      );
    },
  );
  it("offers Chat browser on demand and keeps approval separate from filesystem tools", async () => {
    const create = vi.fn(async () =>
      snapshot({
        status: "running",
        context: {
          contextId: "50000000-0000-4000-8000-000000000001" as never,
          threadId,
          actionId: "60000000-0000-4000-8000-000000000001" as never,
          correlationId: "70000000-0000-4000-8000-000000000001" as never,
          authority,
          policy: {
            profileMode: "isolated",
            allowedOrigins: ["https://example.com"],
            credentialFieldProtection: true,
            maxConcurrentTabs: 8,
            sessionTimeoutMs: 600_000,
          },
          state: "active",
          createdAt: "2026-09-09T10:00:00.000Z" as never,
        },
      }),
    );
    const act = vi.fn(async () =>
      snapshot({ status: "running", observation: { revision: 7 } as never }),
    );
    const approval = vi.fn(async () => "approved" as const);
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => snapshot(),
        create,
        act,
        releaseThread: vi.fn(async () => snapshot()),
      },
      approvals: { request: approval } as never,
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    expect(tools.definitions.map((definition) => definition.name)).toEqual(["octant_browser"]);
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "navigate",
        url: "https://example.com/path",
        profile: "personal",
      }),
    });
    expect(result).toMatchObject({
      isError: false,
      result: { page: { observationRevision: 7 } },
    });
    expect(approval).toHaveBeenCalledWith(
      expect.objectContaining({ origin: "https://example.com" }),
    );
    expect(create).toHaveBeenCalledOnce();
  });

  it("names the agent as the actor when its Browser stop ends a page", async () => {
    const releaseThread = vi.fn(async () => snapshot());
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "code",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: { inspectThread: () => snapshot(), create: vi.fn(), act: vi.fn(), releaseThread },
      approvals: { request: vi.fn() } as never,
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "stop" }),
    });
    expect(releaseThread).toHaveBeenCalledWith(
      windowId,
      threadId,
      "agent",
      expect.objectContaining({ kind: "agent", threadId: String(threadId) }),
    );
  });

  it("opens a remembered origin in a new context without asking again", async () => {
    const create = vi.fn(async () =>
      snapshot({
        status: "running",
        context: {
          contextId: "50000000-0000-4000-8000-000000000001" as never,
          threadId,
          actionId: "60000000-0000-4000-8000-000000000001" as never,
          correlationId: "70000000-0000-4000-8000-000000000001" as never,
          authority,
          policy: {
            profileMode: "isolated",
            allowedOrigins: ["https://example.com"],
            credentialFieldProtection: true,
            maxConcurrentTabs: 8,
            sessionTimeoutMs: 600_000,
          },
          state: "active",
          createdAt: "2026-09-09T10:00:00.000Z" as never,
        },
      }),
    );
    const act = vi.fn(async () =>
      snapshot({ status: "running", observation: { revision: 7 } as never }),
    );
    const approval = vi.fn(async () => "approved" as const);
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => snapshot(),
        create,
        act,
        releaseThread: vi.fn(async () => snapshot()),
      },
      approvals: { request: approval, isRemembered: () => true } as never,
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "navigate", url: "https://example.com/path" }),
    });
    expect(result).toMatchObject({
      isError: false,
      result: { page: { observationRevision: 7 } },
    });
    expect(approval).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledOnce();
  });

  it("keeps the active context's approved model binding across turn tool sets", async () => {
    const contextId = "50000000-0000-4000-8000-000000000009";
    const modelBindings = new Map<string, BrowserModelBinding>([
      [contextId, { modelId, authority }],
    ]);
    const approval = vi.fn(async () => "approved" as const);
    const observed = snapshot({
      context: {
        contextId,
        threadId,
        authority,
        state: "active",
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 8,
          sessionTimeoutMs: 600_000,
        },
      } as never,
    });
    const act = vi.fn(async () => observed);
    const make = () =>
      createBrowserAppManagedTools({
        windowId,
        threadId,
        mode: "chat",
        modelId,
        resolveModelId: () => modelId,
        modelBindings,
        executionPolicy: "approval-gated",
        resolveAuthority: () => authority,
        browser: {
          inspectThread: () => observed,
          create: vi.fn(async () => snapshot()),
          act,
          releaseThread: vi.fn(async () => snapshot()),
        },
        approvals: { request: approval } as never,
        uuid: () => crypto.randomUUID(),
      });
    for (const tools of [make(), make()]) {
      expect(
        await tools.execute({ name: "octant_browser", inputJson: '{"operation":"read-page"}' }),
      ).toMatchObject({ isError: false });
    }
    expect(act).toHaveBeenCalledTimes(2);
    expect(approval).not.toHaveBeenCalled();
  });

  it("does not start a context when approval is unavailable or Chat is in Plan", async () => {
    const create = vi.fn(async () => snapshot());
    const make = (executionPolicy: "approval-gated" | "plan" = "approval-gated") =>
      createBrowserAppManagedTools({
        windowId,
        threadId,
        mode: "chat",
        modelId,
        resolveModelId: () => modelId,
        modelBindings: new Map(),
        executionPolicy,
        resolveAuthority: () => authority,
        browser: {
          inspectThread: () => snapshot(),
          create,
          act: vi.fn(async () => snapshot()),
          releaseThread: vi.fn(async () => snapshot()),
        },
        uuid: crypto.randomUUID,
      });
    const missing = await make().execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "navigate",
        url: "https://example.com",
        profile: "personal",
      }),
    });
    expect(missing.result).toEqual({ error: "browser-approval-required" });
    const planned = await make("plan").execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "navigate", url: "https://example.com" }),
    });
    expect(planned.result).toEqual({ error: "plan-mode-read-only" });
    expect(create).not.toHaveBeenCalled();

    const restricted = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy: "approval-gated",
      toolConstraints: ["web-search"],
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => snapshot(),
        create,
        act: vi.fn(async () => snapshot()),
        releaseThread: vi.fn(async () => snapshot()),
      },
      uuid: () => crypto.randomUUID(),
    });
    expect(restricted.definitions).toEqual([]);
    await expect(
      restricted.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "navigate", url: "https://example.com" }),
      }),
    ).resolves.toEqual({ result: { error: "tool-unavailable" }, isError: true });
    expect(create).not.toHaveBeenCalled();
  });

  it("answers help only where Browser is offered and keeps refusing effects Plan denies", async () => {
    const create = vi.fn(async () => snapshot());
    const make = (toolConstraints: ReadonlyArray<string> = []) =>
      createBrowserAppManagedTools({
        windowId,
        threadId,
        mode: "work",
        modelId,
        resolveModelId: () => modelId,
        modelBindings: new Map(),
        executionPolicy: "plan",
        toolConstraints,
        resolveAuthority: () => authority,
        browser: {
          inspectThread: () => snapshot(),
          create,
          act: vi.fn(async () => snapshot()),
          releaseThread: vi.fn(async () => snapshot()),
        },
        uuid: crypto.randomUUID,
      });
    const help = await make().execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "help" }),
    });
    expect(help.isError).toBe(false);
    expect((help.result as { help: string }).help).toContain("observationRevision");
    const planned = await make().execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "navigate", url: "https://example.com" }),
    });
    expect(planned.result).toEqual({ error: "plan-mode-read-only" });
    const denied = await make(["web-search"]).execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "help" }),
    });
    expect(denied).toEqual({ result: { error: "tool-unavailable" }, isError: true });
    expect(create).not.toHaveBeenCalled();
  });

  it("cancels a queued browser approval when the selected model changes", async () => {
    let currentModel = modelId;
    let resolveApproval: ((decision: "approved") => void) | undefined;
    const approval = vi.fn(
      () =>
        new Promise<"approved">((resolve) => {
          resolveApproval = resolve;
        }),
    );
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => currentModel,
      modelBindings: new Map(),
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => snapshot(),
        create: vi.fn(async () => snapshot()),
        act: vi.fn(async () => snapshot()),
        releaseThread: vi.fn(async () => snapshot()),
      },
      approvals: { request: approval } as never,
      uuid: () => crypto.randomUUID(),
    });

    const pending = tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "navigate",
        url: "https://example.com",
        profile: "personal",
      }),
    });
    await vi.waitFor(() => expect(approval).toHaveBeenCalledOnce());
    currentModel = "model-b";
    resolveApproval?.("approved");

    await expect(pending).resolves.toEqual({
      result: { error: "browser-model-stale" },
      isError: true,
    });
  });

  it("refuses an existing browser context after a provider model switch", async () => {
    let currentModel = modelId;
    const modelBindings = new Map<string, BrowserModelBinding>();
    let observed = snapshot();
    const create = vi.fn(async () => {
      observed = snapshot({
        status: "running",
        context: {
          contextId: "50000000-0000-4000-8000-000000000002" as never,
          threadId,
          actionId: "60000000-0000-4000-8000-000000000002" as never,
          correlationId: "70000000-0000-4000-8000-000000000002" as never,
          authority,
          policy: {
            profileMode: "isolated",
            profile: { kind: "personal" },
            allowedOrigins: ["https://example.com"],
            credentialFieldProtection: true,
            maxConcurrentTabs: 8,
            sessionTimeoutMs: 600_000,
          },
          state: "active",
          createdAt: "2026-09-09T10:00:00.000Z" as never,
        },
      });
      return observed;
    });
    const act = vi.fn(async () => observed);
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => currentModel,
      modelBindings,
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => observed,
        create,
        act,
        releaseThread: vi.fn(async () => snapshot()),
      },
      approvals: { request: vi.fn(async () => "approved" as const) } as never,
      uuid: () => crypto.randomUUID(),
    });

    await expect(
      tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({
          operation: "navigate",
          url: "https://example.com",
          profile: "personal",
        }),
      }),
    ).resolves.toMatchObject({ isError: false });
    currentModel = "model-b";

    await expect(
      tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "read-page" }),
      }),
    ).resolves.toEqual({ result: { error: "browser-model-stale" }, isError: true });
    expect(act).toHaveBeenCalledOnce();
    const freshApproval = vi.fn(async () => "approved" as const);
    const freshTools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId: "model-b",
      resolveModelId: () => currentModel,
      modelBindings,
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => observed,
        create,
        act,
        releaseThread: vi.fn(async () => snapshot()),
      },
      approvals: { request: freshApproval } as never,
      uuid: () => crypto.randomUUID(),
    });
    await expect(
      freshTools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "read-page" }),
      }),
    ).resolves.toMatchObject({ isError: false });
    expect(freshApproval).toHaveBeenCalledOnce();
    expect(act).toHaveBeenCalledTimes(2);
    await expect(
      tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "stop" }),
      }),
    ).resolves.toMatchObject({ isError: false });
  });

  it("refuses an old factory when the provider changes under the same model name", async () => {
    let currentAuthority = authority;
    const approval = vi.fn(async () => "approved" as const);
    const create = vi.fn(async () => snapshot());
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map<string, BrowserModelBinding>(),
      executionPolicy: "approval-gated",
      resolveAuthority: () => currentAuthority,
      browser: {
        inspectThread: () => snapshot(),
        create,
        act: vi.fn(async () => snapshot()),
        releaseThread: vi.fn(async () => snapshot()),
      },
      approvals: { request: approval } as never,
      uuid: () => crypto.randomUUID(),
    });
    currentAuthority = {
      ...authority,
      providerInstanceId: "40000000-0000-0000-0000-000000000002",
    } as ToolActionAuthority;

    await expect(
      tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "navigate", url: "https://example.com" }),
      }),
    ).resolves.toEqual({ result: { error: "browser-authority-stale" }, isError: true });
    expect(approval).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe("browser diagnostics reach the provider-facing result", () => {
  // The fields travel runtime -> observation -> automation service -> this
  // conversion -> provider, and every one of those is a place they can be
  // dropped. A drop here is invisible downstream: the provider receives a
  // perfectly valid observation that simply carries no diagnostic evidence,
  // so nothing fails and the agent answers from a blank. The automation
  // service boundary had exactly this defect and no test covered it.
  const diagnosticsObservation = {
    revision: 11,
    consoleErrors: [{ text: "Uncaught TypeError", url: "https://example.com/app.js" }],
    failedRequests: [
      { url: "https://example.com/api", method: "POST", failure: "net::ERR_FAILED" },
    ],
  };

  // A non-navigate operation only proceeds against an existing active context,
  // so the inspection has to describe one rather than an empty thread.
  function activeContext() {
    return {
      contextId: "50000000-0000-4000-8000-000000000001" as never,
      threadId,
      actionId: "60000000-0000-4000-8000-000000000001" as never,
      correlationId: "70000000-0000-4000-8000-000000000001" as never,
      authority,
      policy: {
        profileMode: "isolated" as const,
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 8,
        sessionTimeoutMs: 600_000,
      },
      state: "active" as const,
      createdAt: "2026-09-09T10:00:00.000Z" as never,
    };
  }

  function toolsFor(
    observation: unknown,
    act?: Parameters<typeof createBrowserAppManagedTools>[0]["browser"]["act"],
    pageToolsEnabled?: () => boolean,
  ) {
    const running = snapshot({
      status: "running",
      context: activeContext(),
      observation: observation as never,
    });
    return createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: {
        ...(pageToolsEnabled === undefined ? {} : { pageToolsEnabled }),
        inspectThread: () => running,
        create: vi.fn(async () => running),
        act: act ?? vi.fn(async () => running),
        releaseThread: vi.fn(async () => running),
      },
      approvals: { request: vi.fn(async () => "approved" as const) } as never,
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
  }

  it("keeps the folder turn cancellation signal through the download port", async () => {
    const workAuthority = decodeToolActionAuthority({
      ...authority,
      mode: "work",
      projectId: "80000000-0000-4000-8000-000000000022",
    });
    const context = { ...activeContext(), authority: workAuthority };
    const running = snapshot({ status: "running", context });
    const saveDownload = vi.fn(async () => ({
      status: "saved" as const,
      path: "downloads/report.txt",
      sizeBytes: 4,
      mediaType: "text/plain",
    }));
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "work",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map([[String(context.contextId), { modelId, authority: workAuthority }]]),
      executionPolicy: "approval-gated",
      resolveAuthority: () => workAuthority,
      uploadRoot: () => "/workspace",
      browser: {
        inspectThread: () => running,
        create: vi.fn(async () => running),
        act: vi.fn(async () => running),
        releaseThread: vi.fn(async () => running),
        saveDownload,
      },
      approvals: { request: vi.fn(async () => "approved" as const) } as never,
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    const abort = new AbortController();
    expect(
      await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "download-save", downloadId: "d1" }),
        signal: abort.signal,
      }),
    ).toMatchObject({ isError: false });
    expect(saveDownload).toHaveBeenCalledWith(
      expect.objectContaining({
        signal: abort.signal,
        workspaceRoot: "/workspace",
        downloadId: "d1",
      }),
    );
  });

  it("refuses every call while the person has the page, but still lets stop release it", async () => {
    const act = vi.fn(async () => snapshot());
    const releaseThread = vi.fn(async () => snapshot());
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => snapshot({ context: activeContext(), waitingForPerson: "take-over" }),
        create: vi.fn(),
        act,
        releaseThread,
      },
      approvals: { request: vi.fn(async () => "approved" as const) } as never,
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    for (const input of [{ operation: "snapshot" }, { operation: "click", selector: "#go" }]) {
      const held = await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify(input),
      });
      expect(held.isError).toBe(true);
      expect(held.result).toMatchObject({
        error: "browser-person-took-over",
        message: expect.stringMatching(/took over/),
      });
    }
    expect(act).not.toHaveBeenCalled();
    await tools.execute({ name: "octant_browser", inputJson: '{"operation":"stop"}' });
    expect(releaseThread).toHaveBeenCalledOnce();
  });

  it("answers a call the service refused because the person took over while it was queued as the hold", async () => {
    const held = vi.fn(async () =>
      snapshot({
        status: "running",
        context: activeContext(),
        waitingForPerson: "take-over",
        failure: {
          category: "unavailable",
          message: "The person took over the page, so this call did not run.",
        },
      }),
    );
    const tools = toolsFor({ revision: 1 }, held);
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: '{"operation":"click","selector":"#go"}',
    });
    expect(result.isError).toBe(true);
    expect(result.result).toMatchObject({ error: "browser-person-took-over" });
  });

  it("stops a batch at the step that hand-back answered with a fresh snapshot", async () => {
    const note =
      "The person took the page and handed it back, so your call did not run. This is a fresh snapshot of the page now.";
    const run = vi.fn(async (step: { operation: string }) =>
      step.operation === "click"
        ? { result: { status: "running", note, page: { snapshot: "- button" } }, isError: false }
        : { result: { status: "running", page: { changed: "ok" } }, isError: false },
    );
    const answer = await runBrowserToolSteps(
      [{ operation: "type" }, { operation: "click" }, { operation: "type" }] as never,
      run as never,
    );
    expect(run).toHaveBeenCalledTimes(2);
    expect(answer.isError).toBe(false);
    expect(answer.result).toMatchObject({
      note,
      stoppedAtStep: 2,
      steps: [
        { step: 1, operation: "type" },
        { step: 2, operation: "click" },
      ],
    });
  });

  it("says in one line that the person used the page, and in the handed-back case that the call did not run", async () => {
    for (const [used, text] of [
      ["used", /person used the page since you last looked/],
      ["handed-back", /handed it back, so your call did not run/],
    ] as const) {
      const tools = toolsFor(
        { revision: 3 },
        vi.fn(async () =>
          snapshot({
            status: "running",
            context: activeContext(),
            observation: { revision: 3 } as never,
            personUsedPage: used,
          }),
        ),
      );
      const result = await tools.execute({
        name: "octant_browser",
        inputJson: '{"operation":"read-page"}',
      });
      expect(result.result).toMatchObject({ note: expect.stringMatching(text) });
    }
  });

  it.each([
    "data:text/html;base64,aGVsbG8=",
    "data:image/png;base64,%%%",
    `data:image/png;base64,${"A".repeat(1_600 * 1024)}`,
  ])(
    "refuses an invalid or oversized screenshot without returning image bytes",
    async (screenshotDataUrl) => {
      const tools = toolsFor({ revision: 12, screenshotDataUrl });
      const result = await tools.execute({
        name: "octant_browser",
        inputJson: '{"operation":"screenshot"}',
      });
      expect(result).toMatchObject({
        isError: true,
        result: { error: "browser-screenshot-unavailable" },
      });
      expect(result.images).toBeUndefined();
    },
  );

  it("returns screenshots as image blocks without duplicating bytes in text", async () => {
    const tools = toolsFor({ revision: 12, screenshotDataUrl: "data:image/png;base64,aGVsbG8=" });
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: '{"operation":"screenshot"}',
    });
    expect(result).toMatchObject({
      images: [{ mimeType: "image/png", data: "aGVsbG8=" }],
      isError: false,
    });
    expect(JSON.stringify(result.result)).not.toContain("aGVsbG8=");
  });

  it("names the agent as the one asking for the screenshot the host may keep", async () => {
    const act = vi.fn(async () =>
      snapshot({
        status: "running",
        context: activeContext(),
        observation: { revision: 12, screenshotDataUrl: "data:image/png;base64,aGVsbG8=" } as never,
      }),
    );
    const tools = toolsFor({ revision: 11 }, act);
    await tools.execute({ name: "octant_browser", inputJson: '{"operation":"screenshot"}' });
    expect(act).toHaveBeenCalledWith(expect.objectContaining({ capturedBy: "agent" }));
  });

  it("returns the screenshot and says when the thread did not keep a capture of it", async () => {
    const tools = toolsFor({
      revision: 12,
      screenshotDataUrl: "data:image/png;base64,aGVsbG8=",
      capture: { status: "not-kept", reason: "unavailable" },
    });
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: '{"operation":"screenshot"}',
    });
    expect(result).toMatchObject({
      images: [{ mimeType: "image/png", data: "aGVsbG8=" }],
      isError: false,
      result: { page: { captureNotKept: "unavailable" } },
    });
    expect(JSON.stringify(result.result)).not.toContain("captureId");
  });

  it("returns the id of the capture the thread kept so a Canvas design can name it", async () => {
    const captureId = "6f1c2f0e-8a58-4c53-9a1b-3a4f0f6f7a10";
    const tools = toolsFor({
      revision: 12,
      screenshotDataUrl: "data:image/png;base64,aGVsbG8=",
      capture: { status: "kept", captureId },
    } as never);
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: '{"operation":"screenshot"}',
    });
    expect(result).toMatchObject({ isError: false, result: { page: { captureId } } });
    expect(JSON.stringify(result.result)).not.toContain("captureNotKept");
  });

  it("passes what the page logged and failed to load through to the result", async () => {
    const tools = toolsFor(diagnosticsObservation);
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "diagnostics" }),
    });
    expect(result).toMatchObject({
      isError: false,
      result: {
        page: {
          consoleErrors: [{ text: "Uncaught TypeError", url: "https://example.com/app.js" }],
          failedRequests: [
            { url: "https://example.com/api", method: "POST", failure: "net::ERR_FAILED" },
          ],
        },
      },
    });
  });

  it("omits page tools by default and refuses old calls when the person turns them off", async () => {
    const act = vi.fn();
    const ordinary = toolsFor({ revision: 1 }, act);
    const help = (tools: typeof ordinary) =>
      tools.execute({ name: "octant_browser", inputJson: '{"operation":"help"}' });
    expect(JSON.stringify(ordinary.definitions)).not.toMatch(
      /page-tools|page-tool-call|"arguments"/,
    );
    expect(JSON.stringify(await help(ordinary))).not.toMatch(/page-tools|page-tool-call|WebMCP/);

    let enabled = true;
    const existing = toolsFor({ revision: 1 }, act, () => enabled);
    expect(existing.definitions).toEqual([BROWSER_TOOL_DEFINITION]);
    expect(JSON.stringify(await help(existing))).toContain("page-tool-call");
    enabled = false;
    expect(JSON.stringify(await help(existing))).not.toContain("page-tool-call");
    for (const tools of [ordinary, existing]) {
      for (const operation of ["page-tools", "page-tool-call"] as const) {
        expect(
          await tools.execute({
            name: "octant_browser",
            inputJson: JSON.stringify(BROWSER_CALL_OF_EACH_OPERATION[operation]),
          }),
        ).toMatchObject({ isError: true, result: { error: "browser-page-tools-disabled" } });
      }
    }
    expect(
      await existing.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({
          operation: "steps",
          steps: [{ operation: "page-tools" }, { operation: "snapshot" }],
        }),
      }),
    ).toMatchObject({
      isError: true,
      result: { failedStep: { step: 1, answer: { error: "browser-page-tools-disabled" } } },
    });
    expect(act).not.toHaveBeenCalled();
  });

  it("advertises exactly the operations it accepts", async () => {
    // An operation in the advertised enum with no parser case is an
    // agent-visible trap: the model is told it may ask for something and the
    // call comes back as an input refusal it cannot tell apart from its own
    // typo. Diagnostics changed both sides together, and nothing held them
    // together, so this asserts the agreement rather than the two lists.
    const advertised = (
      BROWSER_TOOL_DEFINITION.inputSchema as {
        properties: { operation: { enum: ReadonlyArray<string> } };
      }
    ).properties.operation.enum;
    expect(advertised.length).toBeGreaterThan(0);

    // The least input each operation accepts, so a refusal can only come from
    // the operation itself rather than a missing field.
    const minimalInput: Readonly<Record<string, unknown>> = {
      status: {},
      navigate: { url: "https://example.com/" },
      snapshot: {},
      hover: { selector: "#go" },
      select: { selector: "#size", value: "L" },
      drag: { selector: "#card", toSelector: "#done" },
      upload: { selector: "#file", files: ["report.pdf"] },
      dialog: { action: "accept" },
      "tab-list": {},
      "tab-open": {},
      "tab-switch": { tabId: "t1" },
      "tab-close": { tabId: "t2" },
      steps: { steps: [{ operation: "snapshot" }] },
      "flow-save": { name: "Check the form" },
      "flow-list": {},
      "flow-run": { name: "Check the form" },
      "record-start": {},
      "record-stop": {},
      resize: { width: 390, height: 844 },
      "sign-in": { reason: "The dashboard needs your account." },
      "run-script": { source: "42", expectedObservationRevision: 1 },
      "download-save": { downloadId: "d1" },
      "read-page": {},
      click: { selector: "#go" },
      type: { selector: "#name", text: "octant" },
      "type-secret": { selector: "#password", handle: "handle-1" },
      press: { key: "Enter" },
      scroll: {},
      wait: { selector: "#go" },
      screenshot: {},
      diagnostics: {},
      audit: { kind: "accessibility" },
      "page-tools": {},
      "page-tool-call": { name: "search", arguments: { q: "shoes" } },
      stop: {},
      help: {},
    };

    const tools = toolsFor({ revision: 1 }, undefined, () => true);
    for (const operation of advertised) {
      const required = minimalInput[operation];
      expect(required, `no minimal input for advertised operation ${operation}`).toBeDefined();
      const result = await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation, ...(required as object) }),
      });
      expect(result, `advertised operation ${operation} was refused as input`).not.toMatchObject({
        result: { error: "invalid-browser-input" },
      });
    }
  });

  it("asks the page for the audit it names and passes the shaped answer through", async () => {
    const audit = {
      kind: "accessibility",
      findings: [
        {
          rule: "field-name",
          severity: "serious",
          message: "Form field has no label.",
          ref: "e3",
          role: "textbox",
        },
      ],
      found: [{ rule: "field-name", count: 1 }],
      notRun: [],
      contrastNotMeasured: 0,
      framesNotAudited: 0,
      truncated: false,
    };
    const running = snapshot({
      status: "running",
      context: activeContext(),
      observation: { revision: 4, audit } as never,
    });
    const act = vi.fn(async () => running);
    const result = await toolsFor({ revision: 4, audit }, act).execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "audit", kind: "accessibility" }),
    });
    expect(act).toHaveBeenCalledWith(
      expect.objectContaining({
        request: expect.objectContaining({ kind: "audit", auditKind: "accessibility" }),
      }),
    );
    expect(result).toMatchObject({ isError: false, result: { page: { audit } } });
  });

  it("refuses an audit that names no known audit or asks for more than the audit", async () => {
    const act = vi.fn();
    const tools = toolsFor({ revision: 1 }, act);
    for (const input of [
      { operation: "audit" },
      { operation: "audit", kind: "seo" },
      { operation: "audit", kind: "performance", include: ["snapshot"] },
      { operation: "audit", kind: "performance", reload: true },
    ]) {
      const result = await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify(input),
      });
      expect(result.result).toMatchObject({
        error: "invalid-browser-input",
        message: expect.any(String),
      });
    }
    expect(act).not.toHaveBeenCalled();
  });

  it("admits an audit in Plan exactly as it admits diagnostics, since both only read the open page", async () => {
    const act = vi.fn(async () => snapshot());
    const running = snapshot({ status: "running", context: activeContext() });
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "work",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy: "plan",
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => running,
        create: vi.fn(async () => running),
        act,
        releaseThread: vi.fn(async () => running),
      },
      approvals: { request: vi.fn(async () => "approved" as const) } as never,
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    for (const input of [
      { operation: "diagnostics" },
      { operation: "audit", kind: "performance" },
    ]) {
      const result = await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify(input),
      });
      expect(result.isError).toBe(false);
    }
    expect(act.mock.calls.map((call) => (call as unknown[])[0])).toMatchObject([
      { request: { kind: "observe-diagnostics" } },
      { request: { kind: "audit", auditKind: "performance" } },
    ]);
  });

  it("omits the diagnostics rather than inventing an empty list", async () => {
    // Absent and empty are different claims: an empty array tells the agent the
    // page was clean, which an ordinary observation never asserted.
    const tools = toolsFor({ revision: 12 });
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "diagnostics" }),
    });
    const page = (result as { result?: { page?: Record<string, unknown> } }).result?.page;
    expect(page).toBeDefined();
    expect(page?.consoleErrors).toBeUndefined();
    expect(page?.failedRequests).toBeUndefined();
  });
});

describe("octant_browser profile argument", () => {
  const projectId = "90000000-0000-4000-8000-000000000001";
  const workAuthority = {
    hostId: "30000000-0000-4000-8000-000000000001",
    mode: "work",
    projectId,
    rootId: "31000000-0000-4000-8000-000000000001",
    providerInstanceId: "40000000-0000-4000-8000-000000000001",
    extension: { kind: "core" },
  } as unknown as ToolActionAuthority;
  const activeContext = (profile?: unknown) =>
    snapshot({
      status: "running",
      context: {
        contextId: "50000000-0000-4000-8000-000000000001" as never,
        threadId,
        actionId: "60000000-0000-4000-8000-000000000001" as never,
        correlationId: "70000000-0000-4000-8000-000000000001" as never,
        authority: workAuthority,
        policy: {
          profileMode: "isolated",
          ...(profile === undefined ? {} : { profile }),
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 8,
          sessionTimeoutMs: 600_000,
        },
        state: "active",
        createdAt: "2026-10-31T10:00:00.000Z" as never,
      } as never,
    });

  function fixture(
    options: {
      readonly defaultProfile?: BrowserProfileChoice;
      readonly paired?: boolean;
      readonly restrictedDevice?: boolean;
      readonly remembered?: (origin: string, profile: unknown) => boolean;
      readonly unattended?: boolean;
      readonly profileCaller?: "terminal-grant";
      readonly inspect?: BrowserAutomationSnapshot;
      readonly modelBindings?: Map<string, BrowserModelBinding>;
      readonly fullAccess?: boolean;
      readonly plan?: boolean;
      readonly uploadRoot?: string;
      readonly page?: AbortSignal;
      readonly strict?: boolean | (() => boolean);
      readonly inPlan?: () => boolean;
      readonly rememberedTransfers?: ReadonlyArray<{
        readonly direction: string;
        readonly origin: string;
        readonly workspaceRoot: string;
        readonly profile?: unknown;
        readonly privatePage?: true;
      }>;
    } = {},
  ) {
    const create = vi.fn(
      async (input: { policy: { profile?: unknown; allowedOrigins: ReadonlyArray<string> } }) =>
        activeContext(input.policy.profile),
    );
    const page = options.page;
    const releaseThread = vi.fn(async () => snapshot());
    const act = vi.fn(
      async (_input: { readonly holdDownloads?: boolean; readonly fullAccess?: true }) =>
        snapshot({ status: "running", observation: { revision: 3 } as never }),
    );
    const request = vi.fn(async (_input: unknown) => "approved" as const);
    const saveDownload = vi.fn(
      async (input: {
        readonly fullAccess?: true;
        readonly ask: (facts: never, origin: string) => Promise<string>;
      }) => {
        const answer = await input.ask(
          { name: "report.pdf", sizeBytes: 4, mediaType: "application/pdf" } as never,
          "https://example.com",
        );
        return answer === "approved"
          ? {
              status: "saved" as const,
              path: "downloads/report.pdf",
              sizeBytes: 4,
              mediaType: "application/pdf",
            }
          : { status: "refused" as const, error: `browser-download-${answer}` };
      },
    );
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "work",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: options.modelBindings ?? new Map(),
      resolveTaskProfile: () => options.defaultProfile,
      ...(options.uploadRoot === undefined ? {} : { uploadRoot: () => options.uploadRoot }),
      executionPolicy: options.plan === true ? "plan" : "approval-gated",
      ...(options.fullAccess === undefined
        ? {}
        : { fullAccess: () => options.fullAccess === true }),
      ...(options.strict === undefined
        ? {}
        : {
            strict:
              typeof options.strict === "function" ? options.strict : () => options.strict === true,
          }),
      ...(options.inPlan === undefined ? {} : { inPlan: options.inPlan }),
      resolveAuthority: () => workAuthority,
      browser: {
        inspectThread: () => options.inspect ?? snapshot(),
        create: create as never,
        act: act as never,
        releaseThread,
        saveDownload: saveDownload as never,
        ...(page === undefined
          ? {}
          : { holdForAsk: () => ({ release: () => undefined, signal: page }) }),
      },
      approvals: {
        request,
        isRemembered: (origin: string, profile: unknown) =>
          options.remembered?.(origin, profile) === true,
        isTransferRemembered: (transfer: never) =>
          browserTransferRemembered((options.rememberedTransfers ?? []) as never, transfer),
        isUnattendedScope: () => options.unattended === true,
        isPairedDevice: () => options.paired === true,
        ...(options.restrictedDevice === undefined
          ? {}
          : { isRestrictedDevice: () => options.restrictedDevice === true }),
      } as never,
      ...(options.profileCaller === undefined ? {} : { profileCaller: options.profileCaller }),
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    const run = (input: Record<string, unknown>) =>
      tools.execute({ name: "octant_browser", inputJson: JSON.stringify(input) });
    return { create, act, request, releaseThread, saveDownload, run };
  }

  /** A Project folder holding one file, beside a file that is outside it. */
  async function projectFolder() {
    const folder = await realpath(await mkdtemp(join(tmpdir(), "octant-work-upload-")));
    const workspace = join(folder, "workspace");
    await mkdir(workspace);
    await writeFile(join(workspace, "report.txt"), "report");
    await writeFile(join(folder, "outside.txt"), "outside");
    return { folder, workspace };
  }
  const openPage = (profile?: unknown) => {
    const open = activeContext(profile);
    return {
      ...open,
      observation: { url: "https://example.com/a", revision: 3 },
    } as never as BrowserAutomationSnapshot;
  };
  const boundPage = () =>
    new Map([["50000000-0000-4000-8000-000000000001", { modelId, authority: workAuthority }]]);

  it("uploads a Project file unasked at Full access", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      const { run, act, request } = fixture({
        fullAccess: true,
        uploadRoot: workspace,
        inspect: openPage(),
        modelBindings: boundPage(),
      });

      const result = await run({ operation: "upload", ref: "e1", files: ["report.txt"] });

      expect(result.isError).toBe(false);
      expect(request).not.toHaveBeenCalled();
      expect(act).toHaveBeenCalledWith(
        expect.objectContaining({ uploadFiles: [expect.stringMatching(/report\.txt$/u)] }),
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("refuses an upload from outside the Project's folder at Full access without asking or sending", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      const { run, act, request } = fixture({
        fullAccess: true,
        uploadRoot: workspace,
        inspect: openPage(),
        modelBindings: boundPage(),
      });

      for (const outside of ["../outside.txt", join(folder, "outside.txt")]) {
        expect(await run({ operation: "upload", ref: "e1", files: [outside] })).toEqual({
          result: { error: "upload-outside-workspace" },
          isError: true,
        });
      }
      expect(request).not.toHaveBeenCalled();
      expect(act).not.toHaveBeenCalled();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("still asks about each upload below Full access, and sends nothing the person denies", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      const { run, act, request } = fixture({
        uploadRoot: workspace,
        inspect: openPage(),
        modelBindings: boundPage(),
      });
      request.mockResolvedValueOnce("denied" as never);

      expect(await run({ operation: "upload", ref: "e1", files: ["report.txt"] })).toEqual({
        result: { error: "browser-upload-denied" },
        isError: true,
      });
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: "https://example.com",
          upload: [expect.objectContaining({ name: "report.txt", sizeBytes: 6 })],
        }),
      );
      expect(act).not.toHaveBeenCalled();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  // Browser questions have no expiry, so the page's own end must withdraw one;
  // otherwise it stays listed and a late Approve only meets a stale page.
  const closesWhileAsked = (page: AbortController) => async (input: unknown) => {
    page.abort();
    const signal = (input as { readonly signal?: AbortSignal }).signal;
    return (signal?.aborted === true ? "cancelled" : "approved") as never;
  };

  it("withdraws a site approval for the open page when the page closes", async () => {
    const page = new AbortController();
    const { run, act, request } = fixture({
      inspect: openPage({ kind: "personal" }),
      page: page.signal,
    });
    request.mockImplementationOnce(closesWhileAsked(page));

    expect(await run({ operation: "snapshot" })).toEqual({
      result: { error: "browser-approval-cancelled" },
      isError: true,
    });
    expect(act).not.toHaveBeenCalled();
  });

  it("withdraws a sign-in hand-off when its page closes", async () => {
    const page = new AbortController();
    const open = openPage();
    const { run, request } = fixture({
      inspect: {
        ...open,
        context: { ...open.context, presentation: "native-live" },
      } as never as BrowserAutomationSnapshot,
      modelBindings: boundPage(),
      page: page.signal,
    });
    request.mockImplementationOnce(closesWhileAsked(page));

    expect(await run({ operation: "sign-in" })).toEqual({
      result: { error: "browser-sign-in-cancelled" },
      isError: true,
    });
  });

  it("withdraws an upload question when its page closes, and sends nothing", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      const page = new AbortController();
      const { run, act, request } = fixture({
        uploadRoot: workspace,
        inspect: openPage(),
        modelBindings: boundPage(),
        page: page.signal,
      });
      request.mockImplementationOnce(async (input: unknown) => {
        page.abort();
        const signal = (input as { readonly signal?: AbortSignal }).signal;
        return (signal?.aborted === true ? "cancelled" : "approved") as never;
      });

      expect(await run({ operation: "upload", ref: "e1", files: ["report.txt"] })).toMatchObject({
        isError: true,
      });
      expect(act).not.toHaveBeenCalled();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("saves a download unasked at Full access and holds downloads whatever the switch says", async () => {
    const { run, act, request, saveDownload } = fixture({
      fullAccess: true,
      uploadRoot: "/workspace",
      inspect: openPage(),
      modelBindings: boundPage(),
    });

    expect(await run({ operation: "download-save", downloadId: "d1" })).toMatchObject({
      isError: false,
      result: { saved: "downloads/report.pdf" },
    });
    expect(request).not.toHaveBeenCalled();
    expect(saveDownload).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceRoot: "/workspace", fullAccess: true }),
    );

    await run({ operation: "click", ref: "e1" });
    expect(act).toHaveBeenCalledWith(
      expect.objectContaining({ holdDownloads: true, fullAccess: true }),
    );
  });

  it("saves a download an action started straight into the workspace at Full access, and reports where it landed", async () => {
    const { run, act, request, saveDownload } = fixture({
      fullAccess: true,
      uploadRoot: "/workspace",
      inspect: openPage(),
      modelBindings: boundPage(),
    });
    act.mockResolvedValueOnce(
      snapshot({
        status: "running",
        observation: {
          revision: 3,
          downloads: [
            {
              state: "held",
              downloadId: "d1",
              name: "report.pdf",
              sizeBytes: 4,
              mediaType: "application/pdf",
            },
            { state: "refused", name: "huge.bin", reason: "too-large" },
          ],
        } as never,
      }),
    );

    const answer = await run({ operation: "click", ref: "e1" });
    expect(answer).toMatchObject({
      isError: false,
      result: {
        page: {
          downloads: [
            { state: "refused", name: "huge.bin", reason: "too-large" },
            {
              state: "saved",
              name: "report.pdf",
              path: "downloads/report.pdf",
              sizeBytes: 4,
              mediaType: "application/pdf",
            },
          ],
        },
      },
    });
    expect(request).not.toHaveBeenCalled();
    expect(saveDownload).toHaveBeenCalledWith(
      expect.objectContaining({ downloadId: "d1", workspaceRoot: "/workspace", fullAccess: true }),
    );
  });

  it("keeps a download held for the agent's own save below Full access", async () => {
    const { run, act, saveDownload } = fixture({
      uploadRoot: "/workspace",
      inspect: openPage(),
      modelBindings: boundPage(),
    });
    const held = {
      state: "held",
      downloadId: "d1",
      name: "report.pdf",
      sizeBytes: 4,
      mediaType: "application/pdf",
    };
    act.mockResolvedValueOnce(
      snapshot({ status: "running", observation: { revision: 3, downloads: [held] } as never }),
    );

    expect(await run({ operation: "click", ref: "e1" })).toMatchObject({
      result: { page: { downloads: [held] } },
    });
    expect(saveDownload).not.toHaveBeenCalled();
  });

  it("uploads a file and saves a download with no card at Ask first when Strict is off, and the service still refuses a program", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      const { run, act, request, saveDownload } = fixture({
        strict: false,
        uploadRoot: workspace,
        inspect: openPage(),
        modelBindings: boundPage(),
      });

      expect((await run({ operation: "upload", ref: "e1", files: ["report.txt"] })).isError).toBe(
        false,
      );
      expect(act).toHaveBeenCalledWith(
        expect.objectContaining({ uploadFiles: [expect.stringMatching(/report\.txt$/u)] }),
      );
      expect(await run({ operation: "download-save", downloadId: "d1" })).toMatchObject({
        isError: false,
        result: { saved: "downloads/report.pdf" },
      });
      expect(request).not.toHaveBeenCalled();
      // Only Full access lets a program or installer be saved.
      expect(saveDownload.mock.calls[0]?.[0].fullAccess).toBeUndefined();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("refuses a click, an upload and a saved download once a folder turn enters Plan in place, even with Strict off", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      let inPlan = false;
      const { run, request } = fixture({
        strict: false,
        inPlan: () => inPlan,
        uploadRoot: workspace,
        inspect: openPage(),
        modelBindings: boundPage(),
      });
      request.mockResolvedValue("denied" as never);
      expect((await run({ operation: "upload", ref: "e1", files: ["report.txt"] })).isError).toBe(
        false,
      );
      expect(request).not.toHaveBeenCalled();

      inPlan = true;
      const refused = { result: { error: "plan-mode-read-only" }, isError: true };
      expect(await run({ operation: "click", ref: "e1" })).toEqual(refused);
      expect(await run({ operation: "upload", ref: "e1", files: ["report.txt"] })).toEqual(refused);
      expect(await run({ operation: "download-save", downloadId: "d1" })).toEqual(refused);
      expect(request).not.toHaveBeenCalled();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("asks before an upload and a saved download when Strict cannot be read", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      const { run, request } = fixture({
        strict: () => {
          throw new Error("Strict is unreadable");
        },
        uploadRoot: workspace,
        inspect: openPage(),
        modelBindings: boundPage(),
      });
      request.mockResolvedValue("denied" as never);
      expect(await run({ operation: "upload", ref: "e1", files: ["report.txt"] })).toEqual({
        result: { error: "browser-upload-denied" },
        isError: true,
      });
      expect(await run({ operation: "download-save", downloadId: "d1" })).toEqual({
        result: { error: "browser-download-denied" },
        isError: true,
      });
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("asks before an upload and a saved download under Strict below Full access", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      const { run, request } = fixture({
        strict: true,
        uploadRoot: workspace,
        inspect: openPage(),
        modelBindings: boundPage(),
      });
      request.mockResolvedValue("denied" as never);

      expect(await run({ operation: "upload", ref: "e1", files: ["report.txt"] })).toEqual({
        result: { error: "browser-upload-denied" },
        isError: true,
      });
      expect(await run({ operation: "download-save", downloadId: "d1" })).toEqual({
        result: { error: "browser-download-denied" },
        isError: true,
      });
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("asks before saving a download below Full access, where the service still refuses a program", async () => {
    const { run, act, request, saveDownload } = fixture({
      uploadRoot: "/workspace",
      inspect: openPage(),
      modelBindings: boundPage(),
    });
    request.mockResolvedValueOnce("denied" as never);

    expect(await run({ operation: "download-save", downloadId: "d1" })).toEqual({
      result: { error: "browser-download-denied" },
      isError: true,
    });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ download: expect.objectContaining({ name: "report.pdf" }) }),
    );
    expect(saveDownload.mock.calls[0]?.[0].fullAccess).toBeUndefined();

    await run({ operation: "click", ref: "e1" });
    expect(act.mock.calls[0]?.[0]).toMatchObject({ holdDownloads: true });
    expect(act.mock.calls[0]?.[0].fullAccess).toBeUndefined();
  });

  it("uploads without asking below Full access once the person always allows that site for this Project folder, and still asks for any other", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      const page = { inspect: openPage(), modelBindings: boundPage(), uploadRoot: workspace };
      const upload = { operation: "upload", ref: "e1", files: ["report.txt"] };

      const remembered = fixture({
        ...page,
        rememberedTransfers: [
          { direction: "upload", origin: "https://example.com", workspaceRoot: workspace },
        ],
      });
      expect((await remembered.run(upload)).isError).toBe(false);
      expect(remembered.request).not.toHaveBeenCalled();
      // The path checks are not part of what was remembered.
      expect(
        await remembered.run({ operation: "upload", ref: "e1", files: ["../outside.txt"] }),
      ).toEqual({ result: { error: "upload-outside-workspace" }, isError: true });

      for (const other of [
        { direction: "download", origin: "https://example.com", workspaceRoot: workspace },
        { direction: "upload", origin: "https://other.example", workspaceRoot: workspace },
        { direction: "upload", origin: "https://example.com", workspaceRoot: folder },
      ]) {
        const asked = fixture({ ...page, rememberedTransfers: [other] });
        await asked.run(upload);
        expect(asked.request).toHaveBeenCalledWith(
          expect.objectContaining({ upload: expect.anything(), workspaceRoot: workspace }),
        );
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("asks again for an upload on a page in another Browser profile than the one the person always allowed", async () => {
    const { folder, workspace } = await projectFolder();
    try {
      const personal = { kind: "personal" };
      const page = {
        inspect: openPage(personal),
        modelBindings: boundPage(),
        uploadRoot: workspace,
        defaultProfile: "personal" as const,
      };
      const upload = { operation: "upload", ref: "e1", files: ["report.txt"] };
      const answer = {
        direction: "upload",
        origin: "https://example.com",
        workspaceRoot: workspace,
      };

      const remembered = fixture({
        ...page,
        rememberedTransfers: [{ ...answer, profile: personal }],
      });
      expect((await remembered.run(upload)).isError).toBe(false);
      expect(remembered.request).not.toHaveBeenCalled();

      // The same site and folder, answered on a Private page.
      const asked = fixture({
        ...page,
        rememberedTransfers: [{ ...answer, privatePage: true as const }],
      });
      await asked.run(upload);
      expect(asked.request).toHaveBeenCalledWith(
        expect.objectContaining({ upload: expect.anything(), profile: personal }),
      );

      // An answer remembered before the page was recorded was given for the
      // site and folder on any page, and still covers this one.
      const older = fixture({ ...page, rememberedTransfers: [answer] });
      expect((await older.run(upload)).isError).toBe(false);
      expect(older.request).not.toHaveBeenCalled();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("saves a download without asking below Full access once the person always allows that site for this workspace", async () => {
    const page = { inspect: openPage(), modelBindings: boundPage(), uploadRoot: "/workspace" };
    const remembered = fixture({
      ...page,
      rememberedTransfers: [
        { direction: "download", origin: "https://example.com", workspaceRoot: "/workspace" },
      ],
    });
    expect(await remembered.run({ operation: "download-save", downloadId: "d1" })).toMatchObject({
      isError: false,
    });
    expect(remembered.request).not.toHaveBeenCalled();
    // Still below Full access: the service keeps refusing a program.
    expect(remembered.saveDownload.mock.calls[0]?.[0].fullAccess).toBeUndefined();

    const asked = fixture({
      ...page,
      rememberedTransfers: [
        { direction: "upload", origin: "https://example.com", workspaceRoot: "/workspace" },
      ],
    });
    await asked.run({ operation: "download-save", downloadId: "d1" });
    expect(asked.request).toHaveBeenCalledWith(
      expect.objectContaining({ download: expect.anything(), workspaceRoot: "/workspace" }),
    );
  });

  it("saves nothing for a paired device's turn at Full access", async () => {
    const { run, request, saveDownload } = fixture({
      fullAccess: true,
      paired: true,
      uploadRoot: "/workspace",
      inspect: openPage(),
      modelBindings: boundPage(),
    });

    expect(await run({ operation: "download-save", downloadId: "d1" })).toEqual({
      result: { error: "download-needs-this-computer" },
      isError: true,
    });
    expect(request).not.toHaveBeenCalled();
    expect(saveDownload).not.toHaveBeenCalled();
  });

  it("holds and saves downloads for a Full person-paired device turn while refusing restricted devices", async () => {
    const fullDevice = fixture({
      fullAccess: true,
      paired: true,
      restrictedDevice: false,
      uploadRoot: "/workspace",
      inspect: openPage(),
      modelBindings: boundPage(),
    });

    const saved = await fullDevice.run({ operation: "download-save", downloadId: "d1" });
    expect(saved.isError).toBe(false);
    expect(fullDevice.saveDownload).toHaveBeenCalledOnce();
    await fullDevice.run({ operation: "click", ref: "e1" });
    expect(fullDevice.act).toHaveBeenCalledWith(expect.objectContaining({ holdDownloads: true }));

    const restricted = fixture({
      fullAccess: true,
      paired: true,
      restrictedDevice: true,
      uploadRoot: "/workspace",
      inspect: openPage(),
      modelBindings: boundPage(),
    });
    expect(await restricted.run({ operation: "download-save", downloadId: "d1" })).toEqual({
      result: { error: "download-needs-this-computer" },
      isError: true,
    });
    expect(restricted.saveDownload).not.toHaveBeenCalled();
  });

  const everySiteContext = () => {
    const open = activeContext();
    return {
      ...open,
      context: {
        ...open.context,
        policy: { ...open.context?.policy, allowedOrigins: ["*"] },
      },
      observation: { url: "https://example.com/a", revision: 3 },
    } as never as BrowserAutomationSnapshot;
  };

  it.each([true, false])(
    "opens a Private page without asking at any level, free to navigate across origins (full access: %s)",
    async (fullAccess) => {
      const { run, create, request } = fixture({ fullAccess });

      const result = await run({ operation: "navigate", url: "https://example.com/a" });

      expect(result.isError).toBe(false);
      expect(request).not.toHaveBeenCalled();
      expect(create.mock.calls[0]?.[0]).toMatchObject({ policy: { allowedOrigins: ["*"] } });
      expect(create.mock.calls[0]?.[0].policy.profile).toBeUndefined();
    },
  );

  it("navigates an open Private page to another origin at Full access without asking or reopening", async () => {
    const { run, act, request, create, releaseThread } = fixture({
      fullAccess: true,
      inspect: everySiteContext(),
    });

    const result = await run({ operation: "navigate", url: "https://elsewhere.example/b" });

    expect(result.isError).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(releaseThread).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(act).toHaveBeenCalledWith(
      expect.objectContaining({
        request: expect.objectContaining({
          kind: "navigate",
          target: "https://elsewhere.example/b",
        }),
      }),
    );
  });

  it("reopens a one-site Private page at Full access when the agent navigates elsewhere", async () => {
    const { run, request, create, releaseThread } = fixture({
      fullAccess: true,
      inspect: activeContext(),
    });

    await run({ operation: "navigate", url: "https://elsewhere.example/b" });

    expect(request).not.toHaveBeenCalled();
    expect(releaseThread).toHaveBeenCalledOnce();
    expect(create.mock.calls[0]?.[0].policy.allowedOrigins).toEqual(["*"]);
  });

  it("still asks about the site and the profile on a signed-in page at Full access", async () => {
    const { run, create, request } = fixture({ fullAccess: true });

    await run({ operation: "navigate", url: "https://example.com/a", profile: "personal" });

    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ origin: "https://example.com", profile: { kind: "personal" } }),
    );
    expect(create.mock.calls[0]?.[0].policy.allowedOrigins).toEqual(["https://example.com"]);
  });

  it("opens nothing in a signed-in profile at Full access when the person declines the site", async () => {
    const { run, create, request } = fixture({ fullAccess: true });
    request.mockResolvedValueOnce("denied" as never);

    const result = await run({
      operation: "navigate",
      url: "https://example.com/a",
      profile: "personal",
    });

    expect(result).toMatchObject({ isError: true, result: { error: "browser-approval-denied" } });
    expect(create).not.toHaveBeenCalled();
  });

  it("still asks for each origin on a signed-in page below Full access, and holds it to that origin", async () => {
    const { run, create, request } = fixture({ fullAccess: false });

    await run({ operation: "navigate", url: "https://example.com/a", profile: "personal" });

    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ origin: "https://example.com" }),
    );
    expect(create.mock.calls[0]?.[0].policy.allowedOrigins).toEqual(["https://example.com"]);
  });

  it("reopens a one-site Private page as an any-site page to reach another origin, at any level", async () => {
    const contextId = "50000000-0000-4000-8000-000000000001";
    const { run, request, create, releaseThread } = fixture({
      fullAccess: false,
      inspect: activeContext(),
      modelBindings: new Map([[contextId, { modelId, authority: workAuthority }]]),
    });

    const result = await run({ operation: "navigate", url: "https://elsewhere.example/b" });

    expect(result.isError).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(releaseThread).toHaveBeenCalledOnce();
    expect(create.mock.calls[0]?.[0].policy.allowedOrigins).toEqual(["*"]);
    expect(create.mock.calls[0]?.[0].policy.profile).toBeUndefined();
  });

  it("keeps using a page that admits every site after the thread drops below Full access", async () => {
    const contextId = "50000000-0000-4000-8000-000000000001";
    const bound = () => new Map([[contextId, { modelId, authority: workAuthority }]]);
    const reading = fixture({
      fullAccess: false,
      inspect: everySiteContext(),
      modelBindings: bound(),
    });
    expect((await reading.run({ operation: "snapshot" })).isError).toBe(false);
    expect(reading.act).toHaveBeenCalledOnce();
    expect(reading.request).not.toHaveBeenCalled();

    const navigating = fixture({
      fullAccess: false,
      inspect: everySiteContext(),
      modelBindings: bound(),
    });
    const result = await navigating.run({
      operation: "navigate",
      url: "https://elsewhere.example/b",
    });
    expect(result.isError).toBe(false);
    expect(navigating.request).not.toHaveBeenCalled();
    expect(navigating.releaseThread).not.toHaveBeenCalled();
    expect(navigating.create).not.toHaveBeenCalled();
    expect(navigating.act).toHaveBeenCalledWith(
      expect.objectContaining({
        request: expect.objectContaining({
          kind: "navigate",
          target: "https://elsewhere.example/b",
        }),
      }),
    );
  });

  it("keeps reading a page that admits every site in Plan, where it cannot move", async () => {
    const contextId = "50000000-0000-4000-8000-000000000001";
    const { run, act } = fixture({
      plan: true,
      inspect: everySiteContext(),
      modelBindings: new Map([[contextId, { modelId, authority: workAuthority }]]),
    });

    expect((await run({ operation: "snapshot" })).isError).toBe(false);
    expect(act).toHaveBeenCalledOnce();
  });

  it("keeps a page Private when no profile is asked for", async () => {
    const { run, create, request } = fixture();

    await run({ operation: "navigate", url: "https://example.com/a" });

    expect(create.mock.calls[0]?.[0].policy.profile).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["task default", "explicit selector"] as const)(
    "keeps a named account separate from Personal through its %s",
    async (source) => {
      const profileId = "40000000-0000-4000-8000-000000000002";
      const f = fixture(
        source === "task default" ? { defaultProfile: `account:${profileId}` } : {},
      );
      expect(
        (
          await f.run({
            operation: "navigate",
            url: "https://example.com",
            ...(source === "explicit selector" ? { profile: `account:${profileId}` } : {}),
          })
        ).isError,
      ).toBe(false);
      expect(f.request).toHaveBeenCalledWith(
        expect.objectContaining({ profile: { kind: "account", profileId } }),
      );
      expect(f.create.mock.calls[0]?.[0].policy.profile).toEqual({ kind: "account", profileId });
    },
  );

  it("uses the task default without granting it, and lets an explicit Private override it", async () => {
    const selected = fixture({ defaultProfile: "personal" });
    await selected.run({ operation: "navigate", url: "https://example.com" });
    expect(selected.request).toHaveBeenCalledWith(
      expect.objectContaining({ profile: { kind: "personal" } }),
    );
    expect(selected.create.mock.calls[0]?.[0].policy.profile).toEqual({ kind: "personal" });
    const explicit = fixture({ defaultProfile: "personal" });
    await explicit.run({ operation: "navigate", url: "https://example.com", profile: "private" });
    expect(explicit.create.mock.calls[0]?.[0].policy.profile).toBeUndefined();
  });

  it.each([{ unattended: true }, { profileCaller: "terminal-grant" as const }, { paired: true }])(
    "refuses an inherited stored default for excluded callers instead of opening Private: %j",
    async (caller) => {
      const f = fixture({ ...caller, defaultProfile: "personal" });
      const answer = await f.run({ operation: "navigate", url: "https://example.com" });
      expect(answer.isError).toBe(true);
      expect(f.create).not.toHaveBeenCalled();
      expect(f.request).not.toHaveBeenCalled();
    },
  );

  it.each(["same", "model", "authority"] as const)(
    "checks a person-switched pending binding before exposing page content: %s",
    async (change) => {
      const active = activeContext({ kind: "personal" });
      const bindings = new Map([
        [
          String(active.context!.contextId),
          {
            approval: "pending" as const,
            modelId: change === "model" ? "old-model" : modelId,
            authority:
              change === "authority"
                ? { ...workAuthority, rootId: "different" as never }
                : workAuthority,
          },
        ],
      ]);
      const f = fixture({ inspect: active, modelBindings: bindings, remembered: () => true });
      await f.run({ operation: "snapshot" });
      expect(f.request).toHaveBeenCalledTimes(change === "same" ? 0 : 1);
      expect(bindings.get(String(active.context!.contextId))).not.toHaveProperty("approval");
    },
  );

  it("keeps a live explicit Private page when a later navigate omits its Project default", async () => {
    const active = activeContext();
    const bindings = new Map([
      [String(active.context!.contextId), { modelId, authority: workAuthority }],
    ]);
    const f = fixture({ defaultProfile: "project", inspect: active, modelBindings: bindings });
    expect((await f.run({ operation: "navigate", url: "https://example.com/next" })).isError).toBe(
      false,
    );
    expect(f.create).not.toHaveBeenCalled();
  });

  it("asks the person about the site and names the profile", async () => {
    const { run, create, request } = fixture();

    await run({ operation: "navigate", url: "https://example.com/a", profile: "personal" });

    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ origin: "https://example.com", profile: { kind: "personal" } }),
    );
    expect(create.mock.calls[0]?.[0].policy.profile).toEqual({ kind: "personal" });
  });

  it("maps project to this thread's own Project profile", async () => {
    const { run, create } = fixture();

    await run({ operation: "navigate", url: "https://example.com/a", profile: "project" });

    expect(create.mock.calls[0]?.[0].policy.profile).toEqual({ kind: "project", projectId });
  });

  it("lets a pair remembered for that profile stand in for the prompt, and no other pair", async () => {
    const remembered = fixture({
      remembered: (origin, profile) =>
        origin === "https://example.com" &&
        (profile as { kind: string } | undefined)?.kind === "personal",
    });
    await remembered.run({
      operation: "navigate",
      url: "https://example.com/a",
      profile: "personal",
    });
    expect(remembered.request).not.toHaveBeenCalled();

    const otherProfile = fixture({
      remembered: (_origin, profile) =>
        (profile as { kind: string } | undefined)?.kind === "personal",
    });
    await otherProfile.run({
      operation: "navigate",
      url: "https://example.com/a",
      profile: "project",
    });
    expect(otherProfile.request).toHaveBeenCalledTimes(1);

    // A remembered Private origin never covers a profile page.
    const privateOnly = fixture({ remembered: (_origin, profile) => profile === undefined });
    await privateOnly.run({
      operation: "navigate",
      url: "https://example.com/a",
      profile: "personal",
    });
    expect(privateOnly.request).toHaveBeenCalledTimes(1);
  });

  it("refuses a profile page for a routine, a subagent, and a terminal grant without asking anyone", async () => {
    for (const options of [{ unattended: true }, { profileCaller: "terminal-grant" as const }]) {
      const { run, create, request } = fixture(options);

      const result = await run({
        operation: "navigate",
        url: "https://example.com/a",
        profile: "personal",
      });

      expect(result).toMatchObject({ isError: true, result: { error: "profile-needs-a-person" } });
      expect(request).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    }
  });

  it("does not let the agent move an open page to another profile", async () => {
    const { run, create } = fixture({ inspect: activeContext() });

    const result = await run({
      operation: "navigate",
      url: "https://example.com/b",
      profile: "personal",
    });

    expect(result).toMatchObject({
      isError: true,
      result: { error: "browser-profile-differs-stop-first" },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses an unattended turn on a page that is already in a profile", async () => {
    const contextId = "50000000-0000-4000-8000-000000000001";
    const { run, request } = fixture({
      unattended: true,
      inspect: activeContext({ kind: "personal" }),
      modelBindings: new Map([[contextId, { modelId, authority: workAuthority }]]),
    });

    const result = await run({ operation: "read-page" });

    expect(result).toMatchObject({ isError: true, result: { error: "profile-needs-a-person" } });
    expect(request).not.toHaveBeenCalled();
  });

  it("reports an expired page without creating, approving, or switching its profile", async () => {
    const opened = activeContext({ kind: "personal" });
    const expired = snapshot({
      ...opened,
      status: "stale",
      context: { ...opened.context, state: "expired" } as never,
      failure: {
        category: "context-expired",
        message: 'The Browser page expired. Call navigate with profile "personal".',
      },
    });
    const bindings = new Map<string, BrowserModelBinding>([
      [String(opened.context?.contextId), { modelId, authority: workAuthority }],
    ]);
    const { run, create, act, request } = fixture({ inspect: expired, modelBindings: bindings });
    for (const operation of ["snapshot", "read-page", "screenshot", "sign-in"]) {
      expect(await run({ operation })).toMatchObject({
        isError: true,
        result: {
          failure: {
            category: "context-expired",
            message: expect.stringContaining('profile "personal"'),
          },
        },
      });
    }
    expect(create).not.toHaveBeenCalled();
    expect(act).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(bindings.size).toBe(1);
    await run({ operation: "navigate", url: "https://example.com/a", profile: "personal" });
    expect(create.mock.calls[0]?.[0].policy.profile).toEqual({ kind: "personal" });
  });

  it("keeps a never-opened page distinct and hides expiry from mismatched or missing bindings", async () => {
    const never = fixture();
    expect(await never.run({ operation: "snapshot" })).toMatchObject({
      isError: true,
      result: { error: "browser-navigation-required" },
    });
    const opened = activeContext({ kind: "personal" });
    const expired = snapshot({
      ...opened,
      status: "stale",
      context: { ...opened.context, state: "expired" } as never,
      failure: {
        category: "context-expired",
        message: "The Browser page expired in the Personal profile.",
      },
    });
    const otherAuthority = decodeToolActionAuthority({
      ...workAuthority,
      hostId: "30000000-0000-4000-8000-000000000002",
    });
    for (const binding of [
      undefined,
      { modelId: "another-model", authority: workAuthority },
      { modelId, authority: otherAuthority },
    ]) {
      const { run, create, request } = fixture({
        inspect: expired,
        modelBindings:
          binding === undefined
            ? new Map()
            : new Map([[String(opened.context?.contextId), binding]]),
      });
      const result = await run({ operation: "snapshot" });
      expect(result).toMatchObject({
        isError: true,
        result: { error: "browser-navigation-required" },
      });
      expect(JSON.stringify(result)).not.toContain("Personal");
      expect(create).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    }
  });

  it("keeps expired stored profiles unavailable to unattended and terminal callers", async () => {
    const opened = activeContext({ kind: "personal" });
    const expired = snapshot({
      ...opened,
      status: "stale",
      context: { ...opened.context, state: "expired" } as never,
      failure: { category: "context-expired", message: "Expired Personal page." },
    });
    for (const caller of [{ unattended: true }, { profileCaller: "terminal-grant" as const }]) {
      const { run, create, act } = fixture({
        ...caller,
        inspect: expired,
        modelBindings: new Map([
          [String(opened.context?.contextId), { modelId, authority: workAuthority }],
        ]),
      });
      const answer = await run({ operation: "snapshot" });
      expect(answer).toMatchObject({ isError: true, result: { error: "profile-needs-a-person" } });
      expect(JSON.stringify(answer)).not.toContain("Personal");
      expect(create).not.toHaveBeenCalled();
      expect(act).not.toHaveBeenCalled();
    }
  });

  it("rejects a profile other than project or personal", async () => {
    const { run } = fixture();

    expect(
      await run({ operation: "navigate", url: "https://example.com/a", profile: "default" }),
    ).toMatchObject({ isError: true, result: { error: "invalid-browser-input" } });
  });
});

describe("octant_browser resize and device emulation", () => {
  const running = snapshot({
    status: "running",
    context: {
      contextId: "50000000-0000-4000-8000-000000000001" as never,
      threadId,
      actionId: "60000000-0000-4000-8000-000000000001" as never,
      correlationId: "70000000-0000-4000-8000-000000000001" as never,
      authority,
      policy: {
        profileMode: "isolated" as const,
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 8,
        sessionTimeoutMs: 600_000,
      },
      state: "active" as const,
      createdAt: "2026-09-09T10:00:00.000Z" as never,
    },
    observation: {
      revision: 3,
      emulation: {
        width: 390,
        height: 844,
        deviceScaleFactor: 3,
        touch: true,
        colorScheme: "dark",
      },
    } as never,
  });

  function resizeWith(
    input: Record<string, unknown>,
    executionPolicy: "approval-gated" | "plan" = "approval-gated",
  ) {
    const act = vi.fn(async () => running);
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy,
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => running,
        create: vi.fn(async () => running),
        act,
        releaseThread: vi.fn(async () => running),
      },
      approvals: { request: vi.fn(async () => "approved" as const) } as never,
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    return {
      act,
      result: tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "resize", ...input }),
      }),
    };
  }

  function requested(act: ReturnType<typeof resizeWith>["act"]) {
    return (act.mock.calls[0] as unknown as [Record<string, unknown>])[0];
  }

  it.each([
    [
      "phone",
      { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, mobile: true, touch: true },
    ],
    [
      "phone-landscape",
      { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, mobile: true, touch: true },
    ],
    [
      "tablet",
      { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, mobile: true, touch: true },
    ],
    [
      "desktop",
      { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, mobile: false, touch: false },
    ],
  ])(
    "turns the %s preset into a size, a pixel ratio, a mobile flag, and touch",
    async (preset, expected) => {
      const { act, result } = resizeWith({ preset });
      expect(await result).toMatchObject({ isError: false });
      expect(requested(act)).toMatchObject({ request: { kind: "resize", ...expected } });
    },
  );

  it("lets touch and color scheme override a preset, and reports what the page now sees", async () => {
    const { act, result } = resizeWith({ preset: "phone", touch: false, colorScheme: "dark" });
    expect(await result).toMatchObject({
      result: {
        page: {
          emulation: {
            width: 390,
            height: 844,
            deviceScaleFactor: 3,
            touch: true,
            colorScheme: "dark",
          },
        },
      },
    });
    expect(requested(act)).toMatchObject({
      request: { kind: "resize", touch: false, colorScheme: "dark", mobile: true },
    });
  });

  it("changes only the fields named, and restores all with none", async () => {
    const dark = resizeWith({ colorScheme: "dark" });
    await dark.result;
    const request = (requested(dark.act) as { request: Record<string, unknown> }).request;
    expect(request).toMatchObject({ kind: "resize", colorScheme: "dark" });
    expect(request).not.toHaveProperty("viewport");
    expect(request).not.toHaveProperty("touch");

    const restore = resizeWith({});
    await restore.result;
    const restoring = (requested(restore.act) as { request: Record<string, unknown> }).request;
    for (const field of ["viewport", "touch", "colorScheme", "deviceScaleFactor", "mobile"]) {
      expect(restoring).not.toHaveProperty(field);
    }

    const sized = resizeWith({ width: 600, height: 900, touch: true });
    await sized.result;
    const plain = (requested(sized.act) as { request: Record<string, unknown> }).request;
    expect(plain).toMatchObject({ viewport: { width: 600, height: 900 }, touch: true });
    expect(plain).not.toHaveProperty("deviceScaleFactor");
  });

  it.each([
    ["an unknown preset", { preset: "watch" }],
    ["a prototype name as a preset", { preset: "constructor" }],
    ["a preset beside a width", { preset: "phone", width: 400 }],
    ["a preset beside a height", { preset: "phone", height: 800 }],
    ["a width without a height", { width: 400 }],
    ["a size under the bound", { width: 100, height: 100 }],
    ["a touch that is not a boolean", { touch: "yes" }],
    ["an unknown color scheme", { colorScheme: "sepia" }],
    ["a pixel ratio the agent picks", { preset: "phone", deviceScaleFactor: 9 }],
    ["a mobile flag the agent picks", { width: 400, height: 800, mobile: true }],
  ])("refuses %s before any page is touched", async (_label, input) => {
    const { act, result } = resizeWith(input);
    expect((await result).result).toMatchObject({
      error: "invalid-browser-input",
      message: expect.any(String),
    });
    expect(act).not.toHaveBeenCalled();
  });

  it("refuses emulation in Plan mode like any other operation", async () => {
    const { act, result } = resizeWith({ preset: "phone", colorScheme: "dark" }, "plan");
    expect((await result).result).toEqual({ error: "plan-mode-read-only" });
    expect(act).not.toHaveBeenCalled();
  });
});

describe("how long octant_browser may wait", () => {
  const parse = (input: unknown) =>
    parseBrowserToolInput(JSON.stringify(input), { allowProfile: true });
  const wait = (timeoutMs: number) => ({ operation: "wait", selector: "#done", timeoutMs });

  it("reads any positive integer wait so outside-Strict waits are not capped, and rejects non-positive values", () => {
    expect(parse(wait(3_600_000))).toMatchObject({
      operation: "wait",
      waitFor: { timeoutMs: 3_600_000 },
    });
    expect(parse(wait(5_400_000))).toMatchObject({
      operation: "wait",
      waitFor: { timeoutMs: 5_400_000 },
    });
    expect(parse(wait(0))).toBeUndefined();
    expect(parse(wait(-1))).toBeUndefined();
    expect(BROWSER_TOOL_DEFINITION.inputSchema.properties.timeoutMs).toEqual({
      type: "integer",
      minimum: 1,
    });
    expect(BROWSER_TOOL_HELP[BROWSER_TOOL_DEFINITION.name]).toContain(
      "outside Strict there is no wait limit",
    );
  });

  it("accepts a batch with long waits so outside-Strict batches are not capped", () => {
    const steps = (...waits: ReadonlyArray<object>) => ({ operation: "steps", steps: waits });
    expect(parse(steps(wait(1_800_000), wait(1_800_000)))?.operation).toBe("steps");
    expect(parse(steps(wait(1_800_000), wait(3_600_000)))?.operation).toBe("steps");
  });
});

describe("octant_browser flow operations", () => {
  const parse = (input: unknown) =>
    parseBrowserToolInput(JSON.stringify(input), { allowProfile: true });

  it("reads flow-save and flow-run with a name of 1 to 80 characters that is already trimmed", () => {
    expect(parse({ operation: "flow-save", name: "Check the form" })).toEqual({
      operation: "flow-save",
      name: "Check the form",
    });
    expect(parse({ operation: "flow-run", name: "x".repeat(80) })?.operation).toBe("flow-run");
    for (const name of ["", " padded ", "x".repeat(81), 3, undefined]) {
      expect(parse({ operation: "flow-run", name })).toBeUndefined();
      expect(parse({ operation: "flow-save", name })).toBeUndefined();
    }
    expect(parse({ operation: "flow-list" })).toEqual({ operation: "flow-list" });
    expect(parse({ operation: "flow-list", name: "x" })).toBeUndefined();
    expect(parse({ operation: "flow-run", name: "x", include: ["snapshot"] })).toBeUndefined();
  });

  it("keeps a flow operation out of a batch", () => {
    for (const operation of [
      { operation: "flow-run", name: "x" },
      { operation: "flow-save", name: "x" },
      { operation: "flow-list" },
    ]) {
      expect(parse({ operation: "steps", steps: [operation] })).toBeUndefined();
    }
  });

  it("answers that flows are unavailable where the host keeps none", async () => {
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => snapshot(),
        create: vi.fn(),
        act: vi.fn(),
        releaseThread: vi.fn(),
      },
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    expect(
      await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "flow-list" }),
      }),
    ).toMatchObject({ isError: true, result: { error: "browser-flows-unavailable" } });
  });

  it("writes an operation back as the tool takes it, and a stored step reads again to the same operation", () => {
    for (const call of [
      {
        operation: "wait",
        conditions: [{ text: "Saved", present: true }, { urlContains: "/done" }],
        match: "any",
        timeoutMs: 2000,
      },
      { operation: "wait", conditions: [{ ref: "e4", state: "visible" }], match: "all" },
      { operation: "drag", ref: "e2", toRef: "e3" },
      { operation: "resize", width: 390, height: 844 },
      { operation: "type", ref: "e2", text: "Ada" },
      { operation: "scroll", deltaY: 200 },
      { operation: "navigate", url: "https://example.com/a" },
    ]) {
      const parsed = parse({ ...call, expectedObservationRevision: 4 });
      if (parsed === undefined || parsed.operation === "steps") throw new Error("not parsed");
      const record = browserToolInputRecord(parsed);
      expect(record.expectedObservationRevision).toBeUndefined();
      expect(parse(record)).toEqual(parse(call));
    }
  });

  it("keeps reads and listings out of a flow and refuses what needs the person", () => {
    const decide = (input: unknown) => {
      const parsed = parse(input);
      if (parsed === undefined) throw new Error("not parsed");
      return flowDecision(parsed).kind;
    };
    for (const operation of ["snapshot", "screenshot", "read-page", "diagnostics", "tab-list"]) {
      expect(decide({ operation })).toBe("unstored");
    }
    expect(decide({ operation: "audit", kind: "accessibility" })).toBe("unstored");
    expect(decide({ operation: "click", selector: "#go" })).toBe("stored");
    expect(decide({ operation: "upload", selector: "#f", files: ["a.pdf"] })).toBe(
      "needs-a-person",
    );
    expect(decide({ operation: "sign-in" })).toBe("needs-a-person");
    expect(decide({ operation: "download-save", downloadId: "d1" })).toBe("needs-a-person");
    expect(decide({ operation: "stop" })).toBe("needs-a-person");
    expect(decide({ operation: "navigate", url: "https://example.com", profile: "project" })).toBe(
      "needs-a-person",
    );
    expect(decide({ operation: "navigate", url: "https://user:pw@example.com/" })).toBe(
      "needs-a-person",
    );
    expect(decide({ operation: "navigate", url: "https://example.com/?code=1#top" })).toBe(
      "needs-a-person",
    );
    expect(decide({ operation: "navigate", url: "https://example.com/?page=2#top" })).toBe(
      "stored",
    );
  });
});

describe("bounded page script input", () => {
  it("supports optional observed revision, async defaults, and 32 KB source bounds while refusing script batches", () => {
    const parse = (input: unknown) =>
      parseBrowserToolInput(JSON.stringify(input), { allowProfile: true });
    expect(
      parse({ operation: "run-script", source: "document.title", expectedObservationRevision: 1 }),
    ).toEqual({
      operation: "run-script",
      source: "document.title",
      expectedObservationRevision: 1,
      awaitPromise: true,
      timeoutMs: 5000,
    });
    expect(
      parse({ operation: "run-script", source: "42", mainWorld: true, timeoutMs: 12_000 }),
    ).toEqual({
      operation: "run-script",
      source: "42",
      awaitPromise: true,
      timeoutMs: 12_000,
      mainWorld: true,
    });
    for (const input of [
      { operation: "run-script", source: "😀".repeat(8193), expectedObservationRevision: 1 },
      {
        operation: "run-script",
        source: "42",
        expectedObservationRevision: 1,
        profile: "personal",
      },
      {
        operation: "steps",
        steps: [{ operation: "run-script", source: "42", expectedObservationRevision: 1 }],
      },
    ])
      expect(parse(input)).toBeUndefined();
  });
});

describe("a folder thread's bounded page script", () => {
  const workAuthority = { ...authority, mode: "work" } as unknown as ToolActionAuthority;
  const context = {
    contextId: "50000000-0000-4000-8000-000000000001" as never,
    threadId,
    actionId: "60000000-0000-4000-8000-000000000001" as never,
    correlationId: "70000000-0000-4000-8000-000000000001" as never,
    authority: workAuthority,
    policy: {
      profileMode: "isolated" as const,
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true as const,
      maxConcurrentTabs: 8,
      sessionTimeoutMs: 600_000,
    },
    state: "active" as const,
    presentation: "native-live" as const,
    createdAt: "2026-09-09T10:00:00.000Z" as never,
  };
  const call = {
    name: "octant_browser",
    inputJson: JSON.stringify({
      operation: "run-script",
      source: "document.title",
      expectedObservationRevision: 3,
    }),
  };
  function scriptTools(
    overrides: {
      readonly level?: () => "full-access" | "approval-gated" | undefined;
      readonly lent?: boolean;
      readonly presentation?: "native-live" | "headless";
      readonly approvals?: Record<string, unknown>;
      readonly profileCaller?: "terminal-grant";
      readonly mode?: "work" | "chat";
      /** The thread's Strict, read at each call; a function reads it as it changes. */
      readonly strict?: boolean | (() => boolean);
      /** Lend the tool the thread's Strict reader too, as Work's own tool is lent. */
      readonly lendsStrict?: boolean;
      readonly approvedPage?: boolean;
    } = {},
  ) {
    const readStrict = () =>
      typeof overrides.strict === "function" ? overrides.strict() : (overrides.strict ?? false);
    const run = vi.fn(
      async (
        _input: import("./browserAutomationService").BrowserPageScriptInput,
      ): Promise<import("@octant/contracts/browser-page-script").BrowserPageScriptReceipt> => ({
        status: "completed",
        effect: "possible",
        valueJson: '"Shop"',
      }),
    );
    const request = vi.fn(async () => "approved" as const);
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: overrides.mode ?? "work",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(
        overrides.approvedPage === true
          ? [[String(context.contextId), { modelId, authority: workAuthority }]]
          : [],
      ),
      executionPolicy: "approval-gated",
      ...(overrides.lendsStrict === true ? { strict: readStrict } : {}),
      resolveAuthority: () => workAuthority,
      browser: {
        inspectThread: () =>
          snapshot({
            status: "running",
            context: { ...context, presentation: overrides.presentation ?? "native-live" },
            observation: { revision: 3, url: "https://example.com/" } as never,
          }),
        create: vi.fn(),
        act: vi.fn(),
        releaseThread: vi.fn(),
      },
      ...(overrides.lent === false
        ? {}
        : {
            pageScript: {
              level: overrides.level ?? (() => "full-access" as const),
              strict: readStrict,
              run,
            },
          }),
      approvals: { request, ...overrides.approvals } as never,
      ...(overrides.profileCaller === undefined ? {} : { profileCaller: overrides.profileCaller }),
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    return { tools, run, request };
  }

  it("runs unasked on the thread's open app Browser page at Full access", async () => {
    const { tools, run, request } = scriptTools();
    expect(await tools.execute(call)).toMatchObject({
      isError: false,
      result: { script: { status: "completed", valueJson: '"Shop"' } },
    });
    expect(request).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        windowId,
        threadId,
        contextId: context.contextId,
        source: "document.title",
        expectedObservationRevision: 3,
        turnExecutionPolicy: "full-access",
      }),
    );
    // Full access asks nothing, so no one-use permission is claimed.
    expect(run.mock.calls[0]?.[0].scriptPermissionIsCurrent).toBeUndefined();
  });

  it("asks the person's one-use permission for the exact source below Full access, then runs it", async () => {
    const { tools, run, request } = scriptTools({
      level: () => "approval-gated" as const,
      approvedPage: true,
    });
    expect(await tools.execute(call)).toMatchObject({
      isError: false,
      result: { script: { status: "completed", valueJson: '"Shop"' } },
    });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: "https://example.com",
        script: { source: "document.title" },
      }),
    );
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ turnExecutionPolicy: "approval-gated" }),
    );
    expect(run.mock.calls[0]?.[0].scriptPermissionIsCurrent?.()).toBe(true);
  });

  it("runs a page script with no card at Ask first when Strict is off, and the permission lapses once Strict turns on", async () => {
    let strict = false;
    const { tools, run, request } = scriptTools({
      level: () => "approval-gated" as const,
      strict: () => strict,
      lendsStrict: true,
    });
    expect(await tools.execute(call)).toMatchObject({
      isError: false,
      result: { script: { status: "completed", valueJson: '"Shop"' } },
    });
    expect(request).not.toHaveBeenCalled();
    const permission = run.mock.calls[0]?.[0].scriptPermissionIsCurrent;
    expect(permission?.()).toBe(true);
    strict = true;
    expect(permission?.()).toBe(false);
  });

  it("runs nothing below Full access when Strict turns on while the person's approval is pending", async () => {
    let strict = false;
    const { tools, run, request } = scriptTools({
      level: () => "approval-gated" as const,
      approvedPage: true,
      strict: () => strict,
    });
    request.mockImplementation(async () => {
      strict = true;
      return "approved" as const;
    });
    expect(await tools.execute(call)).toEqual({
      isError: true,
      result: { error: "script-needs-full-access" },
    });
    expect(request).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });

  it("runs nothing below Full access when the person declines the script", async () => {
    const { tools, run, request } = scriptTools({
      level: () => "approval-gated" as const,
      approvedPage: true,
    });
    request.mockImplementation(async () => "denied" as never);
    expect(await tools.execute(call)).toEqual({
      isError: true,
      result: { error: "browser-approval-denied" },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it.each<[string, NonNullable<Parameters<typeof scriptTools>[0]>, string]>([
    [
      "below Full access before the page itself was approved",
      { level: () => "approval-gated" as const },
      "browser-approval-required",
    ],
    [
      "below Full access under Strict, without asking the one-use permission",
      { level: () => "approval-gated" as const, approvedPage: true, strict: true },
      "script-needs-full-access",
    ],
    [
      "when the level changed since the turn began",
      { level: () => undefined },
      "browser-authority-stale",
    ],
    [
      "below Full access on a paired device",
      {
        level: () => "approval-gated" as const,
        approvedPage: true,
        approvals: { isPairedDevice: () => true },
      },
      "script-needs-a-local-person",
    ],
    [
      "on a paired device",
      { approvals: { isPairedDevice: () => true } },
      "script-needs-a-local-person",
    ],
    [
      "on an unattended turn",
      { approvals: { isUnattendedScope: () => true } },
      "script-needs-a-local-person",
    ],
    [
      "from a terminal grant",
      { profileCaller: "terminal-grant" as const },
      "script-needs-a-local-person",
    ],
    ["where the host lends no script runner", { lent: false }, "script-unavailable"],
    ["in Chat, which has no Full access", { mode: "chat" as const }, "script-unavailable"],
  ])("refuses %s and runs nothing", async (_name, overrides, error) => {
    const { tools, run, request } = scriptTools(overrides);
    expect(await tools.execute(call)).toEqual({ isError: true, result: { error } });
    expect(run).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("withholds a result that arrives after the thread left Full access", async () => {
    let level: "full-access" | "approval-gated" = "full-access";
    const { tools, run } = scriptTools({ level: () => level });
    run.mockImplementation(async (input) => {
      level = "approval-gated";
      expect(input.callerIsCurrent()).toBe(false);
      return { status: "completed", effect: "possible", valueJson: '"late-private-result"' };
    });
    const result = await tools.execute(call);
    expect(result).toMatchObject({
      isError: true,
      result: { script: { status: "refused", effect: "possible", reason: "stale" } },
    });
    expect(JSON.stringify(result)).not.toContain("late-private-result");
  });
});

describe("octant_browser recording", () => {
  const context = {
    contextId: "50000000-0000-4000-8000-000000000001" as never,
    threadId,
    actionId: "60000000-0000-4000-8000-000000000001" as never,
    correlationId: "70000000-0000-4000-8000-000000000001" as never,
    authority,
    policy: {
      profileMode: "isolated" as const,
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 8,
      sessionTimeoutMs: 600_000,
    },
    state: "active" as const,
    createdAt: "2026-09-09T10:00:00.000Z" as never,
  };
  const captureId = "6f1c2f0e-8a58-4c53-9a1b-3a4f0f6f7a10";
  const recording = { frames: 9, durationMs: 2_250 };

  function recordingTools(
    answer: (kind: string) => BrowserAutomationSnapshot,
    posture: "approval-gated" | "plan" | (() => "approval-gated" | "plan") = "approval-gated",
  ) {
    const running = snapshot({ status: "running", context, observation: { revision: 4 } as never });
    const act = vi.fn(async (input: { readonly request: { readonly kind: string } }) =>
      answer(input.request.kind),
    );
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      // Read at each check, as a posture that changes while a call runs is.
      get executionPolicy() {
        return typeof posture === "function" ? posture() : posture;
      },
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => running,
        create: vi.fn(async () => running),
        act: act as never,
        releaseThread: vi.fn(async () => running),
      },
      approvals: { request: vi.fn(async () => "approved" as const) } as never,
      uuid: () => "80000000-0000-4000-8000-000000000001",
    });
    const kinds = () =>
      act.mock.calls.map((call) => (call[0] as { request: { kind: string } }).request.kind);
    return { act, tools, kinds };
  }

  const kept = (kind: string) =>
    snapshot({
      status: "running",
      context,
      observation: {
        revision: 5,
        ...(kind === "record-stop"
          ? { capture: { status: "kept", captureId, recording } }
          : { change: "The page's text changed." }),
      } as never,
    });

  it("records the page around a batch and answers with the recording the thread kept", async () => {
    const { act, tools, kinds } = recordingTools(kept);
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "steps",
        record: true,
        steps: [{ operation: "click", selector: "#save" }],
      }),
    });
    expect(kinds()).toEqual(["record-start", "click", "record-stop"]);
    for (const call of act.mock.calls) {
      expect(call[0]).toMatchObject({ capturedBy: "agent" });
    }
    expect(result).toMatchObject({
      isError: false,
      result: { recording: { captureId, ...recording }, steps: [{ step: 1, operation: "click" }] },
    });
  });

  it("records a flow replay the same way", async () => {
    const { kinds, tools } = recordingTools(kept);
    await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "flow-run", name: "Check the form", record: true }),
    });
    // This host keeps no flows, so the replay itself is refused; the recording
    // around it still starts and ends.
    expect(kinds()).toEqual(["record-start", "record-stop"]);
  });

  it("still refuses a recorded flow-run in Plan, before any recording starts", async () => {
    const { act, tools } = recordingTools(kept, "plan");
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "flow-run", name: "Check the form", record: true }),
    });
    expect(result).toEqual({ isError: true, result: { error: "plan-mode-read-only" } });
    expect(act).not.toHaveBeenCalled();
  });

  it("still ends the recording when a step fails, and says why none was kept", async () => {
    const { tools, kinds } = recordingTools((kind) =>
      kind === "click"
        ? snapshot({
            status: "failed",
            context,
            failure: { category: "failed", message: "The browser action failed." },
          })
        : kind === "record-stop"
          ? snapshot({
              status: "running",
              context,
              observation: {
                revision: 5,
                capture: { status: "not-kept", reason: "no-picture" },
              } as never,
            })
          : kept(kind),
    );
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "steps",
        record: true,
        steps: [
          { operation: "click", selector: "#save" },
          { operation: "click", selector: "#next" },
        ],
      }),
    });
    expect(kinds()).toEqual(["record-start", "click", "record-stop"]);
    expect(result).toMatchObject({
      isError: true,
      result: { failedStep: { step: 1 }, recordingNotKept: "no-picture" },
    });
  });

  it("tells the agent in words that the person's recording took the page's recording", async () => {
    for (const [reason, words] of [
      ["person-recording", "the person is recording this page"],
      ["person-started-recording", "the person started recording this page"],
    ] as const) {
      const { tools } = recordingTools((kind) =>
        kind === "record-stop"
          ? snapshot({
              status: "running",
              context,
              observation: { revision: 5, capture: { status: "not-kept", reason } } as never,
            })
          : kept(kind),
      );
      const result = await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({
          operation: "steps",
          record: true,
          steps: [{ operation: "click", selector: "#save" }],
        }),
      });
      expect(result.result).toMatchObject({ recordingNotKept: words });
    }
  });

  it("runs nothing when the Browser cannot record", async () => {
    const { tools, kinds } = recordingTools((kind) =>
      kind === "record-start"
        ? snapshot({
            status: "failed",
            context,
            failure: { category: "unavailable", message: "This Browser cannot record the page." },
          })
        : kept(kind),
    );
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "steps",
        record: true,
        steps: [{ operation: "click", selector: "#save" }],
      }),
    });
    expect(kinds()).toEqual(["record-start"]);
    expect(result).toMatchObject({
      isError: true,
      result: {
        error: "recording-refused",
        answer: { failure: { category: "unavailable" } },
      },
    });
  });

  it("keeps a recording when the thread moves into Plan mid-batch, and stops at the step Plan refuses", async () => {
    let posture: "approval-gated" | "plan" = "approval-gated";
    const { act, tools, kinds } = recordingTools(
      (kind) => {
        if (kind === "wait") posture = "plan";
        return kept(kind);
      },
      () => posture,
    );
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "steps",
        record: true,
        steps: [
          { operation: "wait", selector: "main" },
          { operation: "click", selector: "#save" },
        ],
      }),
    });
    expect(kinds()).toEqual(["record-start", "wait", "record-stop"]);
    expect(act.mock.calls[2]?.[0]).not.toHaveProperty("discardRecording");
    expect(result).toMatchObject({ isError: true, result: { failedStep: { step: 2 } } });
    expect(result.result).toHaveProperty("recording");
    expect(result.result).not.toHaveProperty("recordingNotKept");
  });

  it("runs a recorded batch of reads in Plan and keeps its recording", async () => {
    const { tools, kinds } = recordingTools(kept, "plan");
    const result = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "steps",
        record: true,
        steps: [{ operation: "wait", selector: "main" }],
      }),
    });
    expect(kinds()).toEqual(["record-start", "wait", "record-stop"]);
    expect(result.isError).toBe(false);
    expect(result.result).toHaveProperty("recording");
  });

  it("reads record as a boolean on steps and flow-run, accepts direct record-start/stop, and keeps them out of steps", () => {
    const parse = (input: unknown) =>
      parseBrowserToolInput(JSON.stringify(input), { allowProfile: true });
    expect(
      parse({ operation: "steps", record: true, steps: [{ operation: "snapshot" }] }),
    ).toMatchObject({ record: true });
    expect(
      parse({ operation: "steps", record: false, steps: [{ operation: "snapshot" }] }),
    ).not.toHaveProperty("record");
    expect(parse({ operation: "flow-run", name: "Check", record: true })).toMatchObject({
      record: true,
    });
    expect(parse({ operation: "record-start" })).toEqual({ operation: "record-start" });
    expect(parse({ operation: "record-stop" })).toEqual({ operation: "record-stop" });
    for (const input of [
      { operation: "steps", record: "yes", steps: [{ operation: "snapshot" }] },
      { operation: "steps", steps: [{ operation: "snapshot", record: true }] },
      { operation: "flow-save", name: "Check", record: true },
      { operation: "screenshot", record: true },
      { operation: "steps", steps: [{ operation: "record-start" }] },
    ])
      expect(parse(input), JSON.stringify(input)).toBeUndefined();
  });
});

describe("octant_browser in Plan mode", () => {
  const contextId = "50000000-0000-4000-8000-000000000031";
  // Flows belong to a Project, so this thread's authority names one.
  const planAuthority = {
    ...authority,
    projectId: "80000000-0000-4000-8000-000000000031",
  } as ToolActionAuthority;
  const page = snapshot({
    status: "running",
    context: {
      contextId: contextId as never,
      threadId,
      actionId: "60000000-0000-4000-8000-000000000031" as never,
      correlationId: "70000000-0000-4000-8000-000000000031" as never,
      authority: planAuthority,
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 8,
        sessionTimeoutMs: 600_000,
      },
      state: "active",
      createdAt: "2026-09-09T10:00:00.000Z" as never,
    },
    observation: { revision: 4, screenshotDataUrl: "data:image/png;base64,aGVsbG8=" } as never,
  });

  /** A Plan turn whose page is already open and approved for model-a. */
  function planTools(options: { readonly modelId?: string; readonly signedIn?: true } = {}) {
    const turnModel = options.modelId ?? modelId;
    const open =
      options.signedIn === undefined
        ? page
        : ({
            ...page,
            context: {
              ...page.context,
              policy: { ...page.context?.policy, profile: { kind: "personal" } },
            },
          } as never as BrowserAutomationSnapshot);
    const act = vi.fn(async () => open);
    const create = vi.fn(async () => open);
    const releaseThread = vi.fn(async () => snapshot());
    const saveDownload = vi.fn();
    const request = vi.fn(async () => "denied" as const);
    const save = vi.fn();
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "work",
      modelId: turnModel,
      resolveModelId: () => turnModel,
      modelBindings: new Map<string, BrowserModelBinding>([
        [contextId, { modelId, authority: planAuthority }],
      ]),
      executionPolicy: "plan",
      resolveAuthority: () => planAuthority,
      browser: {
        pageToolsEnabled: () => true,
        inspectThread: () => open,
        create,
        act,
        saveDownload: saveDownload as never,
        releaseThread,
        snapshotRefs: () => [],
        holdForPerson: vi.fn(),
      },
      flows: {
        service: { list: () => [], get: () => undefined, save: save as never },
        recorder: new BrowserFlowRecorder(),
        caller: () => "person",
      },
      approvals: { request } as never,
      uploadRoot: () => "/tmp/octant-plan-workspace",
      uuid: () => crypto.randomUUID(),
    });
    return { tools, act, create, releaseThread, saveDownload, request, save };
  }
  const call = (tools: ReturnType<typeof planTools>["tools"], input: unknown) =>
    tools.execute({ name: "octant_browser", inputJson: JSON.stringify(input) });
  const operations = Object.keys(BROWSER_OPERATION_EFFECT) as ReadonlyArray<
    keyof typeof BROWSER_OPERATION_EFFECT
  >;
  const withEffect = (effect: string) =>
    operations.filter((operation) => BROWSER_OPERATION_EFFECT[operation] === effect);

  it.each(withEffect("reads"))(
    "admits %s in Plan, which only reads, and asks no one",
    async (operation) => {
      const { tools, act, create, request } = planTools();
      const answer = await call(tools, BROWSER_CALL_OF_EACH_OPERATION[operation]);
      expect(answer.isError).toBe(false);
      // help and flow-list touch no page; every other read reaches it once.
      expect(act).toHaveBeenCalledTimes(operation === "help" || operation === "flow-list" ? 0 : 1);
      expect(create).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    },
  );

  it.each(withEffect("changes"))(
    "refuses %s before anything reaches the page, the workspace, or the person",
    async (operation) => {
      const { tools, act, create, request, saveDownload, save } = planTools();
      const answer = await call(tools, BROWSER_CALL_OF_EACH_OPERATION[operation]);
      // A recording is refused at its start, so the call it wraps never runs.
      const refusal = { error: "plan-mode-read-only" };
      expect(answer).toEqual({
        result: refusal,
        isError: true,
      });
      expect(act).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
      expect(saveDownload).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("still lets stop release the thread's own Browser", async () => {
    const { tools, releaseThread } = planTools();
    expect((await call(tools, BROWSER_CALL_OF_EACH_OPERATION.stop)).isError).toBe(false);
    expect(releaseThread).toHaveBeenCalledOnce();
  });

  it("runs the reads of a batch and stops at its first step that changes the page", async () => {
    const { tools, act } = planTools();
    const answer = await call(tools, {
      operation: "steps",
      steps: [
        { operation: "snapshot" },
        { operation: "click", ref: "e1" },
        { operation: "snapshot" },
      ],
    });
    expect(act).toHaveBeenCalledOnce();
    expect(answer.result).toMatchObject({
      failedStep: { step: 2, operation: "click", answer: { error: "plan-mode-read-only" } },
    });
  });

  it("still asks the person before another model reads a signed-in page, and reads nothing they decline", async () => {
    const { tools, act, request } = planTools({ modelId: "model-b", signedIn: true });
    expect(await call(tools, { operation: "snapshot" })).toEqual({
      result: { error: "browser-approval-denied" },
      isError: true,
    });
    expect(request).toHaveBeenCalledOnce();
    expect(act).not.toHaveBeenCalled();
  });

  it("still refuses a read while the person holds the page", async () => {
    const act = vi.fn(async () => page);
    const held = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "work",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map<string, BrowserModelBinding>([
        [contextId, { modelId, authority: planAuthority }],
      ]),
      executionPolicy: "plan",
      resolveAuthority: () => planAuthority,
      browser: {
        inspectThread: () => ({ ...page, waitingForPerson: "sign-in" as const }),
        create: vi.fn(),
        act,
        releaseThread: vi.fn(),
      },
      uuid: () => crypto.randomUUID(),
    });
    expect((await call(held, { operation: "snapshot" })).isError).toBe(true);
    expect(act).not.toHaveBeenCalled();
  });

  it("still refuses a read once the turn's model is no longer the thread's", async () => {
    const act = vi.fn(async () => page);
    const stale = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "work",
      modelId,
      resolveModelId: () => "model-b",
      modelBindings: new Map<string, BrowserModelBinding>([
        [contextId, { modelId, authority: planAuthority }],
      ]),
      executionPolicy: "plan",
      resolveAuthority: () => planAuthority,
      browser: { inspectThread: () => page, create: vi.fn(), act, releaseThread: vi.fn() },
      uuid: () => crypto.randomUUID(),
    });
    expect(await call(stale, { operation: "snapshot" })).toEqual({
      result: { error: "browser-model-stale" },
      isError: true,
    });
    expect(act).not.toHaveBeenCalled();
  });
});

describe("octant_browser when the person has taken the page over", () => {
  const contextId = "50000000-0000-4000-8000-000000000041";
  const open = snapshot({
    status: "running",
    context: {
      contextId: contextId as never,
      threadId,
      actionId: "60000000-0000-4000-8000-000000000041" as never,
      correlationId: "70000000-0000-4000-8000-000000000041" as never,
      authority,
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["*"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 8,
        sessionTimeoutMs: 600_000,
      },
      state: "active",
      createdAt: "2026-11-17T10:00:00.000Z" as never,
    },
    observation: { url: "https://example.com/a", revision: 5 } as never,
  });

  function toolsHeldFor(hold: "take-over" | "sign-in") {
    let held: BrowserAutomationSnapshot = { ...open, waitingForPerson: hold } as never;
    const takeBack = vi.fn(() => {
      held = open;
      return held;
    });
    const act = vi.fn(async () => open);
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map<string, BrowserModelBinding>([[contextId, { modelId, authority }]]),
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () => held,
        create: vi.fn(),
        act,
        releaseThread: vi.fn(async () => snapshot()),
        takeBack,
      },
      uuid: () => crypto.randomUUID(),
    });
    return { tools, takeBack, act };
  }
  const read = (tools: ReturnType<typeof toolsHeldFor>["tools"]) =>
    tools.execute({ name: "octant_browser", inputJson: JSON.stringify({ operation: "snapshot" }) });

  it("takes back a page the person took over and runs the call, but keeps waiting for a sign-in", async () => {
    const takenOver = toolsHeldFor("take-over");
    expect((await read(takenOver.tools)).isError).toBe(false);
    expect(takenOver.takeBack).toHaveBeenCalledOnce();
    expect(takenOver.act).toHaveBeenCalledOnce();

    const signingIn = toolsHeldFor("sign-in");
    expect(await read(signingIn.tools)).toMatchObject({
      isError: true,
      result: { error: "browser-waiting-for-person" },
    });
    expect(signingIn.takeBack).not.toHaveBeenCalled();
    expect(signingIn.act).not.toHaveBeenCalled();
  });
});

it("advertises the named account selectors that the Browser parser accepts", () => {
  const schema: Readonly<Record<string, unknown>> =
    BROWSER_TOOL_DEFINITION.inputSchema.properties.profile;
  const accepts = (choice: string) =>
    (!Array.isArray(schema.enum) || schema.enum.includes(choice)) &&
    (typeof schema.pattern !== "string" || new RegExp(schema.pattern).test(choice));
  for (const choice of [
    "private",
    "project",
    "personal",
    "account:40000000-0000-4000-8000-000000000002",
    "account:ABCDEF00-ABCD-4ABC-8ABC-ABCDEF000002",
  ]) {
    expect(accepts(choice)).toBe(true);
    expect(
      parseBrowserToolInput(
        JSON.stringify({ operation: "navigate", url: "https://example.com", profile: choice }),
        { allowProfile: true },
      ),
    ).toMatchObject({ profile: choice });
  }
  for (const choice of [
    "account:invalid",
    "account:40000000-0000-4000-8000-000000000002/extra",
    "other",
  ]) {
    expect(accepts(choice)).toBe(false);
    expect(
      parseBrowserToolInput(
        JSON.stringify({ operation: "navigate", url: "https://example.com", profile: choice }),
        { allowProfile: true },
      ),
    ).toBeUndefined();
  }
});

describe("real BrowserToolApprovalService receiver binding on paired devices", () => {
  it("evaluates sign-in and stored default profiles through a real BrowserToolApprovalService without detaching private fields", async () => {
    const personPhone = "10000000-0000-4000-8000-0000000000aa" as never;
    const restrictedPhone = "10000000-0000-4000-8000-0000000000bb" as never;
    const approvalService = new BrowserToolApprovalService({
      uuid: () => crypto.randomUUID(),
      now: Date.now,
      authorityIsCurrent: () => true,
      isLocalWindow: () => false,
      isRestrictedDevice: (scope) => String(scope) === String(restrictedPhone),
    });
    const workAuthority = decodeToolActionAuthority({
      hostId: "30000000-0000-4000-8000-000000000001",
      mode: "work",
      projectId: "40000000-0000-4000-8000-000000000001",
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      extension: { kind: "core" },
    });
    const active = snapshot({
      status: "running",
      context: {
        contextId: "60000000-0000-4000-8000-000000000001" as never,
        threadId,
        actionId: "70000000-0000-4000-8000-000000000001" as never,
        correlationId: "80000000-0000-4000-8000-000000000001" as never,
        authority: workAuthority,
        state: "active",
        presentation: "native-live",
        policy: {
          profileMode: "isolated",
          profile: { kind: "personal" },
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 60_000,
        },
        createdAt: "2026-11-20T10:00:00.000Z" as never,
      },
      observation: {
        contextId: "60000000-0000-4000-8000-000000000001" as never,
        actionId: "70000000-0000-4000-8000-000000000001" as never,
        correlationId: "80000000-0000-4000-8000-000000000001" as never,
        authority: workAuthority,
        url: "https://example.com/login",
        title: "Login",
        revision: 1,
        observedAt: "2026-11-20T10:00:00.000Z" as never,
        stale: false,
      },
    });
    const makeTools = (scope: typeof personPhone, hasContext: boolean) =>
      createBrowserAppManagedTools({
        windowId: scope,
        threadId,
        mode: "work",
        executionPolicy: "approval-gated",
        modelId: modelId as never,
        resolveAuthority: () => workAuthority,
        resolveModelId: () => modelId as never,
        uuid: () => "90000000-0000-4000-8000-000000000001",
        approvals: approvalService,
        modelBindings: new Map<string, BrowserModelBinding>(),
        resolveTaskProfile: () => "personal",
        browser: {
          inspectThread: () => (hasContext ? active : snapshot({ status: "ready" })),
          create: vi.fn(async () => active),
          act: vi.fn(async () => active),
          releaseThread: vi.fn(async () => active),
        },
      });

    // Restricted device is refused on both sign-in and default personal profile without throwing TypeError.
    const restrictedSignIn = await makeTools(restrictedPhone, true).execute({
      name: BROWSER_TOOL_DEFINITION.name,
      inputJson: JSON.stringify({ operation: "sign-in", reason: "Sign in to continue" }),
    });
    expect(restrictedSignIn).toMatchObject({
      isError: true,
      result: { error: "sign-in-needs-this-computer" },
    });

    const restrictedProfile = await makeTools(restrictedPhone, false).execute({
      name: BROWSER_TOOL_DEFINITION.name,
      inputJson: JSON.stringify({ operation: "navigate", url: "https://example.com" }),
    });
    expect(restrictedProfile).toMatchObject({
      isError: true,
      result: { error: "profile-not-local" },
    });

    // Person-paired device reaches the real approval prompt instead of throwing or refusing as restricted.
    const signInPromise = makeTools(personPhone, true).execute({
      name: BROWSER_TOOL_DEFINITION.name,
      inputJson: JSON.stringify({ operation: "sign-in", reason: "Sign in to continue" }),
    });
    await vi.waitFor(() => expect(approvalService.list(personPhone)).toHaveLength(1));
    const pending = approvalService.list(personPhone)[0];
    if (pending === undefined) throw new Error("Expected pending sign-in approval");
    approvalService.decide(personPhone, {
      approvalId: pending.approvalId,
      decision: "denied",
    });
    expect(await signInPromise).toMatchObject({
      isError: true,
      result: { error: "browser-approval-denied" },
    });
  });
});

describe("enhanced browser control capabilities", () => {
  it("parses coordinate clicks, button/clickCount, non-clearing type, multi-select, container scroll, port navigation, dialog pre-arm, and snapshot screenshot include", () => {
    const parse = (input: unknown, allowProfile = true) =>
      parseBrowserToolInput(JSON.stringify(input), { allowProfile });

    expect(parse({ operation: "click", x: 120, y: 240, button: "right", clickCount: 2 })).toEqual({
      operation: "click",
      pixelPoint: { x: 120, y: 240 },
      button: "right",
      clickCount: 2,
    });
    expect(parse({ operation: "type", ref: "e2", text: " world", clear: false })).toEqual({
      operation: "type",
      ref: "e2",
      text: " world",
      clear: false,
    });
    expect(parse({ operation: "select", ref: "e3", values: ["a", "b"] })).toEqual({
      operation: "select",
      ref: "e3",
      values: ["a", "b"],
    });
    expect(parse({ operation: "scroll", ref: "e4", deltaY: 300 })).toEqual({
      operation: "scroll",
      ref: "e4",
      deltaY: 300,
    });
    expect(parse({ operation: "navigate", port: 3000, path: "/settings?tab=1" })).toEqual({
      operation: "navigate",
      url: "http://127.0.0.1:3000/settings?tab=1",
    });
    expect(parse({ operation: "tab-open", port: 8443, protocol: "https", path: "/app" })).toEqual({
      operation: "tab-open",
      url: "https://127.0.0.1:8443/app",
    });
    expect(parse({ operation: "dialog", action: "accept", text: "confirmed" })).toEqual({
      operation: "dialog",
      answer: { action: "accept", text: "confirmed" },
    });
    expect(parse({ operation: "snapshot", include: ["screenshot"] })).toEqual({
      operation: "snapshot",
      include: ["screenshot"],
    });
    // Chat disallows stored profiles when allowProfile is false.
    expect(
      parse({ operation: "navigate", url: "https://example.com", profile: "personal" }, false),
    ).toBeUndefined();
    expect(parse({ operation: "navigate", url: "https://example.com" }, false)).toEqual({
      operation: "navigate",
      url: "https://example.com",
    });

    // Flow recording treats `status` as an unstored read and serializes coordinate clicks back to x/y.
    expect(flowDecision({ operation: "status" })).toEqual({ kind: "unstored" });
    const coordClick = parse({
      operation: "click",
      x: 120,
      y: 240,
      button: "right",
      clickCount: 2,
    });
    expect(coordClick).toBeDefined();
    if (coordClick !== undefined && coordClick.operation !== "steps") {
      const serialized = browserToolInputRecord(coordClick);
      expect(serialized).toEqual({
        operation: "click",
        x: 120,
        y: 240,
        button: "right",
        clickCount: 2,
      });
      expect(parseBrowserToolInput(JSON.stringify(serialized), { allowProfile: false })).toEqual(
        coordClick,
      );
    }
  });

  it("reports browser status with live tabs when open and open:false when closed", async () => {
    const activeContext = {
      contextId: "50000000-0000-4000-8000-000000000099" as never,
      threadId,
      actionId: "60000000-0000-4000-8000-000000000099" as never,
      correlationId: "70000000-0000-4000-8000-000000000099" as never,
      authority,
      policy: {
        profileMode: "isolated" as const,
        allowedOrigins: ["*"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 8,
        sessionTimeoutMs: 600_000,
      },
      presentation: "native-live" as const,
      state: "active" as const,
      createdAt: "2026-09-09T10:00:00.000Z" as never,
    };
    let open = false;
    const act = vi.fn(async () =>
      snapshot({
        status: "running",
        context: activeContext,
        observation: {
          revision: 3,
          url: "http://127.0.0.1:3000/home",
          title: "Home",
          tabs: [{ tabId: "t1", url: "http://127.0.0.1:3000/home", title: "Home", active: true }],
        } as never,
      }),
    );
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "chat",
      modelId,
      resolveModelId: () => modelId,
      modelBindings: new Map(),
      executionPolicy: "approval-gated",
      allowProfile: false,
      resolveAuthority: () => authority,
      browser: {
        inspectThread: () =>
          open
            ? snapshot({
                status: "running",
                context: activeContext,
                observation: {
                  revision: 2,
                  url: "http://127.0.0.1:3000/home",
                  title: "Home",
                  viewport: { width: 1280, height: 800 },
                } as never,
              })
            : snapshot(),
        create: vi.fn(),
        act,
        releaseThread: vi.fn(),
      },
      uuid: () => crypto.randomUUID(),
    });

    expect(
      await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "status" }),
      }),
    ).toEqual({
      isError: false,
      result: { open: false, status: "ready" },
    });

    open = true;
    expect(
      await tools.execute({
        name: "octant_browser",
        inputJson: JSON.stringify({ operation: "status" }),
      }),
    ).toEqual({
      isError: false,
      result: {
        open: true,
        status: "running",
        presentation: "native-live",
        profile: "private",
        url: "http://127.0.0.1:3000/home",
        title: "Home",
        viewport: { width: 1280, height: 800 },
        observationRevision: 3,
        tabs: [{ tabId: "t1", url: "http://127.0.0.1:3000/home", title: "Home", active: true }],
      },
    });
  });

  it("requires approval before status reveals stored-profile metadata to a switched model", async () => {
    const storedContext = {
      contextId: "50000000-0000-4000-8000-000000000101" as never,
      threadId,
      actionId: "60000000-0000-4000-8000-000000000101" as never,
      correlationId: "70000000-0000-4000-8000-000000000101" as never,
      authority,
      policy: {
        profile: { kind: "personal" as const },
        profileMode: "isolated" as const,
        allowedOrigins: ["https://account.example"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 60_000,
      },
      presentation: "native-live" as const,
      state: "active" as const,
      createdAt: "2026-09-09T10:00:00.000Z" as never,
    };
    const modelBindings = new Map([
      [
        String(storedContext.contextId),
        {
          modelId: "model-old" as never,
          authority,
        },
      ],
    ]);
    const act = vi.fn(async () =>
      snapshot({
        status: "running",
        context: storedContext,
        observation: {
          revision: 4,
          url: "https://account.example/settings",
          title: "Account Settings",
          tabs: [
            {
              tabId: "t1",
              url: "https://account.example/settings",
              title: "Account Settings",
              active: true,
            },
          ],
        } as never,
      }),
    );
    let approvalOutcome: "denied" | "approved" = "denied";
    const request = vi.fn(async () => approvalOutcome);
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "work",
      modelId: "model-new" as never,
      resolveModelId: () => "model-new" as never,
      modelBindings,
      executionPolicy: "approval-gated",
      resolveAuthority: () => authority,
      approvals: { request },
      browser: {
        inspectThread: () =>
          snapshot({
            status: "running",
            context: storedContext,
            observation: {
              revision: 4,
              url: "https://account.example/settings",
              title: "Account Settings",
              viewport: { width: 1280, height: 800 },
            } as never,
          }),
        create: vi.fn(),
        act,
        releaseThread: vi.fn(),
      },
      uuid: () => crypto.randomUUID(),
    });

    const denied = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "status" }),
    });
    expect(denied).toEqual({
      isError: true,
      result: { error: "browser-approval-denied" },
    });
    expect(request).toHaveBeenCalledOnce();
    expect(act).not.toHaveBeenCalled();

    approvalOutcome = "approved";
    const approved = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "status" }),
    });
    expect(approved).toEqual({
      isError: false,
      result: {
        open: true,
        status: "running",
        presentation: "native-live",
        profile: "personal",
        url: "https://account.example/settings",
        title: "Account Settings",
        viewport: { width: 1280, height: 800 },
        observationRevision: 4,
        tabs: [
          {
            tabId: "t1",
            url: "https://account.example/settings",
            title: "Account Settings",
            active: true,
          },
        ],
      },
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(act).toHaveBeenCalledOnce();
  });

  it("types a one-use thread secret into a field, asks once under Strict, types with no second card outside Strict, and never exposes the value", async () => {
    const secretValue = "s3cr3t-browser-pass-999";
    let spent = false;
    let strict = true;
    let fullAccess = false;
    const done = vi.fn();
    const inspectHandle = vi.fn(({ handle }: { readonly handle: string }) =>
      spent || handle !== "h-pass"
        ? ({ status: "refused", failure: "expired" } as const)
        : ({ status: "available", label: "Staging password", secret: true } as const),
    );
    const redeem = vi.fn(async ({ handle }: { readonly handle: string }) => {
      if (spent || handle !== "h-pass") {
        return { status: "refused", failure: "expired" } as const;
      }
      spent = true;
      return {
        status: "redeemed",
        label: "Staging password",
        value: secretValue,
        secret: true,
        done,
      } as const;
    });
    const typeSecret = vi.fn(async () => ({
      status: "typed" as const,
      url: "https://staging.example.com/login",
      title: "Sign in",
      observationRevision: 2,
    }));
    let approvalOutcome: "approved" | "denied" = "denied";
    const request = vi.fn(async () => approvalOutcome);
    const activeContext = {
      contextId: "50000000-0000-4000-8000-000000000109" as never,
      threadId,
      actionId: "60000000-0000-4000-8000-000000000109" as never,
      correlationId: "70000000-0000-4000-8000-000000000109" as never,
      authority,
      policy: {
        profile: { kind: "private" as const },
        profileMode: "isolated" as const,
        allowedOrigins: ["https://staging.example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 60_000,
      },
      presentation: "native-live" as const,
      state: "active" as const,
      createdAt: "2026-09-09T10:00:00.000Z" as never,
    };
    const modelBindings = new Map([
      [String(activeContext.contextId), { modelId: "model-1" as never, authority }],
    ]);
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "work",
      modelId: "model-1" as never,
      resolveModelId: () => "model-1" as never,
      modelBindings,
      executionPolicy: "approval-gated",
      fullAccess: () => fullAccess,
      strict: () => strict,
      resolveAuthority: () => authority,
      approvals: { request },
      browser: {
        inspectThread: () =>
          snapshot({
            status: "running",
            context: activeContext,
            observation: {
              revision: 2,
              url: "https://staging.example.com/login",
              title: "Sign in",
            } as never,
          }),
        create: vi.fn(),
        act: vi.fn(),
        typeSecret,
        releaseThread: vi.fn(),
      },
      browserSecret: {
        service: { inspectHandle, redeem },
        caller: {
          windowId: String(windowId),
          threadId: String(threadId),
          turnId: "turn-1",
          authority: () => ({ mode: "work", strict, commandsConfined: false }),
          signal: new AbortController().signal,
        },
        strict: () => strict,
      },
      uuid: () => crypto.randomUUID(),
    });

    // Denied below Full access under Strict: handle is NOT redeemed and nothing is typed.
    const denied = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "type-secret",
        selector: "#password",
        handle: "h-pass",
      }),
    });
    expect(denied).toMatchObject({ isError: true, result: { error: "browser-secret-denied" } });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: "https://staging.example.com",
        secretInput: { label: "Staging password" },
      }),
    );
    expect(redeem).not.toHaveBeenCalled();
    expect(typeSecret).not.toHaveBeenCalled();

    // Full access + Strict still asks once before filling.
    fullAccess = true;
    strict = true;
    approvalOutcome = "approved";
    const typedUnderStrict = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "type-secret", ref: "e2", handle: "h-pass" }),
    });
    expect(typedUnderStrict).toEqual({
      isError: false,
      result: {
        status: "typed",
        origin: "https://staging.example.com",
        url: "https://staging.example.com/login",
        title: "Sign in",
        observationRevision: 2,
      },
    });
    expect(JSON.stringify(typedUnderStrict)).not.toContain(secretValue);
    expect(request).toHaveBeenCalledTimes(2);
    expect(redeem).toHaveBeenCalledOnce();
    expect(typeSecret).toHaveBeenCalledWith(
      expect.objectContaining({ ref: "e2", value: secretValue }),
    );
    expect(done).toHaveBeenCalledOnce();

    // Spent handle is refused without prompting again.
    const reused = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "type-secret", ref: "e2", handle: "h-pass" }),
    });
    expect(reused).toMatchObject({ isError: true, result: { error: "browser-secret-expired" } });
    expect(request).toHaveBeenCalledTimes(2);

    // Full access outside Strict skips the second per-fill prompt.
    spent = false;
    strict = false;
    const typedFullAccess = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "type-secret", ref: "e2", handle: "h-pass" }),
    });
    expect(typedFullAccess).toMatchObject({ isError: false, result: { status: "typed" } });
    expect(request).toHaveBeenCalledTimes(2);

    // Below Full access outside Strict it is typed with no second card too.
    spent = false;
    fullAccess = false;
    const typedAtAuto = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({ operation: "type-secret", ref: "e2", handle: "h-pass" }),
    });
    expect(typedAtAuto).toMatchObject({ isError: false, result: { status: "typed" } });
    expect(request).toHaveBeenCalledTimes(2);

    // Refuses include/steps so page text or screenshots cannot piggyback on type-secret.
    const withInclude = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "type-secret",
        ref: "e2",
        handle: "h-pass",
        include: ["screenshot"],
      }),
    });
    expect(withInclude).toMatchObject({
      isError: true,
      result: { error: "invalid-browser-input" },
    });
  });

  it("preflights the target before asking or spending a secret handle and rechecks approval after async redemption", async () => {
    let strict = false;
    let spent = false;
    const done = vi.fn();
    let toggleStrictDuringRedeem = false;
    const inspectHandle = vi.fn(({ handle }: { readonly handle: string }) =>
      spent || handle !== "h-pass"
        ? ({ status: "refused", failure: "expired" } as const)
        : ({ status: "available", label: "Staging password", secret: true } as const),
    );
    const redeem = vi.fn(async ({ handle }: { readonly handle: string }) => {
      if (spent || handle !== "h-pass") {
        return { status: "refused", failure: "expired" } as const;
      }
      spent = true;
      await Promise.resolve();
      if (toggleStrictDuringRedeem) strict = true;
      return {
        status: "redeemed",
        label: "Staging password",
        value: "s3cr3t",
        secret: true,
        done,
      } as const;
    });
    let preflightResult:
      | { readonly status: "ready" }
      | { readonly status: "refused"; readonly reason: "not-editable"; readonly message: string } =
      {
        status: "refused",
        reason: "not-editable",
        message: "The target is not an editable text or credential field.",
      };
    const inspectSecretTarget = vi.fn(async () => preflightResult);
    const typeSecret = vi.fn(async () => ({
      status: "typed" as const,
      url: "https://staging.example.com/login",
      title: "Sign in",
    }));
    const request = vi.fn(async () => "approved" as const);
    const activeContext = {
      contextId: "50000000-0000-4000-8000-000000000110" as never,
      threadId,
      actionId: "60000000-0000-4000-8000-000000000110" as never,
      correlationId: "70000000-0000-4000-8000-000000000110" as never,
      authority,
      policy: {
        profile: { kind: "private" as const },
        profileMode: "isolated" as const,
        allowedOrigins: ["*"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 60_000,
      },
      presentation: "native-live" as const,
      state: "active" as const,
      createdAt: "2026-09-09T10:00:00.000Z" as never,
    };
    const tools = createBrowserAppManagedTools({
      windowId,
      threadId,
      mode: "work",
      modelId: "model-1" as never,
      resolveModelId: () => "model-1" as never,
      modelBindings: new Map([
        [String(activeContext.contextId), { modelId: "model-1" as never, authority }],
      ]),
      executionPolicy: "full-access",
      fullAccess: () => true,
      resolveAuthority: () => authority,
      approvals: { request },
      browser: {
        inspectThread: () =>
          snapshot({
            status: "running",
            context: activeContext,
            observation: {
              revision: 2,
              url: "https://staging.example.com/login",
              title: "Sign in",
            } as never,
          }),
        create: vi.fn(),
        act: vi.fn(),
        inspectSecretTarget,
        typeSecret,
        releaseThread: vi.fn(),
      },
      browserSecret: {
        service: { inspectHandle, redeem },
        caller: {
          windowId: String(windowId),
          threadId: String(threadId),
          turnId: "turn-1",
          authority: () => ({ mode: "work", strict, commandsConfined: false }),
          signal: new AbortController().signal,
        },
        strict: () => strict,
      },
      uuid: () => crypto.randomUUID(),
    });

    // 1. Failing preflight refuses before prompting or redeeming, keeping the handle unspent.
    const badTarget = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "type-secret",
        selector: "#submit",
        handle: "h-pass",
      }),
    });
    expect(badTarget).toMatchObject({
      isError: true,
      result: { error: "browser-secret-not-editable" },
    });
    expect(inspectSecretTarget).toHaveBeenCalledWith(
      expect.objectContaining({
        selector: "#submit",
        expectedOrigin: "https://staging.example.com",
      }),
    );
    expect(request).not.toHaveBeenCalled();
    expect(redeem).not.toHaveBeenCalled();
    expect(typeSecret).not.toHaveBeenCalled();
    expect(spent).toBe(false);

    // 2. Enabling Strict while redeem() awaits refuses without typing and wipes the secret.
    preflightResult = { status: "ready" };
    toggleStrictDuringRedeem = true;
    const strictChanged = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "type-secret",
        selector: "#password",
        handle: "h-pass",
      }),
    });
    expect(strictChanged).toMatchObject({
      isError: true,
      result: { error: "browser-secret-approval-required" },
    });
    expect(request).not.toHaveBeenCalled();
    expect(typeSecret).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledOnce();

    // 3. Normal fill carries expectedOrigin for the Private page and an admit check.
    spent = false;
    strict = false;
    toggleStrictDuringRedeem = false;
    const typed = await tools.execute({
      name: "octant_browser",
      inputJson: JSON.stringify({
        operation: "type-secret",
        selector: "#password",
        handle: "h-pass",
      }),
    });
    expect(typed).toMatchObject({
      isError: false,
      result: { status: "typed", origin: "https://staging.example.com" },
    });
    expect(typeSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        selector: "#password",
        expectedOrigin: "https://staging.example.com",
        admit: expect.any(Function),
      }),
    );
  });
});
