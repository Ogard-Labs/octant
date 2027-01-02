import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import {
  decodeFolderlessThreadBootstrap,
  decodeThreadWithoutFolder,
  decodeFolderlessThreadView,
  decodeCheckoutThreadBootstrap,
  decodeThreadWithCheckout,
  decodeCodeBoardView,
  decodeThreadWithFolderGrant,
  decodeFolderThreadBootstrap,
} from "@octant/contracts";
import {
  listMobileInbox,
  mobileWaitingAskLine,
  readMobileHostInbox,
  readMobilePendingAsks,
  loadMobileFolderlessThread,
  loadMobileFolderlessTail,
  loadMobileEarlierFolderlessTurns,
  mobileRowsFromThreadList,
  normalizeMobileInbox,
  changeMobileFolderlessProvider,
  createMobileFolderlessThread,
  createMobileTextThreadWithFirstTurn,
  interruptMobileFolderlessTurn,
  retryMobileFolderlessTurn,
  sendMobileFolderlessTurn,
  subscribeMobileFolderlessThreadEvents,
  completeMobileThreadWorkItem,
  cancelMobileThreadWorkItem,
  completeMobileFolderlessFollowUp,
  type MobileRemoteTransport,
} from "./mobileInboxClient";
import { uploadMobileFolderlessAttachment } from "./mobileAttachmentClient";
import { decodeThreadListPage } from "@octant/contracts/thread-list";

const hostId = "11111111-1111-4111-8111-111111111111";
const now = "2026-08-05T10:00:00.000Z";
const later = "2026-08-05T12:00:00.000Z";
const mid = "2026-08-05T11:00:00.000Z";

const folderlessThread = decodeThreadWithoutFolder({
  id: "00000000-0000-4000-8000-000000000001",
  title: "Chat alpha",
  lifecycle: "active",
  providerInstanceId: "10000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  researchEnabled: false,
  researchRouting: "automatic",
  personalityInstructions: "Be calm.",
  version: 3,
  createdAt: now,
  updatedAt: now,
});

const folderThread = decodeThreadWithFolderGrant({
  id: "00000000-0000-4000-8000-000000000101",
  projectId: "20000000-0000-4000-8000-000000000001",
  title: "Work brief",
  lifecycle: "active",
  providerInstanceId: "10000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  version: 1,
  createdAt: now,
  updatedAt: later,
});

const checkoutThread = {
  id: "10000000-0000-4000-8000-000000000001",
  projectId: "20000000-0000-4000-8000-000000000001",
  bindingRevisionId: "30000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: "40000000-0000-4000-8000-000000000001",
  title: "Code slice",
  lifecycle: "active",
  providerInstanceId: "50000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/mobile-a3",
    remoteName: "origin",
    proposedBaseRepository: "octocat/octant",
    proposedBaseBranch: "development",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: mid,
} as const;

const checkoutSettings = {
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
  version: 1,
  updatedAt: now,
} as const;

const codeCheckout = {
  id: checkoutThread.checkoutId,
  repositoryId: checkoutThread.repositoryId,
  kind: "existing-worktree",
  availability: "available",
  head: { kind: "branch", name: "main", oid: "a".repeat(40) },
  observedAt: now,
} as const;

const codeBoard = decodeCodeBoardView({
  version: 1,
  query: { version: 1, statuses: ["ready", "in-progress", "waiting", "done"] },
  cards: [
    {
      threadId: checkoutThread.id,
      projectId: checkoutThread.projectId,
      checkoutId: checkoutThread.checkoutId,
      checkoutKind: "existing-worktree",
      title: checkoutThread.title,
      status: "in-progress",
      statusReason: "executing",
      outcomeKind: checkoutThread.deliveryTarget.outcomeKind,
      deliverySatisfaction: "pending",
      providerInstanceId: checkoutThread.providerInstanceId,
      modelId: checkoutThread.modelId,
      executing: false,
      worktree: {
        kind: "available",
        checkoutId: checkoutThread.checkoutId,
        path: "/mock/octant",
        head: codeCheckout.head,
      },
      changedFiles: {
        kind: "observed",
        freshness: "fresh",
        changedPathCount: 1,
        stagedCount: 1,
        committedAhead: 0,
        workingTreeClean: false,
        insertions: 42,
        deletions: 12,
      },
      linkedPullRequest: { kind: "none", freshness: "fresh" },
      pullRequestSummaries: { items: [], hiddenCount: 0 },
      checks: { freshness: "fresh", state: "passing" },
      reviewState: { freshness: "fresh", state: "approved" },
      childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
      planProgress: { kind: "none" },
      recovery: { kind: "ok" },
      githubFreshness: "fresh",
      followUp: false,
      lastMeaningfulActivityAt: now,
    },
  ],
  generatedAt: now,
});

const folderlessSettings = {
  defaultProviderInstanceId: "10000000-0000-4000-8000-000000000001",
  defaultModelId: "model-a",
  defaultResearchEnabled: false,
  defaultResearchRouting: "automatic",
  defaultPersonalityInstructions: "Be calm.",
  version: 1,
  updatedAt: now,
} as const;

describe("mobileInboxClient", () => {
  it("keeps Tools off from either phone listing without inferring it for older Chats", () => {
    const restricted = decodeThreadWithoutFolder({
      ...folderlessThread,
      id: "00000000-0000-4000-8000-000000000002",
      toolsOff: true,
      restartContinuationOff: true,
    });
    const bootstrap = normalizeMobileInbox({
      hostId,
      threads: [folderlessThread, restricted],
    });
    const row = {
      mode: "chat",
      lifecycle: "active",
      title: folderlessThread.title,
      updatedAt: folderlessThread.updatedAt,
      version: folderlessThread.version,
    } as const;
    const listed = mobileRowsFromThreadList(hostId, {
      version: 1,
      shelf: "current",
      rows: [
        { ...row, threadId: folderlessThread.id },
        { ...row, threadId: restricted.id, toolsOff: true },
      ],
    });
    for (const rows of [bootstrap, listed]) {
      expect(rows.find((row) => row.threadId === folderlessThread.id)).not.toHaveProperty(
        "toolsOff",
      );
      expect(rows.find((row) => row.threadId === restricted.id)?.toolsOff).toBe(true);
    }
  });

  it("keeps older Done marks separate from settlement, review and receipts", () => {
    const rows = normalizeMobileInbox({
      hostId,
      threads: [
        { ...folderThread, completionConfirmed: true },
        decodeThreadWithCheckout({ ...checkoutThread, markedDoneAt: mid }),
        decodeThreadWithCheckout({
          ...checkoutThread,
          id: "10000000-0000-4000-8000-000000000002",
          completionReceiptId: "10000000-0000-4000-8000-000000000003",
        }),
      ],
    });
    expect(rows.find((row) => row.threadId === folderThread.id)?.legacyDone).toBe(true);
    expect(rows.find((row) => row.threadId === checkoutThread.id)?.legacyDone).toBe(true);
    expect(rows.filter((row) => row.legacyDone)).toHaveLength(2);
    expect(rows.every((row) => row.completedAt === undefined)).toBe(true);
  });

  it("keeps Reopen and automatic settlement choices on the bounded list", () => {
    const row = { lifecycle: "active", updatedAt: now, title: "Task", version: 4 };
    const listed = mobileRowsFromThreadList(
      hostId,
      decodeThreadListPage({
        version: 1,
        shelf: "current",
        rows: [
          { ...row, mode: "code", threadId: checkoutThread.id, legacyDone: true },
          {
            ...row,
            mode: "work",
            threadId: folderThread.id,
            legacyDone: true,
            autoSettle: "never",
          },
          {
            ...row,
            mode: "chat",
            threadId: folderlessThread.id,
            completedAt: mid,
            settledBy: "inactivity",
          },
        ],
      }),
    );
    expect(listed[0]).toMatchObject({ legacyDone: true, version: 4 });
    expect(listed[1]).toMatchObject({ legacyDone: true, autoSettle: "never" });
    expect(listed[2]).toMatchObject({ completedAt: mid, settledBy: "inactivity" });
    expect(listed[2]).not.toHaveProperty("legacyDone");
  });

  it("keeps pins on every mode's fallback rows and omits false", () => {
    const rows = normalizeMobileInbox({
      hostId,
      threads: [
        { ...folderlessThread, pinned: true },
        { ...folderThread, pinned: true },
        decodeThreadWithCheckout({ ...checkoutThread, pinned: false }),
      ],
    });
    expect(
      rows
        .filter((row) => row.pinned)
        .map((row) => row.mode)
        .sort(),
    ).toEqual(["chat", "work"]);
    expect(rows.find((row) => row.mode === "code")).not.toHaveProperty("pinned");
  });

  it("keeps activity, read state and coordinator facts scoped to the old host route", () => {
    const id = folderlessThread.id;
    const rows = normalizeMobileInbox({
      hostId,
      threads: [
        folderlessThread,
        { ...folderThread, id },
        decodeThreadWithCheckout({ ...checkoutThread, id }),
      ],
      byRoute: {
        [THREAD_ROUTE.text]: {
          runtime: [{ threadId: id, executing: true, awaitingInput: true }],
          activity: new Map([[id, 11]]),
        },
        [THREAD_ROUTE.folder]: {
          runtime: [{ threadId: id, executing: true }],
          activity: new Map([[id, 22]]),
          coordinatorThreadIds: new Set([id]),
          readState: new Map([[id, { readThrough: 17, markedUnread: true }]]),
        },
        [THREAD_ROUTE.checkout]: { activity: new Map([[id, 33]]) },
      },
      checkoutReviewStates: new Map([[id, "approved"]]),
    });
    expect(
      rows.map(
        ({
          mode,
          threadId,
          live,
          lastSequence,
          hostReadThrough,
          hostMarkedUnread,
          coordinator,
          reviewState,
        }) => ({
          mode,
          threadId,
          live,
          lastSequence,
          hostReadThrough,
          hostMarkedUnread,
          coordinator,
          reviewState,
        }),
      ),
    ).toEqual([
      {
        mode: "work",
        threadId: id,
        live: "working",
        lastSequence: 22,
        hostReadThrough: 17,
        hostMarkedUnread: true,
        coordinator: true,
      },
      { mode: "code", threadId: id, lastSequence: 33, reviewState: "approved" },
      { mode: "chat", threadId: id, live: "needs-input", lastSequence: 11 },
    ]);
  });

  it("normalizes host-qualified rows and sorts by freshness desc", () => {
    const rows = normalizeMobileInbox({
      hostId,
      threads: [
        folderlessThread,
        folderThread,
        decodeCheckoutThreadBootstrap({
          settings: checkoutSettings,
          threads: [checkoutThread],
          checkouts: [codeCheckout],
          activity: [],
        }).threads[0]!,
      ],
    });
    expect(rows.map((row) => ({ mode: row.mode, threadId: row.threadId }))).toEqual([
      { mode: "work", threadId: folderThread.id },
      { mode: "code", threadId: checkoutThread.id },
      { mode: "chat", threadId: folderlessThread.id },
    ]);
    expect(rows[0]).toMatchObject({
      hostId,
      title: "Work brief",
      status: "active",
      freshness: later,
    });
    // What the list draws each thread's provider mark from.
    expect(rows.map((row) => row.providerInstanceId)).toEqual([
      String(folderThread.providerInstanceId),
      checkoutThread.providerInstanceId,
      String(folderlessThread.providerInstanceId),
    ]);
  });

  it("uses a checkout thread’s last turn for inbox order when newer than its record", () => {
    const code = decodeCheckoutThreadBootstrap({
      settings: checkoutSettings,
      threads: [checkoutThread],
      checkouts: [codeCheckout],
      activity: [],
    }).threads[0]!;
    const turned = "2026-08-08T09:30:00.000Z";
    const rows = (lastTurns?: ReadonlyMap<string, string>) =>
      normalizeMobileInbox({
        hostId,
        threads: [code],
        ...(lastTurns === undefined ? {} : { byRoute: { [THREAD_ROUTE.checkout]: { lastTurns } } }),
      });
    expect(rows(new Map([[String(code.id), turned]]))[0]?.freshness).toBe(turned);
    // A computer that lists no turn, or an older one, leaves the record's time.
    expect(rows()[0]?.freshness).toBe(code.updatedAt);
    // A turn before the thread last moved by itself does not pull the row back.
    expect(rows(new Map([[String(code.id), "2026-08-01T09:00:00.000Z"]]))[0]?.freshness).toBe(
      code.updatedAt,
    );
  });

  it("uses a folder thread’s last turn for inbox order when newer than its record", () => {
    const turned = "2026-08-08T09:30:00.000Z";
    const rows = (lastTurns?: ReadonlyMap<string, string>) =>
      normalizeMobileInbox({
        hostId,
        threads: [folderThread],
        ...(lastTurns === undefined ? {} : { byRoute: { [THREAD_ROUTE.folder]: { lastTurns } } }),
      });
    expect(rows(new Map([[String(folderThread.id), turned]]))[0]?.freshness).toBe(turned);
    // A computer that lists no turn, or an older one, leaves the record's time.
    expect(rows()[0]?.freshness).toBe(folderThread.updatedAt);
    // A turn before the thread last moved by itself does not pull the row back.
    expect(
      rows(new Map([[String(folderThread.id), "2026-07-01T09:00:00.000Z"]]))[0]?.freshness,
    ).toBe(folderThread.updatedAt);
  });

  it("ages a thread list row by a checkout thread's last turn when the computer sends one", () => {
    const turned = "2026-08-08T09:30:00.000Z";
    const row = {
      mode: "code" as const,
      threadId: String(checkoutThread.id),
      title: "Code",
      lifecycle: "active" as const,
      updatedAt: now,
      version: 1,
    };
    const listed = mobileRowsFromThreadList(
      hostId,
      decodeThreadListPage({
        version: 1,
        shelf: "current",
        rows: [
          { ...row, lastTurnAt: turned },
          { ...row, threadId: "only-read" },
        ],
      }),
    );
    expect(listed.find((entry) => entry.threadId === row.threadId)?.freshness).toBe(turned);
    expect(listed.find((entry) => entry.threadId === "only-read")?.freshness).toBe(now);
  });

  it("says a thread is working or needs input only when the host's runtime report says so", () => {
    const rows = normalizeMobileInbox({
      hostId,
      threads: [folderThread],
      byRoute: {
        [THREAD_ROUTE.folder]: {
          runtime: [{ threadId: folderThread.id, executing: false, awaitingInput: true }],
        },
      },
    });
    expect(rows[0]).toMatchObject({
      live: "needs-input",
      projectId: String(folderThread.projectId),
    });
    const idle = normalizeMobileInbox({
      hostId,
      threads: [folderThread],
      byRoute: {
        [THREAD_ROUTE.folder]: { runtime: [{ threadId: folderThread.id, executing: false }] },
      },
    });
    expect(idle[0]?.live).toBeUndefined();
    const running = normalizeMobileInbox({
      hostId,
      threads: [folderThread],
      byRoute: {
        [THREAD_ROUTE.folder]: { runtime: [{ threadId: folderThread.id, executing: true }] },
      },
    });
    expect(running[0]?.live).toBe("working");
  });

  it("gives each listed thread its own runtime report whatever order the reports arrive in", () => {
    const ids = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000020${n}`);
    const threads = ids.map((id, index) =>
      decodeThreadWithFolderGrant({
        id,
        projectId: "20000000-0000-4000-8000-000000000001",
        title: `Work ${index}`,
        lifecycle: "active",
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
        modelId: "model-a",
        version: 1,
        createdAt: now,
        updatedAt: `2026-08-05T1${index}:00:00.000Z`,
      }),
    );
    const rows = normalizeMobileInbox({
      hostId,
      threads,
      byRoute: {
        [THREAD_ROUTE.folder]: {
          runtime: [
            { threadId: ids[2] ?? "", executing: false, awaitingInput: true },
            { threadId: ids[0] ?? "", executing: true },
            { threadId: ids[1] ?? "", executing: false },
          ],
        },
      },
    });
    const live = (title: string) => rows.find((row) => row.title === title)?.live;
    expect(live("Work 0")).toBe("working");
    expect(live("Work 1")).toBeUndefined();
    expect(live("Work 2")).toBe("needs-input");
  });

  it("lists checkout threads using the navigation read alone", async () => {
    const paths: string[] = [];
    const rows = await listMobileInbox({
      hostId,
      authenticatedFetch: async ({ path }) => {
        paths.push(path);
        if (path === "/api/chat/bootstrap")
          return Response.json(
            decodeFolderlessThreadBootstrap({ settings: folderlessSettings, threads: [] }),
          );
        if (path === "/api/work/threads/bootstrap")
          return Response.json(decodeFolderThreadBootstrap({ threads: [] }));
        if (path === "/api/code/navigation")
          return Response.json({
            threads: [checkoutThread],
            activity: [{ threadId: checkoutThread.id, lastSequence: 44 }],
            runtime: [{ threadId: checkoutThread.id, executing: true }],
            plannerThreadIds: [checkoutThread.id],
          });
        if (path === "/api/code/board") return Response.json(codeBoard);
        return new Response("missing", { status: 404 });
      },
    });
    expect(paths).not.toContain("/api/code/bootstrap");
    expect(rows.find((row) => row.mode === "code")).toMatchObject({
      lastSequence: 44,
      live: "working",
      coordinator: true,
    });
  });

  it("attaches authoritative Code Board review state to inbox rows", () => {
    const decodedCheckoutThread = decodeCheckoutThreadBootstrap({
      settings: checkoutSettings,
      threads: [checkoutThread],
      checkouts: [codeCheckout],
      activity: [],
    }).threads[0]!;
    const rows = normalizeMobileInbox({
      hostId,
      threads: [decodedCheckoutThread],
      checkoutReviewStates: new Map([[decodedCheckoutThread.id, "approved"]]),
    });
    expect(rows).toEqual([
      expect.objectContaining({
        mode: "code",
        threadId: decodedCheckoutThread.id,
        reviewState: "approved",
      }),
    ]);
  });

  it("lists inbox through authenticated transport fan-out, reading the Code bootstrap from a host with no navigation read", async () => {
    const fetch = vi.fn(async ({ path }: { path: string }) => {
      if (path === "/api/chat/bootstrap") {
        return Response.json(
          decodeFolderlessThreadBootstrap({
            settings: folderlessSettings,
            threads: [folderlessThread],
          }),
        );
      }
      if (path === "/api/work/threads/bootstrap") {
        return Response.json(decodeFolderThreadBootstrap({ threads: [folderThread] }));
      }
      if (path === "/api/code/bootstrap") {
        return Response.json(
          decodeCheckoutThreadBootstrap({
            settings: checkoutSettings,
            threads: [checkoutThread],
            checkouts: [codeCheckout],
            activity: [],
          }),
        );
      }
      if (path === "/api/code/board") return Response.json(codeBoard);
      return new Response("missing", { status: 404 });
    });

    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    const rows = await listMobileInbox(transport);
    expect(rows).toHaveLength(3);
    expect(rows[0]?.mode).toBe("work");
    expect(rows.find((row) => row.mode === "code")).toMatchObject({ reviewState: "approved" });
    expect(fetch).toHaveBeenCalledTimes(6);
    // This computer answers no Chat run states, and still lists its Chats.
    expect(rows.find((row) => row.mode === "chat")?.lastSequence).toBeUndefined();
  });

  it("lists the asks of only the modes a narrowed thread list read covers", async () => {
    const ask = (mode: string, threadId: string) => ({
      mode,
      threadId,
      threadTitle: `${mode} thread`,
      text: "Approve?",
      requestedAt: now,
    });
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async ({ path }: { path: string }) => {
        if (path === "/api/thread-list")
          return Response.json({ version: 1, shelf: "current", rows: [] });
        if (path === "/api/pending-requests") {
          return Response.json({
            requests: [],
            asks: [ask("chat", "chat-1"), ask("code", "code-1")],
          });
        }
        return new Response("missing", { status: 404 });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const narrowed = await readMobileHostInbox(transport, {
      threadList: true,
      modes: new Set(["code"]),
    });
    expect(narrowed.rows.map((row) => `${row.mode}:${row.threadId}`)).toEqual(["code:code-1"]);
    const everything = await readMobileHostInbox(transport, { threadList: true });
    expect(everything.rows).toHaveLength(2);
  });

  it("gives a Chat and a Code row the position and run state its computer reports", async () => {
    const answers: Readonly<Record<string, unknown>> = {
      "/api/chat/bootstrap": { settings: folderlessSettings, threads: [folderlessThread] },
      "/api/chat/navigation": {
        threads: [
          {
            id: folderlessThread.id,
            title: folderlessThread.title,
            providerInstanceId: folderlessThread.providerInstanceId,
            updatedAt: folderlessThread.updatedAt,
            lastSequence: 31,
            followUpOpen: false,
            executing: true,
          },
        ],
      },
      "/api/work/threads/bootstrap": { threads: [] },
      "/api/code/navigation": {
        threads: [checkoutThread],
        activity: [{ threadId: checkoutThread.id, lastSequence: 44 }],
        runtime: [],
      },
      "/api/code/board": codeBoard,
    };
    const rows = await listMobileInbox({
      hostId,
      authenticatedFetch: async ({ path }) => Response.json(answers[path]),
    });
    expect(rows.find((row) => row.mode === "chat")).toMatchObject({
      lastSequence: 31,
      live: "working",
    });
    expect(rows.find((row) => row.mode === "code")?.lastSequence).toBe(44);
  });

  it("gives a Work row the position its computer reports, and none from a computer that reports none", async () => {
    const answers = (work: unknown): Readonly<Record<string, unknown>> => ({
      "/api/chat/bootstrap": { settings: folderlessSettings, threads: [] },
      "/api/work/threads/bootstrap": work,
      "/api/code/bootstrap": {
        settings: checkoutSettings,
        threads: [],
        checkouts: [],
        activity: [],
      },
      "/api/code/board": codeBoard,
    });
    const listWith = (work: unknown) =>
      listMobileInbox({
        hostId,
        authenticatedFetch: async ({ path }) => Response.json(answers(work)[path]),
      });
    const reported = await listWith({
      threads: [folderThread],
      activity: [{ threadId: folderThread.id, lastSequence: 57 }],
    });
    expect(reported.find((row) => row.mode === "work")?.lastSequence).toBe(57);
    const older = await listWith({ threads: [folderThread] });
    expect(older.find((row) => row.mode === "work")?.lastSequence).toBeUndefined();
  });

  it("surfaces an unavailable authoritative Code Board instead of discarding it", async () => {
    const fetch = vi.fn(async ({ path }: { path: string }) => {
      if (path === "/api/chat/bootstrap") {
        return Response.json(
          decodeFolderlessThreadBootstrap({ settings: folderlessSettings, threads: [] }),
        );
      }
      if (path === "/api/work/threads/bootstrap") {
        return Response.json(decodeFolderThreadBootstrap({ threads: [] }));
      }
      if (path === "/api/code/bootstrap") {
        return Response.json(
          decodeCheckoutThreadBootstrap({
            settings: checkoutSettings,
            threads: [checkoutThread],
            checkouts: [codeCheckout],
            activity: [],
          }),
        );
      }
      if (path === "/api/code/board") return new Response("board unavailable", { status: 503 });
      return new Response("missing", { status: 404 });
    });

    await expect(
      listMobileInbox({
        hostId,
        authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
      }),
    ).rejects.toMatchObject({
      category: "unavailable",
      message: "Could not load the Board from the host.",
    });
  });

  it("says when the host refused because remote access is paused", async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        { status: "rejected", category: "unavailable", reasonCode: "remote-access-paused" },
        { status: 403 },
      ),
    );

    await expect(
      listMobileInbox({
        hostId,
        authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
      }),
    ).rejects.toMatchObject({
      category: "rejected",
      message: expect.stringMatching(/Remote access is paused on this computer/),
    });
  });

  it("loads a text thread view and sends a follow-up", async () => {
    const view = decodeFolderlessThreadView({
      thread: folderlessThread,
      turns: [],
      lastSequence: 0,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 1,
      followUpVersion: 1,
    });
    const fetch = vi.fn(async ({ method, path }: { method: string; path: string }) => {
      if (method === "GET" && path.includes("/api/chat/threads/")) {
        return Response.json(view);
      }
      if (method === "POST" && path === "/api/chat/commands") {
        return Response.json({ kind: "turn-created", turn: { id: "x" } });
      }
      return new Response("missing", { status: 404 });
    });
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    await expect(loadMobileFolderlessThread(transport, folderlessThread.id)).resolves.toMatchObject(
      {
        thread: { id: folderlessThread.id },
      },
    );
    await sendMobileFolderlessTurn({
      transport,
      threadId: folderlessThread.id,
      expectedVersion: folderlessThread.version,
      prompt: "Ship the mobile inbox",
    });
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        path: "/api/chat/commands",
        body: expect.stringContaining(WIRE_THREAD_COMMAND.text.sendTurn),
        // The phone reads the reply from the thread, so it does not wait for it here.
        headers: { prefer: "respond-async" },
      }),
    );
  });

  describe("opening a text thread on its newest window", () => {
    const emptyView = () =>
      decodeFolderlessThreadView({
        thread: folderlessThread,
        turns: [],
        lastSequence: 7,
        contents: [],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 1,
        followUpVersion: 1,
      });

    function transportAnswering(answer: (path: string, query: string | undefined) => Response): {
      readonly transport: MobileRemoteTransport;
      readonly paths: string[];
    } {
      const paths: string[] = [];
      const fetch = vi.fn(async (request: { path: string; query?: string }) => {
        paths.push(`${request.path}${request.query ?? ""}`);
        return answer(request.path, request.query);
      });
      return {
        paths,
        transport: {
          hostId,
          authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
        },
      };
    }

    it("reads the newest window and never the whole thread", async () => {
      const { transport, paths } = transportAnswering(() =>
        Response.json({
          version: 1,
          view: emptyView(),
          hasEarlier: true,
          hasLater: false,
          supersededTurnCount: 0,
        }),
      );

      const tail = await loadMobileFolderlessTail(transport, folderlessThread.id);

      expect(tail).toMatchObject({ hasEarlier: true, windowed: true });
      expect(paths).toEqual([`/api/chat/threads/${folderlessThread.id}/window?limit=30`]);
    });

    it("falls back to the whole thread on a host without the window read", async () => {
      const { transport, paths } = transportAnswering((path) =>
        path.endsWith("/window")
          ? new Response("missing", { status: 404 })
          : Response.json(emptyView()),
      );

      const tail = await loadMobileFolderlessTail(transport, folderlessThread.id);

      expect(tail).toMatchObject({ hasEarlier: false, windowed: false });
      expect(paths.at(-1)).toBe(`/api/chat/threads/${folderlessThread.id}`);
    });

    it("loads the turns before the oldest one it holds", async () => {
      const { transport, paths } = transportAnswering(() =>
        Response.json({
          version: 1,
          view: emptyView(),
          hasEarlier: false,
          hasLater: true,
          supersededTurnCount: 0,
        }),
      );

      const page = await loadMobileEarlierFolderlessTurns(
        transport,
        folderlessThread.id,
        "22222222-2222-4222-8222-222222222222",
      );

      expect(page.hasEarlier).toBe(false);
      expect(paths).toEqual([
        `/api/chat/threads/${folderlessThread.id}/window?limit=30&before=22222222-2222-4222-8222-222222222222`,
      ]);
    });
  });

  function folderlessViewAnswer(attemptExtras: Record<string, unknown>, viewExtras = {}) {
    const turnId = "22222222-2222-4222-8222-222222222222";
    return {
      thread: folderlessThread,
      turns: [
        {
          id: turnId,
          threadId: folderlessThread.id,
          sequence: 1,
          userMessageRef: {
            contentId: "44444444-4444-4444-8444-444444444444",
            digest: "a".repeat(64),
            byteLength: 4,
          },
          attachmentIds: [],
          attempts: [
            {
              id: "33333333-3333-4333-8333-333333333333",
              turnId,
              threadId: folderlessThread.id,
              providerInstanceId: folderlessThread.providerInstanceId,
              providerSessionId: "66666666-6666-4666-8666-666666666666",
              modelId: folderlessThread.modelId,
              contextManifestId: "77777777-7777-4777-8777-777777777777",
              outcome: "completed",
              responseRefs: [],
              citationIds: [],
              createdAt: now,
              updatedAt: now,
              ...attemptExtras,
            },
          ],
          createdAt: now,
        },
      ],
      lastSequence: 1,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 1,
      followUpVersion: 1,
      ...viewExtras,
    };
  }

  function transportAnswering(answer: unknown): MobileRemoteTransport {
    const fetch = vi.fn(async () => Response.json(answer));
    return { hostId, authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"] };
  }

  it("shows a text thread whose answer carries fields this build does not know", async () => {
    const answer = folderlessViewAnswer(
      { futureActivity: [{ id: "step-1", name: "search", state: "succeeded" }] },
      { pagination: { before: null } },
    );
    const view = await loadMobileFolderlessThread(transportAnswering(answer), folderlessThread.id);
    expect(view.thread.id).toBe(folderlessThread.id);
    expect(view.turns[0]?.attempts[0]?.outcome).toBe("completed");
    expect(view.turns[0]?.attempts[0]).not.toHaveProperty("futureActivity");
    expect(view).not.toHaveProperty("pagination");
  });

  it("still refuses a text thread whose known field has the wrong type", async () => {
    const answer = folderlessViewAnswer({ outcome: 7 });
    await expect(
      loadMobileFolderlessThread(transportAnswering(answer), folderlessThread.id),
    ).rejects.toMatchObject({ category: "incompatible" });
  });

  it("interrupts and retries chat turns through host commands", async () => {
    const fetch = vi.fn(async ({ method, path }: { method: string; path: string }) => {
      if (method === "POST" && path === "/api/chat/commands") {
        return Response.json({ kind: "attempt-updated", attempt: { id: "x" } });
      }
      return new Response("missing", { status: 404 });
    });
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    const turnId = "00000000-0000-4000-8000-000000000011";
    const attemptId = "00000000-0000-4000-8000-000000000012";
    await interruptMobileFolderlessTurn({
      transport,
      threadId: folderlessThread.id,
      expectedVersion: folderlessThread.version,
      turnId,
      attemptId,
    });
    await retryMobileFolderlessTurn({
      transport,
      threadId: folderlessThread.id,
      expectedVersion: folderlessThread.version,
      turnId,
      attemptId,
    });
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        body: expect.stringContaining(WIRE_THREAD_COMMAND.text.interruptTurn),
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        body: expect.stringContaining(WIRE_THREAD_COMMAND.text.retryTurn),
        headers: { prefer: "respond-async" },
      }),
    );
  });

  it("uploads chat attachments with binary contentType", async () => {
    const attachment = {
      id: "00000000-0000-4000-8000-000000000021",
      threadId: folderlessThread.id,
      displayName: "shot.png",
      mediaType: "image/png",
      byteLength: 4,
      digest: "a".repeat(64),
      status: "finalized",
      createdAt: now,
    };
    const fetch = vi.fn(async () => Response.json(attachment));
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await expect(
      uploadMobileFolderlessAttachment({
        transport,
        threadId: folderlessThread.id,
        attachmentId: attachment.id,
        displayName: "shot.png",
        mediaType: "image/png",
        bytes,
      }),
    ).resolves.toMatchObject({ displayName: "shot.png" });
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        path: "/api/chat/attachments",
        body: bytes,
        contentType: "image/png",
      }),
    );
  });

  it("subscribes to chat NDJSON events through authenticated transport", async () => {
    const threadId = folderlessThread.id;
    const frame = {
      threadId,
      sequence: 1,
      event: {
        kind: "attempt-updated",
        attempt: {
          id: "00000000-0000-4000-8000-000000000031",
          turnId: "00000000-0000-4000-8000-000000000032",
          threadId,
          providerInstanceId: folderlessThread.providerInstanceId,
          providerSessionId: "00000000-0000-4000-8000-000000000033",
          modelId: "model-a",
          contextManifestId: "00000000-0000-4000-8000-000000000034",
          outcome: "streaming",
          responseRefs: [],
          citationIds: [],
          createdAt: now,
          updatedAt: now,
        },
      },
    };
    const encoder = new TextEncoder();
    const line = (sequence: number) => `${JSON.stringify({ ...frame, sequence })}\n`;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(line(1) + line(2) + line(5).slice(0, 40)));
        controller.enqueue(encoder.encode(line(5).slice(40)));
        controller.close();
      },
    });
    const fetch = vi.fn(async () => new Response(stream, { status: 200 }));
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    const controller = new AbortController();
    const arrived: Array<ReadonlyArray<number>> = [];
    for await (const frames of subscribeMobileFolderlessThreadEvents({
      transport,
      threadId,
      afterSequence: 0,
      signal: controller.signal,
    })) {
      arrived.push(frames.map((next) => next.sequence));
    }
    // What came in one chunk is handed over together, to be drawn once.
    expect(arrived).toEqual([[1, 2], [5]]);
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        path: `/api/chat/threads/${threadId}/events`,
        query: "?afterSequence=0&appended=1&contents=1&toolSteps=1",
        signal: controller.signal,
      }),
    );
  });

  it("completes and cancels chat work items on the host", async () => {
    const fetch = vi.fn(async () => Response.json({ kind: "work-updated", workItem: {} }));
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    await completeMobileThreadWorkItem({
      transport,
      threadId: folderlessThread.id,
      expectedVersion: 2,
      itemId: "00000000-0000-4000-8000-000000000041",
    });
    await cancelMobileThreadWorkItem({
      transport,
      threadId: folderlessThread.id,
      expectedVersion: 3,
      itemId: "00000000-0000-4000-8000-000000000041",
    });
    await completeMobileFolderlessFollowUp({
      transport,
      threadId: folderlessThread.id,
      expectedVersion: 1,
      acknowledgedThroughSequence: 4,
    });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        body: expect.stringContaining(WIRE_THREAD_COMMAND.text.completeWorkItem),
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        body: expect.stringContaining(WIRE_THREAD_COMMAND.text.cancelWorkItem),
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        body: expect.stringContaining(WIRE_THREAD_COMMAND.text.completeFollowUp),
      }),
    );
  });

  it("rejects empty chat follow-ups before transport", async () => {
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(),
    };
    await expect(
      sendMobileFolderlessTurn({
        transport,
        threadId: folderlessThread.id,
        expectedVersion: 1,
        prompt: "   ",
      }),
    ).rejects.toMatchObject({ category: "unavailable" });
    expect(transport.authenticatedFetch).not.toHaveBeenCalled();
  });

  it("changes a text thread's option values before the follow-up when the person chose them", async () => {
    const bodies: Array<{ kind?: string; modelOptionValues?: Record<string, string> }> = [];
    const fetch = vi.fn(async ({ body }: { body?: string }) => {
      const payload = JSON.parse(body ?? "{}") as { kind?: string };
      bodies.push(payload);
      if (payload.kind === WIRE_THREAD_COMMAND.text.changeProvider) {
        return Response.json({
          kind: "thread-updated",
          thread: { ...folderlessThread, version: 2 },
        });
      }
      return new Response(null, { status: 200 });
    });
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    await sendMobileFolderlessTurn({
      transport,
      threadId: folderlessThread.id,
      expectedVersion: 1,
      prompt: "Go on",
      providerInstanceId: folderlessThread.providerInstanceId,
      modelId: folderlessThread.modelId,
      modelOptionValues: { effort: "high" },
    });
    expect(bodies.map((body) => body.kind)).toEqual([
      WIRE_THREAD_COMMAND.text.changeProvider,
      WIRE_THREAD_COMMAND.text.sendTurn,
    ]);
    expect(bodies[0]?.modelOptionValues).toEqual({ effort: "high" });
  });

  it("creates a host text thread and starts the first turn", async () => {
    const created = {
      kind: "thread-created",
      thread: { ...folderlessThread, title: "Ship mobile create", version: 1 },
    };
    const view = decodeFolderlessThreadView({
      thread: { ...folderlessThread, title: "Ship mobile create", version: 2 },
      turns: [],
      lastSequence: 1,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 1,
      followUpVersion: 1,
    });
    const fetch = vi.fn(
      async ({ method, path, body }: { method: string; path: string; body?: string }) => {
        if (method === "POST" && path === "/api/chat/commands") {
          const payload = JSON.parse(body ?? "{}") as { kind?: string };
          if (payload.kind === WIRE_THREAD_COMMAND.text.create) return Response.json(created);
          if (payload.kind === WIRE_THREAD_COMMAND.text.sendTurn) {
            return new Response(null, { status: 200 });
          }
        }
        if (method === "GET" && path.includes("/api/chat/threads/")) {
          return Response.json(view);
        }
        return new Response("missing", { status: 404 });
      },
    );
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    const row = await createMobileTextThreadWithFirstTurn({
      transport,
      prompt: "Ship mobile create",
    });
    expect(row).toMatchObject({
      hostId,
      mode: "chat",
      title: "Ship mobile create",
      threadId: folderlessThread.id,
    });
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining(WIRE_THREAD_COMMAND.text.create),
      }),
    );
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining(WIRE_THREAD_COMMAND.text.sendTurn),
      }),
    );

    await expect(createMobileFolderlessThread({ transport, title: "   " })).rejects.toMatchObject({
      category: "unavailable",
    });
  });

  it("sends a first turn with files against the version the thread has after they went up", async () => {
    const thread = { ...folderlessThread, title: "Read this error", version: 1 };
    const view = (version: number) =>
      decodeFolderlessThreadView({
        thread: { ...thread, version },
        turns: [],
        lastSequence: version,
        contents: [],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 1,
        followUpVersion: 1,
      });
    // The host counts each upload as an event on the thread.
    let version = 1;
    const sent: Array<{ kind?: string }> = [];
    const fetch = vi.fn(
      async ({ method, path, body }: { method: string; path: string; body?: string }) => {
        if (method === "POST" && path === "/api/chat/commands") {
          const payload = JSON.parse(body ?? "{}") as { kind?: string };
          if (payload.kind === WIRE_THREAD_COMMAND.text.create)
            return Response.json({ kind: "thread-created", thread });
          if (payload.kind === WIRE_THREAD_COMMAND.text.sendTurn) {
            sent.push(payload);
            return new Response(null, { status: 200 });
          }
        }
        if (method === "GET" && path.includes("/api/chat/threads/"))
          return Response.json(view(version));
        return new Response("missing", { status: 404 });
      },
    );
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    await createMobileTextThreadWithFirstTurn({
      transport,
      prompt: "Read this error",
      attach: async () => {
        version = 3;
        return ["attachment-1", "attachment-2"];
      },
    });
    expect(sent).toEqual([
      expect.objectContaining({
        expectedVersion: 3,
        attachmentIds: ["attachment-1", "attachment-2"],
      }),
    ]);
  });

  it("applies change-chat-provider before the first turn when a model is selected", async () => {
    const created = {
      kind: "thread-created",
      thread: { ...folderlessThread, title: "Model pick", version: 1, modelId: "model-a" },
    };
    const updated = {
      kind: "thread-updated",
      thread: {
        ...folderlessThread,
        title: "Model pick",
        version: 2,
        modelId: "model-b",
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
      },
    };
    const view = decodeFolderlessThreadView({
      thread: updated.thread,
      turns: [],
      lastSequence: 1,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 1,
      followUpVersion: 1,
    });
    const kinds: string[] = [];
    const fetch = vi.fn(
      async ({ method, path, body }: { method: string; path: string; body?: string }) => {
        if (method === "POST" && path === "/api/chat/commands") {
          const payload = JSON.parse(body ?? "{}") as {
            kind?: string;
            modelId?: string;
            expectedVersion?: number;
            modelOptionValues?: Record<string, string>;
          };
          kinds.push(payload.kind ?? "");
          if (payload.kind === WIRE_THREAD_COMMAND.text.create) return Response.json(created);
          if (payload.kind === WIRE_THREAD_COMMAND.text.changeProvider) {
            expect(payload.modelId).toBe("model-b");
            expect(payload.modelOptionValues).toEqual({ effort: "high" });
            expect(payload.expectedVersion).toBe(1);
            return Response.json(updated);
          }
          if (payload.kind === WIRE_THREAD_COMMAND.text.sendTurn) {
            expect(payload.expectedVersion).toBe(2);
            return new Response(null, { status: 200 });
          }
        }
        if (method === "GET" && path.includes("/api/chat/threads/")) {
          return Response.json(view);
        }
        return new Response("missing", { status: 404 });
      },
    );
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    await createMobileTextThreadWithFirstTurn({
      transport,
      prompt: "Model pick",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-b",
      modelOptionValues: { effort: "high" },
    });
    expect(kinds).toEqual([
      WIRE_THREAD_COMMAND.text.create,
      WIRE_THREAD_COMMAND.text.changeProvider,
      WIRE_THREAD_COMMAND.text.sendTurn,
    ]);

    const changed = await changeMobileFolderlessProvider({
      transport,
      threadId: folderlessThread.id,
      expectedVersion: 1,
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-b",
      modelOptionValues: { effort: "high" },
    });
    expect(changed.modelId).toBe("model-b");
  });

  it("keeps what a Settle recorded for its Undo on a listed row, and leaves it off a row without one", () => {
    const settledAt = "2026-12-21T10:00:00.000Z";
    const settledFrom = { at: settledAt, activityAt: "2026-12-18T09:00:00.000Z" };
    const listed = (threadId: string, extra: object) => ({
      mode: "work",
      threadId,
      title: threadId,
      lifecycle: "active",
      updatedAt: settledAt,
      version: 2,
      completedAt: settledAt,
      ...extra,
    });
    const rows = mobileRowsFromThreadList(
      "11111111-1111-4111-8111-111111111111",
      decodeThreadListPage({
        version: 1,
        shelf: "settled",
        rows: [listed("recorded", { settledFrom }), listed("settled-on-an-older-host", {})],
      }),
    );
    expect(rows.find((row) => row.threadId === "recorded")?.settledFrom).toEqual(settledFrom);
    expect(rows.find((row) => row.threadId === "settled-on-an-older-host")).not.toHaveProperty(
      "settledFrom",
    );
  });

  it("keeps who directs a thread on its row, from a list and from the threads themselves", () => {
    const lead = "00000000-0000-4000-8000-000000000050";
    const listed = mobileRowsFromThreadList(
      hostId,
      decodeThreadListPage({
        version: 1,
        shelf: "current",
        rows: [
          {
            mode: "code",
            threadId: "directed",
            title: "Login",
            lifecycle: "active",
            updatedAt: now,
            version: 2,
            directorThreadId: lead,
          },
        ],
      }),
    );
    expect(listed[0]).toMatchObject({ directorThreadId: lead });
    expect(listed[0]).not.toHaveProperty("coordinatorThreadId");
    const [own] = normalizeMobileInbox({
      hostId,
      threads: [
        decodeThreadWithCheckout({
          ...checkoutThread,
          coordinatorDirection: {
            directionId: "90000000-0000-4000-8000-000000000001",
            coordinatorThreadId: lead,
            since: now,
          },
        }),
      ],
    });
    expect(own).toMatchObject({ directorThreadId: lead });
  });

  it("preserves coordinator and worker metadata on Code and Work inbox rows", () => {
    const workCoord = decodeThreadWithFolderGrant({
      id: "00000000-0000-4000-8000-000000000050",
      projectId: "20000000-0000-4000-8000-000000000001",
      title: "Work coordinator",
      lifecycle: "active",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      version: 1,
      createdAt: now,
      updatedAt: later,
    });
    const workWorker = decodeThreadWithFolderGrant({
      id: "00000000-0000-4000-8000-000000000051",
      projectId: "20000000-0000-4000-8000-000000000001",
      title: "Work worker",
      lifecycle: "active",
      coordinatorThreadId: "00000000-0000-4000-8000-000000000050",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      version: 1,
      createdAt: now,
      updatedAt: mid,
    });
    const rows = normalizeMobileInbox({
      hostId,
      threads: [workCoord, workWorker],
      byRoute: {
        [THREAD_ROUTE.folder]: {
          coordinatorThreadIds: new Set(["00000000-0000-4000-8000-000000000050"]),
          runtime: [
            {
              threadId: String(workCoord.id),
              executing: false,
              routineBackgroundOnly: true,
              notableLastSequence: 5,
            },
          ],
          activity: new Map([[String(workCoord.id), 6]]),
        },
      },
    });
    expect(rows.find((row) => row.threadId === String(workCoord.id))).toMatchObject({
      coordinator: true,
      lastSequence: 6,
      routineBackgroundOnly: true,
      notableLastSequence: 5,
    });
    expect(rows.find((row) => row.threadId === String(workWorker.id))?.coordinatorThreadId).toBe(
      String(workCoord.id),
    );
  });

  it("preserves all individual pending requests per thread in waitingAsks and classifies secret questions from typed host facts", async () => {
    const workerId = "00000000-0000-4000-8000-000000000060";
    const checkoutId = "00000000-0000-4000-8000-000000000061";
    const projectId = "20000000-0000-4000-8000-000000000001";
    const q1Id = "00000000-0000-4000-8000-000000000071";
    const q2Id = "00000000-0000-4000-8000-000000000072";
    const a1Id = "00000000-0000-4000-8000-000000000073";
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(async (input) => {
        if (input.path.startsWith("/api/pending-requests")) {
          return new Response(
            JSON.stringify({
              requests: [
                {
                  mode: "code",
                  kind: "question",
                  projectId,
                  threadId: workerId,
                  threadTitle: "Release worker",
                  requestedAt: "2026-06-01T10:00:01.000Z",
                  text: "Enter production signing secret top-secret-42",
                  options: [],
                  secret: true,
                  answer: { threadId: workerId, checkoutId, requestId: q1Id },
                },
                {
                  mode: "code",
                  kind: "question",
                  projectId,
                  threadId: workerId,
                  threadTitle: "Release worker",
                  requestedAt: "2026-06-01T10:00:02.000Z",
                  text: "Publish notes?",
                  options: [{ label: "Yes" }],
                  answer: { threadId: workerId, checkoutId, requestId: q2Id },
                },
                {
                  mode: "code",
                  kind: "approval",
                  projectId,
                  threadId: workerId,
                  threadTitle: "Release worker",
                  requestedAt: "2026-06-01T10:00:03.000Z",
                  text: "Run deploy script",
                  answer: { threadId: workerId, checkoutId, approvalId: a1Id },
                },
              ],
              truncated: false,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      }),
    };

    const result = await readMobileHostInbox(transport, { threadList: false });
    const row = result.rows.find((entry) => entry.threadId === workerId);
    expect(row?.waitingAsks).toHaveLength(3);
    expect(row?.waitingAsks?.[0]).toMatchObject({
      requestId: q1Id,
      askKind: "question",
      label: "Question",
      secret: true,
      protectedKind: "secret",
      requiresHostHandOff: true,
    });
    // Secret question preview text is suppressed from both ask.text and mobileWaitingAskLine.
    expect(row?.waitingAsks?.[0]?.text).toBeUndefined();
    expect(mobileWaitingAskLine(row!.waitingAsks![0]!)).toBe("Question");
    expect(row?.waitingAsks?.[1]).toMatchObject({
      requestId: q2Id,
      askKind: "question",
      text: "Publish notes?",
    });
    expect(row?.waitingAsks?.[2]).toMatchObject({
      requestId: a1Id,
      askKind: "approval",
      text: "Run deploy script",
    });
  });

  it("rejects malformed or truncated /api/pending-requests responses in readMobilePendingAsks", async () => {
    const transportFor = (body: unknown): MobileRemoteTransport => ({
      hostId,
      authenticatedFetch: vi.fn(
        async () =>
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    });

    await expect(readMobilePendingAsks(transportFor({}))).rejects.toThrow(
      "Could not read a complete list of pending requests.",
    );
    await expect(
      readMobilePendingAsks(transportFor({ requests: [], truncated: true })),
    ).rejects.toThrow("Could not read a complete list of pending requests.");
    await expect(
      readMobilePendingAsks(transportFor({ requests: [], asks: "bad", truncated: false })),
    ).rejects.toThrow("Could not read a complete list of pending requests.");
    await expect(
      readMobilePendingAsks(transportFor({ requests: [null], truncated: false })),
    ).rejects.toThrow("Could not read a complete list of pending requests.");
    await expect(
      readMobilePendingAsks(transportFor({ requests: [{}], truncated: false })),
    ).rejects.toThrow("Could not read a complete list of pending requests.");
    await expect(
      readMobilePendingAsks(transportFor({ requests: [], asks: [{}], truncated: false })),
    ).rejects.toThrow("Could not read a complete list of pending requests.");

    // Intentionally excluded workflow questions and supported unknown-ask fallbacks stay complete.
    const excludedOnly = await readMobilePendingAsks(
      transportFor({
        requests: [
          {
            kind: "workflow-question",
            requestId: "q-ship",
            runId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            attempt: 1,
            workflow: "ship-release",
            projectId: "20000000-0000-4000-8000-000000000001",
            mode: "code",
            step: "confirm",
            title: "Ship the release?",
            choices: [{ value: "ship" }, { value: "hold", requireReason: true }],
            requestedAt: "2026-10-06T08:00:00.000Z",
          },
        ],
        truncated: false,
      }),
    );
    expect(excludedOnly.size).toBe(0);

    const unknownFallback = await readMobilePendingAsks(
      transportFor({
        requests: [
          {
            mode: "code",
            kind: "future-host-ask",
            threadId: "00000000-0000-4000-8000-000000000099",
            threadTitle: "Future worker",
            requestedAt: "2026-06-01T10:00:00.000Z",
          },
        ],
        truncated: false,
      }),
    );
    expect(unknownFallback.get("code:00000000-0000-4000-8000-000000000099")).toEqual([
      expect.objectContaining({
        askKind: "unknown",
        protectedKind: "unsupported",
        requiresHostHandOff: true,
      }),
    ]);

    const empty = await readMobilePendingAsks(transportFor({ requests: [], truncated: false }));
    expect(empty.size).toBe(0);
  });
});
