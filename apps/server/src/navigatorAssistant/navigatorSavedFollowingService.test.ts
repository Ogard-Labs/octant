import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOCAL_HOST_ID,
  CodeProviderRequestId,
  decodeCodeCheckoutId,
  decodeHostId,
  decodeProjectId,
  decodeThreadId,
  decodeUtcTimestamp,
  decodeWindowId,
  type PendingRequestList,
  type ProjectId,
  type ThreadId,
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
  projects: NavigatorFollowingProjectFacts[];
  codeThreads: NavigatorFollowingThreadFacts[];
  workThreads: NavigatorFollowingThreadFacts[];
  chatThreads: NavigatorFollowingThreadFacts[];
  projectConversations: Map<string, ThreadId>;
  pendingRequests: PendingRequestList;
  remoteHosts: NavigatorFollowingRemoteHost[];
}

function makePort(world: MutableWorld): NavigatorSavedFollowingDataPort {
  return {
    localHostId: LOCAL_HOST_ID,
    localHostName: () => "This Mac",
    enabledModes: () => ["chat", "work", "code"],
    listProjects: () => world.projects,
    listCodeThreads: () => world.codeThreads,
    listWorkThreads: () => world.workThreads,
    listChatThreads: () => world.chatThreads,
    projectConversationThreadId: (mode, projectId: ProjectId) =>
      world.projectConversations.get(`${mode}:${String(projectId)}`),
    listActiveWork: () => [],
    listPendingRequests: () => world.pendingRequests,
    listRemoteHosts: () => world.remoteHosts,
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
});
