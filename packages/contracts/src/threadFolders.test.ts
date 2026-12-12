import { describe, expect, it } from "vitest";
import {
  DEFAULT_THREAD_FOLDER_COLOUR,
  DEFAULT_THREAD_FOLDER_ICON,
  DEFAULT_THREAD_FOLDER_RULE,
  decodeThreadFolder,
  decodeThreadFolderCommand,
  decodeThreadFolderProposal,
  decodeThreadFolderProposalDecisionRequest,
  decodeThreadFolderRule,
  decodeThreadFolderState,
} from "./threadFolders";

const ids = {
  folderA: "11111111-1111-4111-8111-111111111111",
  folderB: "22222222-2222-4222-8222-222222222222",
  projectA: "33333333-3333-4333-8333-333333333333",
  proposalA: "44444444-4444-4444-8444-444444444444",
} as const;

const NOW = "2026-12-12T12:00:00.000Z";

describe("thread folder contracts", () => {
  it("decodes folders with icon, emoji, and monogram marks and curated palette colours", () => {
    const iconFolder = decodeThreadFolder({
      id: ids.folderA,
      mode: "code",
      name: "Release prep",
      icon: DEFAULT_THREAD_FOLDER_ICON,
      colour: DEFAULT_THREAD_FOLDER_COLOUR,
      pinned: false,
      order: 0,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(iconFolder.icon).toEqual({ kind: "icon", name: "folder" });
    expect(iconFolder.colour).toBe("neutral");

    const emojiFolder = decodeThreadFolder({
      ...iconFolder,
      icon: { kind: "emoji", emoji: "🚀" },
      colour: "blue",
    });
    expect(emojiFolder.icon).toEqual({ kind: "emoji", emoji: "🚀" });

    const monogramFolder = decodeThreadFolder({
      ...iconFolder,
      icon: { kind: "monogram", text: "REL" },
      colour: "purple",
    });
    expect(monogramFolder.icon).toEqual({ kind: "monogram", text: "REL" });

    expect(() =>
      decodeThreadFolder({
        ...iconFolder,
        colour: "#3b82f6",
      }),
    ).toThrow();

    expect(() =>
      decodeThreadFolder({
        ...iconFolder,
        icon: { kind: "monogram", text: "TOOLONG" },
      }),
    ).toThrow();
  });

  it("reuses Project View filter fields in folder rules", () => {
    const rule = decodeThreadFolderRule({
      ...DEFAULT_THREAD_FOLDER_RULE,
      enabled: true,
      projectIds: [ids.projectA],
      environmentIds: ["local"],
      statuses: ["attention", "unread"],
      activity: "custom",
      activityRange: { from: "2026-12-01", to: "2026-12-12" },
      branchPrefix: "feat/",
      titleContains: "sidebar",
    });
    expect(rule.statuses).toEqual(["attention", "unread"]);
    expect(rule.activity).toBe("custom");
    expect(rule.branchPrefix).toBe("feat/");
  });

  it("enforces at most one folder per thread in durable folder state", () => {
    const baseState = {
      mode: "code",
      folders: [
        {
          id: ids.folderA,
          mode: "code",
          name: "Frontend",
          icon: { kind: "icon", name: "layers" },
          colour: "teal",
          pinned: true,
          order: 0,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: ids.folderB,
          mode: "code",
          name: "Backend",
          icon: { kind: "icon", name: "terminal" },
          colour: "orange",
          pinned: false,
          order: 1,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      memberships: [
        {
          threadId: "thread-1",
          folderId: ids.folderA,
          assignedBy: "manual",
          assignedAt: NOW,
        },
      ],
      version: 1,
    };

    expect(decodeThreadFolderState(baseState).memberships).toHaveLength(1);

    expect(() =>
      decodeThreadFolderState({
        ...baseState,
        memberships: [
          {
            threadId: "thread-1",
            folderId: ids.folderA,
            assignedBy: "manual",
            assignedAt: NOW,
          },
          {
            threadId: "thread-1",
            folderId: ids.folderB,
            assignedBy: "rule",
            assignedAt: NOW,
          },
        ],
      }),
    ).toThrow();
  });

  it("decodes folder commands and approval-gated proposals", () => {
    const command = decodeThreadFolderCommand({
      kind: "save-folder-rule",
      mode: "code",
      folderId: ids.folderA,
      rule: {
        ...DEFAULT_THREAD_FOLDER_RULE,
        enabled: true,
        branchPrefix: "fix/",
      },
      applyToExisting: true,
    });
    expect(command.kind).toBe("save-folder-rule");

    const proposal = decodeThreadFolderProposal({
      proposalId: ids.proposalA,
      mode: "code",
      sourceThreadId: "thread-source",
      summary: "Group 3 open threads into Frontend and Bugfixes",
      groups: [
        {
          groupId: "group-1",
          folderName: "Frontend",
          colour: "blue",
          icon: { kind: "icon", name: "layers" },
          threadIds: ["thread-1", "thread-2"],
        },
        {
          groupId: "group-2",
          folderId: ids.folderB,
          folderName: "Bugfixes",
          threadIds: ["thread-3"],
        },
      ],
      createdAt: NOW,
    });
    expect(proposal.groups).toHaveLength(2);

    const decision = decodeThreadFolderProposalDecisionRequest({
      kind: "approve",
      proposalId: ids.proposalA,
      groups: proposal.groups,
    });
    expect(decision.kind).toBe("approve");
  });
});
