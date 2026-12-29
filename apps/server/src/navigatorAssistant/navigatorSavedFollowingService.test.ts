import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOCAL_HOST_ID,
  CodeProviderRequestId,
  decodeAgentRunId,
  decodeAgentRunParentThreadId,
  decodeCodeCheckoutId,
  decodeHostId,
  decodeProjectId,
  decodeThreadId,
  decodeUtcTimestamp,
  decodeWindowId,
  type PendingRequestList,
  type ProjectId,
  type ThreadId,
  type WindowId,
} from "@octant/contracts";
import { Schema } from "effect";
import { groupNavigatorSavedEntries, navigatorSavedSelectionId } from "@octant/domain";
import { afterEach, describe, expect, it } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { NavigatorFollowedThreads } from "./navigatorFollowedThreads";
import {
  NavigatorSavedFollowingService,
  type NavigatorFollowingProjectFacts,
  type NavigatorFollowingRemoteHost,
  type NavigatorFollowingThreadFacts,
  type NavigatorSavedFollowingDataPort,
} from "./navigatorSavedFollowingService";
import { JournalNavigatorSavedFollowingStore } from "./navigatorSavedFollowingStore";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const WINDOW_A = decodeWindowId("11111111-1111-4111-8111-111111111111");
const WINDOW_B = decodeWindowId("22222222-2222-4222-8222-222222222222");
const REMOTE_HOST = decodeHostId("99999999-9999-4999-8999-999999999999");

const PROJECT_OCTANT = decodeProjectId("10000000-0000-4000-8000-000000000001");
const PROJECT_SITE = decodeProjectId("10000000-0000-4000-8000-000000000002");

const THREAD_RELEASE = decodeThreadId("20000000-0000-4000-8000-000000000001");
const THREAD_NOTES = decodeThreadId("20000000-0000-4000-8000-000000000002");
const THREAD_SEARCH = decodeThreadId("20000000-0000-4000-8000-000000000003");
const THREAD_SITE_CONV = decodeThreadId("20000000-0000-4000-8000-000000000004");
const THREAD_SAME_TITLE_A = decodeThreadId("20000000-0000-4000-8000-000000000005");
const THREAD_SAME_TITLE_B = decodeThreadId("20000000-0000-4000-8000-000000000006");
const CHECKOUT_ID = decodeCodeCheckoutId("30000000-0000-4000-8000-000000000001");
const decodeCodeProviderRequestId = Schema.decodeUnknownSync(CodeProviderRequestId);
const QUESTION_REQ_ID = decodeCodeProviderRequestId("beta-feature-question");
const SITE_QUESTION_REQ_ID = decodeCodeProviderRequestId("site-banner-question");

const T1 = decodeUtcTimestamp("2026-12-29T10:00:00.000Z");
const T2 = decodeUtcTimestamp("2026-12-29T10:05:00.000Z");
const T3 = decodeUtcTimestamp("2026-12-29T10:10:00.000Z");

function createJournalDb() {
  const directory = mkdtempSync(join(tmpdir(), "octant-nav-following-svc-"));
  directories.push(directory);
  const path = join(directory, "octant.sqlite");
  const open = () => {
    const connection = openSqlite(path);
    applyMigrations(connection, MIGRATIONS, () => T1);
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => T1,
    });
    return { connection, journal };
  };
  return { open };
}

interface MutableWorld {
  enabledModes?: ReadonlyArray<"chat" | "work" | "code">;
  projects: NavigatorFollowingProjectFacts[];
  codeThreads: NavigatorFollowingThreadFacts[];
  workThreads: NavigatorFollowingThreadFacts[];
  chatThreads: NavigatorFollowingThreadFacts[];
  projectConversations: Map<string, ThreadId>;
  pendingRequests: PendingRequestList;
  remoteHosts: NavigatorFollowingRemoteHost[];
  remoteEntryReader?: NavigatorSavedFollowingDataPort["readRemoteSavedEntry"];
  remoteCandidates?: NavigatorSavedFollowingDataPort["listRemoteCandidates"];
}

function makePort(world: MutableWorld): NavigatorSavedFollowingDataPort {
  return {
    localHostId: LOCAL_HOST_ID,
    localHostName: () => "This Mac",
    enabledModes: () => world.enabledModes ?? ["chat", "work", "code"],
    listProjects: () => world.projects,
    listCodeThreads: () => world.codeThreads,
    listWorkThreads: () => world.workThreads,
    listChatThreads: () => world.chatThreads,
    projectConversationThreadId: (mode, projectId: ProjectId) =>
      world.projectConversations.get(`${mode}:${String(projectId)}`),
    listActiveWork: () => [],
    listPendingRequests: () => world.pendingRequests,
    listRemoteHosts: () => world.remoteHosts,
    ...(world.remoteEntryReader === undefined
      ? {}
      : { readRemoteSavedEntry: world.remoteEntryReader }),
    ...(world.remoteCandidates === undefined
      ? {}
      : { listRemoteCandidates: world.remoteCandidates }),
  };
}

describe("NavigatorSavedFollowingService", () => {
  it("deduplicates a shared worker decision across coordinator and worker, links the original request, scrubs a revoked Project from open view and saved briefing immediately, and allows Unfollow without another report", async () => {
    const db = createJournalDb();
    const world: MutableWorld = {
      projects: [
        { id: PROJECT_OCTANT, name: "Octant", type: "code", lifecycle: "active", accessible: true },
        {
          id: PROJECT_SITE,
          name: "Octant Site",
          type: "code",
          lifecycle: "active",
          accessible: true,
        },
      ],
      codeThreads: [
        {
          threadId: THREAD_RELEASE,
          mode: "code",
          projectId: PROJECT_OCTANT,
          title: "Release 2.0",
          lifecycle: "active",
          coordinator: true,
          projectConversation: false,
          updatedAt: T2,
        },
        {
          threadId: THREAD_NOTES,
          mode: "code",
          projectId: PROJECT_OCTANT,
          title: "Draft release notes",
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
          coordinatorThreadId: THREAD_RELEASE,
          awaitingKind: "user-input",
          updatedAt: T2,
        },
        {
          threadId: THREAD_SEARCH,
          mode: "code",
          projectId: PROJECT_OCTANT,
          title: "Search redesign",
          lifecycle: "active",
          coordinator: true,
          projectConversation: false,
          executing: true,
          updatedAt: T1,
        },
        {
          threadId: THREAD_SITE_CONV,
          mode: "code",
          projectId: PROJECT_SITE,
          title: "Octant Site",
          lifecycle: "active",
          coordinator: true,
          projectConversation: true,
          awaitingKind: "user-input",
          updatedAt: T2,
        },
      ],
      workThreads: [],
      chatThreads: [],
      projectConversations: new Map([[`code:${String(PROJECT_SITE)}`, THREAD_SITE_CONV]]),
      pendingRequests: {
        requests: [
          {
            kind: "question",
            mode: "code",
            projectId: PROJECT_OCTANT,
            threadId: THREAD_NOTES,
            threadTitle: "Draft release notes",
            text: "Should the Octant release notes mention the beta feature?",
            options: [{ label: "Mention beta" }, { label: "Omit beta" }],
            requestedAt: T2,
            answer: {
              threadId: THREAD_NOTES,
              checkoutId: CHECKOUT_ID,
              requestId: QUESTION_REQ_ID,
            },
          },
          {
            kind: "question",
            mode: "code",
            projectId: PROJECT_SITE,
            threadId: THREAD_SITE_CONV,
            threadTitle: "Octant Site",
            text: "Publish the Octant Site banner?",
            options: [{ label: "Yes" }, { label: "No" }],
            requestedAt: T2,
            answer: {
              threadId: THREAD_SITE_CONV,
              checkoutId: CHECKOUT_ID,
              requestId: SITE_QUESTION_REQ_ID,
            },
          },
        ],
        truncated: false,
      },
      remoteHosts: [],
    };

    const host = db.open();
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: host.journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => makePort(world),
        clock: () => T3,
      });

      // Save Release 2.0, its Draft release notes worker, Search redesign, and Octant Site's permanent conversation.
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: THREAD_RELEASE,
      });
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: THREAD_NOTES,
      });
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: THREAD_SEARCH,
      });
      await service.save(WINDOW_A, {
        kind: "project-conversation",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_SITE,
      });

      // Opening/reading state alone NEVER generates a briefing automatically.
      const beforeReport = await service.readState(WINDOW_A);
      expect(beforeReport.entries).toHaveLength(4);
      expect(beforeReport.briefing).toBeNull();
      // Total unique decisions = 2 (1 shared Octant beta question + 1 Octant Site question), NOT 3!
      expect(beforeReport.uniqueDecisionCount).toBe(2);

      // Explicitly press Report back.
      const reported = await service.requestBriefing(WINDOW_A);
      expect(reported.briefing).not.toBeNull();
      const octantDecisions = reported.briefing!.decisions.filter(
        (d) => String(d.origin.projectId) === String(PROJECT_OCTANT),
      );
      expect(octantDecisions).toHaveLength(1);
      expect(octantDecisions[0]?.prompt).toBe(
        "Should the Octant release notes mention the beta feature?",
      );
      // Opens the original worker request, not just the coordinator.
      expect(octantDecisions[0]?.origin.threadId).toBe(THREAD_NOTES);
      expect(octantDecisions[0]?.ownerCoordinator).toEqual({
        threadId: THREAD_RELEASE,
        title: "Release 2.0",
      });
      expect(octantDecisions[0]?.sourceSelectionIds).toHaveLength(2);

      // Now revoke access to Octant Site while the briefing is displayed!
      world.projects = world.projects.map((project) =>
        String(project.id) === String(PROJECT_SITE) ? { ...project, accessible: false } : project,
      );

      // Read state (without requesting another report) -> Octant Site MUST be scrubbed IMMEDIATELY
      // from BOTH the open view AND the saved briefing!
      const afterRevoke = await service.readState(WINDOW_A);
      const serialized = JSON.stringify(afterRevoke);
      expect(serialized).not.toContain("Octant Site");
      expect(serialized).not.toContain("Publish the Octant Site banner?");
      expect(afterRevoke.uniqueDecisionCount).toBe(1);
      expect(afterRevoke.briefing).not.toBeNull();
      expect(afterRevoke.briefing?.scrubbedForAccessChange).toBe(true);
      expect(afterRevoke.briefing?.unavailableCount).toBe(1);
      expect(afterRevoke.briefing?.decisions).toHaveLength(1);
      expect(afterRevoke.briefing?.decisions[0]?.origin.threadId).toBe(THREAD_NOTES);

      const unavailableEntry = afterRevoke.entries.find((entry) => entry.access === "unavailable");
      expect(unavailableEntry).toBeDefined();
      expect(unavailableEntry?.state).toBe("unavailable");
      expect(unavailableEntry).not.toHaveProperty("title");
      expect(unavailableEntry).not.toHaveProperty("projectName");

      // Even if access were later restored WITHOUT calling Report back, the saved briefing
      // stays scrubbed (proving the saved briefing object itself was scrubbed in place!).
      world.projects = world.projects.map((project) =>
        String(project.id) === String(PROJECT_SITE) ? { ...project, accessible: true } : project,
      );
      const ifRestoredWithoutReport = await service.readState(WINDOW_A);
      expect(JSON.stringify(ifRestoredWithoutReport.briefing)).not.toContain("Octant Site");
      expect(JSON.stringify(ifRestoredWithoutReport.briefing)).not.toContain("banner");

      // Revoke again and unfollow the unavailable entry WITHOUT requesting another report!
      world.projects = world.projects.map((project) =>
        String(project.id) === String(PROJECT_SITE) ? { ...project, accessible: false } : project,
      );
      const afterUnfollow = await service.remove(WINDOW_A, unavailableEntry!.selectionId);
      expect(afterUnfollow.entries).toHaveLength(3);
      expect(afterUnfollow.entries.every((e) => e.access === "accessible")).toBe(true);
      expect(afterUnfollow.briefing?.unavailableCount).toBe(0);
      expect(afterUnfollow.briefing?.generatedAt).toBe(reported.briefing?.generatedAt);
    } finally {
      host.connection.close();
    }
  });

  it("keeps two Projects with identical thread titles distinct, supports untouched permanent Project conversations, survives restart, and is never evicted by >8 recent actions", async () => {
    const db = createJournalDb();
    const world: MutableWorld = {
      projects: [
        { id: PROJECT_OCTANT, name: "Octant", type: "code", lifecycle: "active", accessible: true },
        {
          id: PROJECT_SITE,
          name: "Octant Site",
          type: "code",
          lifecycle: "active",
          accessible: true,
        },
      ],
      codeThreads: [
        {
          threadId: THREAD_SAME_TITLE_A,
          mode: "code",
          projectId: PROJECT_OCTANT,
          title: "Release checklist",
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
          latestTurnFailed: true,
          updatedAt: T2,
        },
        {
          threadId: THREAD_SAME_TITLE_B,
          mode: "code",
          projectId: PROJECT_SITE,
          title: "Release checklist",
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
          lastTurnCompletedAt: T1,
          updatedAt: T1,
        },
      ],
      workThreads: [],
      chatThreads: [],
      // Untouched permanent Project conversation: no bound threadId yet!
      projectConversations: new Map(),
      pendingRequests: { requests: [], truncated: false },
      remoteHosts: [],
    };

    const firstHost = db.open();
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: firstHost.journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => makePort(world),
        clock: () => T2,
      });
      const recent = new NavigatorFollowedThreads({ now: () => Date.parse(T2) });

      // Candidates list includes untouched permanent Project conversations even before any message.
      const candidates = await service.listCandidates(WINDOW_A);
      const projectConvCandidates = candidates.candidates.filter(
        (c) => c.role === "project-conversation",
      );
      expect(projectConvCandidates).toHaveLength(2);
      expect(projectConvCandidates.every((c) => c.state === "idle")).toBe(true);

      // Save both identically titled threads AND the untouched permanent Project conversation.
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: THREAD_SAME_TITLE_A,
      });
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_SITE,
        threadId: THREAD_SAME_TITLE_B,
      });
      await service.save(WINDOW_A, {
        kind: "project-conversation",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_SITE,
      });

      // Perform 12 recent confirmed actions (>8) on Window A — must NEVER evict Saved selections,
      // and must keep Window B's Recent private!
      for (let i = 1; i <= 12; i += 1) {
        recent.follow(WINDOW_A, {
          mode: "code",
          threadId: `dd000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`,
          title: `Recent action ${String(i)}`,
          act: "started",
        });
      }
      expect(recent.list(WINDOW_A)).toHaveLength(8);
      expect(recent.list(WINDOW_B)).toHaveLength(0);

      // Clearing Recent must leave Saved completely untouched.
      recent.clear(WINDOW_A);
      expect(recent.list(WINDOW_A)).toHaveLength(0);

      const state = await service.readState(WINDOW_A);
      expect(state.entries).toHaveLength(3);
      const grouped = groupNavigatorSavedEntries(state.entries);
      // Octant has a failed thread, so Octant orders before Octant Site.
      expect(grouped.groups.map((g) => g.projectName)).toEqual(["Octant", "Octant Site"]);
      expect(grouped.groups[0]?.entries[0]?.title).toBe("Release checklist");
      expect(grouped.groups[0]?.entries[0]?.state).toBe("failed");
      expect(grouped.groups[1]?.entries.map((e) => `${e.role}:${e.title}:${e.state}`)).toEqual([
        "thread:Release checklist:finished",
        "project-conversation:Project conversation:idle",
      ]);
    } finally {
      firstHost.connection.close();
    }

    // Full host restart: reopen journal from disk and verify Window B restores the same Saved selections!
    const restartedHost = db.open();
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: restartedHost.journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => makePort(world),
        clock: () => T3,
      });

      const restored = await service.readState(WINDOW_B);
      expect(restored.entries).toHaveLength(3);
      expect(restored.briefing).toBeNull();

      // Unfollowing removes only the selection, leaving underlying threads and Projects intact.
      const siteConvId = navigatorSavedSelectionId({
        kind: "project-conversation",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_SITE,
      });
      const afterRemove = await service.remove(WINDOW_B, siteConvId);
      expect(afterRemove.entries).toHaveLength(2);
      expect(world.projects).toHaveLength(2);
      expect(world.codeThreads).toHaveLength(2);

      // Clear saved leaves an explicit clean empty state.
      const cleared = await service.clear(WINDOW_B);
      expect(cleared.entries).toEqual([]);
      expect(cleared.briefing).toBeNull();
    } finally {
      restartedHost.connection.close();
    }
  });

  it("canonicalizes saving a bound permanent Project conversation thread and reports unreachable remote hosts as stale rather than finished", async () => {
    const db = createJournalDb();
    const world: MutableWorld = {
      projects: [
        {
          id: PROJECT_SITE,
          name: "Octant Site",
          type: "code",
          lifecycle: "active",
          accessible: true,
        },
      ],
      codeThreads: [
        {
          threadId: THREAD_SITE_CONV,
          mode: "code",
          projectId: PROJECT_SITE,
          title: "Octant Site",
          lifecycle: "active",
          coordinator: true,
          projectConversation: true,
          updatedAt: T1,
        },
      ],
      workThreads: [],
      chatThreads: [],
      projectConversations: new Map([[`code:${String(PROJECT_SITE)}`, THREAD_SITE_CONV]]),
      pendingRequests: { requests: [], truncated: false },
      remoteHosts: [{ hostId: REMOTE_HOST, name: "Studio Mac", reach: "stale" }],
    };

    const host = db.open();
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: host.journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => makePort(world),
        clock: () => T2,
      });

      // Saving via the bound thread ID canonicalizes to `project-conversation`, avoiding duplicates.
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_SITE,
        threadId: THREAD_SITE_CONV,
      });
      await service.save(WINDOW_A, {
        kind: "project-conversation",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_SITE,
      });
      expect(store.list()).toHaveLength(1);
      expect(store.list()[0]?.target.kind).toBe("project-conversation");

      // Simulate a previously saved remote selection whose host went offline/stale.
      store.save({
        target: {
          kind: "thread",
          hostId: REMOTE_HOST,
          mode: "code",
          projectId: PROJECT_OCTANT,
          threadId: THREAD_RELEASE,
        },
        savedAt: T1,
      });

      const state = await service.readState(WINDOW_A);
      const remoteEntry = state.entries.find(
        (entry) => String(entry.target.hostId) === String(REMOTE_HOST),
      );
      expect(remoteEntry?.access).toBe("unavailable");
      expect(remoteEntry?.state).toBe("stale");
      expect(remoteEntry?.state).not.toBe("finished");

      const reported = await service.requestBriefing(WINDOW_A);
      expect(reported.briefing?.staleCount).toBe(1);
      expect(reported.briefing?.unavailableCount).toBe(0);
    } finally {
      host.connection.close();
    }
  });

  it("blocks all four cached-briefing leak scenarios: worker Project revoke, coordinator Project revoke, removed worker navigation, and cross-window briefing isolation", async () => {
    const db = createJournalDb();
    const THREAD_CROSS_WORKER = decodeThreadId("20000000-0000-4000-8000-000000000020");
    const THREAD_SAME_PROJ_WORKER = decodeThreadId("20000000-0000-4000-8000-000000000021");
    const CROSS_REQ = decodeCodeProviderRequestId("cross-worker-question");
    const SAME_PROJ_REQ = decodeCodeProviderRequestId("same-project-worker-question");

    const world: MutableWorld = {
      projects: [
        { id: PROJECT_OCTANT, name: "Octant", type: "code", lifecycle: "active", accessible: true },
        {
          id: PROJECT_SITE,
          name: "Octant Site",
          type: "code",
          lifecycle: "active",
          accessible: true,
        },
      ],
      codeThreads: [
        {
          threadId: THREAD_RELEASE,
          mode: "code",
          projectId: PROJECT_OCTANT,
          title: "Release 2.0 Coordinator",
          lifecycle: "active",
          coordinator: true,
          projectConversation: false,
          coordinatorProgress: {
            text: "Secret Site Worker is waiting for your answer",
            kind: "blocked",
            updatedAt: T2,
          },
          updatedAt: T2,
        },
        {
          threadId: THREAD_CROSS_WORKER,
          mode: "code",
          projectId: PROJECT_SITE,
          title: "Secret Site Worker",
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
          coordinatorThreadId: THREAD_RELEASE,
          awaitingKind: "user-input",
          updatedAt: T2,
        },
        {
          threadId: THREAD_SAME_PROJ_WORKER,
          mode: "code",
          projectId: PROJECT_OCTANT,
          title: "Ephemeral Octant Worker",
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
          coordinatorThreadId: THREAD_RELEASE,
          awaitingKind: "user-input",
          updatedAt: T2,
        },
      ],
      workThreads: [],
      chatThreads: [],
      projectConversations: new Map(),
      pendingRequests: {
        requests: [
          {
            kind: "question",
            mode: "code",
            projectId: PROJECT_SITE,
            threadId: THREAD_CROSS_WORKER,
            threadTitle: "Secret Site Worker",
            text: "Approve secret Octant Site banner?",
            options: [{ label: "Yes" }, { label: "No" }],
            requestedAt: T2,
            answer: {
              threadId: THREAD_CROSS_WORKER,
              checkoutId: CHECKOUT_ID,
              requestId: CROSS_REQ,
            },
          },
          {
            kind: "question",
            mode: "code",
            projectId: PROJECT_OCTANT,
            threadId: THREAD_SAME_PROJ_WORKER,
            threadTitle: "Ephemeral Octant Worker",
            text: "Keep ephemeral Octant worker task?",
            options: [{ label: "Yes" }, { label: "No" }],
            requestedAt: T2,
            answer: {
              threadId: THREAD_SAME_PROJ_WORKER,
              checkoutId: CHECKOUT_ID,
              requestId: SAME_PROJ_REQ,
            },
          },
        ],
        truncated: false,
      },
      remoteHosts: [],
    };

    // Window B has zero authorized pending requests while Window A sees all pending requests.
    const port: NavigatorSavedFollowingDataPort = {
      ...makePort(world),
      listPendingRequests: (windowId: WindowId) =>
        String(windowId) === String(WINDOW_B)
          ? { requests: [], truncated: false }
          : world.pendingRequests,
    };

    const host = db.open();
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: host.journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => port,
        clock: () => T3,
      });

      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: THREAD_RELEASE,
      });
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_SITE,
        threadId: THREAD_CROSS_WORKER,
      });

      const reportedA = await service.requestBriefing(WINDOW_A);
      expect(reportedA.briefing?.decisions).toHaveLength(2);

      // Leak #4: Window B (with zero authorized pending requests) MUST NOT receive Window A's cached briefing/questions.
      const stateB = await service.readState(WINDOW_B);
      expect(stateB.briefing).toBeNull();
      expect(stateB.uniqueDecisionCount).toBe(0);
      expect(JSON.stringify(stateB)).not.toContain("Approve secret Octant Site banner?");
      expect(JSON.stringify(stateB)).not.toContain("Keep ephemeral Octant worker task?");

      // Leak #1: Revoking worker's Project (Octant Site) must strip "Secret Site Worker" from the
      // accessible coordinator's live progress, briefing progress, blocker, whatChanged, and nextStepOwner!
      world.projects = world.projects.map((p) =>
        String(p.id) === String(PROJECT_SITE) ? { ...p, accessible: false } : p,
      );
      const afterWorkerProjectRevoke = await service.readState(WINDOW_A);
      const serializedAfterWorkerRevoke = JSON.stringify(afterWorkerProjectRevoke);
      expect(serializedAfterWorkerRevoke).not.toContain("Secret Site Worker");
      expect(serializedAfterWorkerRevoke).not.toContain("Octant Site");
      expect(serializedAfterWorkerRevoke).not.toContain("Approve secret Octant Site banner?");

      // Leak #3: Removing Ephemeral Octant Worker from navigation (even while coordinator stays
      // accessible in Project Octant) must immediately drop its cached question and title!
      world.codeThreads = world.codeThreads.filter(
        (t) => String(t.threadId) !== String(THREAD_SAME_PROJ_WORKER),
      );
      const afterWorkerRemoved = await service.readState(WINDOW_A);
      const serializedAfterWorkerRemoved = JSON.stringify(afterWorkerRemoved);
      expect(serializedAfterWorkerRemoved).not.toContain("Ephemeral Octant Worker");
      expect(serializedAfterWorkerRemoved).not.toContain("Keep ephemeral Octant worker task?");
      expect(afterWorkerRemoved.briefing?.decisions).toEqual([]);
      expect(afterWorkerRemoved.briefing?.blockers).toEqual([]);

      // Leak #2: Restore both Projects, request a fresh briefing, then revoke the COORDINATOR'S
      // Project (Octant) while Secret Site Worker (in Octant Site) stays accessible:
      // the coordinator's title MUST be stripped from the worker's cached decision!
      world.projects = world.projects.map((p) => ({ ...p, accessible: true }));
      const freshReport = await service.requestBriefing(WINDOW_A);
      expect(
        freshReport.briefing?.decisions.find(
          (d) => String(d.origin.threadId) === String(THREAD_CROSS_WORKER),
        )?.ownerCoordinator?.title,
      ).toBe("Release 2.0 Coordinator");

      world.projects = world.projects.map((p) =>
        String(p.id) === String(PROJECT_OCTANT) ? { ...p, accessible: false } : p,
      );
      const afterCoordinatorRevoke = await service.readState(WINDOW_A);
      expect(afterCoordinatorRevoke.briefing?.decisions).toHaveLength(1);
      expect(afterCoordinatorRevoke.briefing?.decisions[0]?.origin.threadId).toBe(
        THREAD_CROSS_WORKER,
      );
      expect(afterCoordinatorRevoke.briefing?.decisions[0]?.ownerCoordinator).toBeUndefined();
      expect(JSON.stringify(afterCoordinatorRevoke)).not.toContain("Release 2.0 Coordinator");
    } finally {
      host.connection.close();
    }
  });

  it("retains a cross-Project accessible worker decision across refreshes when only the coordinator is followed, and scrubs it immediately upon worker Project revocation", async () => {
    const db = createJournalDb();
    const THREAD_SITE_WORKER = decodeThreadId("20000000-0000-4000-8000-000000000030");
    const SITE_REQ = decodeCodeProviderRequestId("cross-project-decision");

    const world: MutableWorld = {
      projects: [
        { id: PROJECT_OCTANT, name: "Octant", type: "code", lifecycle: "active", accessible: true },
        {
          id: PROJECT_SITE,
          name: "Octant Site",
          type: "code",
          lifecycle: "active",
          accessible: true,
        },
      ],
      codeThreads: [
        {
          threadId: THREAD_RELEASE,
          mode: "code",
          projectId: PROJECT_OCTANT,
          title: "Release 2.0",
          lifecycle: "active",
          coordinator: true,
          projectConversation: false,
          updatedAt: T2,
        },
        {
          threadId: THREAD_SITE_WORKER,
          mode: "code",
          projectId: PROJECT_SITE,
          title: "Update Site Changelog",
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
          coordinatorThreadId: THREAD_RELEASE,
          awaitingKind: "user-input",
          updatedAt: T2,
        },
      ],
      workThreads: [],
      chatThreads: [],
      projectConversations: new Map(),
      pendingRequests: {
        requests: [
          {
            kind: "question",
            mode: "code",
            projectId: PROJECT_SITE,
            threadId: THREAD_SITE_WORKER,
            threadTitle: "Update Site Changelog",
            text: "Include 2.0 migration link?",
            options: [{ label: "Yes" }, { label: "No" }],
            requestedAt: T2,
            answer: {
              threadId: THREAD_SITE_WORKER,
              checkoutId: CHECKOUT_ID,
              requestId: SITE_REQ,
            },
          },
        ],
        truncated: false,
      },
      remoteHosts: [],
    };

    const host = db.open();
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: host.journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => makePort(world),
        clock: () => T3,
      });

      // Follow ONLY the coordinator (do NOT follow the worker or Octant Site directly).
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: THREAD_RELEASE,
      });

      const reported = await service.requestBriefing(WINDOW_A);
      expect(reported.briefing?.decisions).toHaveLength(1);
      expect(reported.briefing?.decisions[0]?.origin.threadId).toBe(THREAD_SITE_WORKER);
      expect(reported.briefing?.decisions[0]?.origin.projectId).toBe(PROJECT_SITE);

      // Refresh / read again -> cross-Project accessible worker decision MUST survive!
      const refreshed = await service.readState(WINDOW_A);
      expect(refreshed.briefing?.decisions).toHaveLength(1);
      expect(refreshed.briefing?.decisions[0]?.origin.threadId).toBe(THREAD_SITE_WORKER);
      expect(refreshed.briefing?.scrubbedForAccessChange).toBeUndefined();

      // Now revoke the worker's Project (Octant Site) -> decision AND worker title disappear immediately!
      world.projects = world.projects.map((p) =>
        String(p.id) === String(PROJECT_SITE) ? { ...p, accessible: false } : p,
      );
      const afterRevoke = await service.readState(WINDOW_A);
      expect(afterRevoke.briefing?.decisions).toEqual([]);
      expect(afterRevoke.briefing?.scrubbedForAccessChange).toBe(true);
      expect(JSON.stringify(afterRevoke)).not.toContain("Update Site Changelog");
      expect(JSON.stringify(afterRevoke)).not.toContain("Octant Site");
      expect(JSON.stringify(afterRevoke)).not.toContain("Include 2.0 migration link?");
    } finally {
      host.connection.close();
    }
  });

  it("preserves requestId and childRunId on briefing decisions and enforces live access recheck in resolveOpen", async () => {
    const db = createJournalDb();
    const CHILD_RUN_ID = decodeAgentRunId("50000000-0000-4000-8000-000000000077");
    const PARENT_THREAD = decodeAgentRunParentThreadId(String(THREAD_NOTES));

    const world: MutableWorld = {
      projects: [
        { id: PROJECT_OCTANT, name: "Octant", type: "code", lifecycle: "active", accessible: true },
      ],
      codeThreads: [
        {
          threadId: THREAD_NOTES,
          mode: "code",
          projectId: PROJECT_OCTANT,
          title: "Draft release notes",
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
          awaitingKind: "approval",
          updatedAt: T2,
        },
      ],
      workThreads: [],
      chatThreads: [],
      projectConversations: new Map(),
      pendingRequests: {
        requests: [
          {
            kind: "child-approval",
            mode: "code",
            projectId: PROJECT_OCTANT,
            threadId: PARENT_THREAD,
            threadTitle: "Draft release notes",
            text: "Approve subagent git diff write",
            requestedAt: T2,
            child: {
              runId: CHILD_RUN_ID,
              role: "implementation",
              task: "Write release notes draft",
            },
          },
        ],
        truncated: false,
      },
      remoteHosts: [],
    };

    const host = db.open();
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: host.journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => makePort(world),
        clock: () => T3,
      });

      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: THREAD_NOTES,
      });

      const reported = await service.requestBriefing(WINDOW_A);
      const decision = reported.briefing?.decisions[0];
      expect(decision).toBeDefined();
      expect(decision?.origin.childRunId).toBe(CHILD_RUN_ID);
      expect(decision?.origin.requestId).toBeDefined();

      // Live recheck succeeds and preserves both requestId and childRunId.
      const authorized = await service.resolveOpen(WINDOW_A, {
        target: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          threadId: THREAD_NOTES,
          projectId: PROJECT_OCTANT,
          ...(decision?.origin.requestId === undefined
            ? {}
            : { requestId: decision.origin.requestId }),
          ...(decision?.origin.childRunId === undefined
            ? {}
            : { childRunId: decision.origin.childRunId }),
        },
        decisionId: decision!.decisionId,
      });
      expect(authorized.kind).toBe("navigator-saved-open-authorized");
      if (authorized.kind === "navigator-saved-open-authorized") {
        expect(authorized.openTarget.kind).toBe("thread");
        if (authorized.openTarget.kind === "thread") {
          expect(authorized.openTarget.childRunId).toBe(CHILD_RUN_ID);
          expect(authorized.openTarget.requestId).toBe(decision?.origin.requestId);
        }
      }

      // Revoking Project access causes resolveOpen to refuse and return a scrubbed snapshot.
      world.projects = world.projects.map((p) => ({ ...p, accessible: false }));
      const blocked = await service.resolveOpen(WINDOW_A, {
        target: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          threadId: THREAD_NOTES,
          projectId: PROJECT_OCTANT,
          childRunId: CHILD_RUN_ID,
        },
        decisionId: decision!.decisionId,
      });
      expect(blocked.kind).toBe("navigator-saved-open-unavailable");
      if (blocked.kind === "navigator-saved-open-unavailable") {
        expect(blocked.state).toBe("unavailable");
        expect(JSON.stringify(blocked.stateSnapshot)).not.toContain("Draft release notes");
        expect(JSON.stringify(blocked.stateSnapshot)).not.toContain("Approve subagent git diff");
      }
    } finally {
      host.connection.close();
    }
  });

  it("enforces disabled Work and Code modes on linked-computer selections across save, Saved read, Browse, Report back, cached-briefing scrub, and resolveOpen", async () => {
    const db = createJournalDb();
    const REMOTE_WORK_THREAD = decodeThreadId("20000000-0000-4000-8000-000000000091");
    const REMOTE_CODE_THREAD = decodeThreadId("20000000-0000-4000-8000-000000000092");
    const REMOTE_WORK_PROJECT = decodeProjectId("10000000-0000-4000-8000-000000000091");
    const REMOTE_CODE_PROJECT = decodeProjectId("10000000-0000-4000-8000-000000000092");

    const world: MutableWorld = {
      enabledModes: ["chat", "work", "code"],
      projects: [],
      codeThreads: [],
      workThreads: [],
      chatThreads: [],
      projectConversations: new Map(),
      pendingRequests: { requests: [], truncated: false },
      remoteHosts: [{ hostId: REMOTE_HOST, name: "Studio Mac", reach: "ready" }],
      remoteEntryReader: async (_windowId, _hostId, target) => {
        if (target.kind === "thread" && String(target.threadId) === String(REMOTE_WORK_THREAD)) {
          return {
            access: "accessible",
            hostName: "Studio Mac",
            role: "thread",
            projectName: "Confidential Finance Folder",
            title: "Secret Remote Work Audit",
            state: "working",
            updatedAt: T2,
          };
        }
        if (target.kind === "thread" && String(target.threadId) === String(REMOTE_CODE_THREAD)) {
          return {
            access: "accessible",
            hostName: "Studio Mac",
            role: "coordinator",
            projectName: "Remote Infra Repo",
            title: "Secret Remote Code Release",
            state: "working",
            updatedAt: T2,
          };
        }
        return { access: "unavailable" };
      },
      remoteCandidates: async () => [
        {
          hostId: REMOTE_HOST,
          hostName: "Studio Mac",
          mode: "work",
          projectId: REMOTE_WORK_PROJECT,
          projectName: "Confidential Finance Folder",
          threadId: REMOTE_WORK_THREAD,
          role: "thread",
          title: "Secret Remote Work Audit",
          state: "working",
          updatedAt: T2,
        },
        {
          hostId: REMOTE_HOST,
          hostName: "Studio Mac",
          mode: "code",
          projectId: REMOTE_CODE_PROJECT,
          projectName: "Remote Infra Repo",
          threadId: REMOTE_CODE_THREAD,
          role: "coordinator",
          title: "Secret Remote Code Release",
          state: "working",
          updatedAt: T2,
        },
      ],
    };

    const host = db.open();
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: host.journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => makePort(world),
        clock: () => T3,
      });

      const remoteWorkTarget = {
        kind: "thread" as const,
        hostId: REMOTE_HOST,
        mode: "work" as const,
        projectId: REMOTE_WORK_PROJECT,
        threadId: REMOTE_WORK_THREAD,
      };
      const remoteCodeTarget = {
        kind: "thread" as const,
        hostId: REMOTE_HOST,
        mode: "code" as const,
        projectId: REMOTE_CODE_PROJECT,
        threadId: REMOTE_CODE_THREAD,
      };

      // Save both while Work and Code modes are enabled, and generate a briefing.
      await service.save(WINDOW_A, remoteWorkTarget);
      await service.save(WINDOW_A, remoteCodeTarget);
      const initialBriefing = await service.requestBriefing(WINDOW_A);
      expect(initialBriefing.entries.every((e) => e.access === "accessible")).toBe(true);
      expect(initialBriefing.briefing?.updates.map((u) => u.title)).toEqual([
        "Secret Remote Code Release",
        "Secret Remote Work Audit",
      ]);

      // Disable Work mode: remote Work thread must disappear from Saved, Browse, cached briefing,
      // fresh Report back, resolveOpen, and save — while remote Code stays accessible.
      world.enabledModes = ["chat", "code"];

      const savedAfterDisableWork = await service.readState(WINDOW_A);
      const workEntry = savedAfterDisableWork.entries.find(
        (e) =>
          e.target.kind === "thread" && String(e.target.threadId) === String(REMOTE_WORK_THREAD),
      );
      expect(workEntry?.access).toBe("unavailable");
      expect(workEntry?.state).toBe("unavailable");
      expect(JSON.stringify(savedAfterDisableWork)).not.toContain("Secret Remote Work Audit");
      expect(JSON.stringify(savedAfterDisableWork)).not.toContain("Confidential Finance Folder");
      expect(savedAfterDisableWork.briefing?.unavailableCount).toBe(1);
      expect(savedAfterDisableWork.briefing?.scrubbedForAccessChange).toBe(true);

      const candidatesAfterDisableWork = await service.listCandidates(WINDOW_A);
      expect(candidatesAfterDisableWork.candidates.map((c) => c.title)).toEqual([
        "Secret Remote Code Release",
      ]);

      const reportAfterDisableWork = await service.requestBriefing(WINDOW_A);
      expect(JSON.stringify(reportAfterDisableWork)).not.toContain("Secret Remote Work Audit");
      expect(JSON.stringify(reportAfterDisableWork)).not.toContain("Confidential Finance Folder");
      expect(reportAfterDisableWork.briefing?.unavailableCount).toBe(1);
      expect(reportAfterDisableWork.briefing?.updates.map((u) => u.title)).toEqual([
        "Secret Remote Code Release",
      ]);

      const openWork = await service.resolveOpen(WINDOW_A, { target: remoteWorkTarget });
      expect(openWork.kind).toBe("navigator-saved-open-unavailable");
      if (openWork.kind === "navigator-saved-open-unavailable") {
        expect(openWork.state).toBe("unavailable");
        expect(JSON.stringify(openWork.stateSnapshot)).not.toContain("Secret Remote Work Audit");
      }

      await expect(service.save(WINDOW_A, remoteWorkTarget)).rejects.toThrow(
        /mode is not enabled/i,
      );

      // Disable Code mode too: remote Code thread is also hidden and refused everywhere.
      world.enabledModes = ["chat"];
      const savedAfterDisableCode = await service.readState(WINDOW_A);
      expect(savedAfterDisableCode.entries.every((e) => e.access === "unavailable")).toBe(true);
      expect(JSON.stringify(savedAfterDisableCode)).not.toContain("Secret Remote Code Release");
      expect(JSON.stringify(savedAfterDisableCode)).not.toContain("Remote Infra Repo");

      const openCode = await service.resolveOpen(WINDOW_A, { target: remoteCodeTarget });
      expect(openCode.kind).toBe("navigator-saved-open-unavailable");
      await expect(service.save(WINDOW_A, remoteCodeTarget)).rejects.toThrow(
        /mode is not enabled/i,
      );
    } finally {
      host.connection.close();
    }
  });

  it("preserves exact distinct requestIds for two pending questions from the same childRunId", async () => {
    const db = createJournalDb();
    const CHILD_RUN_ID = decodeAgentRunId("50000000-0000-4000-8000-000000000088");
    const PARENT_THREAD = decodeAgentRunParentThreadId(String(THREAD_NOTES));

    const world: MutableWorld = {
      projects: [
        { id: PROJECT_OCTANT, name: "Octant", type: "code", lifecycle: "active", accessible: true },
      ],
      codeThreads: [
        {
          threadId: THREAD_NOTES,
          mode: "code",
          projectId: PROJECT_OCTANT,
          title: "Draft release notes",
          lifecycle: "active",
          coordinator: false,
          projectConversation: false,
          awaitingKind: "user-input",
          updatedAt: T2,
        },
      ],
      workThreads: [],
      chatThreads: [],
      projectConversations: new Map(),
      pendingRequests: {
        requests: [
          {
            kind: "child-question",
            mode: "code",
            projectId: PROJECT_OCTANT,
            threadId: PARENT_THREAD,
            threadTitle: "Draft release notes",
            requestId: "child-q-1",
            text: "Choose parser strictness",
            requestedAt: T2,
            child: {
              runId: CHILD_RUN_ID,
              role: "review",
              task: "Inspect parser",
            },
          },
          {
            kind: "child-question",
            mode: "code",
            projectId: PROJECT_OCTANT,
            threadId: PARENT_THREAD,
            threadTitle: "Draft release notes",
            requestId: "child-q-2",
            text: "Choose output format",
            requestedAt: T2,
            child: {
              runId: CHILD_RUN_ID,
              role: "review",
              task: "Inspect parser",
            },
          },
        ],
        truncated: false,
      },
      remoteHosts: [],
    };

    const host = db.open();
    try {
      const store = new JournalNavigatorSavedFollowingStore({ journal: host.journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => makePort(world),
        clock: () => T3,
      });

      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: THREAD_NOTES,
      });

      const reported = await service.requestBriefing(WINDOW_A);
      const decisions = reported.briefing?.decisions ?? [];
      expect(decisions).toHaveLength(2);
      expect(decisions.map((decision) => decision.origin.requestId)).toEqual([
        "child-q-1",
        "child-q-2",
      ]);
      expect(decisions.map((decision) => decision.origin.childRunId)).toEqual([
        CHILD_RUN_ID,
        CHILD_RUN_ID,
      ]);

      const second = decisions[1]!;
      const resolved = await service.resolveOpen(WINDOW_A, {
        target: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          threadId: THREAD_NOTES,
          projectId: PROJECT_OCTANT,
          requestId: second.origin.requestId,
          childRunId: second.origin.childRunId,
        },
        decisionId: second.decisionId,
      });
      expect(resolved).toMatchObject({
        kind: "navigator-saved-open-authorized",
        openTarget: {
          kind: "thread",
          threadId: THREAD_NOTES,
          requestId: "child-q-2",
          childRunId: CHILD_RUN_ID,
        },
      });
    } finally {
      host.connection.close();
    }
  });
});
