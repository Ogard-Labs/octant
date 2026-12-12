import { describe, expect, it } from "vitest";
import type { UtcTimestamp } from "@octant/contracts/events";
import type { ProjectId } from "@octant/contracts/projects";
import {
  DEFAULT_THREAD_FOLDER_RULE,
  decodeThreadFolderId,
  decodeThreadFolderProposalId,
  decodeThreadFolderUndoToken,
  type ThreadFolderProposal,
} from "@octant/contracts/thread-folders";
import {
  applyFolderProposal,
  applyFolderRules,
  assignThread,
  createThreadFolder,
  defaultThreadFolderState,
  deleteFolder,
  matchFolderRule,
  moveFolder,
  previewFolderRuleMatches,
  removeThread,
  reorderFolders,
  restoreFolderUndoSnapshot,
  saveFolderRule,
  suggestRelatedThreads,
  togglePinFolder,
  type ThreadFolderCandidateThread,
} from "./threadFolderPolicy";

const NOW = "2026-12-12T12:00:00.000Z" as UtcTimestamp;
const LATER = "2026-12-12T12:05:00.000Z" as UtcTimestamp;

const FOLDER_A = decodeThreadFolderId("11111111-1111-4111-8111-111111111111");
const FOLDER_B = decodeThreadFolderId("22222222-2222-4222-8222-222222222222");
const FOLDER_C = decodeThreadFolderId("33333333-3333-4333-8333-333333333333");
const PROJECT_WEB = "44444444-4444-4444-8444-444444444444" as ProjectId;
const PROJECT_API = "55555555-5555-4555-8555-555555555555" as ProjectId;
const PROPOSAL_ID = decodeThreadFolderProposalId("66666666-6666-4666-8666-666666666666");
const UNDO_TOKEN = decodeThreadFolderUndoToken("77777777-7777-4777-8777-777777777777");

describe("thread folder domain policy", () => {
  it("enforces at most one folder per thread and removes membership cleanly", () => {
    let state = defaultThreadFolderState("code");
    const first = createThreadFolder(state, { id: FOLDER_A, name: "UI", now: NOW });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    state = first.state;

    const second = createThreadFolder(state, { id: FOLDER_B, name: "API", now: NOW });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    state = second.state;

    const filedFirst = assignThread(state, {
      threadId: "thread-1",
      folderId: FOLDER_A,
      assignedBy: "manual",
      now: NOW,
    });
    expect(filedFirst.ok).toBe(true);
    if (!filedFirst.ok) return;
    state = filedFirst.state;
    expect(state.memberships).toHaveLength(1);
    expect(state.memberships[0]?.folderId).toBe(FOLDER_A);

    const moved = assignThread(state, {
      threadId: "thread-1",
      folderId: FOLDER_B,
      assignedBy: "manual",
      now: LATER,
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    state = moved.state;
    expect(state.memberships).toHaveLength(1);
    expect(state.memberships[0]?.folderId).toBe(FOLDER_B);

    state = removeThread(state, "thread-1");
    expect(state.memberships).toHaveLength(0);
  });

  it("reorders folders, pins them above unpinned folders, and releases threads on delete", () => {
    let state = defaultThreadFolderState("code");
    for (const [id, name] of [
      [FOLDER_A, "Alpha"],
      [FOLDER_B, "Beta"],
      [FOLDER_C, "Gamma"],
    ] as const) {
      const created = createThreadFolder(state, { id, name, now: NOW });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      state = created.state;
    }

    state = reorderFolders(state, {
      orderedFolderIds: [FOLDER_C, FOLDER_A, FOLDER_B],
      now: LATER,
    });
    expect(state.folders.map((folder) => folder.id)).toEqual([FOLDER_C, FOLDER_A, FOLDER_B]);

    const movedDown = moveFolder(state, { folderId: FOLDER_C, direction: "down", now: LATER });
    expect(movedDown.ok).toBe(true);
    if (!movedDown.ok) return;
    expect(movedDown.moved).toBe(true);
    state = movedDown.state;
    expect(state.folders.map((folder) => folder.id)).toEqual([FOLDER_A, FOLDER_C, FOLDER_B]);

    const pinned = togglePinFolder(state, { folderId: FOLDER_B, pinned: true, now: LATER });
    expect(pinned.ok).toBe(true);
    if (!pinned.ok) return;
    state = pinned.state;
    expect(state.folders.map((folder) => folder.id)).toEqual([FOLDER_B, FOLDER_A, FOLDER_C]);

    const assigned = assignThread(state, {
      threadId: "thread-1",
      folderId: FOLDER_A,
      assignedBy: "manual",
      now: LATER,
    });
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;
    state = assigned.state;

    const deleted = deleteFolder(state, FOLDER_A);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.releasedThreadIds).toEqual(["thread-1"]);
    expect(deleted.state.folders.map((folder) => folder.id)).toEqual([FOLDER_B, FOLDER_C]);
    expect(deleted.state.memberships).toHaveLength(0);
  });

  it("matches folder rules using Project View filters while preserving pinned and manually filed threads", () => {
    const threads: ReadonlyArray<ThreadFolderCandidateThread> = [
      {
        threadId: "t-match",
        title: "Sidebar keyboard focus",
        projectId: String(PROJECT_WEB),
        environmentId: "local",
        branch: "feat/sidebar",
        updatedAt: NOW,
        status: { attention: true },
      },
      {
        threadId: "t-pinned",
        title: "Sidebar visual check",
        projectId: String(PROJECT_WEB),
        environmentId: "local",
        branch: "feat/sidebar-pinned",
        pinned: true,
        updatedAt: NOW,
        status: { attention: true },
      },
      {
        threadId: "t-manual",
        title: "Sidebar manual placement",
        projectId: String(PROJECT_WEB),
        environmentId: "local",
        branch: "feat/sidebar-manual",
        updatedAt: NOW,
        status: { attention: true },
      },
      {
        threadId: "t-other-project",
        title: "Sidebar API route",
        projectId: String(PROJECT_API),
        environmentId: "local",
        branch: "feat/sidebar-api",
        updatedAt: NOW,
        status: { attention: true },
      },
    ];

    const rule = {
      ...DEFAULT_THREAD_FOLDER_RULE,
      enabled: true,
      projectIds: [PROJECT_WEB],
      statuses: ["attention"] as const,
      branchPrefix: "feat/sidebar",
    };

    expect(matchFolderRule(rule, threads, new Date(NOW)).map((t) => t.threadId)).toEqual([
      "t-match",
      "t-pinned",
      "t-manual",
    ]);

    let state = defaultThreadFolderState("code");
    const createdA = createThreadFolder(state, { id: FOLDER_A, name: "Sidebar", now: NOW });
    if (!createdA.ok) throw new Error("expected folder A");
    state = createdA.state;
    const createdB = createThreadFolder(state, { id: FOLDER_B, name: "Keep", now: NOW });
    if (!createdB.ok) throw new Error("expected folder B");
    state = createdB.state;

    const manualFile = assignThread(state, {
      threadId: "t-manual",
      folderId: FOLDER_B,
      assignedBy: "manual",
      now: NOW,
    });
    if (!manualFile.ok) throw new Error("expected manual assign");
    state = manualFile.state;

    const preview = previewFolderRuleMatches(state, {
      folderId: FOLDER_A,
      rule,
      threads,
      now: new Date(NOW),
    });
    expect(preview.newlyMatchedThreadIds).toEqual(["t-match"]);
    expect(preview.skippedPinnedThreadIds).toEqual(["t-pinned"]);
    expect(preview.skippedManualThreadIds).toEqual(["t-manual"]);

    const saved = saveFolderRule(state, { folderId: FOLDER_A, rule, now: LATER });
    if (!saved.ok) throw new Error("expected rule save");
    state = saved.state;

    const applied = applyFolderRules(state, threads, { now: LATER });
    expect(applied.filedThreadIds).toEqual(["t-match"]);
    expect(applied.state.memberships).toEqual([
      { threadId: "t-manual", folderId: FOLDER_B, assignedBy: "manual", assignedAt: NOW },
      { threadId: "t-match", folderId: FOLDER_A, assignedBy: "rule", assignedAt: LATER },
    ]);
  });

  it("applies an edited agent proposal and restores the previous state on undo", () => {
    let state = defaultThreadFolderState("code");
    const existing = createThreadFolder(state, { id: FOLDER_A, name: "Existing", now: NOW });
    if (!existing.ok) throw new Error("expected folder");
    state = existing.state;
    const preAssigned = assignThread(state, {
      threadId: "thread-0",
      folderId: FOLDER_A,
      assignedBy: "manual",
      now: NOW,
    });
    if (!preAssigned.ok) throw new Error("expected pre-assign");
    state = preAssigned.state;

    const proposal: ThreadFolderProposal = {
      proposalId: PROPOSAL_ID,
      mode: "code",
      summary: "Organize 3 open threads",
      groups: [
        {
          groupId: "g-1",
          folderId: FOLDER_A,
          folderName: "Existing",
          threadIds: ["thread-1", "thread-2"],
        },
        {
          groupId: "g-2",
          folderName: "Bugfixes",
          colour: "red",
          threadIds: ["thread-3"],
        },
      ],
      createdAt: NOW,
    };

    // User unticks thread-2 and renames Bugfixes to "Urgent fixes" before approving.
    const applied = applyFolderProposal(state, {
      proposal,
      groups: [
        {
          groupId: "g-1",
          folderId: FOLDER_A,
          folderName: "Existing",
          threadIds: ["thread-1"],
        },
        {
          groupId: "g-2",
          folderName: "Urgent fixes",
          colour: "red",
          threadIds: ["thread-3"],
        },
      ],
      allocateFolderId: () => FOLDER_B,
      undoToken: UNDO_TOKEN,
      now: LATER,
    });

    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.createdFolderIds).toEqual([FOLDER_B]);
    expect(applied.assignedThreadIds).toEqual(["thread-1", "thread-3"]);
    expect(applied.state.folders.map((folder) => folder.name)).toEqual([
      "Existing",
      "Urgent fixes",
    ]);
    expect(applied.state.memberships.map((entry) => entry.threadId)).toEqual([
      "thread-0",
      "thread-1",
      "thread-3",
    ]);

    const restored = restoreFolderUndoSnapshot(applied.state, applied.undoSnapshot);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.state.folders).toEqual(state.folders);
    expect(restored.state.memberships).toEqual(state.memberships);
  });

  it("suggests unfiled related threads by Project, branch prefix, or topic without mutating state", () => {
    let state = defaultThreadFolderState("code");
    const created = createThreadFolder(state, { id: FOLDER_A, name: "Billing rollout", now: NOW });
    if (!created.ok) throw new Error("expected folder");
    state = created.state;
    const filed = assignThread(state, {
      threadId: "t-seed",
      folderId: FOLDER_A,
      assignedBy: "manual",
      now: NOW,
    });
    if (!filed.ok) throw new Error("expected assign");
    state = filed.state;

    const threads: ReadonlyArray<ThreadFolderCandidateThread> = [
      {
        threadId: "t-seed",
        title: "Billing invoice sync",
        projectId: String(PROJECT_WEB),
        projectName: "Web",
        branch: "billing/invoices",
      },
      {
        threadId: "t-same-project",
        title: "Checkout footer spacing",
        projectId: String(PROJECT_WEB),
        projectName: "Web",
        branch: "ui/footer",
      },
      {
        threadId: "t-same-topic",
        title: "Investigate billing webhook retries",
        projectId: String(PROJECT_API),
        projectName: "API",
        branch: "fix/webhooks",
      },
      {
        threadId: "t-pinned-skip",
        title: "Billing urgent",
        projectId: String(PROJECT_WEB),
        projectName: "Web",
        pinned: true,
      },
      {
        threadId: "t-unrelated",
        title: "Dark theme icon alignment",
        projectId: String(PROJECT_API),
        projectName: "API",
        branch: "design/icons",
      },
    ];

    const result = suggestRelatedThreads(state, { folderId: FOLDER_A, threads });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.suggestions.map((item) => item.threadId)).toEqual([
      "t-same-project",
      "t-same-topic",
    ]);
  });
});
