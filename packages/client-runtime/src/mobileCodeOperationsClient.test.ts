import { describe, expect, it, vi } from "vitest";
import {
  decodeSideChatDraftReturnReference,
  HELD_STREAM_MEDIA_TYPE,
  MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS,
  MAX_CODE_EVIDENCE_BATCH_ITEMS,
} from "@octant/contracts";
import {
  MOBILE_CHECKOUT_CONVERSATION_TURNS,
  loadMobileCheckoutConversation,
  loadMobileCheckoutThread,
  loadMobileCheckoutThreadView,
  followMobileCodeOperation,
  loadMobileCoordinatorProposals,
  loadMobilePullRequestMergeState,
  mergeMobilePullRequest,
  mergeMobilePullRequestStack,
  setMobileMergeWhenReady,
  observeMobilePullRequest,
  readMobileCheckoutNewestTurn,
  revokeMobileTerminalBrowserGrant,
  sendMobileCheckoutTurn,
} from "./mobileCodeOperationsClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const threadId = "84000000-0000-4000-8000-000000000001";
const checkoutId = "85000000-0000-4000-8000-000000000001";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("mobileCodeOperationsClient", () => {
  it("observes a pull request over authenticated remote transport", async () => {
    const fetch = vi.fn(async ({ body }: { body?: string }) => {
      const command = JSON.parse(body ?? "{}") as { operationId: string; kind: string };
      expect(command.kind).toBe("observe-pull-request");
      return jsonResponse({
        kind: "pull-request-review",
        operationId: command.operationId,
        state: "none",
        freshness: "fresh",
      });
    });

    const transport = {
      hostId: "host-1",
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    await expect(
      observeMobilePullRequest({ transport, threadId, checkoutId }),
    ).resolves.toMatchObject({ kind: "pull-request-review", state: "none" });
  });
});

describe("mobile pull-request merge", () => {
  const target = {
    projectId: "20000000-0000-4000-8000-000000000001",
    baseRepository: "octant/octant",
    number: 12,
  };
  const head = "9".repeat(40);
  const diff = [
    "diff --git a/order.test.ts b/order.test.ts",
    "--- a/order.test.ts",
    "+++ b/order.test.ts",
    "@@ -9 +9 @@",
    "-it('saves an order', run);",
    "+it.skip('saves an order', run);",
  ].join("\n");
  const calls: Array<{ path: string; body: unknown }> = [];
  const transportFor = (answers: Record<string, unknown>): MobileRemoteTransport => ({
    hostId: "host-1",
    authenticatedFetch: (async ({ path, body }: { path: string; body?: string }) => {
      calls.push({ path, body: JSON.parse(body ?? "{}") });
      const answer = answers[path.split("/").pop() ?? ""];
      return answer === undefined ? jsonResponse({}, 403) : jsonResponse(answer);
    }) as MobileRemoteTransport["authenticatedFetch"],
  });
  const detailView = (overrides: Record<string, unknown> = {}) => ({
    version: 1,
    query: {
      projectId: target.projectId,
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    },
    detail: {
      state: "observed",
      freshness: "fresh",
      ambiguous: false,
      staleSections: [],
      number: 12,
      url: "https://github.com/octant/octant/pull/12",
      title: "Change",
      pullRequestState: "open",
      baseRepository: "octant/octant",
      baseBranch: "main",
      headRepository: "octant",
      headBranch: "feature/a",
      headSha: head,
      author: "octocat",
      mergeability: "mergeable",
      matchesDeliveryBranch: false,
      description: "",
      diff: "",
      diffTruncated: false,
      commits: [],
      files: [],
      checks: [],
      reviews: [],
      comments: [],
      ...overrides,
    },
    freshness: { status: "fresh" },
    linkedThreads: [],
    generatedAt: "2026-08-22T08:00:00.000Z",
  });
  const switchesView = {
    version: 1,
    target: {
      projectId: target.projectId,
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    },
    mergeWhenReady: { status: "off" },
    autoFix: { status: "off" },
    generatedAt: "2026-08-22T08:00:00.000Z",
  };

  it("confirms the reviewed GitLab head, full namespace and method for immediate, automatic and stack merges", async () => {
    calls.length = 0;
    const mergeTarget = {
      ...target,
      forge: "gitlab" as const,
      baseRepository: "team/tools/octant",
    };
    const { number, ...repository } = {
      ...switchesView.target,
      forge: "gitlab" as const,
      repositoryOwner: "team/tools",
    };
    const query = { ...repository, number };
    const switches = { ...switchesView, target: query };
    const transport = transportFor({
      refresh: {
        ...detailView({
          baseRepository: mergeTarget.baseRepository,
          mergeOptions: { methods: ["merge"], viewerMayMerge: true },
        }),
        query,
      },
      switches,
      merge: { status: "queued", number },
      "merge-when-ready": { status: "applied", view: switches },
      "merge-stack": { status: "merged", merged: [12, 13] },
    });
    const state = await loadMobilePullRequestMergeState(transport, mergeTarget);
    expect(state.mergeable).toBe(true);
    const method = "merge" as const;
    const headSha = state.headSha;
    expect(
      await mergeMobilePullRequest(transport, {
        ...mergeTarget,
        headSha,
        method,
        baseBranch: "main",
      }),
    ).toEqual({ status: "queued", number });
    await setMobileMergeWhenReady(transport, { ...mergeTarget, headSha, method, enabled: true });
    const items = [
      { number, headSha },
      { number: 13, headSha: "8".repeat(40) },
    ];
    await mergeMobilePullRequestStack(transport, {
      ...repository,
      method,
      baseBranch: "main",
      items,
    });
    expect(calls.map(({ body }) => body)).toEqual([
      query,
      query,
      { ...query, confirmed: true, headSha: head, method, baseBranch: "main" },
      { kind: "enable", target: query, confirmed: true, headSha: head, method },
      { ...repository, method, confirmed: true, baseBranch: "main", items },
    ]);
  });

  it("does not offer a GitLab merge when the viewer may only cancel auto-merge", async () => {
    const query = { ...switchesView.target, forge: "gitlab" as const };
    const state = await loadMobilePullRequestMergeState(
      transportFor({
        refresh: {
          ...detailView({
            mergeOptions: {
              methods: ["squash"],
              viewerMayMerge: false,
              viewerMayCancelAutoMerge: true,
              autoMerge: true,
            },
          }),
          query,
        },
        switches: { ...switchesView, target: query },
      }),
      { ...target, forge: "gitlab" },
    );
    expect(state.mergeable).toBe(false);
  });

  it("uses the refreshed patch for possible skips without a separate read or a change to mergeability", async () => {
    calls.length = 0;
    const state = await loadMobilePullRequestMergeState(
      transportFor({ refresh: detailView({ diff, diffTruncated: true }), switches: switchesView }),
      target,
    );
    expect(state.testSkips).toEqual({
      skips: [{ title: "saves an order", path: "order.test.ts", line: 9 }],
      truncated: true,
    });
    expect(state.mergeable).toBe(true);
    expect(calls.map(({ path }) => path)).toEqual([
      "/api/code/project-pull-requests/detail/refresh",
      "/api/code/project-pull-requests/switches",
    ]);
  });

  it.each([
    { headSha: "" },
    { ambiguous: true },
    { freshness: "stale" },
    { staleSections: ["diff"] },
  ])("omits possible skips for an uncertain observation %o", async (overrides) => {
    const state = await loadMobilePullRequestMergeState(
      transportFor({ refresh: detailView({ diff, ...overrides }), switches: switchesView }),
      target,
    );
    expect(state.testSkips).toBeUndefined();
  });

  it("re-reads the head from GitHub and offers a merge only for a fresh, mergeable, open pull request", async () => {
    const ready = await loadMobilePullRequestMergeState(
      transportFor({ refresh: detailView(), switches: switchesView }),
      target,
    );
    expect(ready).toEqual({
      headSha: head,
      headBranch: "feature/a",
      baseBranch: "main",
      mergeable: true,
      mergeWhenReady: { status: "off" },
    });
    const conflicting = await loadMobilePullRequestMergeState(
      transportFor({
        refresh: detailView({ mergeability: "conflicting" }),
        switches: switchesView,
      }),
      target,
    );
    expect(conflicting.mergeable).toBe(false);
  });

  it("sends the person's confirmation of the head with a merge, and a refusal comes back as a value", async () => {
    calls.length = 0;
    const outcome = await mergeMobilePullRequest(
      transportFor({ merge: { status: "refused", reason: "checks-not-passing" } }),
      { ...target, method: "squash", headSha: head },
    );
    expect(outcome).toEqual({ status: "refused", reason: "checks-not-passing" });
    expect(calls[0]).toEqual({
      path: "/api/code/project-pull-requests/merge",
      body: {
        projectId: target.projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 12,
        method: "squash",
        headSha: head,
        confirmed: true,
      },
    });
  });

  it("unlocks on this owner phone and sends the same merge again when the host asks for an owner unlock", async () => {
    const sent: Array<{ body: string | undefined; proof: string | undefined }> = [];
    const hostMemberId = "11111111-1111-4111-8111-111111111111";
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async (request: { body?: string; headers?: Record<string, string> }) => {
        const proof = request.headers?.["x-octant-owner-unlock"];
        sent.push({ body: request.body, proof });
        return jsonResponse(
          proof === undefined
            ? { status: "owner-unlock-required", reason: "missing", hostMemberId }
            : {
                status: "merged",
                number: 12,
                method: "squash",
                mergedAt: "2026-11-01T12:00:00.000Z",
              },
        );
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const unlock = vi.fn(async () => ({ status: "signed" as const, proof: "c2lnbmVk" }));

    const outcome = await mergeMobilePullRequest(
      transport,
      { ...target, method: "squash", headSha: head },
      unlock,
    );

    expect(outcome).toMatchObject({ status: "merged", number: 12 });
    expect(unlock).toHaveBeenCalledWith({
      hostMemberId,
      path: "/api/code/project-pull-requests/merge",
      body: sent[0]?.body,
    });
    expect(sent.map((entry) => entry.proof)).toEqual([undefined, "c2lnbmVk"]);
    expect(sent[1]?.body).toBe(sent[0]?.body);
  });

  it("merges nothing and says why when the person cancels the unlock or the phone is not an owner", async () => {
    const asked = transportFor({
      merge: {
        status: "owner-unlock-required",
        reason: "missing",
        hostMemberId: "11111111-1111-4111-8111-111111111111",
      },
    });
    calls.length = 0;

    const cancelled = await mergeMobilePullRequest(
      asked,
      { ...target, method: "squash", headSha: head },
      async () => ({ status: "not-unlocked", reason: "cancelled" }),
    );
    const notOwner = await mergeMobilePullRequest(asked, {
      ...target,
      method: "squash",
      headSha: head,
    });

    expect(cancelled).toEqual({ status: "owner-unlock-not-given", reason: "cancelled" });
    expect(notOwner).toEqual({ status: "owner-unlock-not-given", reason: "no-owner-device" });
    expect(calls).toHaveLength(2);
  });

  it("turns Merge when ready on with the confirmed head and off without one", async () => {
    calls.length = 0;
    const transport = transportFor({
      "merge-when-ready": { status: "applied", view: switchesView },
    });
    await setMobileMergeWhenReady(transport, {
      ...target,
      enabled: true,
      method: "squash",
      headSha: head,
    });
    await setMobileMergeWhenReady(transport, { ...target, enabled: false });
    expect(calls[0]?.body).toMatchObject({ kind: "enable", headSha: head, confirmed: true });
    expect(calls[1]?.body).toEqual({
      kind: "disable",
      target: {
        projectId: target.projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 12,
      },
    });
  });

  it("sends a stack merge with confirmed heads, destination branch, and owner unlock", async () => {
    const sent: Array<{ path: string; body: string | undefined; proof: string | undefined }> = [];
    const hostMemberId = "11111111-1111-4111-8111-111111111111";
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async (request: {
        path: string;
        body?: string;
        headers?: Record<string, string>;
      }) => {
        const proof = request.headers?.["x-octant-owner-unlock"];
        sent.push({ path: request.path, body: request.body, proof });
        return jsonResponse(
          proof === undefined
            ? { status: "owner-unlock-required", reason: "missing", hostMemberId }
            : { status: "merged", merged: [12, 13] },
        );
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const unlock = vi.fn(async () => ({ status: "signed" as const, proof: "c3RhY2s" }));
    const outcome = await mergeMobilePullRequestStack(
      transport,
      {
        projectId: target.projectId,
        repositoryOwner: "octant",
        repositoryName: "octant",
        method: "squash",
        baseBranch: "main",
        items: [
          { number: 12, headSha: head },
          { number: 13, headSha: "b".repeat(40) },
        ],
      },
      unlock,
    );
    expect(outcome).toEqual({ status: "merged", merged: [12, 13] });
    expect(sent.map((entry) => entry.path)).toEqual([
      "/api/code/project-pull-requests/merge-stack",
      "/api/code/project-pull-requests/merge-stack",
    ]);
    expect(sent.map((entry) => entry.proof)).toEqual([undefined, "c3RhY2s"]);
    expect(JSON.parse(sent[0]?.body ?? "{}")).toMatchObject({
      confirmed: true,
      baseBranch: "main",
      method: "squash",
      items: [
        { number: 12, headSha: head },
        { number: 13, headSha: "b".repeat(40) },
      ],
    });
  });

  it("refuses a repository it cannot split before sending anything", async () => {
    calls.length = 0;
    await expect(
      mergeMobilePullRequest(transportFor({}), {
        ...target,
        baseRepository: "no-slash",
        method: "squash",
        headSha: head,
      }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("mobile Code follow-through", () => {
  const now = "2026-08-05T20:00:00.000Z";
  const operationId = "86000000-0000-4000-8000-000000000001";
  const providerInstanceId = "10000000-0000-4000-8000-000000000001";
  const promptContentId = "87000000-0000-4000-8000-000000000001";
  const replyContentId = "87000000-0000-4000-8000-000000000002";
  const reference = (contentId: string, byteLength: number) => ({
    contentId,
    digest: "a".repeat(64),
    byteLength,
  });
  const thread = {
    id: threadId,
    projectId: "20000000-0000-4000-8000-000000000001",
    bindingRevisionId: "30000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"c".repeat(64)}`,
    checkoutId,
    title: "Fix the flaky test",
    lifecycle: "active",
    providerInstanceId,
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "octant/mobile-fix",
      remoteName: "origin",
      proposedBaseRepository: "acme/app",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  };

  function transport(
    requests: Array<{ method: string; path: string; body?: string }>,
    turnFields: Record<string, unknown> = {},
    threadOverrides: Record<string, unknown> = {},
  ) {
    const fetch = vi.fn(
      async (input: { method: string; path: string; query?: string; body?: string }) => {
        requests.push(input);
        const { method, path, body } = input;
        if (method === "GET" && path === `/api/code/threads/${threadId}`) {
          return jsonResponse({
            thread: { ...thread, ...threadOverrides },
            checkout: {
              id: checkoutId,
              repositoryId: thread.repositoryId,
              kind: "existing-worktree",
              availability: "available",
              head: { kind: "branch", name: "octant/mobile-fix", oid: "c".repeat(40) },
              observedAt: now,
            },
            lastSequence: 7,
          });
        }
        if (method === "GET" && path === `/api/code/threads/${threadId}/conversation/window`) {
          return jsonResponse({
            version: 1,
            threadId,
            turns: [
              {
                operationId,
                providerInstanceId,
                modelId: "model-a",
                sessionId: "89000000-0000-4000-8000-000000000001",
                prompt: reference(promptContentId, 12),
                assistant: [reference(replyContentId, 20)],
                status: "completed",
                startedAt: now,
                updatedAt: now,
                ...turnFields,
              },
            ],
            hasEarlier: false,
            hasLater: false,
          });
        }
        if (method === "POST" && path === "/api/code/evidence/batch") {
          return jsonResponse({
            threadId,
            items: [
              { operationId, contentId: promptContentId, text: "Fix the test" },
              { operationId, contentId: replyContentId, text: "Done: the test now passes." },
            ],
          });
        }
        if (method === "PUT" && path === "/api/code/evidence") {
          return jsonResponse(
            reference("87000000-0000-4000-8000-000000000003", (body ?? "").length),
          );
        }
        if (method === "POST" && path === "/api/code/commands") {
          const command = JSON.parse(body ?? "{}") as { kind: string; operationId: string };
          expect(command.kind).toBe("start-provider-turn");
          return jsonResponse({
            kind: "provider-turn-state",
            operationId: command.operationId,
            state: "running",
          });
        }
        return jsonResponse({ category: "unavailable" }, 404);
      },
    );
    return {
      hostId: "host-1",
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
  }

  it("reads a checkout thread's conversation with the text behind each prompt and reply", async () => {
    const requests: Array<{ method: string; path: string }> = [];
    const conversation = await loadMobileCheckoutConversation(transport(requests), threadId);
    expect(conversation).toEqual({
      turns: [
        {
          operationId,
          status: "completed",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          prompt: "Fix the test",
          reply: "Done: the test now passes.",
          steps: [],
          stepsTruncated: false,
          routines: [],
          startedAt: now,
          updatedAt: now,
        },
      ],
      hasEarlier: false,
      hasLater: false,
      text: new Map([
        [`${operationId}:${promptContentId}`, "Fix the test"],
        [`${operationId}:${replyContentId}`, "Done: the test now passes."],
      ]),
    });
  });

  const batchItems = (body: unknown) =>
    (
      JSON.parse(typeof body === "string" ? body : "{}") as {
        items: Array<{ operationId: string; contentId: string }>;
      }
    ).items;

  it("asks the host only for the text not yet held when a page is read again, also of a running turn", async () => {
    const batches: Array<ReadonlyArray<{ operationId: string; contentId: string }>> = [];
    const base = transport([]);
    const recording: MobileRemoteTransport = {
      hostId: base.hostId,
      authenticatedFetch: async (input) => {
        if (input.path === "/api/code/evidence/batch") {
          batches.push(batchItems(input.body));
        }
        return base.authenticatedFetch(input);
      },
    };
    const first = await loadMobileCheckoutConversation(recording, threadId);
    expect(batches[0]).toHaveLength(2);

    const again = await loadMobileCheckoutConversation(recording, threadId, {
      knownText: first.text,
    });

    expect(batches).toHaveLength(1);
    expect(again).toEqual(first);

    const nextContentId = "87000000-0000-4000-8000-000000000009";
    const running = transport([], {
      status: "incomplete",
      assistant: [reference(replyContentId, 20), reference(nextContentId, 6)],
    });
    const runningRecording: MobileRemoteTransport = {
      hostId: running.hostId,
      authenticatedFetch: async (input) => {
        if (input.path === "/api/code/evidence/batch") {
          batches.push(batchItems(input.body));
          return jsonResponse({
            threadId,
            items: batchItems(input.body).map((item) => ({ ...item, text: " More." })),
          });
        }
        return running.authenticatedFetch(input);
      },
    };
    const grown = await loadMobileCheckoutConversation(runningRecording, threadId, {
      knownText: first.text,
    });
    expect(batches).toHaveLength(2);
    expect(batches[1]).toEqual([{ operationId, contentId: nextContentId }]);
    expect(grown.turns[0]?.reply).toBe("Done: the test now passes. More.");

    await loadMobileCheckoutConversation(recording, threadId, {
      knownText: new Map([[`${operationId}:${promptContentId}`, "Fix the test"]]),
    });
    expect(batches[2]).toEqual([{ operationId, contentId: replyContentId }]);
  });

  it("carries a turn's recorded context handoff so the phone renders the same boundary as desktop", async () => {
    const handoff = {
      reason: "provider-switch" as const,
      previousProviderInstanceId: "40000000-0000-4000-8000-000000000002",
      previousModelId: "model-prev",
      messages: 3,
      omissions: {
        earlierMessages: 0,
        unfinishedReplies: 0,
        missingBodies: 0,
        oversizedBodies: 0,
        emptyBodies: 0,
        attachments: 0,
        truncatedMessages: 0,
        truncatedCharacters: 0,
        sourceTruncatedMessages: 0,
      },
      externalContentIngested: false,
    };
    const conversation = await loadMobileCheckoutConversation(transport([], { handoff }), threadId);
    expect(conversation.turns[0]?.handoff).toEqual(handoff);
  });

  it("carries the usage limit a waiting turn stopped at, so the phone can offer its resume", async () => {
    const usageLimit = { kind: "temporary", resetsAt: "2026-11-15T18:00:00.000Z" };
    const conversation = await loadMobileCheckoutConversation(
      transport([], {
        status: "waiting",
        failure: { category: "unavailable", message: "Usage limit reached.", usageLimit },
      }),
      threadId,
    );
    expect(conversation.turns[0]?.usageLimit).toEqual(usageLimit);
  });

  it("carries the person's messages steered into a turn, so the phone shows them inside it", async () => {
    const steeredMessages = [
      {
        messageId: "8a000000-0000-4000-8000-000000000001",
        body: "Also update the changelog",
        steeredAt: now,
      },
    ];
    const conversation = await loadMobileCheckoutConversation(
      transport([], { status: "waiting", steeredMessages }),
      threadId,
    );
    expect(conversation.turns[0]?.steeredMessages).toEqual(steeredMessages);
  });

  it("carries who sent a turn when it was not the person", async () => {
    const sender = { kind: "outside-agent", name: "Release bot", text: "Check the notes." };
    const conversation = await loadMobileCheckoutConversation(
      transport([], { status: "completed", sender }),
      threadId,
    );
    expect(conversation.turns[0]?.sender).toEqual(sender);
  });

  it("carries what the person sent with a turn's message, so the phone can show the pictures", async () => {
    const attachments = [
      {
        attachmentId: "8b000000-0000-4000-8000-000000000001",
        displayName: "error.png",
        mediaType: "image/png",
        byteLength: 2048,
        digest: "a".repeat(64),
      },
    ];
    const conversation = await loadMobileCheckoutConversation(
      transport([], { status: "waiting", attachments }),
      threadId,
    );
    expect(conversation.turns[0]?.attachments).toEqual(attachments);
    expect(
      (await loadMobileCheckoutConversation(transport([], { status: "waiting" }), threadId))
        .turns[0],
    ).not.toHaveProperty("attachments");
  });

  it("reads the page ending at a search hit and says newer turns follow it", async () => {
    const queries: Array<string | undefined> = [];
    const base = transport([]);
    const conversation = await loadMobileCheckoutConversation(
      {
        hostId: base.hostId,
        authenticatedFetch: async (input) => {
          if (input.path.endsWith("/conversation/window")) {
            queries.push(input.query);
            const response = await base.authenticatedFetch(input);
            const body = (await response.json()) as Record<string, unknown>;
            return jsonResponse({ ...body, hasEarlier: true, hasLater: true });
          }
          return base.authenticatedFetch(input);
        },
      },
      threadId,
      { through: operationId },
    );
    expect(queries).toEqual([`?limit=20&through=${operationId}`]);
    expect(conversation).toMatchObject({ hasEarlier: true, hasLater: true });
  });

  it("refuses an earlier page when the host no longer holds the turn it was asked before", async () => {
    const queries: Array<string | undefined> = [];
    const base = transport([]);
    await expect(
      loadMobileCheckoutConversation(
        {
          hostId: base.hostId,
          authenticatedFetch: async (input) => {
            if (input.path.endsWith("/conversation/window")) {
              queries.push(input.query);
              return jsonResponse({ category: "stale", message: "Gone." }, 409);
            }
            return base.authenticatedFetch(input);
          },
        },
        threadId,
        { before: operationId },
      ),
    ).rejects.toMatchObject({ category: "stale" });
    expect(queries).toEqual([`?limit=20&before=${operationId}`]);
  });

  it("reads the newest page when the host no longer holds the search hit's turn", async () => {
    const queries: Array<string | undefined> = [];
    const base = transport([]);
    const conversation = await loadMobileCheckoutConversation(
      {
        hostId: base.hostId,
        authenticatedFetch: async (input) => {
          if (input.path.endsWith("/conversation/window")) {
            queries.push(input.query);
            if (input.query?.includes("through=") === true) {
              return jsonResponse({ category: "stale", message: "Gone." }, 409);
            }
          }
          return base.authenticatedFetch(input);
        },
      },
      threadId,
      { through: operationId },
    );
    expect(queries).toEqual([`?limit=20&through=${operationId}`, "?limit=20"]);
    expect(conversation).toMatchObject({ hasLater: false, turns: [{ operationId }] });
  });

  it("carries the routine a turn's tool call created, so the phone can show the same receipt", async () => {
    const routine = {
      routineId: "20000000-0000-4000-8000-0000000000a1",
      name: "Daily summary",
      trigger: { kind: "once", scheduledAt: "2026-11-12T09:00:00.000Z" },
      firstRunAt: "2026-11-12T09:00:00.000Z",
      paused: true,
    };
    const conversation = await loadMobileCheckoutConversation(
      transport([], {
        steps: [
          { kind: "tool", toolCallId: "a", toolName: "Read", state: "completed" },
          {
            kind: "tool",
            toolCallId: "b",
            toolName: "octant_propose_routine",
            state: "completed",
            routine,
          },
        ],
      }),
      threadId,
    );
    expect(conversation.turns[0]?.routines).toEqual([routine]);
  });

  it("reads a checkout conversation whose answer carries fields this build does not know", async () => {
    const port = transport([]);
    const conversation = await loadMobileCheckoutConversation(
      {
        hostId: port.hostId,
        authenticatedFetch: async (input) => {
          const response = await port.authenticatedFetch(input);
          if (input.path !== `/api/code/threads/${threadId}/conversation/window`) return response;
          const page = (await response.json()) as { turns: Array<Record<string, unknown>> };
          return jsonResponse({
            ...page,
            turns: page.turns.map((turn) => ({
              ...turn,
              toolSteps: [{ id: "step-1", name: "edit", state: "succeeded" }],
            })),
            pageHint: "newer hosts add this",
          });
        },
      },
      threadId,
    );
    expect(conversation).toEqual({
      turns: [
        {
          operationId,
          status: "completed",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          prompt: "Fix the test",
          reply: "Done: the test now passes.",
          steps: [],
          stepsTruncated: false,
          routines: [],
          startedAt: now,
          updatedAt: now,
        },
      ],
      hasEarlier: false,
      hasLater: false,
      text: expect.any(Map),
    });
  });

  it("joins the pieces a streamed reply was stored in before anything reads them", async () => {
    const pieces = [
      "Fixed `AGE",
      "NTS.md`.\n\n```octant-fol",
      'low-ups\n{"suggestions":',
      "[]}\n```",
    ];
    const ids = pieces.map(
      (_, index) => `87000000-0000-4000-8000-${String(500 + index).padStart(12, "0")}`,
    );
    const base = transport([], {
      status: "failed",
      assistant: ids.map((id) => reference(id, 8)),
      failure: { category: "failed", message: "The provider stopped answering." },
    });
    const conversation = await loadMobileCheckoutConversation(
      {
        ...base,
        authenticatedFetch: async (input) =>
          input.path === "/api/code/evidence/batch"
            ? jsonResponse({
                threadId,
                // The host may answer in any order; the turn's own order stands.
                items: batchItems(input.body)
                  .map((item) => ({
                    ...item,
                    text: pieces[ids.indexOf(item.contentId)] ?? "Prompt",
                  }))
                  .reverse(),
              })
            : base.authenticatedFetch(input),
      },
      threadId,
    );
    expect(conversation.turns[0]).toMatchObject({
      reply: pieces.join(""),
      failure: { message: "The provider stopped answering." },
    });
  });

  it("carries that the person asked to stop a turn, whatever reason its end has", async () => {
    const ended = { status: "interrupted", failure: { category: "failed", message: "It ended." } };
    const read = async (fields: Record<string, unknown>) =>
      (await loadMobileCheckoutConversation(transport([], { ...ended, ...fields }), threadId))
        .turns[0];
    expect(await read({ stopRequested: true })).toMatchObject({ stopRequested: true });
    expect(await read({})).not.toHaveProperty("stopRequested");
  });

  it("carries who a turn came from and what Strict kept, and tells an unread prompt from an empty one", async () => {
    const delivery = {
      kind: "agent-result",
      runId: "8a000000-0000-4000-8000-000000000001",
    };
    const strictKept = ["octant-project-trust"];
    const base = transport([], { delivery, strictKept });
    const answering = (text: string | undefined): MobileRemoteTransport => ({
      ...base,
      authenticatedFetch: async (input) =>
        input.path === "/api/code/evidence/batch"
          ? jsonResponse({
              threadId,
              items: batchItems(input.body).flatMap((item) =>
                text === undefined ? [] : [{ ...item, text }],
              ),
            })
          : base.authenticatedFetch(input),
    });
    const unread = await loadMobileCheckoutConversation(answering(undefined), threadId);
    expect(unread.turns[0]).toMatchObject({ prompt: "", promptMissing: true, strictKept });
    expect(unread.turns[0]?.delivery).toMatchObject(delivery);
    const empty = await loadMobileCheckoutConversation(answering(""), threadId);
    expect(empty.turns[0]).toMatchObject({ prompt: "" });
    expect(empty.turns[0]).not.toHaveProperty("promptMissing");
  });

  /**
   * A thread of three turns, each with a prompt and two reply pieces, whose
   * host refuses every batch that asks for one of `lost`.
   */
  function threadWithLostText(lost: ReadonlyArray<string>, refusal: () => Response) {
    const turns = [1, 2, 3].map((turn) => ({
      operationId: `86000000-0000-4000-8000-${String(turn).padStart(12, "0")}`,
      providerInstanceId,
      modelId: "model-a",
      sessionId: "89000000-0000-4000-8000-000000000001",
      prompt: reference(contentId(turn, 0), 8),
      assistant: [reference(contentId(turn, 1), 8), reference(contentId(turn, 2), 8)],
      status: "completed",
      startedAt: now,
      updatedAt: now,
    }));
    const batchSizes: number[] = [];
    let open = 0;
    let mostAtOnce = 0;
    const port: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path, body }) => {
        if (path.endsWith("/conversation/window")) {
          return jsonResponse({ version: 1, threadId, turns, hasEarlier: false, hasLater: false });
        }
        const items = batchItems(body);
        batchSizes.push(items.length);
        open += 1;
        mostAtOnce = Math.max(mostAtOnce, open);
        await new Promise((resolve) => setTimeout(resolve, 0));
        open -= 1;
        return items.some((item) => lost.includes(item.contentId))
          ? refusal()
          : jsonResponse({
              threadId,
              items: items.map((item) => ({ ...item, text: `${item.contentId.slice(-2)} ` })),
            });
      },
    };
    return { port, batchSizes, mostAtOnce: () => mostAtOnce };
  }
  const contentId = (turn: number, part: number) =>
    `87000000-0000-4000-8000-0000000000${turn}${part}`;

  it("leaves out only the text the host cannot give and says which message lost it", async () => {
    const { port, batchSizes, mostAtOnce } = threadWithLostText(
      [contentId(1, 0), contentId(2, 2)],
      () => jsonResponse({ category: "unavailable", message: "That text is unavailable." }, 503),
    );
    const { turns } = await loadMobileCheckoutConversation(port, threadId);
    expect(turns.map((turn) => [turn.prompt, turn.reply])).toEqual([
      ["", "11 12 "],
      ["20 ", "21 "],
      ["30 ", "31 32 "],
    ]);
    expect(turns.map((turn) => turn.promptMissing)).toEqual([true, undefined, undefined]);
    expect(turns.map((turn) => turn.replyMissing)).toEqual([undefined, true, undefined]);
    // Each refused batch is halved until the lost piece is on its own.
    expect(batchSizes).toEqual([9, 5, 4, 2, 2, 1, 1]);
    expect(mostAtOnce()).toBeLessThanOrEqual(4);
  });

  it("fails the read when the host gives none of the text, but not over the one piece still lost", async () => {
    const all = [1, 2, 3].flatMap((turn) => [0, 1, 2].map((part) => contentId(turn, part)));
    const refusal = () =>
      jsonResponse({ category: "unavailable", message: "The thread service is unavailable." }, 503);
    await expect(
      loadMobileCheckoutConversation(threadWithLostText(all, refusal).port, threadId),
    ).rejects.toMatchObject({
      category: "unavailable",
      message: "Could not load the conversation text from the host.",
    });

    const { port, batchSizes } = threadWithLostText([contentId(2, 2)], refusal);
    const { text } = await loadMobileCheckoutConversation(port, threadId);
    batchSizes.length = 0;
    // The newest turn has two new pieces, which come in one batch of their own.
    const held = new Map([...text].filter(([key]) => !/3[12]$/.test(key)));
    const again = await loadMobileCheckoutConversation(port, threadId, { knownText: held });
    expect(batchSizes).toEqual([2, 1]);
    expect(again.turns.map((turn) => turn.replyMissing)).toEqual([undefined, true, undefined]);
  });

  it("asks for the newest turn's words apart from those of an older turn that lost them all", async () => {
    const { port, batchSizes } = threadWithLostText(
      [0, 1, 2].map((part) => contentId(1, part)),
      () => jsonResponse({ category: "unavailable", message: "That text is unavailable." }, 503),
    );
    const { text } = await loadMobileCheckoutConversation(port, threadId);
    batchSizes.length = 0;
    const held = new Map([...text].filter(([key]) => !/3[12]$/.test(key)));
    const again = await loadMobileCheckoutConversation(port, threadId, { knownText: held });
    expect(batchSizes).toEqual([2, 3, 2, 1, 1, 1]);
    expect(again.turns.map((turn) => turn.reply)).toEqual(["", "21 22 ", "31 32 "]);
  });

  it("does not ask piece by piece for a long page the host refuses whole", async () => {
    let asked = 0;
    const pieces = Array.from(
      { length: 200 },
      (_, at) => `87000000-0000-4000-8000-${String(at).padStart(12, "0")}`,
    );
    const port: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path }) => {
        if (path.endsWith("/conversation/window")) {
          return jsonResponse({
            version: 1,
            threadId,
            turns: [
              {
                operationId,
                providerInstanceId,
                modelId: "model-a",
                sessionId: "89000000-0000-4000-8000-000000000001",
                prompt: reference(contentId(1, 0), 8),
                assistant: pieces.map((piece) => reference(piece, 8)),
                status: "completed",
                startedAt: now,
                updatedAt: now,
              },
            ],
            hasEarlier: false,
            hasLater: false,
          });
        }
        asked += 1;
        return jsonResponse({ category: "unavailable", message: "Unavailable." }, 503);
      },
    };
    await expect(loadMobileCheckoutConversation(port, threadId)).rejects.toThrow(
      "Could not load the conversation text",
    );
    expect(asked).toBeLessThanOrEqual(40);
  });

  it("fails the read when the connection, not the text, is refused", async () => {
    const gate = threadWithLostText([contentId(1, 0)], () =>
      jsonResponse(
        {
          product: "Octant",
          status: "rejected",
          category: "unavailable",
          message: "Remote request rejected.",
        },
        429,
      ),
    );
    await expect(loadMobileCheckoutConversation(gate.port, threadId)).rejects.toMatchObject({
      category: "unavailable",
    });
    expect(gate.batchSizes).toEqual([9]);
    const offline = threadWithLostText([contentId(1, 0)], () => {
      throw new TypeError("Network request failed");
    });
    await expect(loadMobileCheckoutConversation(offline.port, threadId)).rejects.toThrow(
      "Network request failed",
    );
  });

  it("refuses a checkout conversation whose threadId does not match the request", async () => {
    const otherThreadId = "84000000-0000-4000-8000-000000000099";
    const fetch = vi.fn(async ({ path }: { path: string }) => {
      if (path === `/api/code/threads/${threadId}/conversation/window`) {
        return jsonResponse({
          version: 1,
          threadId: otherThreadId,
          turns: [],
          hasEarlier: false,
          hasLater: false,
        });
      }
      return jsonResponse({ category: "unavailable" }, 404);
    });
    const port = {
      hostId: "host-1",
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    await expect(loadMobileCheckoutConversation(port, threadId)).rejects.toMatchObject({
      category: "unavailable",
      message: "The host returned a different conversation.",
    });
  });

  it("refuses a Code evidence batch whose threadId does not match the request", async () => {
    const otherThreadId = "84000000-0000-4000-8000-000000000099";
    const fetch = vi.fn(async ({ method, path }: { method: string; path: string }) => {
      if (method === "GET" && path === `/api/code/threads/${threadId}/conversation/window`) {
        return jsonResponse({
          version: 1,
          threadId,
          turns: [
            {
              operationId,
              providerInstanceId,
              modelId: "model-a",
              sessionId: "89000000-0000-4000-8000-000000000001",
              prompt: reference(promptContentId, 12),
              assistant: [],
              status: "completed",
              startedAt: now,
              updatedAt: now,
            },
          ],
          hasEarlier: false,
          hasLater: false,
        });
      }
      if (method === "POST" && path === "/api/code/evidence/batch") {
        return jsonResponse({ threadId: otherThreadId, items: [] });
      }
      return jsonResponse({ category: "unavailable" }, 404);
    });
    const port = {
      hostId: "host-1",
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    await expect(loadMobileCheckoutConversation(port, threadId)).rejects.toMatchObject({
      category: "unavailable",
      message: "The host returned details for a different turn.",
    });
  });

  it("reads the longest reply a turn holds whole, in as many batches as it takes", async () => {
    const assistant = Array.from(
      { length: MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS },
      (_, index) => {
        const contentId = `87000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`;
        return { contentId, text: `part-${index}` };
      },
    );
    const requested: Array<{ operationId: string; contentId: string }> = [];
    const batchSizes: number[] = [];
    const fetch = vi.fn(
      async ({ method, path, body }: { method: string; path: string; body?: string }) => {
        if (method === "GET" && path === `/api/code/threads/${threadId}/conversation/window`) {
          return jsonResponse({
            version: 1,
            threadId,
            turns: [
              {
                operationId,
                providerInstanceId,
                modelId: "model-a",
                sessionId: "89000000-0000-4000-8000-000000000001",
                prompt: reference(promptContentId, 12),
                assistantTruncated: true,
                assistant: assistant.map((part) => reference(part.contentId, part.text.length)),
                status: "completed",
                startedAt: now,
                updatedAt: now,
              },
            ],
            hasEarlier: false,
            hasLater: false,
          });
        }
        if (method === "POST" && path === "/api/code/evidence/batch") {
          const payload = JSON.parse(body ?? "{}") as {
            items: Array<{ operationId: string; contentId: string }>;
          };
          requested.push(...payload.items);
          batchSizes.push(payload.items.length);
          const texts = new Map<string, string>([
            [promptContentId, "Fix the test"],
            ...assistant.map((part) => [part.contentId, part.text] as const),
          ]);
          return jsonResponse({
            threadId,
            items: payload.items.map((item) => ({
              ...item,
              text: texts.get(item.contentId) ?? "",
            })),
          });
        }
        return jsonResponse({ category: "unavailable" }, 404);
      },
    );
    const port = {
      hostId: "host-1",
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    const conversation = await loadMobileCheckoutConversation(port, threadId);
    expect(requested.map((item) => item.contentId)).toEqual([
      promptContentId,
      ...assistant.map((part) => part.contentId),
    ]);
    expect(Math.max(...batchSizes)).toBe(MAX_CODE_EVIDENCE_BATCH_ITEMS);
    expect(conversation).toEqual({
      turns: [
        {
          operationId,
          status: "completed",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          prompt: "Fix the test",
          reply: assistant.map((part) => part.text).join(""),
          replyTruncated: true,
          steps: [],
          stepsTruncated: false,
          routines: [],
          startedAt: now,
          updatedAt: now,
        },
      ],
      hasEarlier: false,
      hasLater: false,
      text: expect.any(Map),
    });
    // Parts already shown still count toward the bound, so the page kept does
    // not grow into older turns because their text was not requested again.
    requested.length = 0;
    const again = await loadMobileCheckoutConversation(port, threadId, {
      knownText: conversation.text,
    });
    expect(requested).toHaveLength(0);
    expect(again.turns).toEqual(conversation.turns);
  });

  /** A turn numbered `index`, whose prompt text is `prompt-<index>`. */
  const numberedTurn = (index: number) => ({
    operationId: `86000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    providerInstanceId,
    modelId: "model-a",
    sessionId: "89000000-0000-4000-8000-000000000001",
    prompt: reference(`87000000-0000-4000-8000-${String(index).padStart(12, "0")}`, 8),
    assistant: [],
    status: "completed",
    startedAt: now,
    updatedAt: now,
  });
  const promptsByContent = (body: string | undefined) => {
    const payload = JSON.parse(body ?? "{}") as {
      items: Array<{ operationId: string; contentId: string }>;
    };
    return jsonResponse({
      threadId,
      items: payload.items.map((item) => ({
        ...item,
        text: `prompt-${Number(item.contentId.slice(-12))}`,
      })),
    });
  };

  it("opens a thread longer than one page on its newest turns", async () => {
    const thread = Array.from({ length: 130 }, (_, index) => numberedTurn(index + 1));
    const requests: Array<{ path: string; query?: string }> = [];
    const fetch = vi.fn(
      async (input: { method: string; path: string; query?: string; body?: string }) => {
        requests.push(input);
        if (input.path === `/api/code/threads/${threadId}/conversation/window`) {
          const limit = Number(new URLSearchParams(input.query).get("limit"));
          return jsonResponse({
            version: 1,
            threadId,
            turns: thread.slice(-limit),
            hasEarlier: true,
            hasLater: false,
          });
        }
        if (input.path === "/api/code/evidence/batch") return promptsByContent(input.body);
        return jsonResponse({ category: "unavailable" }, 404);
      },
    );
    const conversation = await loadMobileCheckoutConversation(
      {
        hostId: "host-1",
        authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
      },
      threadId,
    );
    expect(conversation.hasEarlier).toBe(true);
    expect(conversation.turns.map((turn) => turn.prompt)).toEqual(
      Array.from(
        { length: MOBILE_CHECKOUT_CONVERSATION_TURNS },
        (_, index) => `prompt-${130 - MOBILE_CHECKOUT_CONVERSATION_TURNS + index + 1}`,
      ),
    );
    expect(requests[0]?.query).toBe(`?limit=${MOBILE_CHECKOUT_CONVERSATION_TURNS}`);
    expect(requests.some((request) => request.path.endsWith("/conversation"))).toBe(false);
  });

  it("reads only the newest turn's identity and status, without its text", async () => {
    for (const status of ["incomplete", "waiting", "completed"]) {
      const fetch = vi.fn(async (input: { method: string; path: string; query?: string }) =>
        input.path === `/api/code/threads/${threadId}/conversation/window`
          ? jsonResponse({
              version: 1,
              threadId,
              turns: [{ ...numberedTurn(7), status }],
              hasEarlier: true,
              hasLater: false,
            })
          : jsonResponse({ category: "unavailable" }, 404),
      );
      const transport = {
        hostId: "host-1",
        authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
      };
      await expect(readMobileCheckoutNewestTurn(transport, threadId)).resolves.toEqual({
        operationId: numberedTurn(7).operationId,
        status,
      });
      expect(fetch).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledWith(expect.objectContaining({ query: "?limit=1" }));
    }
    const older = vi.fn(async () => jsonResponse({ category: "unavailable" }, 404));
    await expect(
      readMobileCheckoutNewestTurn(
        {
          hostId: "host-1",
          authenticatedFetch: older as MobileRemoteTransport["authenticatedFetch"],
        },
        threadId,
      ),
    ).resolves.toBeUndefined();
  });

  it("shows the tail of the forward read on a host without the window read", async () => {
    const thread = Array.from({ length: 130 }, (_, index) => numberedTurn(index + 1));
    const fetch = vi.fn(
      async (input: { method: string; path: string; query?: string; body?: string }) => {
        if (input.path === `/api/code/threads/${threadId}/conversation`) {
          const query = new URLSearchParams(input.query);
          const after = Number(query.get("afterCursor"));
          const limit = Number(query.get("limit"));
          const turns = thread.slice(after, after + limit);
          return jsonResponse({
            version: 3,
            threadId,
            turns,
            nextCursor: after + turns.length,
            hasMore: after + turns.length < thread.length,
          });
        }
        if (input.path === "/api/code/evidence/batch") return promptsByContent(input.body);
        // An older host has no window route.
        return jsonResponse({ category: "unavailable" }, 404);
      },
    );
    const conversation = await loadMobileCheckoutConversation(
      {
        hostId: "host-1",
        authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
      },
      threadId,
    );
    expect(conversation.hasEarlier).toBe(true);
    expect(conversation.turns.at(0)?.prompt).toBe(
      `prompt-${130 - MOBILE_CHECKOUT_CONVERSATION_TURNS + 1}`,
    );
    expect(conversation.turns.at(-1)?.prompt).toBe("prompt-130");
    expect(conversation.turns).toHaveLength(MOBILE_CHECKOUT_CONVERSATION_TURNS);
  });

  it("leaves out an older turn whose text no longer fits the page", async () => {
    const longTurn = (index: number) => ({
      ...numberedTurn(index),
      assistant: Array.from({ length: MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS }, (_, part) =>
        reference(`87000000-0000-4000-8000-${String(index * 1_000 + part).padStart(12, "0")}`, 8),
      ),
    });
    const older = longTurn(1);
    const newest = longTurn(2);
    const fetch = vi.fn(
      async (input: { method: string; path: string; query?: string; body?: string }) => {
        if (input.path === `/api/code/threads/${threadId}/conversation/window`) {
          return jsonResponse({
            version: 1,
            threadId,
            turns: [older, newest],
            hasEarlier: false,
            hasLater: false,
          });
        }
        if (input.path === "/api/code/evidence/batch") return promptsByContent(input.body);
        return jsonResponse({ category: "unavailable" }, 404);
      },
    );
    const conversation = await loadMobileCheckoutConversation(
      {
        hostId: "host-1",
        authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
      },
      threadId,
    );
    expect(conversation.turns.map((turn) => turn.prompt)).toEqual(["prompt-2"]);
    expect(conversation.hasEarlier).toBe(true);
  });

  it("stages a follow-up prompt as evidence and starts a provider turn on the thread's checkout", async () => {
    const requests: Array<{ method: string; path: string; body?: string }> = [];
    const port = transport(requests);
    const started = await sendMobileCheckoutTurn({
      transport: port,
      threadId,
      prompt: "  Also lint  ",
    });
    expect(started.state).toBe("running");
    const evidence = requests.find((request) => request.path === "/api/code/evidence");
    expect(evidence?.method).toBe("PUT");
    expect(evidence?.body).toBe("Also lint");
    const command = requests.find((request) => request.path === "/api/code/commands");
    expect(JSON.parse(command?.body ?? "{}")).toMatchObject({
      kind: "start-provider-turn",
      threadId,
      checkoutId,
    });
    await expect(
      sendMobileCheckoutTurn({ transport: port, threadId, prompt: " " }),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("opens a checkout thread through its own thread route and never through the host's Code bootstrap", async () => {
    const requests: Array<{ method: string; path: string }> = [];

    const opened = await loadMobileCheckoutThread(transport(requests), threadId);

    expect(opened).toMatchObject({ id: threadId, checkoutId, title: "Fix the flaky test" });
    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      `GET /api/code/threads/${threadId}`,
    ]);
  });

  it("reads the checkout with the thread and refuses unrelated checkout metadata", async () => {
    const requests: Array<{ method: string; path: string }> = [];
    const view = await loadMobileCheckoutThreadView(transport(requests), threadId);
    expect(view.checkout).toMatchObject({ id: checkoutId, kind: "existing-worktree" });
    expect(requests).toHaveLength(1);
    await expect(
      loadMobileCheckoutThreadView(
        transport([], {}, { checkoutId: "85000000-0000-4000-8000-000000000002" }),
        threadId,
      ),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("sends a follow-up after reading that thread alone", async () => {
    const requests: Array<{ method: string; path: string }> = [];

    await sendMobileCheckoutTurn({ transport: transport(requests), threadId, prompt: "Also lint" });

    expect(requests.map((request) => request.path)).not.toContain("/api/code/bootstrap");
    expect(requests.filter((request) => request.path.startsWith("/api/code/threads/"))).toEqual([
      expect.objectContaining({ path: `/api/code/threads/${threadId}` }),
    ]);
  });

  it("shows the execution policy the thread read reports for the person's window", async () => {
    const opened = await loadMobileCheckoutThread(
      transport([], {}, { executionPolicy: "full-access" }),
      threadId,
    );

    expect(opened.executionPolicy).toBe("full-access");
  });

  it("refuses a thread read that names a different thread", async () => {
    await expect(
      loadMobileCheckoutThread(
        transport([], {}, { id: "84000000-0000-4000-8000-000000000099" }),
        threadId,
      ),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("sends the photos staged for the thread with its follow-up", async () => {
    const requests: Array<{ method: string; path: string; body?: string }> = [];
    const port = transport(requests);
    const photoId = "88000000-0000-4000-8000-000000000001";
    await sendMobileCheckoutTurn({
      transport: port,
      threadId,
      prompt: "Match this mockup",
      attachmentIds: [photoId],
    });
    const command = requests.find((request) => request.path === "/api/code/commands");
    expect(JSON.parse(command?.body ?? "{}")).toMatchObject({
      kind: "start-provider-turn",
      attachmentIds: [photoId],
    });
  });

  it("sends picked @file mention paths with the Code follow-up and omits empty lists", async () => {
    const requests: Array<{ method: string; path: string; body?: string }> = [];
    const port = transport(requests);
    await sendMobileCheckoutTurn({
      transport: port,
      threadId,
      prompt: "Inspect @src/index.ts",
      fileMentionPaths: ["src/index.ts"],
    });
    await sendMobileCheckoutTurn({
      transport: port,
      threadId,
      prompt: "No mentions",
      fileMentionPaths: [],
    });
    const commands = requests
      .filter((request) => request.path === "/api/code/commands")
      .map((request) => JSON.parse(request.body ?? "{}") as Record<string, unknown>);
    expect(commands[0]).toMatchObject({
      kind: "start-provider-turn",
      fileMentionPaths: ["src/index.ts"],
    });
    expect(commands[1]).not.toHaveProperty("fileMentionPaths");
  });

  it("sends where a Side Chat reply in the draft came from", async () => {
    const requests: Array<{ method: string; path: string; body?: string }> = [];
    const reference = {
      sidecarThreadId: "00000000-0000-4000-8000-0000000000a1",
      sourceThreadId: "00000000-0000-4000-8000-0000000000a2",
      sourceMode: "code" as const,
      turnId: "00000000-0000-4000-8000-0000000000a3",
      attemptId: "00000000-0000-4000-8000-0000000000a4",
      answerDigest: "a".repeat(64),
    };
    await sendMobileCheckoutTurn({
      transport: transport(requests),
      threadId,
      prompt: "Use this",
      sideChatReturns: [decodeSideChatDraftReturnReference(reference)],
    });
    const command = requests.find((request) => request.path === "/api/code/commands");
    expect(JSON.parse(command?.body ?? "{}")).toMatchObject({ sideChatReturns: [reference] });
  });
});

describe("a coordinator's proposals on a paired phone", () => {
  it("reads only the coordinator's own pending proposals from the planner view", async () => {
    const projectId = "20000000-0000-4000-8000-000000000001";
    const coordinatorId = "84000000-0000-4000-8000-000000000009";
    const proposal = (id: string, overrides: Record<string, unknown> = {}) => ({
      proposal: {
        id: `70000000-0000-4000-8000-0000000001${id}`,
        projectId,
        plannerThreadId: coordinatorId,
        fromCoordinator: true,
        title: `Worker ${id}`,
        intent: "Do it.",
        status: "pending",
        proposedAt: "2026-11-10T00:00:00.000Z",
        ...overrides,
      },
      proposalVersion: 1,
    });
    const paths: string[] = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async ({ method, path }: { method: string; path: string }) => {
        paths.push(`${method} ${path}`);
        return jsonResponse({
          designation: { kind: "none", projectId, updatedAt: "2026-11-10T00:00:00.000Z" },
          designationVersion: 0,
          proposals: [
            proposal("01"),
            proposal("02", { plannerThreadId: threadId }),
            proposal("03", { fromCoordinator: undefined }),
          ],
        });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };

    const proposals = await loadMobileCoordinatorProposals(transport, {
      id: coordinatorId as never,
      projectId: projectId as never,
    });

    expect(paths).toEqual([`GET /api/code/planner/${projectId}`]);
    expect(proposals.map((entry) => entry.proposal.title)).toEqual(["Worker 01"]);
  });
});

describe("revokeMobileTerminalBrowserGrant", () => {
  const terminalId = "86000000-0000-4000-8000-000000000001";
  const grantId = "87000000-0000-4000-8000-000000000001";
  const thread = { id: threadId as never, checkoutId: checkoutId as never };

  const transportReturning = (
    buildResult: (operationId: string) => unknown,
  ): MobileRemoteTransport => ({
    hostId: "host-1",
    authenticatedFetch: (async ({ body }: { body?: string }) => {
      const command = JSON.parse(body ?? "{}") as { operationId: string };
      return jsonResponse(buildResult(command.operationId));
    }) as MobileRemoteTransport["authenticatedFetch"],
  });

  it("reports revoked only when the host returns an explicit revoked browserGrant outcome", async () => {
    const result = await revokeMobileTerminalBrowserGrant({
      transport: transportReturning((operationId) => ({
        kind: "terminal-state",
        operationId,
        terminalId,
        state: "running",
        exitCode: null,
        signal: null,
        browserGrant: {
          status: "revoked",
          grantId,
          threadId,
          terminalId,
          reason: "switched-off",
          revokedAt: "2026-12-12T12:00:00.000Z",
        },
      })),
      thread,
      terminalId,
    });
    expect(result.status).toBe("revoked");
  });

  it("reports host refusals for operation-failed, refused browserGrant, and missing browserGrant outcomes", async () => {
    const failed = await revokeMobileTerminalBrowserGrant({
      transport: transportReturning((operationId) => ({
        kind: "operation-failed",
        operationId,
        failure: { category: "unauthorized", message: "Thread is unauthorized." },
      })),
      thread,
      terminalId,
    });
    expect(failed).toEqual({ status: "refused", message: "Thread is unauthorized." });

    const notLocal = await revokeMobileTerminalBrowserGrant({
      transport: transportReturning((operationId) => ({
        kind: "terminal-state",
        operationId,
        terminalId,
        state: "running",
        exitCode: null,
        signal: null,
        browserGrant: { status: "refused", reason: "not-local-window" },
      })),
      thread,
      terminalId,
    });
    expect(notLocal.status).toBe("refused");
    if (notLocal.status === "refused") {
      expect(notLocal.message).toMatch(/window on this computer/i);
    }

    const noGrant = await revokeMobileTerminalBrowserGrant({
      transport: transportReturning((operationId) => ({
        kind: "terminal-state",
        operationId,
        terminalId,
        state: "running",
        exitCode: null,
        signal: null,
        browserGrant: { status: "refused", reason: "no-live-grant" },
      })),
      thread,
      terminalId,
    });
    expect(noGrant).toEqual({
      status: "refused",
      message: "This terminal was not using the Browser.",
    });

    const missing = await revokeMobileTerminalBrowserGrant({
      transport: transportReturning((operationId) => ({
        kind: "terminal-state",
        operationId,
        terminalId,
        state: "running",
        exitCode: null,
        signal: null,
      })),
      thread,
      terminalId,
    });
    expect(missing.status).toBe("refused");
  });
});

describe("following a running checkout turn", () => {
  const followedOperation = "86000000-0000-4000-8000-000000000009";
  const frameLine = (cursor: number, text: string, operation = followedOperation) =>
    JSON.stringify({
      threadId,
      operationId: operation,
      cursor,
      occurredAt: "2026-08-05T20:00:00.000Z",
      event: {
        kind: "provider-content",
        channel: "message",
        content: {
          contentId: `87000000-0000-4000-8000-0000000001${String(cursor).padStart(2, "0")}`,
          digest: "a".repeat(64),
          byteLength: text.length,
        },
      },
      displayText: text,
    });
  const answering = (response: () => Response) => {
    const requests: Array<{ path: string; query?: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async (input: { path: string; query?: string }) => {
        requests.push(input);
        return response();
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    return { transport, requests };
  };
  /** One read after `afterCursor`: how it ended, and the reply text of each batch handed over. */
  const follow = (
    transport: MobileRemoteTransport,
    afterCursor: number,
    options: { readonly signal?: AbortSignal; readonly onHeard?: () => void } = {},
  ) => {
    const batches: Array<ReadonlyArray<string | undefined>> = [];
    const ended = followMobileCodeOperation({
      transport,
      threadId,
      operationId: followedOperation,
      afterCursor,
      onFrames: (frames) => batches.push(frames.map((frame) => frame.displayText)),
      ...options,
    });
    return { ended, batches };
  };
  const encoder = new TextEncoder();

  it("asks for the live answer, and takes one whole batch from a host that has none", async () => {
    const { transport, requests } = answering(
      () => new Response(`${frameLine(4, "Hel")}\n${frameLine(5, "lo")}\n`),
    );

    const { ended, batches } = follow(transport, 3);

    await expect(ended).resolves.toEqual({ status: "closed" });
    expect(requests).toEqual([
      {
        method: "GET",
        path: `/api/code/threads/${threadId}/operations/${followedOperation}/events`,
        query: "?afterCursor=3",
        headers: { accept: `application/x-ndjson, ${HELD_STREAM_MEDIA_TYPE}` },
      },
    ]);
    // What arrived together is handed over together.
    expect(batches).toEqual([["Hel", "lo"]]);
  });

  it("hands frames over while the answer is still open, whole ones only, and skips blank lines", async () => {
    let host: ReadableStreamDefaultController<Uint8Array> | undefined;
    const { transport } = answering(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start: (controller) => {
              host = controller;
            },
          }),
        ),
    );
    const onHeard = vi.fn();
    const { ended, batches } = follow(transport, 0, { onHeard });
    await vi.waitFor(() => expect(host).toBeDefined());

    host?.enqueue(encoder.encode(`${frameLine(1, "Hel")}\n`));
    await vi.waitFor(() => expect(batches).toEqual([["Hel"]]));

    const next = encoder.encode(`${frameLine(2, "lo")}\n`);
    host?.enqueue(next.slice(0, 40));
    await vi.waitFor(() => expect(onHeard).toHaveBeenCalledTimes(3));
    expect(batches).toHaveLength(1);
    host?.enqueue(encoder.encode(""));
    host?.enqueue(next.slice(40));
    await vi.waitFor(() => expect(batches).toEqual([["Hel"], ["lo"]]));

    // A quiet host's blank line says only that it is there.
    host?.enqueue(encoder.encode("\n"));
    await vi.waitFor(() => expect(onHeard).toHaveBeenCalledTimes(5));
    expect(batches).toHaveLength(2);

    host?.close();
    await expect(ended).resolves.toEqual({ status: "closed" });
  });

  it("keeps following a newer host whose frames carry a field this phone does not know", async () => {
    const newer = JSON.parse(frameLine(4, "Hel")) as { event: Record<string, unknown> };
    newer.event["fromALaterVersion"] = { kind: "thread" };
    const { transport } = answering(
      () => new Response(`${JSON.stringify(newer)}\n${frameLine(5, "lo")}\n`),
    );

    const frames: Array<{ readonly cursor: number; readonly event: unknown }> = [];

    const followed = await followMobileCodeOperation({
      transport,
      threadId,
      operationId: followedOperation,
      afterCursor: 3,
      onFrames: (arrived) => frames.push(...arrived),
    });

    expect(followed).toEqual({ status: "closed" });
    expect(frames.map(({ cursor }) => cursor)).toEqual([4, 5]);
    expect(frames[0]?.event).not.toHaveProperty("fromALaterVersion");
  });

  it("tells of every piece of a long answer, also in the middle of a frame", async () => {
    const whole = encoder.encode(`${frameLine(4, "Hel")}\n${frameLine(5, "lo")}\n`);
    const pieces = [whole.slice(0, 10), whole.slice(10, 30), whole.slice(30)];
    const { transport } = answering(
      () =>
        new Response(
          new ReadableStream({
            pull: (controller) => {
              const piece = pieces.shift();
              if (piece === undefined) controller.close();
              else controller.enqueue(piece);
            },
          }),
        ),
    );
    const onHeard = vi.fn();

    const { ended, batches } = follow(transport, 3, { onHeard });
    await expect(ended).resolves.toEqual({ status: "closed" });

    expect(batches).toEqual([["Hel", "lo"]]);
    // Once for the answer itself and once for each piece of it.
    expect(onHeard).toHaveBeenCalledTimes(4);
  });

  it("keeps the frames a broken answer brought, and says the read failed", async () => {
    let sent = false;
    const { transport } = answering(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull: (controller) => {
              if (sent) controller.error(new Error("connection lost"));
              else controller.enqueue(encoder.encode(`${frameLine(1, "Hel")}\n`));
              sent = true;
            },
          }),
        ),
    );
    const { ended, batches } = follow(transport, 0);
    await expect(ended).rejects.toThrow("connection lost");
    expect(batches).toEqual([["Hel"]]);

    const garbled = follow(
      answering(() => new Response(`${frameLine(1, "a")}\nnot a frame\n`)).transport,
      0,
    );
    await expect(garbled.ended).rejects.toMatchObject({ category: "unavailable" });
    expect(garbled.batches).toEqual([["a"]]);
  });

  it("asks for the conversation again when the host cannot continue the replay", async () => {
    const { transport } = answering(() => new Response("stale", { status: 409 }));
    await expect(follow(transport, 3).ended).resolves.toEqual({ status: "snapshot-required" });
  });

  it("asks for the conversation again when a frame skips a cursor", async () => {
    const { transport } = answering(
      () => new Response(`${frameLine(4, "a")}\n${frameLine(6, "b")}\n`),
    );
    const { ended, batches } = follow(transport, 3);
    await expect(ended).resolves.toEqual({ status: "snapshot-required" });
    expect(batches).toEqual([["a"]]);
  });

  it("says a host without the route cannot be followed", async () => {
    const { transport } = answering(() => new Response("missing", { status: 404 }));
    await expect(follow(transport, 0).ended).resolves.toEqual({ status: "unsupported" });
  });

  it("reads the page of turns before the oldest one shown", async () => {
    const queries: Array<string | undefined> = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async (input: { path: string; query?: string }) => {
        queries.push(input.query);
        return jsonResponse({
          version: 1,
          threadId,
          turns: [],
          hasEarlier: false,
          hasLater: true,
        });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };

    const page = await loadMobileCheckoutConversation(transport, threadId, {
      before: followedOperation,
    });

    expect(queries).toEqual([`?limit=20&before=${followedOperation}`]);
    expect(page).toMatchObject({ hasEarlier: false, hasLater: true });
  });
});
