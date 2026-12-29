import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HubMemberId,
  LOCAL_HOST_ID,
  decodeCodeCheckoutId,
  decodeCodeOperationId,
  decodeHostId,
  decodeProject,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeSiblingThreadId,
  decodeThreadId,
  decodeThreadWithCheckout,
  decodeUtcTimestamp,
  decodeWindowId,
  type CheckoutThreadNavigation,
  type FolderlessThreadNavigation,
  type PendingRequest,
  type Project,
} from "@octant/contracts";
import { defaultShellSettings, remoteSiblingThreadReference } from "@octant/domain";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PendingRequestService } from "../pendingRequestService";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  createHostNavigatorSavedFollowingPort,
  type HostNavigatorRemoteThreadsPort,
} from "./hostNavigatorSavedFollowingPort";
import { NavigatorSavedFollowingService } from "./navigatorSavedFollowingService";
import { JournalNavigatorSavedFollowingStore } from "./navigatorSavedFollowingStore";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const decodeHubMemberId = Schema.decodeUnknownSync(HubMemberId);

const WINDOW_A = decodeWindowId("11111111-1111-4111-8111-111111111111");
const PROJECT_OCTANT = decodeProjectId("10000000-0000-4000-8000-000000000001");
const REMOTE_PROJECT = decodeProjectId("10000000-0000-4000-8000-000000000090");
const REMOTE_MEMBER_ID = decodeHubMemberId("99999999-9999-4999-8999-999999999999");
const REMOTE_HOST_ID = decodeHostId(String(REMOTE_MEMBER_ID));
const CODE_THREAD_ID = decodeThreadId("20000000-0000-4000-8000-000000000001");
const INTERRUPTED_THREAD_ID = decodeThreadId("20000000-0000-4000-8000-000000000002");
const FAILED_CHAT_ID = decodeThreadId("20000000-0000-4000-8000-000000000003");
const LIMITED_CHAT_ID = decodeThreadId("20000000-0000-4000-8000-000000000004");
const REMOTE_THREAD_ID = decodeThreadId("20000000-0000-4000-8000-000000000091");
const REMOTE_SETTLED_THREAD_ID = decodeThreadId("20000000-0000-4000-8000-000000000092");
const CHECKOUT_ID = decodeCodeCheckoutId("30000000-0000-4000-8000-000000000001");
const OP_ID = decodeCodeOperationId("40000000-0000-4000-8000-000000000001");
const PROVIDER_ID = decodeProviderInstanceId("50000000-0000-4000-8000-000000000001");
const MODEL_ID = decodeProviderModelId("gpt-5");

const T1 = decodeUtcTimestamp("2026-12-29T10:00:00.000Z");
const T2 = decodeUtcTimestamp("2026-12-29T10:05:00.000Z");
const T_RESET = decodeUtcTimestamp("2026-12-29T12:00:00.000Z");

function openTempJournal() {
  const directory = mkdtempSync(join(tmpdir(), "octant-nav-host-port-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite"));
  applyMigrations(connection, MIGRATIONS, () => T1);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => T1,
  });
  return { connection, journal };
}

const BINDING_REVISION_ID = "10000000-0000-4000-8000-000000000099";
const REPOSITORY_ID = `repo_${"a".repeat(64)}`;

function makeCodeProject(id: typeof PROJECT_OCTANT, name: string): Project {
  return decodeProject({
    id,
    type: "code",
    name,
    pinned: false,
    rank: "1/1",
    lifecycle: "active",
    origin: "default-folder",
    codeAccessPersistence: "project-default",
    createdAt: T1,
    updatedAt: T1,
    binding: { canonicalRoot: "/tmp/octant" },
    bindingHistory: [
      {
        revisionId: BINDING_REVISION_ID,
        revision: 1,
        currentBinding: { canonicalRoot: "/tmp/octant" },
        actor: { kind: "local-user", actorId: "10000000-0000-4000-8000-000000000098" },
        changedAt: T1,
      },
    ],
    version: 1,
  });
}

function makeCodeThread(input: {
  readonly id: typeof CODE_THREAD_ID;
  readonly title: string;
  readonly lifecycle: "active" | "interrupted";
}) {
  return decodeThreadWithCheckout({
    id: input.id,
    projectId: PROJECT_OCTANT,
    bindingRevisionId: BINDING_REVISION_ID,
    repositoryId: REPOSITORY_ID,
    checkoutId: CHECKOUT_ID,
    title: input.title,
    lifecycle: input.lifecycle,
    providerInstanceId: PROVIDER_ID,
    modelId: MODEL_ID,
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/test",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "opened-pr",
      confirmedAt: T1,
    },
    createdAt: T1,
    updatedAt: T2,
    version: 1,
  });
}

describe("hostNavigatorSavedFollowingPort", () => {
  it("triggers zero second-opinion review model calls across Saved read, Browse, empty Recent, non-empty Recent, Report back, and resolveOpen", async () => {
    const { connection, journal } = openTempJournal();
    try {
      const reviewFor = vi.fn(() => ({ status: "pending" as const }));
      const decisionRequest: PendingRequest = {
        kind: "decision",
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: CODE_THREAD_ID,
        threadTitle: "Release 2.0",
        text: "Ship preview build now?",
        options: [
          { label: "Ship now", recommended: true },
          { label: "Wait for tomorrow", recommended: false },
        ],
        requestedAt: T2,
        answer: {
          threadId: CODE_THREAD_ID,
          checkoutId: CHECKOUT_ID,
          operationId: OP_ID,
        },
      };

      const pendingRequestService = new PendingRequestService({
        reviews: { reviewFor },
        readSettings: () => defaultShellSettings(),
        work: async () => [],
        code: async () => [decisionRequest],
        chat: () => [],
        children: async () => [],
      });

      // Confirm that non-passive `list()` DOES invoke reviewFor (proving the regression spy is real).
      await pendingRequestService.list(WINDOW_A, "local-window");
      expect(reviewFor).toHaveBeenCalledTimes(1);
      reviewFor.mockClear();

      const project = makeCodeProject(PROJECT_OCTANT, "Octant");
      const codeNav: CheckoutThreadNavigation = {
        threads: [
          makeCodeThread({
            id: CODE_THREAD_ID,
            title: "Release 2.0",
            lifecycle: "active",
          }),
        ],
        runtime: [{ threadId: CODE_THREAD_ID, executing: false }],
        activity: [],
      };

      const port = createHostNavigatorSavedFollowingPort({
        journal,
        localHostName: () => "This Mac",
        readSettings: () => defaultShellSettings(),
        readProjects: () => [project],
        windowCanReachProject: () => true,
        codeNavigation: () => codeNav,
        workNavigation: () => ({ threads: [], runtime: [] }),
        chatNavigation: () => ({ threads: [] }),
        listActiveWork: async () => [],
        listPendingRequests: (windowId) =>
          pendingRequestService.listPassive(windowId, "local-window"),
      });

      const store = new JournalNavigatorSavedFollowingStore({ journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => port,
        clock: () => T2,
      });

      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: CODE_THREAD_ID,
      });

      // 1. Saved read
      const saved = await service.readState(WINDOW_A);
      expect(saved.uniqueDecisionCount).toBe(1);
      // 2. Browse read
      const candidates = await service.listCandidates(WINDOW_A);
      expect(candidates.candidates.length).toBeGreaterThan(0);
      // 3. Empty Recent read and non-empty Recent read
      expect(await service.filterAccessibleRecent(WINDOW_A, [])).toEqual([]);
      expect(
        await service.filterAccessibleRecent(WINDOW_A, [
          { mode: "code", threadId: String(CODE_THREAD_ID) },
        ]),
      ).toHaveLength(1);
      // 4. Report back
      const reported = await service.requestBriefing(WINDOW_A);
      expect(reported.briefing?.decisions).toHaveLength(1);
      // 5. Explicit open recheck
      const resolved = await service.resolveOpen(WINDOW_A, {
        target: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          threadId: CODE_THREAD_ID,
          projectId: PROJECT_OCTANT,
        },
        decisionId: reported.briefing?.decisions[0]?.decisionId,
      });
      expect(resolved.kind).toBe("navigator-saved-open-authorized");

      // ZERO paid second-opinion review calls across every Navigator read/briefing path!
      expect(reviewFor).not.toHaveBeenCalled();
    } finally {
      connection.close();
    }
  });

  it("forwards Chat failure, usage-limit stops, and accessible interrupted Code threads honestly", async () => {
    const { connection, journal } = openTempJournal();
    try {
      const project = makeCodeProject(PROJECT_OCTANT, "Octant");
      const codeNav: CheckoutThreadNavigation = {
        threads: [
          makeCodeThread({
            id: INTERRUPTED_THREAD_ID,
            title: "Interrupted migration",
            lifecycle: "interrupted",
          }),
        ],
        runtime: [{ threadId: INTERRUPTED_THREAD_ID, executing: false }],
        activity: [{ threadId: INTERRUPTED_THREAD_ID, lastSequence: 1 as never, lastTurnAt: T1 }],
      };
      const chatNav: FolderlessThreadNavigation = {
        threads: [
          {
            id: FAILED_CHAT_ID,
            title: "Failed Chat triage",
            providerInstanceId: PROVIDER_ID,
            updatedAt: T2,
            lastSequence: 2 as never,
            followUpOpen: false,
            executing: false,
            latestTurnFailed: true,
          },
          {
            id: LIMITED_CHAT_ID,
            title: "Usage-limited Chat",
            providerInstanceId: PROVIDER_ID,
            updatedAt: T2,
            lastSequence: 3 as never,
            followUpOpen: false,
            executing: false,
            limited: { resetsAt: T_RESET },
          },
        ],
      };

      const port = createHostNavigatorSavedFollowingPort({
        journal,
        localHostName: () => "This Mac",
        readSettings: () => defaultShellSettings(),
        readProjects: () => [project],
        windowCanReachProject: () => true,
        codeNavigation: () => codeNav,
        workNavigation: () => ({ threads: [], runtime: [] }),
        chatNavigation: () => chatNav,
        listActiveWork: async () => [],
        listPendingRequests: async () => ({ requests: [], truncated: false }),
      });

      const store = new JournalNavigatorSavedFollowingStore({ journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => port,
        clock: () => T2,
      });

      // Browse includes the accessible interrupted Code thread (not dropped as unavailable!).
      const candidates = await service.listCandidates(WINDOW_A);
      const interruptedCandidate = candidates.candidates.find(
        (c) =>
          c.target.kind === "thread" && String(c.target.threadId) === String(INTERRUPTED_THREAD_ID),
      );
      expect(interruptedCandidate?.state).toBe("paused");

      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: PROJECT_OCTANT,
        threadId: INTERRUPTED_THREAD_ID,
      });
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "chat",
        projectId: null,
        threadId: FAILED_CHAT_ID,
      });
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "chat",
        projectId: null,
        threadId: LIMITED_CHAT_ID,
      });

      const reported = await service.requestBriefing(WINDOW_A);
      const entryById = new Map(
        reported.entries.map((entry) => [
          entry.target.kind === "thread" ? String(entry.target.threadId) : "",
          entry,
        ]),
      );

      // 1. Accessible interrupted Code thread reports `paused` (NEVER `unavailable`) with blocker.
      const interruptedEntry = entryById.get(String(INTERRUPTED_THREAD_ID));
      expect(interruptedEntry?.access).toBe("accessible");
      expect(interruptedEntry?.state).toBe("paused");
      expect(
        reported.briefing?.blockers.find((item) => item.title === "Interrupted migration")
          ?.blockedBy,
      ).toContain("Interrupted");

      // 2. Failed Chat reports `failed` (NEVER `idle`) and surfaces blocker in Report back.
      const failedChatEntry = entryById.get(String(FAILED_CHAT_ID));
      expect(failedChatEntry?.access).toBe("accessible");
      expect(failedChatEntry?.state).toBe("failed");
      expect(
        reported.briefing?.blockers.find((item) => item.title === "Failed Chat triage")?.blockedBy,
      ).toBe("Latest turn failed");

      // 3. Usage-limited Chat reports `waiting` with honest usage-limit progress and blocker.
      const limitedChatEntry = entryById.get(String(LIMITED_CHAT_ID));
      expect(limitedChatEntry?.access).toBe("accessible");
      expect(limitedChatEntry?.state).toBe("waiting");
      if (limitedChatEntry?.access === "accessible") {
        expect(limitedChatEntry.progress?.text).toContain("usage limit");
      }
      const limitedBlocker = reported.briefing?.blockers.find(
        (item) => item.title === "Usage-limited Chat",
      );
      expect(limitedBlocker?.blockedBy).toContain("usage limit");
      expect(limitedBlocker?.blockedBy).toContain(T_RESET);
    } finally {
      connection.close();
    }
  });

  it("wires linked-computer host discovery and remote resolution across reachable, settled, offline/stale, and revoked peers", async () => {
    const { connection, journal } = openTempJournal();
    try {
      let peerMode: "reachable" | "offline" | "revoked" | "unlinked" = "reachable";
      const remoteRef = remoteSiblingThreadReference({
        memberId: REMOTE_MEMBER_ID,
        projectId: REMOTE_PROJECT,
        threadId: decodeSiblingThreadId(String(REMOTE_THREAD_ID)),
      });

      const remoteThreads: HostNavigatorRemoteThreadsPort = {
        members: () =>
          peerMode === "unlinked" ? [] : [{ memberId: REMOTE_MEMBER_ID, name: "Studio Mac" }],
        list: async () => {
          if (peerMode === "offline") return { status: "refused", kind: "unreachable" };
          if (peerMode === "revoked") return { status: "refused", kind: "unauthorized" };
          return {
            status: "listed",
            response: {
              threads: [
                {
                  reference: remoteRef,
                  title: "Remote GPU benchmark",
                  state: "working",
                  stateChangedAt: T2,
                  mode: "code",
                  kind: "coordinator",
                  projectTitle: "Training Repo",
                },
              ],
              truncated: false,
            },
          };
        },
        state: async (_memberId, _projectId, threadId) => {
          if (peerMode === "offline") return { status: "refused", kind: "unavailable" };
          if (peerMode === "revoked") return { status: "refused", kind: "unauthorized" };
          if (String(threadId) === String(REMOTE_SETTLED_THREAD_ID)) {
            return {
              status: "state",
              response: {
                state: "done",
                doneAt: T2,
              },
            };
          }
          return { status: "refused", kind: "unauthorized" };
        },
      };

      const port = createHostNavigatorSavedFollowingPort({
        journal,
        localHostName: () => "Laptop",
        readSettings: () => defaultShellSettings(),
        readProjects: () => [],
        windowCanReachProject: () => true,
        codeNavigation: () => ({ threads: [], runtime: [], activity: [] }),
        workNavigation: () => ({ threads: [], runtime: [] }),
        chatNavigation: () => ({ threads: [] }),
        listActiveWork: async () => [],
        listPendingRequests: async () => ({ requests: [], truncated: false }),
        remoteThreads: () => remoteThreads,
      });

      const store = new JournalNavigatorSavedFollowingStore({ journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => port,
        clock: () => T2,
      });

      // 1. Reachable peer: appears in Browse with host name identified, can be saved & briefed.
      const candidates = await service.listCandidates(WINDOW_A);
      expect(candidates.candidates).toHaveLength(1);
      expect(candidates.candidates[0]?.hostName).toBe("Studio Mac");
      expect(candidates.candidates[0]?.projectName).toBe("Training Repo");
      expect(candidates.candidates[0]?.title).toBe("Remote GPU benchmark");

      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: REMOTE_HOST_ID,
        mode: "code",
        projectId: REMOTE_PROJECT,
        threadId: REMOTE_THREAD_ID,
      });
      await service.save(WINDOW_A, {
        kind: "thread",
        hostId: REMOTE_HOST_ID,
        mode: "code",
        projectId: REMOTE_PROJECT,
        threadId: REMOTE_SETTLED_THREAD_ID,
      });

      const reachableReport = await service.requestBriefing(WINDOW_A);
      expect(reachableReport.entries).toHaveLength(2);
      const openRemote = reachableReport.entries.find(
        (e) => e.target.kind === "thread" && String(e.target.threadId) === String(REMOTE_THREAD_ID),
      );
      expect(openRemote?.access).toBe("accessible");
      if (openRemote?.access === "accessible") {
        expect(openRemote.hostName).toBe("Studio Mac");
        expect(openRemote.title).toBe("Remote GPU benchmark");
        expect(openRemote.state).toBe("working");
      }
      const settledRemote = reachableReport.entries.find(
        (e) =>
          e.target.kind === "thread" &&
          String(e.target.threadId) === String(REMOTE_SETTLED_THREAD_ID),
      );
      expect(settledRemote?.access).toBe("accessible");
      expect(settledRemote?.state).toBe("settled");

      // 2. Peer goes offline -> reported honestly as `stale` (NEVER `finished`/`settled`),
      //    and zero remote titles leak from the cached briefing!
      peerMode = "offline";
      const offlineState = await service.readState(WINDOW_A);
      expect(
        offlineState.entries.every((e) => e.access === "unavailable" && e.state === "stale"),
      ).toBe(true);
      expect(offlineState.briefing?.staleCount).toBe(2);
      expect(JSON.stringify(offlineState)).not.toContain("Remote GPU benchmark");
      expect(JSON.stringify(offlineState)).not.toContain("Training Repo");

      // 3. Peer revokes readThreads grant -> `unavailable` with zero leaked titles.
      peerMode = "revoked";
      const revokedState = await service.readState(WINDOW_A);
      expect(
        revokedState.entries.every((e) => e.access === "unavailable" && e.state === "unavailable"),
      ).toBe(true);
      expect(revokedState.briefing?.unavailableCount).toBe(2);
      expect(JSON.stringify(revokedState)).not.toContain("Remote GPU benchmark");
      expect(JSON.stringify(revokedState)).not.toContain("Training Repo");

      // 4. Peer is unlinked from roster -> `unavailable`, Browse empty.
      peerMode = "unlinked";
      expect((await service.listCandidates(WINDOW_A)).candidates).toEqual([]);
      const unlinkedState = await service.readState(WINDOW_A);
      expect(
        unlinkedState.entries.every((e) => e.access === "unavailable" && e.state === "unavailable"),
      ).toBe(true);
    } finally {
      connection.close();
    }
  });

  it("hides and refuses a saved remote Work thread when Work mode is disabled in settings", async () => {
    const { connection, journal } = openTempJournal();
    try {
      let folderThreadsEnabled = true;
      const remoteWorkRef = remoteSiblingThreadReference({
        memberId: REMOTE_MEMBER_ID,
        projectId: REMOTE_PROJECT,
        threadId: decodeSiblingThreadId(String(REMOTE_THREAD_ID)),
      });
      const listSpy = vi.fn(async () => ({
        status: "listed" as const,
        response: {
          threads: [
            {
              reference: remoteWorkRef,
              title: "Remote Budget Review",
              state: "working" as const,
              stateChangedAt: T2,
              mode: "work" as const,
              projectTitle: "Finance Folder",
            },
          ],
          truncated: false,
        },
      }));
      const remoteThreads: HostNavigatorRemoteThreadsPort = {
        members: () => [{ memberId: REMOTE_MEMBER_ID, name: "Studio Mac" }],
        list: listSpy,
        state: async () => ({ status: "refused", kind: "unauthorized" }),
      };

      const port = createHostNavigatorSavedFollowingPort({
        journal,
        localHostName: () => "Laptop",
        readSettings: () => ({
          ...defaultShellSettings(),
          folderThreadsEnabled,
        }),
        readProjects: () => [],
        windowCanReachProject: () => true,
        codeNavigation: () => ({ threads: [], runtime: [], activity: [] }),
        workNavigation: () => ({ threads: [], runtime: [] }),
        chatNavigation: () => ({ threads: [] }),
        listActiveWork: async () => [],
        listPendingRequests: async () => ({ requests: [], truncated: false }),
        remoteThreads: () => remoteThreads,
      });

      const store = new JournalNavigatorSavedFollowingStore({ journal });
      const service = new NavigatorSavedFollowingService({
        store,
        data: () => port,
        clock: () => T2,
      });

      const target = {
        kind: "thread" as const,
        hostId: REMOTE_HOST_ID,
        mode: "work" as const,
        projectId: REMOTE_PROJECT,
        threadId: REMOTE_THREAD_ID,
      };
      await service.save(WINDOW_A, target);
      const before = await service.requestBriefing(WINDOW_A);
      expect(before.entries[0]?.access).toBe("accessible");

      // Disable Work mode in settings.
      folderThreadsEnabled = false;
      listSpy.mockClear();

      const afterRead = await service.readState(WINDOW_A);
      expect(afterRead.entries[0]?.access).toBe("unavailable");
      expect(afterRead.entries[0]?.state).toBe("unavailable");
      expect(JSON.stringify(afterRead)).not.toContain("Remote Budget Review");
      expect(JSON.stringify(afterRead)).not.toContain("Finance Folder");

      expect((await service.listCandidates(WINDOW_A)).candidates).toEqual([]);

      const afterReport = await service.requestBriefing(WINDOW_A);
      expect(afterReport.briefing?.updates).toEqual([]);
      expect(afterReport.briefing?.unavailableCount).toBe(1);
      expect(JSON.stringify(afterReport)).not.toContain("Remote Budget Review");

      const openResult = await service.resolveOpen(WINDOW_A, { target });
      expect(openResult.kind).toBe("navigator-saved-open-unavailable");

      // Also verify the port itself fails closed for disabled modes.
      expect(await port.readRemoteSavedEntry?.(WINDOW_A, REMOTE_HOST_ID, target)).toEqual({
        access: "unavailable",
      });
    } finally {
      connection.close();
    }
  });
});
