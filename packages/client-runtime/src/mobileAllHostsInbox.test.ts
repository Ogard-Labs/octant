import { describe, expect, it, vi } from "vitest";
import {
  decodeFolderlessThreadBootstrap,
  decodeThreadWithoutFolder,
  decodeCheckoutThreadBootstrap,
  decodeCodeBoardView,
  decodeFolderThreadBootstrap,
} from "@octant/contracts";
import {
  listAllHostsMobileInbox,
  readMobileHostInbox,
  readMobileThreadPage,
  type MobileHostRead,
  type MobileRemoteTransport,
} from "./mobileInboxClient";
import { createThreadReadOutbox } from "./threadReadOutbox";
import { postMobileThreadReadPositions } from "./threadReadPositionClient";

const now = "2026-08-05T10:00:00.000Z";
const later = "2026-08-05T12:00:00.000Z";

const folderlessSettings = {
  defaultProviderInstanceId: "10000000-0000-4000-8000-000000000001",
  defaultModelId: "model-a",
  defaultResearchEnabled: false,
  defaultResearchRouting: "automatic",
  defaultPersonalityInstructions: "Be calm.",
  version: 1,
  updatedAt: now,
} as const;

const emptyCode = decodeCheckoutThreadBootstrap({
  settings: {
    defaultExecutionPolicy: "approval-gated",
    defaultPermissionPersistence: "current-session",
    version: 1,
    updatedAt: now,
  },
  threads: [],
  checkouts: [],
  activity: [],
});

const emptyCodeBoard = decodeCodeBoardView({
  version: 1,
  query: { version: 1 },
  cards: [],
  generatedAt: now,
});

function transportFor(input: {
  readonly hostId: string;
  readonly threadId: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly fail?: boolean;
  readonly parseFail?: boolean;
  readonly boardFail?: boolean;
}): MobileRemoteTransport {
  const thread = decodeThreadWithoutFolder({
    id: input.threadId,
    title: input.title,
    lifecycle: "active",
    providerInstanceId: "10000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be calm.",
    version: 1,
    createdAt: now,
    updatedAt: input.updatedAt,
  });
  return {
    hostId: input.hostId,
    authenticatedFetch: vi.fn(async ({ path }: { path: string }) => {
      if (input.fail) {
        return new Response(JSON.stringify({ category: "unauthorized" }), { status: 403 });
      }
      if (path === "/api/chat/bootstrap") {
        return Response.json(
          decodeFolderlessThreadBootstrap({ settings: folderlessSettings, threads: [thread] }),
        );
      }
      if (path === "/api/work/threads/bootstrap") {
        return Response.json(decodeFolderThreadBootstrap({ threads: [] }));
      }
      if (path === "/api/code/bootstrap") {
        if (input.parseFail) return Response.json({ threads: "not-an-array" });
        return Response.json(emptyCode);
      }
      if (path === "/api/code/board") {
        if (input.boardFail) return new Response("board unavailable", { status: 503 });
        return Response.json(emptyCodeBoard);
      }
      return new Response("missing", { status: 404 });
    }) as MobileRemoteTransport["authenticatedFetch"],
  };
}

const archivedCheckoutThread = {
  id: "10000000-0000-4000-8000-000000000001",
  projectId: "20000000-0000-4000-8000-000000000001",
  bindingRevisionId: "30000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: "40000000-0000-4000-8000-000000000001",
  title: "Code thread",
  lifecycle: "active",
  providerInstanceId: "50000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/mobile",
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

const folderThreadFields = {
  projectId: "20000000-0000-4000-8000-000000000001",
  providerInstanceId: "10000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  version: 1,
  createdAt: now,
  updatedAt: now,
} as const;

const checkoutThreadIds = {
  active: "10000000-0000-4000-8000-000000000001",
  archived: "10000000-0000-4000-8000-000000000002",
} as const;
const folderThreadIds = {
  active: "00000000-0000-4000-8000-000000000101",
  archived: "00000000-0000-4000-8000-000000000102",
} as const;

/** A computer with one active and one archived thread in Code and in Work, and the runtime facts given. */
function hostWithArchivedThreads(input: {
  readonly checkoutRuntime?: ReadonlyArray<unknown>;
  readonly folderRuntime?: ReadonlyArray<unknown>;
  readonly folderlessThreadNavigation?: ReadonlyArray<unknown>;
  readonly pendingRequests?: unknown;
}): MobileRemoteTransport {
  const checkoutThreads = [
    { ...archivedCheckoutThread, id: checkoutThreadIds.active, title: "Code active" },
    {
      ...archivedCheckoutThread,
      id: checkoutThreadIds.archived,
      title: "Code archived",
      lifecycle: "archived",
    },
  ];
  const folderThreads = [
    {
      id: folderThreadIds.active,
      title: "Work active",
      lifecycle: "active",
      ...folderThreadFields,
    },
    {
      id: folderThreadIds.archived,
      title: "Work archived",
      lifecycle: "archived",
      ...folderThreadFields,
    },
  ];
  return {
    hostId: "studio",
    authenticatedFetch: vi.fn(async ({ path }: { path: string }) => {
      if (path === "/api/chat/bootstrap") {
        return Response.json(
          decodeFolderlessThreadBootstrap({ settings: folderlessSettings, threads: [] }),
        );
      }
      if (path === "/api/chat/navigation")
        return Response.json({ threads: input.folderlessThreadNavigation ?? [] });
      if (path === "/api/work/threads/bootstrap") {
        return Response.json({ threads: folderThreads, runtime: input.folderRuntime ?? [] });
      }
      if (path === "/api/code/bootstrap") {
        return Response.json({
          settings: {
            defaultExecutionPolicy: "approval-gated",
            defaultPermissionPersistence: "current-session",
            version: 1,
            updatedAt: now,
          },
          threads: checkoutThreads,
          checkouts: [],
          activity: [],
          runtime: input.checkoutRuntime ?? [],
        });
      }
      if (path === "/api/code/board") return Response.json(emptyCodeBoard);
      if (path === "/api/pending-requests" && input.pendingRequests !== undefined) {
        return Response.json(input.pendingRequests);
      }
      return new Response("missing", { status: 404 });
    }) as MobileRemoteTransport["authenticatedFetch"],
  };
}

describe("listAllHostsMobileInbox", () => {
  it("lists a computer without the navigation read from its Code bootstrap, with no failure", async () => {
    const host = hostWithArchivedThreads({});
    const result = await listAllHostsMobileInbox([host]);
    const paths = vi.mocked(host.authenticatedFetch).mock.calls.map(([request]) => request.path);
    expect(paths).toContain("/api/code/navigation");
    expect(paths).toContain("/api/code/bootstrap");
    expect(result.failures).toEqual([]);
    expect(result.rows.map((row) => row.title)).toContain("Code active");
  });

  it("does not list an archived checkout or folder thread a computer reports", async () => {
    const result = await listAllHostsMobileInbox([hostWithArchivedThreads({})]);
    expect(result.rows.map((row) => row.title).sort()).toEqual(["Code active", "Work active"]);
  });

  it("still lists an archived thread that has a waiting ask, so the ask is never hidden", async () => {
    const result = await listAllHostsMobileInbox([
      hostWithArchivedThreads({
        pendingRequests: {
          requests: [
            {
              mode: "work",
              kind: "lead-question",
              projectId: folderThreadFields.projectId,
              threadId: folderThreadIds.archived,
              threadTitle: "Work archived",
              requestedAt: now,
              text: "Which layout?",
            },
          ],
          truncated: false,
          asks: [],
        },
      }),
    ]);
    expect(result.rows.map((row) => row.title).sort()).toEqual([
      "Code active",
      "Work active",
      "Work archived",
    ]);
    expect(result.rows.find((row) => row.title === "Work archived")).toMatchObject({
      live: "needs-input",
      waitingAsk: { label: "Question" },
    });
  });

  it("carries a thread's limit, waiting and failure facts to its row in every mode", async () => {
    const folderlessThreadId = "00000000-0000-4000-8000-0000000000c1";
    const resetsAt = "2026-08-05T15:00:00.000Z";
    const host = hostWithArchivedThreads({
      checkoutRuntime: [
        {
          threadId: checkoutThreadIds.active,
          executing: false,
          limited: { resetsAt },
          waitingSince: later,
          waitingForCoordinator: true,
          waitingForAgents: true,
        },
      ],
      folderRuntime: [
        {
          threadId: folderThreadIds.active,
          executing: false,
          waitingSince: later,
          latestTurnFailed: true,
        },
      ],
      folderlessThreadNavigation: [
        {
          id: folderlessThreadId,
          title: "Chat",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          updatedAt: now,
          lastSequence: 3,
          followUpOpen: false,
          executing: false,
          latestTurnFailed: true,
          limited: {},
        },
      ],
    });
    const chat = decodeThreadWithoutFolder({
      id: folderlessThreadId,
      title: "Chat",
      lifecycle: "active",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be calm.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const withChat: MobileRemoteTransport = {
      hostId: host.hostId,
      authenticatedFetch: async (request) =>
        request.path === "/api/chat/bootstrap"
          ? Response.json(
              decodeFolderlessThreadBootstrap({ settings: folderlessSettings, threads: [chat] }),
            )
          : host.authenticatedFetch(request),
    };
    const { rows } = await listAllHostsMobileInbox([withChat]);
    const row = (title: string) => rows.find((entry) => entry.title === title);
    expect(row("Code active")).toMatchObject({
      limited: { resetsAt },
      waitingSince: later,
      waitingForCoordinator: true,
      waitingForAgents: true,
    });
    expect(row("Code active")).not.toHaveProperty("latestTurnFailed");
    expect(row("Work active")).toMatchObject({ waitingSince: later, latestTurnFailed: true });
    expect(row("Chat")).toMatchObject({ latestTurnFailed: true, limited: {} });
  });

  it("carries the position the computer's person has read on the rows, so a thread opened on the desktop is not unread here", async () => {
    const folderlessThreadId = "00000000-0000-4000-8000-000000000001";
    const checkoutThreadId = "00000000-0000-4000-8000-000000000003";
    const host = transportFor({
      hostId: "studio",
      threadId: folderlessThreadId,
      title: "Studio chat",
      updatedAt: now,
    });
    const withReadState = (readState: Record<string, unknown>): MobileRemoteTransport => ({
      ...host,
      authenticatedFetch: async (request) => {
        if (request.path === "/api/chat/navigation") {
          return Response.json({
            threads: [
              {
                id: folderlessThreadId,
                title: "Studio chat",
                providerInstanceId: "10000000-0000-4000-8000-000000000001",
                updatedAt: now,
                lastSequence: 9,
                followUpOpen: false,
                ...readState,
              },
            ],
          });
        }
        if (request.path === "/api/code/bootstrap") {
          return Response.json({
            ...emptyCode,
            activity: [{ threadId: checkoutThreadId, lastSequence: 40, ...readState }],
          });
        }
        return host.authenticatedFetch(request);
      },
    });
    const shared = await listAllHostsMobileInbox([withReadState({ readThrough: 9 })]);
    expect(shared.rows.find((row) => row.threadId === folderlessThreadId)).toMatchObject({
      lastSequence: 9,
      hostReadThrough: 9,
    });
    const marked = await listAllHostsMobileInbox([
      withReadState({ readThrough: 9, markedUnread: true }),
    ]);
    expect(marked.rows.find((row) => row.threadId === folderlessThreadId)).toMatchObject({
      hostReadThrough: 9,
      hostMarkedUnread: true,
    });
    // A computer that sends no read state leaves the fields off the row.
    const older = await listAllHostsMobileInbox([withReadState({})]);
    expect(older.rows.find((row) => row.threadId === folderlessThreadId)).not.toHaveProperty(
      "hostReadThrough",
    );
  });

  it("marks only the waiting offer's own host and thread as needing input", async () => {
    const threadId = "00000000-0000-4000-8000-000000000001";
    const owner = transportFor({
      hostId: "studio",
      threadId,
      title: "Studio chat",
      updatedAt: now,
    });
    const other = transportFor({
      hostId: "laptop",
      threadId,
      title: "Laptop chat",
      updatedAt: now,
    });
    const result = await listAllHostsMobileInbox([
      {
        ...owner,
        authenticatedFetch: (request) =>
          request.path === "/api/pending-requests"
            ? Promise.resolve(
                Response.json({
                  requests: [],
                  truncated: false,
                  asks: [
                    {
                      kind: "service-offer",
                      mode: "chat",
                      askId: "00000000-0000-4000-8000-000000000009",
                      threadId,
                      threadTitle: "Studio chat",
                      text: "Generate an image?",
                      requestedAt: now,
                    },
                  ],
                }),
              )
            : owner.authenticatedFetch(request),
      },
      other,
    ]);
    expect(result.failures).toEqual([]);
    expect(result.rows.find((row) => row.hostId === "studio")).toMatchObject({
      live: "needs-input",
      waitingAsk: { label: "Offer", text: "Generate an image?" },
    });
    expect(result.rows.find((row) => row.hostId === "laptop")).not.toHaveProperty("waitingAsk");
  });

  it("lists every kind of waiting ask the host names, each on the thread it opens", async () => {
    const folderlessThreadId = "00000000-0000-4000-8000-000000000001";
    const folderThreadId = "00000000-0000-4000-8000-000000000002";
    const checkoutThreadId = "00000000-0000-4000-8000-000000000003";
    const browserThreadId = "00000000-0000-4000-8000-000000000004";
    const routineThreadId = "00000000-0000-4000-8000-000000000005";
    const leadThreadId = "00000000-0000-4000-8000-000000000006";
    const questionThreadId = "00000000-0000-4000-8000-0000000000dd";
    const futureThreadId = "00000000-0000-4000-8000-000000000007";
    const projectId = "00000000-0000-4000-8000-0000000000aa";
    const host = transportFor({
      hostId: "studio",
      threadId: folderlessThreadId,
      title: "Studio chat",
      updatedAt: now,
    });
    const ask = (kind: string, mode: string, threadId: string, text: string, n: number) => ({
      kind,
      mode,
      askId: `00000000-0000-4000-8000-00000000010${n}`,
      ...(mode === "chat" ? {} : { projectId }),
      threadId,
      threadTitle: `Thread ${n}`,
      text,
      requestedAt: now,
    });
    const result = await listAllHostsMobileInbox([
      {
        ...host,
        authenticatedFetch: (request) =>
          request.path === "/api/pending-requests"
            ? Promise.resolve(
                Response.json({
                  requests: [
                    {
                      mode: "code",
                      kind: "approval",
                      projectId,
                      threadId: browserThreadId,
                      threadTitle: "Browse docs",
                      requestedAt: now,
                      text: "Open the docs site",
                      browserOrigin: "https://docs.example.com",
                      answer: {
                        threadId: browserThreadId,
                        checkoutId: "00000000-0000-4000-8000-0000000000bb",
                        approvalId: "00000000-0000-4000-8000-0000000000cc",
                      },
                    },
                    {
                      mode: "work",
                      kind: "lead-approval",
                      projectId,
                      threadId: leadThreadId,
                      threadTitle: "Lead run",
                      requestedAt: now,
                      text: "Run the build",
                    },
                    {
                      mode: "work",
                      kind: "lead-question",
                      projectId,
                      threadId: questionThreadId,
                      threadTitle: "Lead asks",
                      requestedAt: now,
                      text: "Which layout?",
                    },
                    {
                      mode: "work",
                      kind: "a-kind-from-a-newer-host",
                      threadId: futureThreadId,
                      threadTitle: "Newer ask",
                      requestedAt: now,
                    },
                    { mode: "code", kind: "a-kind-with-no-thread" },
                  ],
                  truncated: false,
                  asks: [
                    ask(
                      "memory-proposal",
                      "chat",
                      folderlessThreadId,
                      "Remember the deploy window",
                      1,
                    ),
                    ask("tool-approval", "work", folderThreadId, "Search the tracker", 2),
                    ask("image-offer", "code", checkoutThreadId, "Generate a diagram?", 3),
                    ask("routine-proposal", "work", routineThreadId, "Run nightly checks", 4),
                    ask("browser-approval", "code", browserThreadId, "Upload a file", 5),
                  ],
                }),
              )
            : host.authenticatedFetch(request),
      },
    ]);

    expect(result.failures).toEqual([]);
    const opened = (mode: string, threadId: string) =>
      result.rows.find((row) => row.mode === mode && row.threadId === threadId);
    expect(opened("chat", folderlessThreadId)).toMatchObject({
      hostId: "studio",
      title: "Studio chat",
      live: "needs-input",
      waitingAsk: {
        label: "Memory proposal",
        text: "Remember the deploy window",
        decision: true,
      },
    });
    expect(opened("work", folderThreadId)).toMatchObject({
      hostId: "studio",
      title: "Thread 2",
      projectId,
      live: "needs-input",
      waitingAsk: { label: "Tool approval", text: "Search the tracker" },
    });
    expect(opened("code", checkoutThreadId)).toMatchObject({
      hostId: "studio",
      live: "needs-input",
      waitingAsk: { label: "Image offer", text: "Generate a diagram?" },
    });
    expect(opened("work", routineThreadId)).toMatchObject({
      live: "needs-input",
      waitingAsk: { label: "Routine proposal", text: "Run nightly checks" },
    });
    expect(opened("code", browserThreadId)).toMatchObject({
      title: "Browse docs",
      live: "needs-input",
      waitingAsk: {
        label: "Browser approval",
        text: "Open the docs site",
        requestId: "00000000-0000-4000-8000-0000000000cc",
        reviewId: JSON.stringify(["approval", "00000000-0000-4000-8000-0000000000cc"]),
      },
    });
    expect(opened("work", leadThreadId)).toMatchObject({
      waitingAsk: { label: "Approval", text: "Run the build" },
    });
    expect(opened("work", leadThreadId)?.waitingAsk).not.toHaveProperty("question");
    // A question is typed as one, so a row can say Input whatever its label.
    expect(opened("work", questionThreadId)).toMatchObject({
      waitingAsk: { label: "Question", text: "Which layout?", question: true },
    });
    expect(opened("work", futureThreadId)).toMatchObject({
      title: "Newer ask",
      live: "needs-input",
      waitingAsk: { label: "Waiting on you" },
    });
    expect(result.rows).toHaveLength(8);
  });

  it("merges rows from healthy hosts and sorts by freshness", async () => {
    const studio = transportFor({
      hostId: "11111111-1111-4111-8111-111111111111",
      threadId: "00000000-0000-4000-8000-000000000001",
      title: "Studio chat",
      updatedAt: now,
    });
    const laptop = transportFor({
      hostId: "22222222-2222-4222-8222-222222222222",
      threadId: "00000000-0000-4000-8000-000000000002",
      title: "Laptop chat",
      updatedAt: later,
    });

    const result = await listAllHostsMobileInbox([studio, laptop]);
    expect(result.failures).toEqual([]);
    expect(result.rows.map((row) => row.title)).toEqual(["Laptop chat", "Studio chat"]);
    expect(result.rows.map((row) => row.hostId)).toEqual([
      "22222222-2222-4222-8222-222222222222",
      "11111111-1111-4111-8111-111111111111",
    ]);
  });

  it("keeps healthy host rows when another host is rejected", async () => {
    const healthy = transportFor({
      hostId: "11111111-1111-4111-8111-111111111111",
      threadId: "00000000-0000-4000-8000-000000000001",
      title: "Healthy",
      updatedAt: later,
    });
    const broken = transportFor({
      hostId: "33333333-3333-4333-8333-333333333333",
      threadId: "00000000-0000-4000-8000-000000000003",
      title: "Broken",
      updatedAt: now,
      fail: true,
    });

    const result = await listAllHostsMobileInbox([healthy, broken]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.title).toBe("Healthy");
    expect(result.failures).toEqual([
      expect.objectContaining({
        hostId: "33333333-3333-4333-8333-333333333333",
        category: "rejected",
      }),
    ]);
  });

  it("keeps Chat and Work rows when only the Code board projection fails", async () => {
    const partial = transportFor({
      hostId: "44444444-4444-4444-8444-444444444444",
      threadId: "00000000-0000-4000-8000-000000000004",
      title: "Partial host",
      updatedAt: later,
      boardFail: true,
    });

    const result = await listAllHostsMobileInbox([partial]);

    expect(result.rows.map((row) => row.title)).toEqual(["Partial host"]);
    expect(result.failures).toEqual([
      expect.objectContaining({
        hostId: "44444444-4444-4444-8444-444444444444",
        category: "unavailable",
        message: "Could not load the Board from the host.",
      }),
    ]);
  });

  it("keeps another host's threads when one host sends an incompatible bootstrap", async () => {
    const healthy = transportFor({
      hostId: "55555555-5555-4555-8555-555555555555",
      threadId: "00000000-0000-0000-8000-000000000005",
      title: "Healthy host",
      updatedAt: later,
    });
    const incompatible = transportFor({
      hostId: "66666666-6666-4666-8666-666666666666",
      threadId: "00000000-0000-0000-8000-000000000006",
      title: "Incompatible host",
      updatedAt: now,
      parseFail: true,
    });

    const result = await listAllHostsMobileInbox([healthy, incompatible]);

    expect(result.rows.map((row) => row.title)).toContain("Healthy host");
    expect(result.failures).toEqual([
      expect.objectContaining({
        hostId: "66666666-6666-4666-8666-666666666666",
        category: "incompatible",
      }),
    ]);
  });

  it("starts the Code board read before the bootstraps answer", async () => {
    const host = transportFor({
      hostId: "studio",
      threadId: "00000000-0000-4000-8000-000000000001",
      title: "Studio chat",
      updatedAt: now,
    });
    let boardRequested: () => void = () => undefined;
    const boardStarted = new Promise<void>((resolve) => {
      boardRequested = resolve;
    });
    const startedBoardFirst: boolean[] = [];
    const result = await listAllHostsMobileInbox([
      {
        hostId: host.hostId,
        authenticatedFetch: async (request) => {
          if (request.path === "/api/code/board") boardRequested();
          if (request.path === "/api/chat/bootstrap") {
            // The bootstraps only answer once the board read has been asked for.
            const first = await Promise.race([
              boardStarted.then(() => true),
              new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500)),
            ]);
            startedBoardFirst.push(first);
          }
          return host.authenticatedFetch(request);
        },
      },
    ]);
    expect(startedBoardFirst).toEqual([true]);
    expect(result.rows).toHaveLength(1);
  });

  it("lists a computer as soon as it answers while another is still loading", async () => {
    const fast = transportFor({
      hostId: "fast",
      threadId: "00000000-0000-4000-8000-000000000001",
      title: "Fast chat",
      updatedAt: now,
    });
    const slow = transportFor({
      hostId: "slow",
      threadId: "00000000-0000-4000-8000-000000000002",
      title: "Slow chat",
      updatedAt: now,
    });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const heard: string[] = [];
    const listing = listAllHostsMobileInbox(
      [
        fast,
        {
          hostId: slow.hostId,
          authenticatedFetch: async (request) => {
            await gate;
            return slow.authenticatedFetch(request);
          },
        },
      ],
      { onHost: (answer) => heard.push(`${answer.hostId}:${answer.rows.length}`) },
    );
    await vi.waitFor(() => expect(heard).toEqual(["fast:1"]));
    release();
    const result = await listing;
    expect(heard).toEqual(["fast:1", "slow:1"]);
    expect(result.rows).toHaveLength(2);
  });

  it("gives up on a computer that never answers, keeping what the others said", async () => {
    const fast = transportFor({
      hostId: "fast",
      threadId: "00000000-0000-4000-8000-000000000001",
      title: "Fast chat",
      updatedAt: now,
    });
    let aborted = false;
    const result = await listAllHostsMobileInbox(
      [
        fast,
        {
          hostId: "asleep",
          authenticatedFetch: (request) =>
            new Promise<Response>((_resolve, reject) => {
              request.signal?.addEventListener("abort", () => {
                aborted = true;
                reject(new Error("aborted"));
              });
            }),
        },
      ],
      { readTimeoutMs: 20 },
    );
    expect(result.rows.map((row) => row.title)).toEqual(["Fast chat"]);
    expect(result.failures).toEqual([
      expect.objectContaining({ hostId: "asleep", category: "unavailable" }),
    ]);
    expect(aborted).toBe(true);
  });

  it("returns empty when no transports are connected", async () => {
    await expect(listAllHostsMobileInbox([])).resolves.toEqual({ rows: [], failures: [] });
  });

  describe("from a computer that offers the thread list", () => {
    const codeId = "10000000-0000-4000-8000-0000000000a1";
    const archivedWorkId = "00000000-0000-4000-8000-0000000000a2";
    const resetsAt = "2026-08-05T15:00:00.000Z";
    const page = {
      version: 1,
      shelf: "current",
      rows: [
        {
          mode: "code",
          threadId: codeId,
          title: "Code listed",
          lifecycle: "active",
          updatedAt: later,
          version: 4,
          projectId: folderThreadFields.projectId,
          providerInstanceId: folderThreadFields.providerInstanceId,
          executing: true,
          turnStartedAt: now,
          turnProgress: { completed: 1, total: 3 },
          lastSequence: 12,
          latestTurnFailed: true,
          limited: { resetsAt },
          waitingSince: now,
          reviewState: "approved",
          branch: "feature/phone",
          pullRequestSummaries: { items: [], hiddenCount: 0 },
          linkedPullRequest: {
            kind: "linked",
            freshness: "fresh",
            number: 41,
            url: "https://github.com/octocat/octant/pull/41",
            baseRepository: "octocat/octant",
            baseBranch: "development",
            headBranch: "feature/phone",
            state: "open",
            matchesDeliveryBranch: true,
          },
        },
      ],
      olderSettled: { count: 7, before: "AAAA_BBBB" },
    };
    const asks = {
      requests: [
        {
          mode: "work",
          kind: "lead-question",
          projectId: folderThreadFields.projectId,
          threadId: archivedWorkId,
          threadTitle: "Archived but asking",
          requestedAt: now,
          text: "Which layout?",
        },
      ],
      truncated: false,
      asks: [],
    };
    const host = (listAnswer: () => Response) =>
      ({
        hostId: "studio",
        // A computer reads the path and query as the transport joins them, so a
        // query sent without its "?" names a route it does not have.
        authenticatedFetch: vi.fn(
          async ({ path, query }: { readonly path: string; readonly query?: string }) => {
            const route = new URL(`${path}${query ?? ""}`, "https://computer.example").pathname;
            if (route === "/api/thread-list") return listAnswer();
            if (route === "/api/pending-requests") return Response.json(asks);
            return new Response("missing", { status: 404 });
          },
        ) as MobileRemoteTransport["authenticatedFetch"],
      }) satisfies MobileRemoteTransport;
    const pathsOf = (transport: MobileRemoteTransport) =>
      vi.mocked(transport.authenticatedFetch).mock.calls.map(([request]) => request.path);

    it("is read with one list request and its waiting asks, without the mode bootstraps or the board", async () => {
      const transport = host(() => Response.json(page));
      const answers: MobileHostRead[] = [];
      const result = await listAllHostsMobileInbox([transport], {
        threadListHosts: new Set(["studio"]),
        onHost: (answer) => answers.push(answer),
      });

      expect(pathsOf(transport).sort()).toEqual(["/api/pending-requests", "/api/thread-list"]);
      expect(result.failures).toEqual([]);
      expect(result.rows.find((row) => row.threadId === codeId)).toMatchObject({
        mode: "code",
        live: "working",
        turnStartedAt: now,
        turnProgress: { completed: 1, total: 3 },
        lastSequence: 12,
        latestTurnFailed: true,
        limited: { resetsAt },
        waitingSince: now,
        reviewState: "approved",
        branch: "feature/phone",
        pullRequests: { number: 41, count: 1, state: "open" },
        version: 4,
      });
      // An ask on a thread the list leaves out is still listed.
      expect(result.rows.find((row) => row.threadId === archivedWorkId)).toMatchObject({
        live: "needs-input",
        waitingAsk: { label: "Question" },
      });
      expect(answers).toMatchObject([
        { hostId: "studio", modes: "all", olderSettled: { count: 7, before: "AAAA_BBBB" } },
      ]);
    });

    it("asks for only the modes a change names, and stays on the list", async () => {
      const transport = host(() => Response.json(page));
      const read = await readMobileHostInbox(transport, {
        threadList: true,
        modes: new Set(["chat"]),
      });

      const listCall = vi
        .mocked(transport.authenticatedFetch)
        .mock.calls.map(([request]) => request)
        .find((request) => request.path === "/api/thread-list");
      expect(`${listCall?.path}${listCall?.query ?? ""}`).toBe("/api/thread-list?modes=chat");
      expect(read.failure).toBeUndefined();
      expect(pathsOf(transport)).not.toContain("/api/chat/bootstrap");
    });

    it("is read through its bootstraps, and not asked for the list again, when it answers 404", async () => {
      const transport = host(() => new Response("missing", { status: 404 }));
      const options = { threadListHosts: new Set(["studio"]) };
      await listAllHostsMobileInbox([transport], options);
      expect(pathsOf(transport)).toContain("/api/thread-list");
      expect(pathsOf(transport)).toContain("/api/chat/bootstrap");

      vi.mocked(transport.authenticatedFetch).mockClear();
      await listAllHostsMobileInbox([transport], options);
      expect(pathsOf(transport)).not.toContain("/api/thread-list");
      expect(pathsOf(transport)).toContain("/api/chat/bootstrap");
    });

    it("is read through its bootstraps when its session does not act as the person", async () => {
      const transport = host(() => Response.json(page));
      await listAllHostsMobileInbox([transport], { threadListHosts: new Set() });
      expect(pathsOf(transport)).not.toContain("/api/thread-list");
      expect(pathsOf(transport)).toContain("/api/chat/bootstrap");
    });

    it("shows what the person read on another device and sends what they read here", async () => {
      const posted: unknown[] = [];
      const sharing = (readState: Record<string, unknown>) => {
        const transport = host(() =>
          Response.json({ ...page, rows: [{ ...page.rows[0], ...readState }] }),
        );
        const listed = transport.authenticatedFetch;
        return {
          ...transport,
          authenticatedFetch: vi.fn(async (request: Parameters<typeof listed>[0]) => {
            if (request.path === "/api/threads/read-positions") {
              posted.push(JSON.parse(String(request.body)));
              return Response.json({ kind: "recorded", accepted: 1 });
            }
            return listed(request);
          }) as MobileRemoteTransport["authenticatedFetch"],
        } satisfies MobileRemoteTransport;
      };
      // As the phone does: a computer's outbox opens once its rows carry read
      // state, and a thread opened here is sent when the computer still has it
      // unread.
      const openHere = async (transport: MobileRemoteTransport) => {
        posted.length = 0;
        const read = await readMobileHostInbox(transport, { threadList: true });
        const outbox = createThreadReadOutbox({
          send: (request) => postMobileThreadReadPositions(transport, request),
          delayMs: 0,
        });
        outbox.setShared(read.rows.some((row) => row.hostReadThrough !== undefined));
        const row = read.rows.find((entry) => entry.threadId === codeId);
        const hostRead = row?.hostReadThrough ?? 0;
        if (
          row?.lastSequence !== undefined &&
          (row.hostMarkedUnread === true || row.lastSequence > hostRead)
        )
          outbox.moved("code", codeId, row.lastSequence);
        await outbox.flush();
        return row;
      };
      const sent = [
        { kind: "read-through", positions: [{ mode: "code", threadId: codeId, sequence: 12 }] },
      ];

      // Read on the desktop through the latest turn: read here, nothing to send.
      expect(await openHere(sharing({ readThrough: 12 }))).toMatchObject({
        lastSequence: 12,
        hostReadThrough: 12,
      });
      expect(posted).toEqual([]);
      // Marked unread on the desktop: opening it here clears the mark there.
      expect(await openHere(sharing({ readThrough: 12, markedUnread: true }))).toMatchObject({
        hostReadThrough: 12,
        hostMarkedUnread: true,
      });
      expect(posted).toEqual(sent);
      // Read nowhere yet: the phone's read goes to the computer.
      expect(await openHere(sharing({ readThrough: 0 }))).toMatchObject({ hostReadThrough: 0 });
      expect(posted).toEqual(sent);
      // An older computer lists no read state, and is sent none.
      expect(await openHere(sharing({}))).not.toHaveProperty("hostReadThrough");
      expect(posted).toEqual([]);
    });

    it("pages older settled and archived threads on request", async () => {
      const transport = host(() =>
        Response.json({
          version: 1,
          shelf: "settled",
          rows: [{ ...page.rows[0], completedAt: now }],
          next: { before: "CCCC_DDDD" },
        }),
      );
      const older = await readMobileThreadPage(transport, {
        shelf: "settled",
        before: "AAAA_BBBB",
      });
      expect(older.rows).toHaveLength(1);
      expect(older.next).toBe("CCCC_DDDD");
      const call = vi.mocked(transport.authenticatedFetch).mock.calls[0]?.[0];
      // The transport joins the query onto the path as it is given.
      expect(`${call?.path}${call?.query}`).toBe("/api/thread-list?shelf=settled&before=AAAA_BBBB");
    });
  });
});
