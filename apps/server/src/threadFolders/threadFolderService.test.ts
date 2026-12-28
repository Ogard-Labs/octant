import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decodeThreadWithoutFolder,
  decodeWindowId,
  decodeThreadWithFolderGrant,
  type ThreadWithoutFolder,
  type ThreadWithCheckout,
  type Project,
  type ProjectId,
  type ShellSettings,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { DEFAULT_THREAD_FOLDER_RULE } from "@octant/contracts/thread-folders";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { SidebarThreadStatusInput } from "@octant/domain/sidebar-thread-status-policy";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { readThreadFolderState } from "../persistence/threadFolderProjection";
import { ThreadFolderService, ThreadFolderServiceError } from "./threadFolderService";

const NOW = "2026-12-12T12:00:00.000Z";
const WINDOW_ID = decodeWindowId("11111111-1111-4111-8111-111111111111");
const PROJECT_A = "22222222-2222-4222-8222-222222222222" as ProjectId;

function createHarness(
  initialSettings: Partial<ShellSettings> = {},
  options: {
    readonly threadStatuses?: Readonly<Record<string, Partial<SidebarThreadStatusInput>>>;
    readonly folderThreads?: ReadonlyArray<ThreadWithFolderGrant>;
    readonly folderlessThreads?: ReadonlyArray<ThreadWithoutFolder>;
  } = {},
) {
  const connection = openSqlite(":memory:");
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const { events, projections } = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: events,
    projections,
    clock: () => NOW,
  });

  let settings: ShellSettings = {
    ...defaultShellSettings(),
    ...initialSettings,
  };
  let checkoutThreads: ReadonlyArray<ThreadWithCheckout> = [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      projectId: PROJECT_A,
      title: "Fix sidebar focus ring",
      lifecycle: "active",
      pinned: false,
      updatedAt: NOW,
      checkoutId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    } as unknown as ThreadWithCheckout,
    {
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      projectId: PROJECT_A,
      title: "Add keyboard shortcuts to sidebar",
      lifecycle: "active",
      pinned: false,
      updatedAt: NOW,
      checkoutId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    } as unknown as ThreadWithCheckout,
    {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      projectId: PROJECT_A,
      title: "Pinned release checklist",
      lifecycle: "active",
      pinned: true,
      updatedAt: NOW,
      checkoutId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    } as unknown as ThreadWithCheckout,
  ];
  const folderThreads = options.folderThreads ?? [];
  const projects: ReadonlyArray<Project> = [
    { id: PROJECT_A, name: "Octant Web" } as unknown as Project,
  ];

  let changedCount = 0;
  const service = new ThreadFolderService({
    persistence: {
      journal,
      readShellSettings: () => ({ settings, aggregateVersion: 1 as never }),
      readThreadFolderState: (mode) => readThreadFolderState(connection, mode),
      readProjects: () => projects,
      readThreadsWithoutFolder: () => options.folderlessThreads ?? [],
      readThreadsWithCheckout: () => checkoutThreads,
      readCodeCheckouts: () => [],
    },
    readThreadsWithFolderGrant: () => folderThreads,
    readThreadStatus: (_mode, threadIds) => {
      const map = new Map<string, Partial<SidebarThreadStatusInput>>();
      for (const threadId of threadIds) {
        const status = options.threadStatuses?.[threadId];
        if (status !== undefined) map.set(threadId, status);
      }
      return map;
    },
    uuid: randomUUID,
    clock: () => NOW,
    onChanged: () => {
      changedCount += 1;
    },
  });

  return {
    service,
    setSettings: (patch: Partial<ShellSettings>) => {
      settings = { ...settings, ...patch };
    },
    setCheckoutThreads: (next: ReadonlyArray<ThreadWithCheckout>) => {
      checkoutThreads = next;
    },
    changedCount: () => changedCount,
    close: () => connection.close(),
  };
}

describe("ThreadFolderService", () => {
  it("preserves stored folders on disk when turned off, runs no rules while off, and restores when re-enabled", () => {
    const harness = createHarness({
      threadFoldersEnabled: true,
      threadFoldersAutoFileEnabled: true,
    });
    try {
      const created = harness.service.execute({
        kind: "create-folder",
        mode: "code",
        name: "Sidebar",
        colour: "blue",
      });
      const folderId = created.folders[0]?.id;
      expect(folderId).toBeDefined();
      if (folderId === undefined) return;

      harness.service.execute({
        kind: "save-folder-rule",
        mode: "code",
        folderId,
        rule: {
          ...DEFAULT_THREAD_FOLDER_RULE,
          enabled: true,
          titleContains: "sidebar",
        },
      });
      harness.service.execute({
        kind: "assign-thread",
        mode: "code",
        threadId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        folderId,
      });

      // Turn the feature off: reads/writes refuse, no rules run, and disk state stays intact.
      harness.setSettings({ threadFoldersEnabled: false });
      expect(() => harness.service.readState("code")).toThrow(ThreadFolderServiceError);
      expect(harness.service.autoFileNewThreads("code")).toEqual([]);

      // Turn the feature back on: prior folders and memberships are restored intact.
      harness.setSettings({ threadFoldersEnabled: true });
      const restored = harness.service.readState("code");
      expect(restored.folders).toHaveLength(1);
      expect(restored.folders[0]?.name).toBe("Sidebar");
      expect(restored.memberships).toHaveLength(1);
      expect(restored.memberships[0]?.threadId).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    } finally {
      harness.close();
    }
  });

  it("never mutates folders on proposal creation, applies edited approval, and restores exact state on undo", () => {
    const harness = createHarness({
      threadFoldersEnabled: true,
      threadFoldersAgentProposalsEnabled: true,
    });
    try {
      const proposal = harness.service.createProposal(WINDOW_ID, {
        mode: "code",
        summary: "Organize 2 sidebar threads",
        groups: [
          {
            folderName: "Sidebar UI",
            colour: "teal",
            threadIds: [
              "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            ],
          },
        ],
      });

      // Proposal does not mutate stored folder state before approval.
      expect(harness.service.readState("code").folders).toHaveLength(0);
      expect(harness.service.listProposals(WINDOW_ID, "code")).toHaveLength(1);

      // User renames folder and unticks one thread before approving.
      const decision = harness.service.decideProposal(WINDOW_ID, {
        kind: "approve",
        proposalId: proposal.proposalId,
        groups: [
          {
            groupId: proposal.groups[0]?.groupId ?? "g-1",
            folderName: "Navigation polish",
            colour: "teal",
            threadIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
          },
        ],
      });
      expect(decision.status).toBe("approved");
      if (decision.status !== "approved") return;
      expect(decision.state.folders.map((folder) => folder.name)).toEqual(["Navigation polish"]);
      expect(decision.state.memberships.map((entry) => entry.threadId)).toEqual([
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      ]);

      // Undo restores the exact pre-approval state.
      const undone = harness.service.undo({
        mode: "code",
        undoToken: decision.undoToken,
      });
      expect(undone.state.folders).toEqual([]);
      expect(undone.state.memberships).toEqual([]);
    } finally {
      harness.close();
    }
  });

  it("auto-files new matching threads only when auto-file is enabled and never moves pinned threads", () => {
    const harness = createHarness({
      threadFoldersEnabled: true,
      threadFoldersAutoFileEnabled: false,
    });
    try {
      const created = harness.service.execute({
        kind: "create-folder",
        mode: "code",
        name: "Focus",
      });
      const folderId = created.folders[0]?.id;
      if (folderId === undefined) throw new Error("expected folder");

      harness.service.execute({
        kind: "save-folder-rule",
        mode: "code",
        folderId,
        rule: {
          ...DEFAULT_THREAD_FOLDER_RULE,
          enabled: true,
          projectIds: [PROJECT_A],
        },
      });

      // Auto-file off: does nothing.
      expect(harness.service.autoFileNewThreads("code")).toEqual([]);

      // Auto-file on: files matching unpinned threads and skips pinned ones.
      harness.setSettings({ threadFoldersAutoFileEnabled: true });
      const filed = harness.service.autoFileNewThreads("code");
      expect(filed).toEqual([
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      ]);
      expect(filed).not.toContain("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
    } finally {
      harness.close();
    }
  });

  it("keeps Tools off out of the agent's open thread list and folder rules in both modes", () => {
    const chat = decodeThreadWithoutFolder({
      id: "a3333333-3333-4333-8333-333333333333",
      title: "Private question",
      lifecycle: "active",
      providerInstanceId: "a0000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be calm.",
      toolsOff: true,
      restartContinuationOff: true,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const harness = createHarness(
      { threadFoldersEnabled: true, threadFoldersAutoFileEnabled: true },
      { folderlessThreads: [chat] },
    );
    try {
      for (const mode of ["work", "chat"] as const) {
        expect(harness.service.listOpenThreads(mode)).toEqual([]);
      }
    } finally {
      harness.close();
    }
  });

  it("never moves a pinned folder or text thread either", () => {
    const open = {
      projectId: PROJECT_A,
      lifecycle: "active",
      providerInstanceId: "a0000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const folderThread = (id: string, title: string, pinned: boolean) =>
      decodeThreadWithFolderGrant({ ...open, id, title, ...(pinned ? { pinned } : {}) });
    const folderlessThread = (id: string, title: string, pinned: boolean) =>
      decodeThreadWithoutFolder({
        ...open,
        id,
        title,
        researchEnabled: false,
        researchRouting: "automatic",
        personalityInstructions: "Be calm.",
        ...(pinned ? { pinned } : {}),
      });
    const harness = createHarness(
      { threadFoldersEnabled: true, threadFoldersAutoFileEnabled: true },
      {
        folderThreads: [
          folderThread("a1111111-1111-4111-8111-111111111111", "Draft the brief", false),
          folderThread("a2222222-2222-4222-8222-222222222222", "Pinned plan", true),
        ],
        folderlessThreads: [
          folderlessThread("a3333333-3333-4333-8333-333333333333", "Loose question", false),
          folderlessThread("a4444444-4444-4444-8444-444444444444", "Pinned notes", true),
        ],
      },
    );
    try {
      const created = harness.service.execute({ kind: "create-folder", mode: "work", name: "All" });
      const folderId = created.folders[0]?.id;
      if (folderId === undefined) throw new Error("expected folder");
      harness.service.execute({
        kind: "save-folder-rule",
        mode: "work",
        folderId,
        rule: { ...DEFAULT_THREAD_FOLDER_RULE, enabled: true, projectIds: [PROJECT_A] },
      });

      expect([...harness.service.autoFileNewThreads("work")].sort()).toEqual([
        "a1111111-1111-4111-8111-111111111111",
        "a3333333-3333-4333-8333-333333333333",
      ]);
    } finally {
      harness.close();
    }
  });

  it("evaluates status-based folder rules using authoritative thread status facts during preview and filing", () => {
    const harness = createHarness(
      {
        threadFoldersEnabled: true,
        threadFoldersAutoFileEnabled: true,
      },
      {
        threadStatuses: {
          "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa": { working: true },
          "cccccccc-cccc-4ccc-8ccc-cccccccccccc": { attention: true },
        },
      },
    );
    try {
      const created = harness.service.execute({
        kind: "create-folder",
        mode: "code",
        name: "Needs attention",
      });
      const folderId = created.folders[0]?.id;
      if (folderId === undefined) throw new Error("expected folder");

      const attentionRule = {
        ...DEFAULT_THREAD_FOLDER_RULE,
        enabled: true,
        statuses: ["attention"] as const,
      };
      const preview = harness.service.previewRule({
        mode: "code",
        folderId,
        rule: attentionRule,
      });
      expect(preview.newlyMatchedThreadIds).toEqual(["cccccccc-cccc-4ccc-8ccc-cccccccccccc"]);

      const saved = harness.service.execute({
        kind: "save-folder-rule",
        mode: "code",
        folderId,
        rule: attentionRule,
        applyToExisting: true,
      });
      expect(saved.memberships.map((entry) => entry.threadId)).toEqual([
        "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      ]);

      const workingPreview = harness.service.previewRule({
        mode: "code",
        folderId,
        rule: {
          ...DEFAULT_THREAD_FOLDER_RULE,
          enabled: true,
          statuses: ["working"],
        },
      });
      expect(workingPreview.newlyMatchedThreadIds).toEqual([
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      ]);
    } finally {
      harness.close();
    }
  });
});
