import {
  LOCAL_HOST_ID,
  decodeHostId,
  decodeProjectId,
  decodeThreadId,
  decodeUtcTimestamp,
  type NavigatorBriefing,
  type NavigatorBriefingDecision,
  type NavigatorSavedEntry,
  type NavigatorSavedTarget,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  deduplicateNavigatorDecisions,
  groupNavigatorSavedEntries,
  isCompletedOrSettledState,
  isStaleOrUnavailableState,
  navigatorProjectScopeKey,
  navigatorSavedSelectionId,
  navigatorSavedStateRank,
  scrubNavigatorBriefing,
} from "./navigatorFollowingPolicy";

const PROJECT_OCTANT = decodeProjectId("10000000-0000-4000-8000-000000000001");
const PROJECT_SITE = decodeProjectId("10000000-0000-4000-8000-000000000002");
const REMOTE_HOST = decodeHostId("20000000-0000-4000-8000-000000000099");
const THREAD_RELEASE = decodeThreadId("30000000-0000-4000-8000-000000000001");
const THREAD_NOTES = decodeThreadId("30000000-0000-4000-8000-000000000002");
const THREAD_SEARCH = decodeThreadId("30000000-0000-4000-8000-000000000003");
const THREAD_OTHER_TITLE = decodeThreadId("30000000-0000-4000-8000-000000000004");
const TS_1 = decodeUtcTimestamp("2026-12-29T10:00:00.000Z");
const TS_2 = decodeUtcTimestamp("2026-12-29T10:05:00.000Z");
const TS_3 = decodeUtcTimestamp("2026-12-29T10:10:00.000Z");

describe("navigatorFollowingPolicy", () => {
  it("derives distinct stable selection IDs for identical thread titles across Projects and for permanent Project conversations", () => {
    const first: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_RELEASE,
    };
    const second: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_SITE,
      threadId: THREAD_OTHER_TITLE,
    };
    const projectConv: NavigatorSavedTarget = {
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_SITE,
    };

    expect(navigatorSavedSelectionId(first)).not.toBe(navigatorSavedSelectionId(second));
    expect(navigatorSavedSelectionId(projectConv)).toBe(
      `project-conversation:${String(LOCAL_HOST_ID)}:code:${String(PROJECT_SITE)}`,
    );
    expect(navigatorSavedSelectionId(first)).toBe(
      `thread:${String(LOCAL_HOST_ID)}:code:${String(THREAD_RELEASE)}`,
    );
  });

  it("distinguishes stale and unavailable work from completed or settled states", () => {
    expect(isStaleOrUnavailableState("stale")).toBe(true);
    expect(isStaleOrUnavailableState("unavailable")).toBe(true);
    expect(isCompletedOrSettledState("stale")).toBe(false);
    expect(isCompletedOrSettledState("unavailable")).toBe(false);
    expect(isCompletedOrSettledState("finished")).toBe(true);
    expect(isCompletedOrSettledState("settled")).toBe(true);
    expect(isCompletedOrSettledState("idle")).toBe(false);
  });

  it("orders decisions and actionable failures first across Project groups and within each group", () => {
    const releaseTarget: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_RELEASE,
    };
    const searchTarget: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_SEARCH,
    };
    const siteTarget: NavigatorSavedTarget = {
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_SITE,
    };
    const remoteTarget: NavigatorSavedTarget = {
      kind: "thread",
      hostId: REMOTE_HOST,
      mode: "code",
      projectId: PROJECT_SITE,
      threadId: THREAD_OTHER_TITLE,
    };

    const entries: ReadonlyArray<NavigatorSavedEntry> = [
      {
        access: "accessible",
        selectionId: navigatorSavedSelectionId(searchTarget),
        target: searchTarget,
        savedAt: TS_1,
        role: "coordinator",
        hostId: LOCAL_HOST_ID,
        hostName: "This computer",
        projectId: PROJECT_OCTANT,
        projectName: "Octant",
        title: "Search redesign",
        state: "working",
        pendingDecisionCount: 0,
        openTarget: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          threadId: THREAD_SEARCH,
          projectId: PROJECT_OCTANT,
        },
        updatedAt: TS_3,
      },
      {
        access: "accessible",
        selectionId: navigatorSavedSelectionId(siteTarget),
        target: siteTarget,
        savedAt: TS_1,
        role: "project-conversation",
        hostId: LOCAL_HOST_ID,
        hostName: "This computer",
        projectId: PROJECT_SITE,
        projectName: "Octant Site",
        title: "Project conversation",
        state: "failed",
        pendingDecisionCount: 0,
        openTarget: {
          kind: "project-conversation",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          projectId: PROJECT_SITE,
        },
        updatedAt: TS_2,
      },
      {
        access: "accessible",
        selectionId: navigatorSavedSelectionId(releaseTarget),
        target: releaseTarget,
        savedAt: TS_1,
        role: "coordinator",
        hostId: LOCAL_HOST_ID,
        hostName: "This computer",
        projectId: PROJECT_OCTANT,
        projectName: "Octant",
        title: "Release 2.0",
        state: "needs-you",
        pendingDecisionCount: 1,
        openTarget: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          threadId: THREAD_RELEASE,
          projectId: PROJECT_OCTANT,
        },
        updatedAt: TS_1,
      },
      {
        access: "unavailable",
        selectionId: navigatorSavedSelectionId(remoteTarget),
        target: remoteTarget,
        savedAt: TS_1,
        state: "stale",
        reason: "Computer unreachable",
      },
    ];

    const grouped = groupNavigatorSavedEntries(entries);
    expect(grouped.identifyHost).toBe(true);
    // Octant has `needs-you` (rank 0), so it leads Octant Site (`failed`, rank 1).
    expect(grouped.groups.map((g) => g.projectName)).toEqual(["Octant", "Octant Site"]);
    // Inside Octant, Release 2.0 (`needs-you`) comes before Search redesign (`working`).
    expect(grouped.groups[0]?.entries.map((e) => e.title)).toEqual([
      "Release 2.0",
      "Search redesign",
    ]);
    // Stale/unavailable entries stay separated from accessible Project groups.
    expect(grouped.unavailable).toHaveLength(1);
    expect(grouped.unavailable[0]?.state).toBe("stale");

    // Verify full rank ordering places decisions and failures ahead of working and completion.
    expect(navigatorSavedStateRank("needs-you")).toBeLessThan(navigatorSavedStateRank("failed"));
    expect(navigatorSavedStateRank("failed")).toBeLessThan(navigatorSavedStateRank("blocked"));
    expect(navigatorSavedStateRank("blocked")).toBeLessThan(navigatorSavedStateRank("working"));
    expect(navigatorSavedStateRank("working")).toBeLessThan(navigatorSavedStateRank("finished"));
    expect(navigatorSavedStateRank("finished")).toBeLessThan(navigatorSavedStateRank("stale"));
    expect(navigatorSavedStateRank("stale")).toBeLessThan(navigatorSavedStateRank("unavailable"));
  });

  it("deduplicates a shared worker decision contributed by both the coordinator and the directly followed worker", () => {
    const releaseId = navigatorSavedSelectionId({
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_RELEASE,
    });
    const notesId = navigatorSavedSelectionId({
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_NOTES,
    });
    const baseOrigin = {
      hostId: LOCAL_HOST_ID,
      hostName: "This computer",
      mode: "code" as const,
      projectId: PROJECT_OCTANT,
      projectName: "Octant",
      threadId: THREAD_NOTES,
      threadTitle: "Draft release notes",
    };

    const raw: ReadonlyArray<NavigatorBriefingDecision> = [
      {
        decisionId: "question:code:beta-feature",
        kind: "question",
        prompt: "Should the Octant release notes mention the beta feature?",
        requestedAt: TS_2,
        origin: baseOrigin,
        ownerCoordinator: { threadId: THREAD_RELEASE, title: "Release 2.0" },
        sourceSelectionIds: [releaseId],
      },
      {
        decisionId: "question:code:beta-feature",
        kind: "question",
        prompt: "Should the Octant release notes mention the beta feature?",
        requestedAt: TS_2,
        origin: baseOrigin,
        sourceSelectionIds: [notesId],
      },
    ];

    const deduped = deduplicateNavigatorDecisions(raw);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.origin.threadId).toBe(THREAD_NOTES);
    expect(deduped[0]?.ownerCoordinator).toEqual({
      threadId: THREAD_RELEASE,
      title: "Release 2.0",
    });
    expect(deduped[0]?.sourceSelectionIds).toEqual([releaseId, notesId]);
  });

  it("scrubs all details, decisions, and items for a revoked Project from a saved briefing immediately", () => {
    const releaseTarget: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_RELEASE,
    };
    const siteTarget: NavigatorSavedTarget = {
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_SITE,
    };
    const releaseId = navigatorSavedSelectionId(releaseTarget);
    const siteId = navigatorSavedSelectionId(siteTarget);

    const briefing: NavigatorBriefing = {
      generatedAt: TS_2,
      decisions: [
        {
          decisionId: "question:code:beta",
          kind: "question",
          prompt: "Include beta feature in release notes?",
          requestedAt: TS_1,
          origin: {
            hostId: LOCAL_HOST_ID,
            hostName: "This computer",
            mode: "code",
            projectId: PROJECT_OCTANT,
            projectName: "Octant",
            threadId: THREAD_NOTES,
            threadTitle: "Draft release notes",
          },
          ownerCoordinator: { threadId: THREAD_RELEASE, title: "Release 2.0" },
          sourceSelectionIds: [releaseId],
        },
        {
          decisionId: "question:code:site-link",
          kind: "question",
          prompt: "Publish secret Octant Site banner?",
          requestedAt: TS_2,
          origin: {
            hostId: LOCAL_HOST_ID,
            hostName: "This computer",
            mode: "code",
            projectId: PROJECT_SITE,
            projectName: "Octant Site",
            threadId: THREAD_OTHER_TITLE,
            threadTitle: "Update download page",
          },
          sourceSelectionIds: [siteId],
        },
      ],
      blockers: [
        {
          selectionId: siteId,
          target: siteTarget,
          hostId: LOCAL_HOST_ID,
          hostName: "This computer",
          projectId: PROJECT_SITE,
          projectName: "Octant Site",
          role: "project-conversation",
          title: "Project conversation",
          state: "failed",
          whatChanged: "Octant Site link check failed",
          blockedBy: "Broken download link on Octant Site",
          nextStepOwner: "You (review failure)",
          openTarget: {
            kind: "project-conversation",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            projectId: PROJECT_SITE,
          },
          pullRequests: [],
          issues: [],
        },
      ],
      updates: [
        {
          selectionId: releaseId,
          target: releaseTarget,
          hostId: LOCAL_HOST_ID,
          hostName: "This computer",
          projectId: PROJECT_OCTANT,
          projectName: "Octant",
          role: "coordinator",
          title: "Release 2.0",
          state: "needs-you",
          whatChanged: "Draft release notes needs an answer",
          nextStepOwner: "You",
          openTarget: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: THREAD_RELEASE,
            projectId: PROJECT_OCTANT,
          },
          pullRequests: [],
          issues: [],
        },
        {
          selectionId: siteId,
          target: siteTarget,
          hostId: LOCAL_HOST_ID,
          hostName: "This computer",
          projectId: PROJECT_SITE,
          projectName: "Octant Site",
          role: "project-conversation",
          title: "Project conversation",
          state: "working",
          whatChanged: "Updating Octant Site pages",
          nextStepOwner: "Project conversation",
          openTarget: {
            kind: "project-conversation",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            projectId: PROJECT_SITE,
          },
          pullRequests: [],
          issues: [],
        },
      ],
      unavailableCount: 0,
      staleCount: 0,
    };

    // Now Octant Site access is revoked!
    const currentEntries: ReadonlyArray<NavigatorSavedEntry> = [
      {
        access: "accessible",
        selectionId: releaseId,
        target: releaseTarget,
        savedAt: TS_1,
        role: "coordinator",
        hostId: LOCAL_HOST_ID,
        hostName: "This computer",
        projectId: PROJECT_OCTANT,
        projectName: "Octant",
        title: "Release 2.0",
        state: "needs-you",
        pendingDecisionCount: 1,
        openTarget: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          threadId: THREAD_RELEASE,
          projectId: PROJECT_OCTANT,
        },
      },
      {
        access: "unavailable",
        selectionId: siteId,
        target: siteTarget,
        savedAt: TS_1,
        state: "unavailable",
        reason: "Access unavailable",
      },
    ];

    const scrubbed = scrubNavigatorBriefing({ briefing, currentEntries });
    expect(scrubbed.changed).toBe(true);
    expect(scrubbed.briefing.scrubbedForAccessChange).toBe(true);
    expect(scrubbed.briefing.unavailableCount).toBe(1);
    expect(scrubbed.briefing.decisions).toHaveLength(1);
    expect(scrubbed.briefing.decisions[0]?.decisionId).toBe("question:code:beta");
    expect(scrubbed.briefing.blockers).toEqual([]);
    expect(scrubbed.briefing.updates).toHaveLength(1);
    expect(scrubbed.briefing.updates[0]?.selectionId).toBe(releaseId);
    // Ensure zero strings from the revoked Project remain anywhere in the serialized briefing.
    const serialized = JSON.stringify(scrubbed.briefing);
    expect(serialized).not.toContain("Octant Site");
    expect(serialized).not.toContain("Update download page");
    expect(serialized).not.toContain("Broken download link");
  });

  it("preserves cross-Project accessible worker decisions, strips revoked ownerCoordinator titles, drops removed worker questions, and replaces stale coordinator derived text", () => {
    const releaseTarget: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_RELEASE,
    };
    const notesTarget: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_SITE,
      threadId: THREAD_NOTES,
    };
    const releaseId = navigatorSavedSelectionId(releaseTarget);
    const notesId = navigatorSavedSelectionId(notesTarget);

    const briefing: NavigatorBriefing = {
      generatedAt: TS_2,
      decisions: [
        {
          decisionId: "question:code:cross-project-worker",
          kind: "question",
          prompt: "Deploy site download banner?",
          requestedAt: TS_1,
          origin: {
            hostId: LOCAL_HOST_ID,
            hostName: "This computer",
            mode: "code",
            projectId: PROJECT_SITE,
            projectName: "Octant Site",
            threadId: THREAD_NOTES,
            threadTitle: "Secret Site Worker",
          },
          ownerCoordinator: { threadId: THREAD_RELEASE, title: "Release 2.0" },
          sourceSelectionIds: [releaseId],
        },
      ],
      blockers: [
        {
          selectionId: releaseId,
          target: releaseTarget,
          hostId: LOCAL_HOST_ID,
          hostName: "This computer",
          projectId: PROJECT_OCTANT,
          projectName: "Octant",
          role: "coordinator",
          title: "Release 2.0",
          state: "needs-you",
          whatChanged: "Secret Site Worker is waiting for your answer",
          blockedBy: "Waiting for your decision on Secret Site Worker",
          nextStepOwner: "You (Secret Site Worker)",
          progress: {
            text: "Secret Site Worker is waiting for your answer",
            kind: "blocked",
            updatedAt: TS_1,
          },
          openTarget: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: THREAD_RELEASE,
            projectId: PROJECT_OCTANT,
          },
          pullRequests: [],
          issues: [],
        },
      ],
      updates: [
        {
          selectionId: releaseId,
          target: releaseTarget,
          hostId: LOCAL_HOST_ID,
          hostName: "This computer",
          projectId: PROJECT_OCTANT,
          projectName: "Octant",
          role: "coordinator",
          title: "Release 2.0",
          state: "needs-you",
          whatChanged: "Secret Site Worker is waiting for your answer",
          blockedBy: "Waiting for your decision on Secret Site Worker",
          nextStepOwner: "You (Secret Site Worker)",
          progress: {
            text: "Secret Site Worker is waiting for your answer",
            kind: "blocked",
            updatedAt: TS_1,
          },
          openTarget: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: THREAD_RELEASE,
            projectId: PROJECT_OCTANT,
          },
          pullRequests: [],
          issues: [],
        },
      ],
      unavailableCount: 0,
      staleCount: 0,
    };

    const onlyCoordinatorEntries: ReadonlyArray<NavigatorSavedEntry> = [
      {
        access: "accessible",
        selectionId: releaseId,
        target: releaseTarget,
        savedAt: TS_1,
        role: "coordinator",
        hostId: LOCAL_HOST_ID,
        hostName: "This computer",
        projectId: PROJECT_OCTANT,
        projectName: "Octant",
        title: "Release 2.0",
        state: "needs-you",
        pendingDecisionCount: 1,
        openTarget: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          threadId: THREAD_RELEASE,
          projectId: PROJECT_OCTANT,
        },
      },
    ];

    // 1. Cross-Project worker decision SURVIVES when both Projects and threads are accessible.
    const kept = scrubNavigatorBriefing({
      briefing,
      currentEntries: onlyCoordinatorEntries,
      accessibleProjectKeys: new Set([
        navigatorProjectScopeKey(LOCAL_HOST_ID, PROJECT_OCTANT),
        navigatorProjectScopeKey(LOCAL_HOST_ID, PROJECT_SITE),
      ]),
      accessibleThreadKeys: new Set([
        `${String(LOCAL_HOST_ID)}:code:${String(THREAD_RELEASE)}`,
        `${String(LOCAL_HOST_ID)}:code:${String(THREAD_NOTES)}`,
      ]),
      liveDecisionIds: new Set(["question:code:cross-project-worker"]),
    });
    expect(kept.changed).toBe(false);
    expect(kept.briefing.decisions).toHaveLength(1);

    // 2. Revoking worker's Project replaces coordinator's derived progress/blocker/next-step text
    //    and removes worker title completely.
    const liveCleanCoordinatorItem = {
      selectionId: releaseId,
      target: releaseTarget,
      hostId: LOCAL_HOST_ID,
      hostName: "This computer",
      projectId: PROJECT_OCTANT,
      projectName: "Octant",
      role: "coordinator" as const,
      title: "Release 2.0",
      state: "idle" as const,
      whatChanged: "No new changes",
      nextStepOwner: "You (start or assign work)",
      openTarget: {
        kind: "thread" as const,
        hostId: LOCAL_HOST_ID,
        mode: "code" as const,
        threadId: THREAD_RELEASE,
        projectId: PROJECT_OCTANT,
      },
      pullRequests: [],
      issues: [],
    };
    const afterWorkerRevoke = scrubNavigatorBriefing({
      briefing,
      currentEntries: onlyCoordinatorEntries,
      accessibleProjectKeys: new Set([navigatorProjectScopeKey(LOCAL_HOST_ID, PROJECT_OCTANT)]),
      accessibleThreadKeys: new Set([`${String(LOCAL_HOST_ID)}:code:${String(THREAD_RELEASE)}`]),
      liveDecisionIds: new Set(),
      liveItemsBySelectionId: new Map([[String(releaseId), liveCleanCoordinatorItem]]),
      staleItemSelectionIds: new Set([String(releaseId)]),
    });
    expect(afterWorkerRevoke.changed).toBe(true);
    expect(afterWorkerRevoke.briefing.decisions).toEqual([]);
    expect(afterWorkerRevoke.briefing.blockers).toEqual([]);
    expect(afterWorkerRevoke.briefing.updates[0]?.whatChanged).toBe("No new changes");
    expect(JSON.stringify(afterWorkerRevoke.briefing)).not.toContain("Secret Site Worker");
    expect(JSON.stringify(afterWorkerRevoke.briefing)).not.toContain("Deploy site download banner");

    // 3. Revoking coordinator's Project while worker stays accessible strips ownerCoordinator title.
    const workerOnlyBriefing: NavigatorBriefing = {
      ...briefing,
      decisions: [
        {
          ...briefing.decisions[0]!,
          sourceSelectionIds: [notesId],
        },
      ],
      blockers: [],
      updates: [],
    };
    const workerOnlyEntries: ReadonlyArray<NavigatorSavedEntry> = [
      {
        access: "accessible",
        selectionId: notesId,
        target: notesTarget,
        savedAt: TS_1,
        role: "thread",
        hostId: LOCAL_HOST_ID,
        hostName: "This computer",
        projectId: PROJECT_SITE,
        projectName: "Octant Site",
        title: "Secret Site Worker",
        state: "needs-you",
        pendingDecisionCount: 1,
        openTarget: {
          kind: "thread",
          hostId: LOCAL_HOST_ID,
          mode: "code",
          threadId: THREAD_NOTES,
          projectId: PROJECT_SITE,
        },
      },
    ];
    const afterCoordinatorRevoke = scrubNavigatorBriefing({
      briefing: workerOnlyBriefing,
      currentEntries: workerOnlyEntries,
      accessibleProjectKeys: new Set([navigatorProjectScopeKey(LOCAL_HOST_ID, PROJECT_SITE)]),
      accessibleThreadKeys: new Set([`${String(LOCAL_HOST_ID)}:code:${String(THREAD_NOTES)}`]),
      liveDecisionIds: new Set(["question:code:cross-project-worker"]),
      liveOwnerCoordinatorByThreadKey: new Map([
        [`${String(LOCAL_HOST_ID)}:code:${String(THREAD_NOTES)}`, undefined],
      ]),
    });
    expect(afterCoordinatorRevoke.changed).toBe(true);
    expect(afterCoordinatorRevoke.briefing.decisions).toHaveLength(1);
    expect(afterCoordinatorRevoke.briefing.decisions[0]?.ownerCoordinator).toBeUndefined();
    expect(JSON.stringify(afterCoordinatorRevoke.briefing)).not.toContain("Release 2.0");
  });
});
