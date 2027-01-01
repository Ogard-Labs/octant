import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  decodeCodeLanguageDocumentRequest,
  decodeCodeLanguageReadRequest,
} from "@octant/contracts/code-language";
import { describe, expect, it, vi } from "vitest";
import {
  decodeCodeChangesSinceMessageQuery,
  MAX_CHANGES_SINCE_MESSAGE_BYTES,
} from "@octant/contracts/code-changes-since-message";
import {
  decodeCodeProviderFileReviewDecisionRequest,
  decodeCodeProviderFileReviewRequest,
} from "@octant/contracts/code-provider-file-review";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCheckoutThreadCommand } from "@octant/contracts/checkout-threads";
import {
  CheckoutThreadClientFailure,
  CheckoutThreadClientSnapshotRequiredError,
  createCheckoutThreadClient,
  pendingCodeCheckTargets,
  MAX_CODE_NDJSON_LINE_BYTES,
  PullRequestControlsUnavailableError,
} from "./checkoutThreadClient";

const baseUrl = "http://127.0.0.1:4310";
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const now = "2026-07-20T21:00:00.000Z";
const ids = {
  thread: "10000000-0000-4000-8000-000000000001",
  project: "20000000-0000-4000-8000-000000000001",
  bindingRevision: "30000000-0000-4000-8000-000000000001",
  checkout: "40000000-0000-4000-8000-000000000001",
  content: "60000000-0000-4000-8000-000000000001",
  operation: "70000000-0000-4000-8000-000000000001",
  terminal: "80000000-0000-4000-8000-000000000001",
  provider: "50000000-0000-4000-8000-000000000001",
} as const;
const repositoryId = `repo_${"a".repeat(64)}`;

const thread = {
  id: ids.thread,
  projectId: ids.project,
  bindingRevisionId: ids.bindingRevision,
  repositoryId,
  checkoutId: ids.checkout,
  title: "Authority notes",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/phase-7-authority-foundation",
    remoteName: "origin",
    proposedBaseRepository: "octocat/octant",
    proposedBaseBranch: "development",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: now,
} as const;

const settings = {
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
  version: 1,
  updatedAt: now,
} as const;

function frame(sequence: number) {
  return {
    threadId: ids.thread,
    sequence,
    event: { kind: "thread-updated", thread: { ...thread, version: sequence } },
  } as const;
}

describe("code client", () => {
  it("keeps the conflict status while displaying a thread creation refusal", () => {
    expect(
      new CheckoutThreadClientFailure(
        { category: "conflict", message: "Code thread already exists." },
        409,
      ),
    ).toMatchObject({
      category: "conflict",
      status: 409,
      message: "Thread already exists.",
    });
  });

  it("preserves a terminal ownership refusal and displays the current thread name", () => {
    expect(
      new CheckoutThreadClientFailure(
        { category: "unauthorized", message: "Terminal belongs to another code thread." },
        403,
      ),
    ).toMatchObject({
      category: "unauthorized",
      status: 403,
      message: "Terminal belongs to another thread.",
    });
  });

  it("sends only the selected Code message and bounds the returned comparison", async () => {
    const query = decodeCodeChangesSinceMessageQuery({
      threadId: ids.thread,
      checkoutId: ids.checkout,
      turnOperationId: ids.operation,
    });
    const answer = {
      status: "ready",
      baseline: "a".repeat(40),
      tree: "b".repeat(40),
      capturedAt: now,
      changedFiles: { files: [], total: 0, truncated: false },
      diff: { text: "", truncated: false },
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(answer))
      .mockResolvedValueOnce(
        Response.json({
          ...answer,
          diff: { text: "a".repeat(MAX_CHANGES_SINCE_MESSAGE_BYTES + 1), truncated: true },
        }),
      );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const { signal } = new AbortController();
    await expect(client.readChangesSinceMessage?.(query, signal)).resolves.toEqual(answer);
    expect(fetch).toHaveBeenCalledWith(
      baseUrl + "/api/code/git/changes-since-message",
      expect.objectContaining({ method: "POST", body: JSON.stringify(query), signal }),
    );
    await expect(client.readChangesSinceMessage?.(query)).rejects.toThrow();
  });

  it("reports managed worktree progress and accepts the same command's result from an older host", async () => {
    const receiptId = "80000000-0000-4000-8000-000000000002";
    const resolvedHead = "a".repeat(40);
    const result = {
      kind: "managed-thread-created",
      thread,
      checkout: {
        id: ids.checkout,
        kind: "managed-worktree",
        repositoryId,
        availability: "available",
        head: { kind: "branch", name: thread.deliveryTarget.branchIntent, oid: resolvedHead },
        ownershipReceiptId: receiptId,
        observedAt: now,
      },
      provenance: { receiptId, mode: "local", branch: "development", resolvedHead },
    };
    const command = decodeCheckoutThreadCommand({
      kind: THREAD_COMMAND.checkout.createManaged,
      threadId: ids.thread,
      projectId: ids.project,
      bindingRevisionId: ids.bindingRevision,
      title: thread.title,
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      executionPolicy: thread.executionPolicy,
      permissionPersistence: thread.permissionPersistence,
      deliveryTarget: thread.deliveryTarget,
      sourceBranch: "development",
      startFromOrigin: false,
    });
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"kind":"progress","progr'));
        controller.enqueue(encoder.encode('ess":{"phase":"checkout","sourceMs":12}}\n'));
        controller.enqueue(encoder.encode(`${JSON.stringify({ kind: "result", result })}\n`));
        controller.close();
      },
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(stream, { headers: { "content-type": "application/x-ndjson" } }),
      )
      .mockResolvedValueOnce(Response.json(result));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const progress = vi.fn();
    await expect(client.execute(command, undefined, progress)).resolves.toEqual(result);
    expect(progress).toHaveBeenCalledExactlyOnceWith({ phase: "checkout", sourceMs: 12 });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ headers: { accept: "application/x-ndjson" } });
    progress.mockClear();
    await expect(client.execute(command, undefined, progress)).resolves.toEqual(result);
    expect(progress).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("authenticates bounded provider checkpoint reads and rejects injected session authority", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ status: "refused", reason: "cold-unavailable" }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const input = decodeCodeProviderFileReviewRequest({
      kind: "file",
      threadId: ids.thread,
      checkoutId: ids.checkout,
      path: "sample.txt",
    });
    expect(await client.readProviderFileReview?.(input)).toEqual({
      status: "refused",
      reason: "cold-unavailable",
    });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/provider-file-review`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(input),
        headers: expect.objectContaining({ "x-octant-window-capability": capability }),
      }),
    );
    await expect(
      client.readProviderFileReview?.({ ...input, sessionId: "forged" } as never),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("sends only an explicit scoped provider decision with the server revision", async () => {
    const fetch = vi.fn(async () => Response.json({ status: "applied" }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const input = decodeCodeProviderFileReviewDecisionRequest({
      kind: "decide",
      threadId: ids.thread,
      checkoutId: ids.checkout,
      path: "sample.txt",
      scopeId: "native-turn:1",
      revision: "c".repeat(64),
      decision: "approve",
    });
    await expect(client.readProviderFileReview?.(input as never)).rejects.toThrow();
    await expect(
      client.decideProviderFileReview?.({ ...input, sessionId: "forged" } as never),
    ).rejects.toThrow();
    await expect(
      client.decideProviderFileReview?.({ ...input, revision: "" } as never),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    await expect(client.decideProviderFileReview?.(input)).resolves.toEqual({ status: "applied" });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/provider-file-review`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(input),
        headers: expect.objectContaining({ "x-octant-window-capability": capability }),
      }),
    );
  });
  it("classifies a fetch rejection as a disconnected transport", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("socket closed"));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.bootstrap()).rejects.toMatchObject({
      category: "disconnected",
      message: "The thread service is unavailable.",
    });
  });

  it("reads a bootstrap that names the Projects' planner threads", async () => {
    const answer = { settings, threads: [thread], checkouts: [] };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          ...answer,
          plannerThreadIds: [ids.thread],
          projectConversationIds: [ids.thread],
        }),
      )
      // A host with no planner still sends the list, empty.
      .mockResolvedValueOnce(Response.json({ ...answer, plannerThreadIds: [] }))
      .mockResolvedValueOnce(Response.json(answer))
      .mockResolvedValueOnce(Response.json({ ...answer, plannerThreadIds: "all" }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.bootstrap()).resolves.toMatchObject({
      threads: [thread],
      plannerThreadIds: [ids.thread],
      projectConversationIds: [ids.thread],
    });
    await expect(client.bootstrap()).resolves.toMatchObject({ plannerThreadIds: [] });
    // An older host omits the list; the reader then knows of no planner.
    expect(await client.bootstrap()).not.toHaveProperty("plannerThreadIds");
    await expect(client.bootstrap()).rejects.toMatchObject({
      message: "The thread service returned an invalid response.",
    });
  });

  it("authenticates strict bootstrap and command requests, rejecting invalid commands before send", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          settings,
          threads: [thread],
          checkouts: [
            {
              id: ids.checkout,
              repositoryId,
              kind: "existing-worktree",
              availability: "available",
              head: { kind: "branch", name: "main", oid: "a".repeat(40) },
              observedAt: now,
            },
          ],
          activity: [{ threadId: ids.thread, lastSequence: 7 }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          kind: "thread-lifecycle-changed",
          threadId: ids.thread,
          lifecycle: "archived",
          version: 2,
        }),
      );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.bootstrap()).resolves.toMatchObject({
      threads: [thread],
      activity: [{ threadId: ids.thread, lastSequence: 7 }],
    });
    await expect(
      client.execute({
        kind: THREAD_COMMAND.checkout.changeLifecycle,
        threadId: ids.thread as never,
        expectedVersion: 1 as never,
        lifecycle: "archived",
      }),
    ).resolves.toMatchObject({ kind: "thread-lifecycle-changed" });

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      `${baseUrl}/api/code/bootstrap`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      `${baseUrl}/api/code/commands`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-octant-window-capability": capability }),
      }),
    );

    await expect(client.execute({ kind: "not-code" } as never)).rejects.toMatchObject({
      category: "invalid",
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("reads navigation from the authenticated Code navigation route", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        threads: [thread],
        activity: [{ threadId: ids.thread, lastSequence: 7 }],
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.navigation()).resolves.toEqual({
      threads: [thread],
      activity: [{ threadId: ids.thread, lastSequence: 7 }],
      runtime: [],
    });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/navigation`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
  });

  it("keeps unchanged checkout threads while replacing live steps, activity and planner membership", async () => {
    const runtime = { threadId: ids.thread, executing: true };
    const before = {
      threads: [thread],
      activity: [{ threadId: ids.thread, lastSequence: 7 }],
      runtime: [runtime],
      plannerThreadIds: [ids.thread],
    };
    const changed = {
      threads: [],
      activity: [{ threadId: ids.thread, lastSequence: 8 }],
      runtime: [{ ...runtime, liveStep: { kind: "tool", tool: "Read" } }],
      projectConversationIds: [ids.thread],
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(before, { headers: { "x-octant-list-changes": "1" } }))
      .mockResolvedValueOnce(Response.json({ kind: "full", cursor: ids.operation, value: before }))
      .mockResolvedValueOnce(
        Response.json({
          kind: "delta",
          base: ids.operation,
          cursor: ids.terminal,
          value: changed,
          removed: {},
          order: {},
        }),
      );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    await client.navigation();
    const baseline = await client.navigation();
    const after = await client.navigation();
    expect(after).toEqual({ ...changed, threads: [thread] });
    expect(after.threads[0]).toBe(baseline.threads[0]);
    expect(fetch.mock.calls.map(([input]) => input)).toEqual([
      baseUrl + "/api/code/navigation",
      baseUrl + "/api/code/navigation?changes=start",
      baseUrl + "/api/code/navigation?changes=" + ids.operation,
    ]);
  });

  it("reads a page of archived checkout threads by cursor from the archive route", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ threads: [thread], nextCursor: "cursor-2" }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.archivedThreads?.({ before: "cursor-1", limit: 25 })).resolves.toEqual({
      threads: [thread],
      nextCursor: "cursor-2",
    });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/archived?limit=25&before=cursor-1`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("searches Code message text through the authenticated route", async () => {
    const answer = {
      query: "parser",
      truncated: true,
      hits: [
        {
          threadId: ids.thread,
          operationId: "70000000-0000-4000-8000-000000000002",
          title: "Parser fix",
          lifecycle: "archived",
          projectId: thread.projectId,
          snippet: "fix the parser",
        },
      ],
    };
    const fetch = vi.fn().mockResolvedValue(Response.json(answer));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.searchTranscript("parser")).resolves.toEqual(answer);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/transcript-search?q=parser`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
  });

  it("sends strict opaque Code operations through the authenticated command endpoint", async () => {
    const result = {
      kind: "operation-accepted",
      operationId: "70000000-0000-4000-8000-000000000001",
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(result));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const operation = {
      kind: "start-terminal",
      operationId: result.operationId,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: "70000000-0000-4000-8000-000000000002",
      columns: 100,
      rows: 30,
      credentialRefs: [],
    } as const;

    await expect(client.executeOperation(operation as never)).resolves.toEqual(result);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/commands`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-octant-window-capability": capability }),
        body: JSON.stringify(operation),
      }),
    );

    await expect(
      client.executeOperation({ ...operation, checkoutRoot: "/private/repository" } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("inspects a thread terminal without creating a journaled operation", async () => {
    const inspection = { terminalId: ids.terminal, state: "running" } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(inspection));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const request = {
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: ids.terminal,
    } as const;

    await expect(client.inspectTerminal(request as never)).resolves.toEqual(inspection);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/terminals/inspect`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        }),
        body: JSON.stringify(request),
      }),
    );
  });

  it("asks for a thread's cleaned-up worktree standing and reads it, and a standing it does not know leaves the view readable", async () => {
    const checkout = {
      id: ids.checkout,
      repositoryId,
      kind: "plain-folder",
      availability: "available",
      head: { kind: "none" },
      observedAt: now,
    };
    const view = { thread, checkout, lastSequence: 3 };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...view, worktreeCleanup: "cleaned-up" }))
      .mockResolvedValueOnce(Response.json({ ...view, worktreeCleanup: "somewhere-new" }))
      .mockResolvedValueOnce(Response.json(view));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.thread(ids.thread as never)).resolves.toMatchObject({
      worktreeCleanup: "cleaned-up",
    });
    // The query is how the host knows this build reads the field; an older
    // build never sends it, and its strict decoder is never shown the key.
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      `${baseUrl}/api/code/threads/${ids.thread}?reads=worktree-cleanup`,
    );
    expect(await client.thread(ids.thread as never)).not.toHaveProperty("worktreeCleanup");
    expect(await client.thread(ids.thread as never)).not.toHaveProperty("worktreeCleanup");
  });

  it("reads a thread from a host that refuses the cleaned-up worktree query, and asks it once", async () => {
    const checkout = {
      id: ids.checkout,
      repositoryId,
      kind: "plain-folder",
      availability: "available",
      head: { kind: "none" },
      observedAt: now,
    };
    const view = { thread, checkout, lastSequence: 3 };
    const refusal = () =>
      Response.json({ category: "invalid", message: "Code request is invalid." }, { status: 400 });
    const fetch = vi.fn(async (url: string) =>
      url.includes("?") ? refusal() : Response.json(view),
    );
    const client = createCheckoutThreadClient({
      baseUrl,
      fetch: fetch as never,
      windowCapability: capability,
    });

    await expect(client.thread(ids.thread as never)).resolves.toMatchObject({ lastSequence: 3 });
    await expect(client.thread(ids.thread as never)).resolves.toMatchObject({ lastSequence: 3 });
    expect(fetch.mock.calls.map(([url]) => String(url).includes("?"))).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("shows a real 400 on a thread read instead of hiding it behind the older-host retry", async () => {
    const refusal = () =>
      Response.json({ category: "invalid", message: "Code request is invalid." }, { status: 400 });
    const fetch = vi.fn(async (_url: string) => refusal());
    const client = createCheckoutThreadClient({
      baseUrl,
      fetch: fetch as never,
      windowCapability: capability,
    });

    await expect(client.thread(ids.thread as never)).rejects.toMatchObject({
      category: "invalid",
    });
    // The host was not marked older, so the next read still sends the query.
    await expect(client.thread(ids.thread as never)).rejects.toMatchObject({ category: "invalid" });
    expect(fetch.mock.calls.map(([url]) => String(url).includes("?"))).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it("posts the ordered preview and reviewed revision without starting a Code operation", async () => {
    const query = {
      projectId: ids.project,
      baseBranch: "main",
      acceptanceCriteria: "Tests pass",
      sources: [
        { threadId: ids.thread, checkoutId: ids.checkout, branch: "feature/one" },
        {
          threadId: "10000000-0000-4000-8000-000000000002",
          checkoutId: "40000000-0000-4000-8000-000000000002",
          branch: "feature/two",
        },
      ],
      expectedRevision: "c".repeat(64),
    };
    const answer = { kind: "refused", message: "Review the selection again." };
    const fetch = vi.fn().mockResolvedValue(Response.json(answer));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    await expect(client.previewBranches?.(query as never)).resolves.toEqual(answer);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/board/branch-preview`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(query) }),
    );
    await expect(
      client.previewBranches?.({ ...query, authorization: true } as never),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("posts bounded conflict candidates without client paths and rejects unsafe answers", async () => {
    const query = {
      projectId: ids.project,
      sources: [
        { threadId: ids.thread, checkoutId: ids.checkout, branch: "feature/one" },
        {
          threadId: "10000000-0000-4000-8000-000000000002",
          checkoutId: "40000000-0000-4000-8000-000000000002",
          branch: "feature/two",
        },
      ],
    };
    const pair = {
      baseBranch: "main",
      threads: query.sources.map((row) => row.threadId),
      paths: ["src/shared.ts"],
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json([pair]))
      .mockResolvedValueOnce(Response.json([{ ...pair, paths: ["../private"] }]));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const signal = new AbortController().signal;
    await expect(client.branchConflicts?.(query as never, signal)).resolves.toEqual([pair]);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/board/branch-conflicts`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(query), signal }),
    );
    await expect(
      client.branchConflicts?.({ ...query, paths: ["secret"] } as never),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(client.branchConflicts?.(query as never)).rejects.toThrow();
  });

  it("queries the checkout thread Board and decodes the resolved view", async () => {
    const view = {
      version: 1,
      query: { version: 1, statuses: ["ready", "in-progress", "waiting", "done"] },
      cards: [],
      generatedAt: now,
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(view));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.queryBoard({ version: 1, statuses: ["waiting"] } as never),
    ).resolves.toEqual(view);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/board`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-octant-window-capability": capability }),
        body: JSON.stringify({ version: 1, statuses: ["waiting"] }),
      }),
    );
  });

  it("rejects an invalid board query before sending it", async () => {
    const fetch = vi.fn();
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.queryBoard({ version: 1, statuses: ["blocked"] } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("queries the cached project pull-request snapshot without a refresh flag", async () => {
    const view = {
      version: 1,
      query: { version: 1 },
      projects: [],
      rows: [],
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "empty" },
      generatedAt: now,
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(view));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.queryProjectPullRequests({ version: 1 })).resolves.toEqual(view);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/project-pull-requests`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ version: 1 }),
      }),
    );
  });

  it("refreshes project pull requests through a distinct envelope and refuses owner credentials", async () => {
    const view = {
      version: 1,
      query: { version: 1 },
      projects: [],
      rows: [],
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: now },
      generatedAt: now,
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(view));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.refreshProjectPullRequests({ kind: "refresh-all" })).resolves.toEqual(view);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/project-pull-requests/refresh`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ kind: "refresh-all" }),
      }),
    );
    await expect(
      client.refreshProjectPullRequests({
        kind: "refresh-all",
        owner: "octant",
        credentials: "secret",
      } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    await expect(
      client.queryProjectPullRequests({ version: 1, refresh: true, owner: "octant" } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("queries cached project pull-request detail without a refresh flag", async () => {
    const detailQuery = {
      projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    };
    const view = {
      version: 1,
      query: detailQuery,
      detail: { state: "empty" },
      freshness: { status: "empty" },
      linkedThreads: [],
      generatedAt: now,
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(view));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.queryProjectPullRequestDetail(detailQuery)).resolves.toEqual(view);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/project-pull-requests/detail`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(detailQuery),
      }),
    );
  });

  it("refreshes project pull-request detail through a distinct envelope and refuses owner credentials", async () => {
    const detailQuery = {
      projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    };
    const view = {
      version: 1,
      query: detailQuery,
      detail: { state: "empty" },
      freshness: { status: "empty" },
      linkedThreads: [],
      generatedAt: now,
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(view));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.refreshProjectPullRequestDetail(detailQuery)).resolves.toEqual(view);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/project-pull-requests/detail/refresh`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(detailQuery),
      }),
    );
    await expect(
      client.refreshProjectPullRequestDetail({
        ...detailQuery,
        owner: "octant",
        credentials: "secret",
      } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    await expect(
      client.queryProjectPullRequestDetail({ ...detailQuery, refresh: true } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("merges a pull request through the explicit user command and rejects forged identity", async () => {
    const command = {
      projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
      method: "squash",
      headSha: "a".repeat(40),
    } as const;
    const outcome = {
      status: "merged",
      number: 12,
      method: "squash",
      mergedAt: now,
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(outcome));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.mergeProjectPullRequest?.(command)).resolves.toEqual(outcome);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/project-pull-requests/merge`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(command),
      }),
    );
    await expect(
      client.mergeProjectPullRequest?.({ ...command, owner: "octant" } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("sends a stack merge and the person's pull-request actions, and rejects malformed ones locally", async () => {
    const target = {
      projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
      repositoryOwner: "octant",
      repositoryName: "octant",
    } as const;
    const stack = {
      ...target,
      method: "squash",
      confirmed: true,
      items: [
        { number: 1, headSha: "a".repeat(40) },
        { number: 2, headSha: "b".repeat(40) },
      ],
    } as const;
    const stackOutcome = { status: "merged", merged: [1, 2] } as const;
    const action = { kind: "close", ...target, number: 12 } as const;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(stackOutcome))
      .mockResolvedValueOnce(Response.json({ status: "done" }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.mergeProjectPullRequestStack?.(stack)).resolves.toEqual(stackOutcome);
    await expect(client.actOnProjectPullRequest?.(action)).resolves.toEqual({ status: "done" });
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      `${baseUrl}/api/code/project-pull-requests/merge-stack`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(stack) }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      `${baseUrl}/api/code/project-pull-requests/actions`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(action) }),
    );
    await expect(
      client.mergeProjectPullRequestStack?.({ ...stack, items: [] } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    await expect(
      client.mergeProjectPullRequestStack?.({ ...stack, confirmed: false } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    await expect(
      client.actOnProjectPullRequest?.({ ...action, kind: "approve" } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("sends a confirmed stack rebase and rejects an unconfirmed one locally", async () => {
    const rebase = {
      projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
      repositoryOwner: "octant",
      repositoryName: "octant",
      confirmed: true,
      baseBranch: "main",
      items: [{ number: 1, headSha: "a".repeat(40) }],
    } as const;
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ status: "up-to-date" }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.rebaseProjectPullRequestStack?.(rebase)).resolves.toEqual({
      status: "up-to-date",
    });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/project-pull-requests/rebase-stack`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(rebase) }),
    );
    await expect(
      client.rebaseProjectPullRequestStack?.({ ...rebase, confirmed: false } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reads the labels and review threads the person's controls name", async () => {
    const query = {
      projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    } as const;
    const context = {
      status: "read",
      labels: ["bug"],
      repositoryLabels: ["bug", "p1"],
      reviewThreads: [],
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(context));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.readProjectPullRequestActionContext?.(query)).resolves.toEqual(context);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/project-pull-requests/action-context`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(query) }),
    );
    await expect(
      client.readProjectPullRequestActionContext?.({ ...query, number: 0 } as never),
    ).rejects.toMatchObject({ category: "invalid" });
  });

  it("sends the pull-request switch commands and an unsupported forge comes back as a value", async () => {
    const target = {
      projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    } as const;
    const unsupported = { status: "unsupported", reason: "auto-merge-not-allowed" } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(unsupported));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const command = { kind: "enable", target, headSha: "a1" } as const;

    await expect(client.setProjectPullRequestMergeWhenReady?.(command)).resolves.toEqual(
      unsupported,
    );
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/project-pull-requests/merge-when-ready`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(command) }),
    );
    await expect(
      client.setProjectPullRequestAutoFix?.({ kind: "enable", target } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reads a GitLab merge request's switches by its whole path", async () => {
    const target = {
      projectId: decodeProjectId(ids.project),
      forge: "gitlab",
      repositoryOwner: "group/sub",
      repositoryName: "app",
      number: 12,
    } as const;
    const view = {
      version: 1,
      target,
      mergeWhenReady: { status: "off" },
      autoFix: { status: "off" },
      generatedAt: "2026-12-17T12:00:00.000Z",
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(view));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.queryProjectPullRequestSwitches?.(target)).resolves.toEqual(view);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/project-pull-requests/switches`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(target) }),
    );
    await expect(
      client.queryProjectPullRequestSwitches?.({ ...target, forge: undefined } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports unavailable pull request controls when their modules fail to load", async () => {
    const fetch = vi.fn();
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const unavailable = () => {
      throw new Error("Missing module");
    };
    vi.doMock("@octant/contracts/code-project-pull-requests", unavailable);
    vi.doMock("@octant/contracts/code-project-pull-request-switches", unavailable);
    try {
      await expect(client.queryProjectPullRequests({ version: 1 })).rejects.toBeInstanceOf(
        PullRequestControlsUnavailableError,
      );
      await expect(
        client.queryProjectPullRequestSwitches?.({
          projectId: decodeProjectId(ids.project),
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 12,
        }),
      ).rejects.toBeInstanceOf(PullRequestControlsUnavailableError);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock("@octant/contracts/code-project-pull-requests");
      vi.doUnmock("@octant/contracts/code-project-pull-request-switches");
    }
  });

  it("sends composer activity only for a valid thread", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.noteComposerActivity?.("bad" as never)).rejects.toMatchObject({
      category: "invalid",
    });
    expect(fetch).not.toHaveBeenCalled();
    await client.noteComposerActivity?.(decodeThreadId(ids.thread));
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/composer-activity`,
      expect.objectContaining({ method: "POST", body: JSON.stringify({ threadId: ids.thread }) }),
    );
  });

  it("reads a checkout thread follow-up view over the authenticated endpoint", async () => {
    const view = {
      threadId: ids.thread,
      followUpVersion: 3,
      followUp: {
        threadId: ids.thread,
        state: "open",
        origin: "automatic",
        reason: "Awaiting approval",
        triggerSequence: 7,
        acknowledgedThroughSequence: 0,
        createdAt: now,
      },
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(view));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.readFollowUp(ids.thread as never)).resolves.toEqual(view);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/threads/${ids.thread}/follow-up`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
  });

  it("reads open Code follow-ups in one batch and remembers an older host's 404", async () => {
    const view = {
      threadId: ids.thread,
      followUpVersion: 3,
      followUp: {
        threadId: ids.thread,
        state: "open",
        origin: "automatic",
        reason: "Awaiting approval",
        triggerSequence: 7,
        acknowledgedThroughSequence: 0,
        createdAt: now,
      },
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json({ followUps: [view] }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.listOpenFollowUps?.()).resolves.toEqual({ followUps: [view] });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/follow-ups`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );

    const legacyFetch = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    const legacyClient = createCheckoutThreadClient({
      baseUrl,
      fetch: legacyFetch,
      windowCapability: capability,
    });
    await expect(legacyClient.listOpenFollowUps?.()).resolves.toBeUndefined();
    await expect(legacyClient.listOpenFollowUps?.()).resolves.toBeUndefined();
    expect(legacyFetch).toHaveBeenCalledTimes(1);
  });

  it("executes a Code follow-up command and decodes the updated marker", async () => {
    const command = {
      kind: THREAD_COMMAND.checkout.completeFollowUp,
      threadId: ids.thread,
      expectedVersion: 3,
      acknowledgedThroughSequence: 7,
    } as const;
    const updated = {
      kind: "follow-up-updated",
      followUp: {
        threadId: ids.thread,
        state: "completed",
        origin: "automatic",
        reason: "Awaiting approval",
        triggerSequence: 7,
        acknowledgedThroughSequence: 7,
        createdAt: now,
        completedAt: now,
      },
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(updated));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.executeFollowUp(command as never)).resolves.toEqual(updated);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/threads/${ids.thread}/follow-up`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-octant-window-capability": capability }),
        body: JSON.stringify({ ...command, kind: WIRE_THREAD_COMMAND.checkout.completeFollowUp }),
      }),
    );
  });

  it("rejects an invalid Code follow-up command before sending it", async () => {
    const fetch = vi.fn();
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.executeFollowUp({ kind: THREAD_COMMAND.checkout.openFollowUp } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads the Project planner view from the planner route", async () => {
    const view = {
      designation: { kind: "none", projectId: ids.project, updatedAt: now },
      designationVersion: 0,
      proposals: [],
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(view));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    const readPlanner = client.readPlanner;
    if (readPlanner === undefined) throw new Error("expected the planner client");
    await expect(readPlanner(ids.project as never)).resolves.toEqual(view);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/planner/${ids.project}`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
  });

  it("executes a planner designation command and hands back its refusal as a value", async () => {
    const command = {
      kind: "designate-code-planner-thread",
      projectId: ids.project,
      threadId: ids.thread,
      expectedVersion: 0,
    } as const;
    const outcome = {
      status: "refused",
      reason: "planner-already-designated",
      message: "This Project already has a thread that surveys its board. Stop using it first.",
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(outcome));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    const executePlanner = client.executePlanner;
    if (executePlanner === undefined) throw new Error("expected the planner client");
    await expect(executePlanner(command as never)).resolves.toEqual(outcome);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/planner/commands`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(command) }),
    );
  });

  it("rejects a malformed planner proposal command before sending it", async () => {
    const fetch = vi.fn();
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    const executePlannerProposal = client.executePlannerProposal;
    if (executePlannerProposal === undefined) throw new Error("expected the planner client");
    await expect(
      executePlannerProposal({ kind: "confirm-planner-work-proposal" } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects non-loopback base URLs before exposing the window capability", () => {
    const fetch = vi.fn();

    expect(() =>
      createCheckoutThreadClient({
        baseUrl: "https://example.com",
        fetch,
        windowCapability: capability,
      }),
    ).toThrow("loopback");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a crossed operation response identity", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        kind: "operation-accepted",
        operationId: "70000000-0000-4000-8000-000000000099",
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.executeOperation({
        kind: "stop-terminal",
        operationId: "70000000-0000-4000-8000-000000000001",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: "70000000-0000-4000-8000-000000000002",
      } as never),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("rejects oversized evidence before buffering the response body", async () => {
    const response = new Response(new Uint8Array(), {
      headers: {
        "content-type": "application/octet-stream",
        "x-octant-content-length": String(64 * 1024 * 1024 + 1),
        "x-octant-content-digest": "a".repeat(64),
      },
    });
    const arrayBuffer = vi.spyOn(response, "arrayBuffer");
    const client = createCheckoutThreadClient({
      baseUrl,
      fetch: vi.fn().mockResolvedValue(response),
      windowCapability: capability,
    });

    await expect(
      client.content("60000000-0000-4000-8000-000000000001" as never),
    ).rejects.toMatchObject({ category: "unavailable" });
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("sends text saves as exact UTF-8 with only compact identity metadata headers", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        kind: "code-file-save-result",
        result: {
          status: "completed",
          metadata: {
            identity: { device: "1", inode: "2" },
            byteLength: 5,
            modifiedNanoseconds: "3",
            digest: "b".repeat(64),
          },
        },
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.save({
        threadId: ids.thread as never,
        checkoutId: ids.checkout as never,
        path: "src/caf\u00e9.ts" as never,
        expectedIdentity: { device: "1", inode: "2" },
        expectedDigest: "a".repeat(64),
        text: "caf\u00e9",
      }),
    ).resolves.toMatchObject({ status: "completed", metadata: { byteLength: 5 } });

    const [, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/files/content`,
      expect.objectContaining({ method: "PUT" }),
    );
    expect(init.headers).toEqual({
      "x-octant-window-capability": capability,
      "content-type": "text/plain; charset=utf-8",
      "x-octant-code-thread-id": ids.thread,
      "x-octant-code-checkout-id": ids.checkout,
      "x-octant-code-relative-path": encodeURIComponent("src/caf\u00e9.ts"),
      "x-octant-code-file-device": "1",
      "x-octant-code-file-inode": "2",
      "x-octant-code-expected-digest": "a".repeat(64),
    });
    expect(new TextDecoder().decode(init.body as Uint8Array)).toBe("caf\u00e9");
    expect(init.body).toBeInstanceOf(Uint8Array);
  });

  it("strictly decodes server failures and raw-save results", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ category: "conflict", message: "File changed." }, { status: 409 }),
      )
      .mockResolvedValueOnce(
        Response.json({
          kind: "code-file-save-result",
          result: { status: "completed", metadata: { byteLength: 0 } },
        }),
      );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.thread(ids.thread as never)).rejects.toMatchObject({
      category: "conflict",
    });
    await expect(
      client.save({
        threadId: ids.thread as never,
        checkoutId: ids.checkout as never,
        path: "src/file.ts" as never,
        expectedIdentity: { device: "1", inode: "2" },
        expectedDigest: "a".repeat(64),
        text: "",
      }),
    ).rejects.toBeInstanceOf(CheckoutThreadClientFailure);
  });

  it("uses the canonical save envelope constraints for response metadata", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        kind: "code-file-save-result",
        result: {
          status: "completed",
          metadata: {
            identity: { device: " ", inode: "2" },
            byteLength: 0,
            modifiedNanoseconds: "3",
            digest: "b".repeat(64),
          },
        },
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.save({
        threadId: ids.thread as never,
        checkoutId: ids.checkout as never,
        path: "src/file.ts" as never,
        expectedIdentity: { device: "1", inode: "2" },
        expectedDigest: "a".repeat(64),
        text: "",
      }),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("verifies content response length and digest before returning raw bytes", async () => {
    const bytes = new TextEncoder().encode("content");
    const fetch = vi.fn().mockResolvedValue(
      new Response(bytes, {
        headers: {
          "content-type": "application/octet-stream",
          "x-octant-content-length": String(bytes.byteLength),
          "x-octant-content-digest":
            "ed7002b439e9ac845f22357d822bac1444730fbdb6016d3ec9432297b9ec9f73",
        },
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.content("60000000-0000-4000-8000-000000000001" as never)).resolves.toEqual(
      bytes,
    );
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/content/60000000-0000-4000-8000-000000000001`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
  });

  it("reads operation evidence through its authoritative thread and operation scope", async () => {
    const bytes = new TextEncoder().encode("content");
    const fetch = vi.fn().mockResolvedValue(
      new Response(bytes, {
        headers: {
          "content-type": "application/octet-stream",
          "x-octant-content-length": String(bytes.byteLength),
          "x-octant-content-digest":
            "ed7002b439e9ac845f22357d822bac1444730fbdb6016d3ec9432297b9ec9f73",
        },
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.operationContent(ids.thread as never, ids.operation as never, ids.content as never),
    ).resolves.toEqual(bytes);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/threads/${ids.thread}/operations/${ids.operation}/evidence/${ids.content}`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
  });

  it("reads a conversation evidence batch in one request", async () => {
    const response = {
      threadId: ids.thread,
      items: [
        {
          operationId: ids.operation,
          contentId: ids.content,
          text: "display text",
        },
      ],
    };
    const fetch = vi.fn().mockResolvedValue(Response.json(response));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    const controller = new AbortController();
    await expect(
      client.operationContents?.(
        {
          threadId: ids.thread as never,
          items: [{ operationId: ids.operation as never, contentId: ids.content as never }],
        },
        controller.signal,
      ),
    ).resolves.toEqual(response);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/evidence/batch`,
      expect.objectContaining({ method: "POST", signal: controller.signal }),
    );
  });

  it("a poll-mode client asks for thread events without waiting and says it polls", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(`${JSON.stringify(frame(42))}\n`, {
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const client = createCheckoutThreadClient({
      baseUrl,
      fetch,
      windowCapability: capability,
      threadEvents: "poll",
    });
    const observed: number[] = [];
    for await (const event of client.subscribe(
      ids.thread as never,
      41,
      new AbortController().signal,
    )) {
      observed.push(event.sequence);
    }

    expect(observed).toEqual([42]);
    expect(client.threadEvents).toBe("poll");
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      `${baseUrl}/api/code/threads/${ids.thread}/events?afterSequence=41&wait=0`,
    );
    expect(
      createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability }).threadEvents,
    ).toBe(undefined);
  });

  it("replays only ordered bounded same-thread frames and requests a snapshot after a gap", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(`${JSON.stringify(frame(42))}\n${JSON.stringify(frame(44))}\n`, {
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const observed: number[] = [];

    await expect(async () => {
      for await (const event of client.subscribe(
        ids.thread as never,
        41,
        new AbortController().signal,
      )) {
        observed.push(event.sequence);
      }
    }).rejects.toBeInstanceOf(CheckoutThreadClientSnapshotRequiredError);
    expect(observed).toEqual([42]);

    for (const invalid of [
      `${JSON.stringify({ ...frame(42), threadId: "90000000-0000-4000-8000-000000000001" })}\n`,
      `${JSON.stringify(frame(41))}\n`,
      `${JSON.stringify(frame(42))}\n${JSON.stringify(frame(42))}\n`,
      `${"x".repeat(MAX_CODE_NDJSON_LINE_BYTES + 1)}\n`,
    ]) {
      const invalidClient = createCheckoutThreadClient({
        baseUrl,
        fetch: vi.fn().mockResolvedValue(new Response(invalid)),
        windowCapability: capability,
      });
      await expect(async () => {
        for await (const event of invalidClient.subscribe(
          ids.thread as never,
          41,
          new AbortController().signal,
        )) {
          void event;
        }
      }).rejects.toBeInstanceOf(CheckoutThreadClientFailure);
    }
  });

  it("replays only ordered same-operation frames through the operation event endpoint", async () => {
    const operationId = "70000000-0000-4000-8000-000000000001";
    const operationFrame = (cursor: number) => ({
      threadId: ids.thread,
      operationId,
      cursor,
      occurredAt: now,
      event: { kind: "operation-state", state: "completed" },
    });
    const fetch = vi.fn().mockResolvedValue(
      new Response(`${JSON.stringify(operationFrame(1))}\n${JSON.stringify(operationFrame(3))}\n`, {
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const observed: number[] = [];

    await expect(async () => {
      for await (const event of client.subscribeOperation(
        ids.thread as never,
        operationId as never,
        0,
        new AbortController().signal,
      )) {
        observed.push(event.cursor);
      }
    }).rejects.toBeInstanceOf(CheckoutThreadClientSnapshotRequiredError);
    expect(observed).toEqual([1]);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/threads/${ids.thread}/operations/${operationId}/events?afterCursor=0&reads=approval-answers`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("turns a server operation replay conflict into a snapshot-required signal", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { category: "stale", message: "Operation replay requires a snapshot." },
          { status: 409 },
        ),
      );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const stream = client.subscribeOperation(
      ids.thread as never,
      ids.operation as never,
      7,
      new AbortController().signal,
    );

    await expect(stream[Symbol.asyncIterator]().next()).rejects.toBeInstanceOf(
      CheckoutThreadClientSnapshotRequiredError,
    );
  });

  it("decodes display-ready provider text from the operation stream", async () => {
    const operationFrame = {
      threadId: ids.thread,
      operationId: ids.operation,
      cursor: 1,
      occurredAt: now,
      event: {
        kind: "provider-content",
        channel: "message",
        content: { contentId: ids.content, digest: "a".repeat(64), byteLength: 4 },
      },
      displayText: "fast",
    };
    const fetch = vi.fn().mockResolvedValue(
      new Response(`${JSON.stringify(operationFrame)}\n`, {
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const stream = client.subscribeOperation(
      ids.thread as never,
      ids.operation as never,
      0,
      new AbortController().signal,
    );

    await expect(stream[Symbol.asyncIterator]().next()).resolves.toMatchObject({
      value: { displayText: "fast" },
    });
  });

  it("follows a terminal's output live and resumes from the offset it was given", async () => {
    const liveFrame = (text: string, characters: number, replace = false) => ({
      terminalId: ids.terminal,
      text,
      replace,
      characters,
      state: "running",
    });
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          `${JSON.stringify(liveFrame("hello\n", 6, true))}\n${JSON.stringify({ ...liveFrame("more", 10), live: true })}\n`,
          { headers: { "content-type": "application/x-ndjson" } },
        ),
      );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const received: Array<{ text: string; live: boolean | undefined }> = [];

    for await (const frame of client.watchTerminal?.(
      {
        threadId: ids.thread,
        checkoutId: ids.checkout,
        terminalId: ids.terminal,
        afterCharacters: 3,
        operationId: ids.operation,
      } as never,
      new AbortController().signal,
    ) ?? []) {
      received.push({ text: frame.text, live: frame.live });
    }

    expect(received).toEqual([
      { text: "hello\n", live: undefined },
      { text: "more", live: true },
    ]);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/terminals/live?threadId=${ids.thread}&checkoutId=${ids.checkout}&terminalId=${ids.terminal}&afterCharacters=3&operationId=${ids.operation}`,
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ "x-octant-window-capability": capability }),
      }),
    );
  });

  it("throws before any frame when the host refuses or lacks the live terminal stream", async () => {
    const request = {
      threadId: ids.thread,
      checkoutId: ids.checkout,
      terminalId: ids.terminal,
    } as never;
    const refused = createCheckoutThreadClient({
      baseUrl,
      fetch: vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { category: "unauthorized", message: "Terminal output is unauthorized." },
            { status: 401 },
          ),
        ),
      windowCapability: capability,
    });
    await expect(
      refused.watchTerminal?.(request, new AbortController().signal)[Symbol.asyncIterator]().next(),
    ).rejects.toMatchObject({ category: "unauthorized" });

    // An older host answers a route it does not have with a body that is no failure.
    const older = createCheckoutThreadClient({
      baseUrl,
      fetch: vi.fn().mockResolvedValue(new Response("not found", { status: 404 })),
      windowCapability: capability,
    });
    await expect(
      older.watchTerminal?.(request, new AbortController().signal)[Symbol.asyncIterator]().next(),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("ends the stream rather than applying a frame for another shell", async () => {
    const foreign = {
      terminalId: "80000000-0000-4000-8000-000000000002",
      text: "not yours",
      replace: false,
      characters: 9,
      state: "running",
    };
    const client = createCheckoutThreadClient({
      baseUrl,
      fetch: vi.fn().mockResolvedValue(
        new Response(`${JSON.stringify(foreign)}\n`, {
          headers: { "content-type": "application/x-ndjson" },
        }),
      ),
      windowCapability: capability,
    });

    await expect(
      client
        .watchTerminal?.(
          { threadId: ids.thread, checkoutId: ids.checkout, terminalId: ids.terminal } as never,
          new AbortController().signal,
        )
        [Symbol.asyncIterator]()
        .next(),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("puts prompt evidence for a checkout thread", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ contentId: ids.content, digest: "a".repeat(64), byteLength: 3 }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.putEvidence(ids.thread as never, "hei")).resolves.toEqual({
      contentId: ids.content,
      digest: "a".repeat(64),
      byteLength: 3,
    });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/evidence`,
      expect.objectContaining({
        method: "PUT",
        headers: expect.objectContaining({
          "content-type": "text/plain; charset=utf-8",
          "x-octant-code-thread-id": ids.thread,
          "x-octant-window-capability": capability,
        }),
        body: "hei",
      }),
    );
  });

  it("reads a strict paginated checkout conversation projection", async () => {
    const page = {
      version: 3,
      threadId: ids.thread,
      turns: [],
      nextCursor: 42,
      hasMore: false,
    };
    const fetch = vi.fn().mockResolvedValue(Response.json(page));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    const controller = new AbortController();
    await expect(
      client.conversation(ids.thread as never, 40, 25, controller.signal),
    ).resolves.toEqual(page);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/threads/${ids.thread}/conversation?afterCursor=40&limit=25&reads=approval-answers`,
      expect.objectContaining({ method: "GET", signal: controller.signal }),
    );
  });

  it("asks for what an ask can be answered with, and reads as before from a host built before that word", async () => {
    const page = {
      version: 3,
      threadId: ids.thread,
      turns: [],
      nextCursor: 42,
      hasMore: false,
    };
    const fetch = vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes("reads=approval-answers")
        ? Response.json(
            { category: "invalid", message: "Code conversation cursor is invalid." },
            {
              status: 400,
            },
          )
        : Response.json(page),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    await expect(client.conversation(ids.thread as never, 40, 25)).resolves.toEqual(page);
    await client.conversation(ids.thread as never, 40, 25);
    // The host refused the word once; later reads send one request.
    expect(fetch.mock.calls.map(([url]) => String(url).includes("reads="))).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("reads a conversation window with its page size and anchor, ignoring fields it does not know", async () => {
    const window = {
      version: 1,
      threadId: ids.thread,
      turns: [],
      hasEarlier: true,
      hasLater: true,
    };
    const fetch = vi.fn().mockResolvedValue(Response.json({ ...window, laterField: 1 }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const anchor = "90000000-0000-4000-8000-0000000000aa";

    await expect(
      client.conversationWindow?.(ids.thread as never, { limit: 20, through: anchor as never }),
    ).resolves.toEqual(window);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/threads/${ids.thread}/conversation/window?limit=20&through=${anchor}&reads=approval-answers`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("reports a host without the window read, and a stale anchor, by status", async () => {
    const missing = createCheckoutThreadClient({
      baseUrl,
      fetch: vi.fn().mockResolvedValue(new Response("Not found", { status: 404 })),
      windowCapability: capability,
    });
    await expect(
      missing.conversationWindow?.(ids.thread as never, { limit: 20 }),
    ).rejects.toMatchObject({ status: 404 });
    const stale = createCheckoutThreadClient({
      baseUrl,
      fetch: vi
        .fn()
        .mockResolvedValue(Response.json({ category: "stale", message: "Gone." }, { status: 409 })),
      windowCapability: capability,
    });
    await expect(
      stale.conversationWindow?.(ids.thread as never, { limit: 20 }),
    ).rejects.toMatchObject({ status: 409, category: "stale" });
  });

  it("opens a confined file and unwraps the strict open envelope", async () => {
    const result = {
      status: "editable",
      fileId: "90000000-0000-4000-8000-000000000001",
      metadata: {
        identity: { device: "1", inode: "2" },
        byteLength: 5,
        modifiedNanoseconds: "3",
        digest: "a".repeat(64),
      },
      content: { contentId: ids.content, digest: "a".repeat(64), byteLength: 5 },
    };
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ kind: "code-file-open-result", result }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.openFile(ids.thread as never, ids.checkout as never, "src/file.ts" as never),
    ).resolves.toEqual(result);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/files/open?threadId=${ids.thread}&checkoutId=${ids.checkout}&path=src%2Ffile.ts`,
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ "x-octant-window-capability": capability }),
      }),
    );
  });

  it("refuses an invalid open path locally and surfaces the host's typed failure", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { category: "unauthorized", message: "File open is unauthorized." },
          { status: 401 },
        ),
      );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.openFile(ids.thread as never, ids.checkout as never, "../secret" as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).not.toHaveBeenCalled();

    await expect(
      client.openFile(ids.thread as never, ids.checkout as never, "src/file.ts" as never),
    ).rejects.toMatchObject({ category: "unauthorized" });
  });

  it("reads the host's repository test definitions for a checkout", async () => {
    const listing = {
      kind: "code-repository-test-listing",
      threadId: ids.thread,
      checkoutId: ids.checkout,
      definitions: [
        {
          id: "90000000-0000-4000-8000-000000000001",
          name: "test",
          source: {
            kind: "package-script",
            packagePath: "package.json",
            packageManager: "bun",
            script: "test",
          },
          argv: ["bun", "run", "test"],
          cwd: ".",
          environmentRefs: [],
          timeoutMs: 900_000,
          artifactPaths: [],
        },
      ],
      observedAt: now,
    };
    const fetch = vi.fn().mockResolvedValue(Response.json(listing));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.listTests?.(ids.thread as never, ids.checkout as never)).resolves.toEqual(
      listing,
    );
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/tests/listing?threadId=${ids.thread}&checkoutId=${ids.checkout}`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("reads the host's newest repository test result for a checkout", async () => {
    const status = {
      kind: "code-repository-test-status",
      threadId: ids.thread,
      checkoutId: ids.checkout,
      result: {
        kind: "repository-test-state",
        operationId: "70000000-0000-4000-8000-000000000001",
        testRunId: "a0000000-0000-4000-8000-000000000001",
        state: "interrupted",
        concerns: [],
      },
    };
    const fetch = vi.fn().mockResolvedValue(Response.json(status));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.readTestStatus?.(ids.thread as never, ids.checkout as never),
    ).resolves.toEqual(status);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/tests/status?threadId=${ids.thread}&checkoutId=${ids.checkout}`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("carries acknowledged document identity and optional cancellation through typed references reads", async () => {
    const fileId = "b0000000-0000-4000-8000-000000000001";
    const revision = "90000000-0000-4000-8000-000000000001";
    const scope = { threadId: ids.thread, checkoutId: ids.checkout, fileId };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          status: "synced",
          ...scope,
          documentVersion: 2,
          documentRevision: revision,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ status: "capabilities", ...scope, references: "supported" }),
      )
      .mockResolvedValueOnce(
        Response.json({
          status: "references",
          ...scope,
          documentVersion: 2,
          documentRevision: revision,
          targets: [],
          truncated: false,
        }),
      );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const controller = new AbortController();
    await expect(
      client.syncLanguageDocument?.(
        decodeCodeLanguageDocumentRequest({
          kind: "change",
          ...scope,
          text: "unsaved text",
          expectedRevision: revision,
        }),
        controller.signal,
      ),
    ).resolves.toMatchObject({ documentVersion: 2, documentRevision: revision });
    await expect(
      client.readLanguage?.(
        decodeCodeLanguageReadRequest({ kind: "capabilities", ...scope }),
        controller.signal,
      ),
    ).resolves.toMatchObject({ references: "supported" });
    const read = decodeCodeLanguageReadRequest({
      kind: "references",
      ...scope,
      position: { line: 2, character: 4 },
      includeDeclaration: true,
      expectedVersion: 2,
      expectedRevision: revision,
    });
    await expect(client.readLanguage?.(read, controller.signal)).resolves.toMatchObject({
      status: "references",
      documentVersion: 2,
      documentRevision: revision,
    });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${baseUrl}/api/code/language/documents`,
      `${baseUrl}/api/code/language/read`,
      `${baseUrl}/api/code/language/read`,
    ]);
    for (const [, init] of fetch.mock.calls) {
      expect(init.signal).toBe(controller.signal);
      expect(new Headers(init.headers).get("x-octant-window-capability")).toBe(capability);
    }
    expect(JSON.parse(fetch.mock.calls[2]?.[1].body)).toEqual(read);
    controller.abort();
    expect(fetch.mock.calls[2]?.[1].signal.aborted).toBe(true);
  });

  it("opens an editor document and reads a definition through the host's language routes", async () => {
    const fileId = "b0000000-0000-4000-8000-000000000001";
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          status: "synced",
          threadId: ids.thread,
          checkoutId: ids.checkout,
          fileId,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          status: "definition",
          threadId: ids.thread,
          checkoutId: ids.checkout,
          fileId,
          targets: [{ kind: "outside-checkout", label: "bundled-library" }],
        }),
      );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.syncLanguageDocument?.({
        kind: "open",
        threadId: ids.thread as never,
        checkoutId: ids.checkout as never,
        path: "src/b.ts" as never,
        text: "export const b = 1;\n",
      }),
    ).resolves.toMatchObject({ status: "synced", fileId });
    await expect(
      client.readLanguage?.({
        kind: "definition",
        threadId: ids.thread as never,
        checkoutId: ids.checkout as never,
        fileId: fileId as never,
        position: { line: 0, character: 13 },
      }),
    ).resolves.toMatchObject({ status: "definition", targets: [{ label: "bundled-library" }] });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${baseUrl}/api/code/language/documents`,
      `${baseUrl}/api/code/language/read`,
    ]);

    // A read that names a path instead of a file reference never leaves the client.
    await expect(
      client.readLanguage?.({
        kind: "diagnostics",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        path: "src/b.ts",
      } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("approves the server for a file by path through the host's approval route", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(
      Response.json({
        status: "approved",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        scope: "project",
      }),
    );
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
    const approval = {
      threadId: ids.thread as never,
      checkoutId: ids.checkout as never,
      path: "cmd/main.go" as never,
      scope: "project" as const,
    };

    await expect(client.approveLanguageServer?.(approval)).resolves.toMatchObject({
      status: "approved",
      scope: "project",
    });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/code/language/approvals`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(approval) }),
    );

    // A request that names a server rather than a file never leaves the client.
    await expect(
      client.approveLanguageServer?.({ ...approval, component: "any" } as never),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(fetch).toHaveBeenCalledOnce();
  });
});

it("forwards cancellation for scoped local review reads", async () => {
  const controller = new AbortController();
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      kind: "review-findings-state",
      operationId: ids.operation,
      threadId: ids.thread,
      checkoutId: ids.checkout,
      findings: [],
      truncated: false,
    }),
  );
  const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
  await client.executeOperation(
    {
      kind: "list-review-findings",
      operationId: ids.operation as never,
      threadId: ids.thread as never,
      checkoutId: ids.checkout as never,
    },
    controller.signal,
  );
  expect(fetch).toHaveBeenCalledWith(
    `${baseUrl}/api/code/commands`,
    expect.objectContaining({ signal: controller.signal }),
  );
});

it("reads local branches with work to push from /api/code/branches-to-push", async () => {
  const payload = {
    branches: [
      {
        checkoutId: ids.checkout,
        projectId: ids.project,
        projectName: "Octant",
        branch: "feature/widgets",
        upstream: "origin/feature/widgets",
        commitsAhead: 2,
        threadId: ids.thread,
        threadTitle: "Home widgets",
        observedAt: "2026-12-06T10:00:00.000Z",
      },
    ],
    observedAt: "2026-12-06T10:00:00.000Z",
  };
  const fetch = vi.fn().mockResolvedValue(Response.json(payload));
  const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });
  const result = await client.readBranchesToPush?.();
  expect(result).toEqual(payload);
  expect(fetch).toHaveBeenCalledWith(
    `${baseUrl}/api/code/branches-to-push`,
    expect.objectContaining({
      method: "GET",
      headers: expect.objectContaining({ "x-octant-window-capability": capability }),
    }),
  );
});

describe("pending Code check targets", () => {
  const projectId = decodeProjectId(ids.project);
  const current = { id: decodeThreadId(ids.thread), projectId };
  const headSha = "b".repeat(40);
  const project = {
    projectId,
    projectName: "Project",
    repositoryOwner: "org",
    repositoryName: "repo",
  };
  const row = {
    ...project,
    number: 1,
    headSha,
    checks: "pending",
    title: "Build",
    state: "open",
    draft: false,
    mergeability: "unknown",
    author: "owner",
    baseBranch: "main",
    headBranch: "branch",
    updatedAt: now,
    review: "none",
    linkedThreads: [{ threadId: current.id, title: "Review" }],
  } as const;
  const view = {
    version: 1,
    query: { version: 1, threadId: current.id },
    projects: [{ ...project, kind: "connected" }],
    repositoriesTruncated: false,
    pullRequestsTruncated: false,
    freshness: { status: "fresh", lastSuccessfulRefreshAt: decodeUtcTimestamp(now) },
    generatedAt: decodeUtcTimestamp(now),
    rows: [
      row,
      { ...row, number: 2, checks: "failing", checkRuns: [{ name: "build", state: "pending" }] },
      { ...row, number: 3, checks: "passing" },
      { ...row, number: 4, state: "closed" },
      { ...row, number: 5, linkedThreads: [] },
      { ...row, number: 6, headSha: "" },
      row,
    ],
  } as const;

  it("includes a failed request still running checks and excludes stale, closed or unbound rows", () => {
    expect(pendingCodeCheckTargets(view, current).map((target) => target.number)).toEqual([1, 2]);
    expect(
      pendingCodeCheckTargets(
        { ...view, projectFreshness: [{ projectId, freshness: { status: "stale" } }] },
        current,
      ),
    ).toEqual([]);
  });

  it("matches the full namespace, host and Project on GitLab", () => {
    const gitlab = { forge: "gitlab", repositoryOwner: "org/sub" } as const;
    const projects = [
      { ...project, ...gitlab, kind: "connected", host: "git.example.org" },
    ] as const;
    expect(
      pendingCodeCheckTargets({ ...view, projects, rows: [{ ...row, ...gitlab }, row] }, current),
    ).toEqual([
      { ...gitlab, host: "git.example.org", projectId, repositoryName: "repo", number: 1, headSha },
    ]);
  });
});

describe("coordinator graph HTTP error status preservation", () => {
  it("preserves numeric HTTP status 401 and 403 on empty-body and untyped error responses", async () => {
    const coordinatorThreadId = decodeThreadId(ids.thread);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response("", { status: 403 }))
      .mockResolvedValueOnce(Response.json({ error: "forbidden" }, { status: 403 }));
    const client = createCheckoutThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.readCoordinatorGraph?.(coordinatorThreadId)).rejects.toMatchObject({
      name: "CheckoutThreadClientFailure",
      status: 401,
    });
    await expect(client.readCoordinatorGraph?.(coordinatorThreadId)).rejects.toMatchObject({
      name: "CheckoutThreadClientFailure",
      status: 403,
    });
    await expect(client.readCoordinatorGraph?.(coordinatorThreadId)).rejects.toMatchObject({
      name: "CheckoutThreadClientFailure",
      status: 403,
    });
  });
});
