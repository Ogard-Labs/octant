import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { UtcTimestamp } from "@octant/contracts/events";
import { defaultThreadFolderState } from "@octant/domain/thread-folder-policy";
import {
  decodeThreadFolderId,
  decodeThreadFolderProposalId,
  type ThreadFolder,
  type ThreadFolderMembership,
  type ThreadFolderProposal,
} from "@octant/contracts/thread-folders";
import type { SidebarActivityThread } from "../shell/activityViewModel";
import {
  readThreadArrangement,
  resolveThreadArrangement,
  writeThreadArrangement,
} from "../shell/activityViewModel";
import { ProjectSidebarSection } from "./ProjectSidebarSection";
import { ThreadFolderCustomizeDialog } from "./ThreadFolderCustomizeDialog";
import { ThreadFolderList, type ThreadFolderListProps } from "./ThreadFolderList";
import { ThreadFolderProposalCard } from "./ThreadFolderProposalCard";
import { ThreadFolderRelatedDialog } from "./ThreadFolderRelatedDialog";
import { ThreadFolderRuleDialog } from "./ThreadFolderRuleDialog";
import type { ThreadFoldersController } from "./useThreadFolders";

const NOW = "2026-12-12T12:00:00.000Z" as UtcTimestamp;
const FOLDER_A = decodeThreadFolderId("11111111-1111-4111-8111-111111111111");
const FOLDER_B = decodeThreadFolderId("22222222-2222-4222-8222-222222222222");
const PROPOSAL_ID = decodeThreadFolderProposalId("33333333-3333-4333-8333-333333333333");

function makeThread(
  overrides: Partial<SidebarActivityThread> & { readonly threadId: string; readonly title: string },
): SidebarActivityThread {
  return {
    activity: "idle",
    unread: false,
    followUp: false,
    woke: false,
    attention: "none",
    navigationId: overrides.threadId,
    projectName: "Octant",
    updatedAt: NOW,
    ...overrides,
  };
}

function makeFolder(
  overrides: Partial<ThreadFolder> & { readonly id: ThreadFolder["id"]; readonly name: string },
): ThreadFolder {
  return {
    mode: "code",
    icon: { kind: "icon", name: "folder" },
    colour: "blue",
    pinned: false,
    order: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function baseProps(overrides: Partial<ThreadFolderListProps> = {}): ThreadFolderListProps {
  return {
    folders: [],
    memberships: [],
    threads: [],
    lineageThreads: [],
    projects: [{ id: "proj-1", name: "Octant" }],
    proposals: [],
    agentProposalsEnabled: true,
    collapsedLimit: 8,
    threadActions: {},
    onSelectThread: vi.fn(),
    onCreateFolder: vi.fn(),
    onUpdateFolder: vi.fn(),
    onDeleteFolder: vi.fn(),
    onTogglePinFolder: vi.fn(),
    onMoveFolder: vi.fn(),
    onReorderFolders: vi.fn(),
    onAssignThread: vi.fn(),
    onAssignThreads: vi.fn(),
    onUnassignThread: vi.fn(),
    onSaveFolderRule: vi.fn(),
    onPreviewFolderRule: vi.fn().mockResolvedValue({
      matchingThreadIds: [],
      newlyMatchedThreadIds: [],
      alreadyInFolderThreadIds: [],
      skippedManualThreadIds: [],
      skippedPinnedThreadIds: [],
    }),
    onSuggestRelated: vi.fn().mockResolvedValue([]),
    onApproveProposal: vi.fn(),
    onDismissProposal: vi.fn(),
    onAskAgentToOrganize: vi.fn(),
    ...overrides,
  };
}

describe("sidebar thread folders arrangement fallback", () => {
  it("falls back a stored folders arrangement to status while the setting is off", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    };
    writeThreadArrangement("folders", storage, globalThis, "code");
    expect(readThreadArrangement(storage, globalThis, "code")).toBe("folders");
    expect(resolveThreadArrangement("folders", false)).toBe("status");
    expect(resolveThreadArrangement("folders", true)).toBe("folders");
  });
});

describe("ThreadFolderList", () => {
  it.each(["work", "code"] as const)(
    "keeps %s membership scoped and ignores ID-only drops when two rows share an ID",
    (folderMode) => {
      const work = makeThread({ mode: "work", threadId: "shared", title: "Plan" });
      const code = makeThread({ mode: "code", threadId: "shared", title: "Build" });
      const props = baseProps({
        folders: [makeFolder({ id: FOLDER_A, name: "Release prep", mode: folderMode })],
        memberships: [
          { threadId: "shared", folderId: FOLDER_A, assignedBy: "manual", assignedAt: NOW },
        ],
        threads: [work, code],
        threadActions: { byMode: { work: {}, code: {}, chat: {} }, folderMode },
      });
      render(<ThreadFolderList {...props} />);
      const folder = screen.getByRole("region", { name: "Release prep" });
      const loose = screen.getByRole("region", { name: "Not in a folder" });
      expect(within(folder).getByRole("button", { name: "Release prep, 1 thread" })).toBeVisible();
      const filed = folderMode === "work" ? work : code;
      const unfiled = folderMode === "work" ? code : work;
      expect(within(folder).getByText(filed.title)).toBeVisible();
      expect(within(loose).getByText(unfiled.title)).toBeVisible();

      const dataTransfer = {
        getData: (type: string) => (type === "application/x-octant-thread-id" ? "shared" : ""),
      };
      fireEvent.drop(folder, { dataTransfer });
      fireEvent.drop(loose, { dataTransfer });
      expect(props.onAssignThread).not.toHaveBeenCalled();
      expect(props.onUnassignThread).not.toHaveBeenCalled();
    },
  );

  it("accepts a folder drop only for a visible writable row of the folder kind", () => {
    const props = baseProps({
      folders: [makeFolder({ id: FOLDER_A, name: "Release prep", mode: "work" })],
      threads: [
        makeThread({ mode: "chat", threadId: "read", title: "Read only", toolsOff: true }),
        makeThread({ mode: "code", threadId: "build", title: "Build" }),
        makeThread({ mode: "work", threadId: "plan", title: "Plan" }),
        makeThread({ mode: "chat", threadId: "ask", title: "Ask" }),
      ],
      threadActions: { byMode: { work: {}, code: {}, chat: {} }, folderMode: "work" },
    });
    render(<ThreadFolderList {...props} />);
    const folder = screen.getByRole("region", { name: "Release prep" });
    const loose = screen.getByRole("region", { name: "Not in a folder" });
    for (const id of ["unknown", "read", "build", "plan", "ask"]) {
      const dataTransfer = {
        getData: (type: string) => (type === "application/x-octant-thread-id" ? id : ""),
      };
      fireEvent.drop(folder, { dataTransfer });
      fireEvent.drop(loose, { dataTransfer });
    }
    expect(props.onAssignThread).toHaveBeenCalledTimes(2);
    expect(props.onAssignThread).toHaveBeenCalledWith("plan", FOLDER_A);
    expect(props.onAssignThread).toHaveBeenCalledWith("ask", FOLDER_A);
    expect(props.onUnassignThread).toHaveBeenCalledTimes(2);
    expect(props.onUnassignThread).toHaveBeenCalledWith("plan");
    expect(props.onUnassignThread).toHaveBeenCalledWith("ask");
  });

  it("explains the feature and offers Ask an agent to organize and New folder when there are no folders", () => {
    const onAsk = vi.fn();
    render(<ThreadFolderList {...baseProps({ onAskAgentToOrganize: onAsk })} />);

    expect(screen.getByText("Organize open threads into folders")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask an agent to organize" }));
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "New folder" })).toBeTruthy();
  });

  it("keeps Pinned on top, Not in a folder below, folds long folders behind Show more, and shows collapsed attention and working indicators", () => {
    const folder = makeFolder({ id: FOLDER_A, name: "Release prep" });
    const folderThreads = Array.from({ length: 10 }, (_, index) =>
      makeThread({
        threadId: `t-folder-${String(index)}`,
        title: `Release task ${String(index)}`,
        ...(index === 0 ? { attention: "follow-up", followUp: true } : {}),
      }),
    );
    const workingInFolder = makeThread({
      threadId: "t-working",
      title: "Running build",
      activity: "working",
    });
    const pinnedThread = makeThread({
      threadId: "t-pinned",
      title: "Pinned priority",
      pinned: true,
    });
    const unfiledThread = makeThread({
      threadId: "t-unfiled",
      title: "Loose brainstorm",
    });
    const memberships: ReadonlyArray<ThreadFolderMembership> = [
      ...folderThreads.map((t) => ({
        threadId: t.threadId,
        folderId: FOLDER_A,
        assignedBy: "manual" as const,
        assignedAt: NOW,
      })),
      {
        threadId: workingInFolder.threadId,
        folderId: FOLDER_A,
        assignedBy: "manual",
        assignedAt: NOW,
      },
    ];

    render(
      <ThreadFolderList
        {...baseProps({
          folders: [folder],
          memberships,
          threads: [pinnedThread, ...folderThreads, workingInFolder, unfiledThread],
          collapsedLimit: 8,
        })}
      />,
    );

    const pinnedRegion = screen.getByRole("region", { name: "Pinned" });
    expect(within(pinnedRegion).getByText("Pinned priority")).toBeTruthy();

    const unfiledRegion = screen.getByRole("region", { name: "Not in a folder" });
    expect(within(unfiledRegion).getByText("Loose brainstorm")).toBeTruthy();

    // Long folder folds after 8 rows behind Show more (2). A working thread stays on its shelf.
    expect(screen.getByRole("button", { name: "Show more (2)" })).toBeTruthy();
    expect(screen.queryByText("Running build")).toBeNull();

    // Collapse folder via header click: shows attention dot and working spinner with honest count 11.
    const headerButton = screen.getByRole("button", { name: /Release prep, 11 threads/ });
    expect(headerButton.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(headerButton);
    expect(headerButton.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("img", { name: "Release prep has working threads" })).toBeTruthy();
    expect(headerButton.querySelector(".octant-status-dot")).not.toBeNull();
  });

  it("supports keyboard navigation, collapse/expand, F2 rename, Alt+Arrow reordering, Shift+F10 menu, and non-destructive Delete", () => {
    const onMoveFolder = vi.fn();
    const onUpdateFolder = vi.fn();
    const onDeleteFolder = vi.fn();
    const folderA = makeFolder({ id: FOLDER_A, name: "Alpha", order: 0 });
    const folderB = makeFolder({ id: FOLDER_B, name: "Beta", order: 1 });
    const threadA = makeThread({ threadId: "t-a", title: "Thread inside Alpha" });

    render(
      <ThreadFolderList
        {...baseProps({
          folders: [folderA, folderB],
          memberships: [
            { threadId: "t-a", folderId: FOLDER_A, assignedBy: "manual", assignedAt: NOW },
          ],
          threads: [threadA],
          onMoveFolder,
          onUpdateFolder,
          onDeleteFolder,
        })}
      />,
    );

    const alphaButton = screen.getByRole("button", { name: /Alpha, 1 thread/ });
    alphaButton.focus();

    // Left collapses, Right expands.
    fireEvent.keyDown(alphaButton, { key: "ArrowLeft" });
    expect(alphaButton.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(alphaButton, { key: "ArrowRight" });
    expect(alphaButton.getAttribute("aria-expanded")).toBe("true");

    // Alt+ArrowDown moves folder down; Alt+ArrowUp moves up.
    fireEvent.keyDown(alphaButton, { key: "ArrowDown", altKey: true });
    expect(onMoveFolder).toHaveBeenCalledWith(FOLDER_A, "down");

    // Shift+F10 opens folder actions menu.
    fireEvent.keyDown(alphaButton, { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu", { name: "Actions for Alpha" })).toBeTruthy();

    // Delete calls onDeleteFolder (never deletes threads).
    fireEvent.keyDown(alphaButton, { key: "Delete" });
    expect(onDeleteFolder).toHaveBeenCalledWith(FOLDER_A);

    // F2 opens inline rename field and Enter commits.
    fireEvent.keyDown(alphaButton, { key: "F2" });
    const renameInput = screen.getByRole("textbox", { name: "Rename folder Alpha" });
    fireEvent.change(renameInput, { target: { value: "Alpha renamed" } });
    fireEvent.keyDown(renameInput, { key: "Enter" });
    expect(onUpdateFolder).toHaveBeenCalledWith({
      folderId: FOLDER_A,
      name: "Alpha renamed",
    });
  });

  it("lets the user edit groups (rename, untick, move) before approving a proposal card, or dismiss it, and shows Undo toast", () => {
    const onApprove = vi.fn();
    const onDismiss = vi.fn();
    const proposal: ThreadFolderProposal = {
      proposalId: PROPOSAL_ID,
      mode: "code",
      summary: "Group 2 threads by topic",
      groups: [
        {
          groupId: "g-1",
          folderName: "Frontend",
          colour: "blue",
          threadIds: ["t-1", "t-2"],
        },
        {
          groupId: "g-2",
          folderName: "Backend",
          colour: "orange",
          threadIds: ["t-3"],
        },
      ],
      createdAt: NOW,
    };

    render(
      <ThreadFolderProposalCard
        onApprove={onApprove}
        onDismiss={onDismiss}
        proposal={proposal}
        threadTitleById={
          new Map([
            ["t-1", "Sidebar folders"],
            ["t-2", "Icon alignment"],
            ["t-3", "SQLite projection"],
          ])
        }
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit groups" }));
    const folderInput = screen.getByRole("textbox", { name: "Folder name for Frontend" });
    fireEvent.change(folderInput, { target: { value: "Sidebar UI" } });

    // Untick t-2 before approving.
    const checkbox = screen.getByRole("checkbox", { name: "Include Icon alignment" });
    fireEvent.click(checkbox);

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledWith([
      expect.objectContaining({
        groupId: "g-1",
        folderName: "Sidebar UI",
        threadIds: ["t-1"],
      }),
      expect.objectContaining({
        groupId: "g-2",
        folderName: "Backend",
        threadIds: ["t-3"],
      }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders Undo toast action after proposal approval", () => {
    const onUndo = vi.fn();
    render(
      <ThreadFolderList
        {...baseProps({
          undoNotice: { undoToken: "undo-1", summary: "Grouped 3 threads" },
          onUndoProposal: onUndo,
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("lets the user customize folder name, semantic colour, and monogram mark", () => {
    const onSave = vi.fn();
    render(<ThreadFolderCustomizeDialog onClose={vi.fn()} onSave={onSave} open />);

    fireEvent.change(screen.getByPlaceholderText("e.g. Release prep"), {
      target: { value: "Billing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Purple" }));
    fireEvent.click(screen.getByRole("button", { name: "Monogram" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Monogram letters" }), {
      target: { value: "BIL" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));

    expect(onSave).toHaveBeenCalledWith({
      name: "Billing",
      colour: "purple",
      icon: { kind: "monogram", text: "BIL" },
    });
  });

  it("previews live rule matches before saving and confirms related thread suggestions before adding", async () => {
    const folder = makeFolder({ id: FOLDER_A, name: "Sidebar" });
    const onPreviewRule = vi.fn().mockResolvedValue({
      matchingThreadIds: ["t-1"],
      newlyMatchedThreadIds: ["t-1"],
      alreadyInFolderThreadIds: [],
      skippedManualThreadIds: [],
      skippedPinnedThreadIds: [],
    });
    const onSaveRule = vi.fn();

    const { unmount } = render(
      <ThreadFolderRuleDialog
        folder={folder}
        onClose={vi.fn()}
        onPreviewRule={onPreviewRule}
        onSave={onSaveRule}
        open
        projects={[{ id: "proj-1", name: "Octant" }]}
        threadTitleById={new Map([["t-1", "Sidebar keyboard nav"]])}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/1 matching thread would be filed/)).toBeTruthy();
      expect(screen.getByText("Sidebar keyboard nav")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Save rule" }));
    expect(onSaveRule).toHaveBeenCalledTimes(1);
    unmount();

    const onConfirmAdd = vi.fn();
    render(
      <ThreadFolderRelatedDialog
        folder={folder}
        onClose={vi.fn()}
        onConfirmAdd={onConfirmAdd}
        onLoadSuggestions={async () => [{ threadId: "t-2", reason: "Same Project (Octant)" }]}
        open
        threadTitleById={new Map([["t-2", "Related sidebar polish"]])}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Related sidebar polish")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Add 1" }));
    expect(onConfirmAdd).toHaveBeenCalledWith(["t-2"]);
  });

  it("hides Folders from the sidebar arrangement menu while disabled and exposes it only when enabled", async () => {
    const user = userEvent.setup();
    const sidebarProps = {
      activityMode: "code" as const,
      archivedProjects: [],
      availabilityByProject: new Map(),
      onArchive: vi.fn(),
      onMove: vi.fn(),
      onProjectOpen: vi.fn(),
      onReorder: vi.fn(),
      onRestore: vi.fn(),
      onSelectThread: vi.fn(),
      projects: [],
      threads: [
        {
          threadId: "t-1",
          title: "Open thread",
          updatedAt: NOW,
        },
      ],
    };
    const { rerender } = render(<ProjectSidebarSection {...sidebarProps} />);

    await user.click(
      screen.getByRole("button", { name: /^(Project view filters|Thread list view)/ }),
    );
    const offGroup = await screen.findByRole("group", { name: "Show threads as" });
    expect(within(offGroup).queryByRole("menuitemradio", { name: "Folders" })).toBeNull();
    await user.keyboard("{Escape}");

    const controllerStub: ThreadFoldersController = {
      state: defaultThreadFolderState("code"),
      proposals: [],
      createFolder: vi.fn().mockResolvedValue(undefined),
      updateFolder: vi.fn().mockResolvedValue(undefined),
      deleteFolder: vi.fn().mockResolvedValue(undefined),
      togglePinFolder: vi.fn().mockResolvedValue(undefined),
      moveFolder: vi.fn().mockResolvedValue(undefined),
      reorderFolders: vi.fn().mockResolvedValue(undefined),
      assignThread: vi.fn().mockResolvedValue(undefined),
      assignThreads: vi.fn().mockResolvedValue(undefined),
      unassignThread: vi.fn().mockResolvedValue(undefined),
      saveFolderRule: vi.fn().mockResolvedValue(undefined),
      previewFolderRule: vi.fn().mockResolvedValue(undefined),
      suggestRelated: vi.fn().mockResolvedValue([]),
      approveProposal: vi.fn().mockResolvedValue(undefined),
      dismissProposal: vi.fn().mockResolvedValue(undefined),
      undoLastProposal: vi.fn().mockResolvedValue(undefined),
      dismissUndoNotice: vi.fn(),
    };

    rerender(
      <ProjectSidebarSection
        {...sidebarProps}
        threadFolders={{ controller: controllerStub, agentProposalsEnabled: true }}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: /^(Project view filters|Thread list view)/ }),
    );
    const onGroup = await screen.findByRole("group", { name: "Show threads as" });
    const foldersOption = within(onGroup).getByRole("menuitemradio", { name: "Folders" });
    expect(foldersOption).toBeTruthy();
    await user.click(foldersOption);
    await waitFor(() => {
      expect(screen.getByText("Organize open threads into folders")).toBeTruthy();
    });
  });

  it("shows the approval Undo toast in the default Status arrangement without switching to Folders", async () => {
    const user = userEvent.setup();
    const undoLastProposal = vi.fn().mockResolvedValue(undefined);
    const controllerStub: ThreadFoldersController = {
      state: defaultThreadFolderState("code"),
      proposals: [],
      undoNotice: { undoToken: "undo-status-1", summary: "Grouped 2 threads into Release" },
      createFolder: vi.fn().mockResolvedValue(undefined),
      updateFolder: vi.fn().mockResolvedValue(undefined),
      deleteFolder: vi.fn().mockResolvedValue(undefined),
      togglePinFolder: vi.fn().mockResolvedValue(undefined),
      moveFolder: vi.fn().mockResolvedValue(undefined),
      reorderFolders: vi.fn().mockResolvedValue(undefined),
      assignThread: vi.fn().mockResolvedValue(undefined),
      assignThreads: vi.fn().mockResolvedValue(undefined),
      unassignThread: vi.fn().mockResolvedValue(undefined),
      saveFolderRule: vi.fn().mockResolvedValue(undefined),
      previewFolderRule: vi.fn().mockResolvedValue(undefined),
      suggestRelated: vi.fn().mockResolvedValue([]),
      approveProposal: vi.fn().mockResolvedValue(undefined),
      dismissProposal: vi.fn().mockResolvedValue(undefined),
      undoLastProposal,
      dismissUndoNotice: vi.fn(),
    };

    render(
      <ProjectSidebarSection
        activityMode="code"
        archivedProjects={[]}
        availabilityByProject={new Map()}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[]}
        threadFolders={{ controller: controllerStub, agentProposalsEnabled: true }}
        threads={[
          {
            threadId: "t-open",
            title: "Open thread",
            updatedAt: NOW,
          },
        ]}
      />,
    );

    expect(screen.getByText("Threads organized into folders")).toBeTruthy();
    expect(screen.getByText("Grouped 2 threads into Release")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(undoLastProposal).toHaveBeenCalledTimes(1);
  });

  it("keeps the endings of two titles that start alike when one is in a folder and the other is not", () => {
    const folder = makeFolder({ id: FOLDER_A, name: "Sidebar" });
    const filed = makeThread({ threadId: "t-filed", title: "Fix the sidebar scroll position" });
    const loose = makeThread({ threadId: "t-loose", title: "Fix the sidebar title cut rule" });
    const alone = makeThread({ threadId: "t-alone", title: "Write the notes for the preview" });
    render(
      <ThreadFolderList
        {...baseProps({
          folders: [folder],
          memberships: [
            { threadId: "t-filed", folderId: FOLDER_A, assignedBy: "manual", assignedAt: NOW },
          ],
          threads: [filed, loose, alone],
        })}
      />,
    );
    const ending = (threadId: string) =>
      document.querySelector(`[data-thread-id="${threadId}"] .middle-truncated-text__tail`);
    expect(ending("t-filed")).not.toBeNull();
    expect(ending("t-loose")).not.toBeNull();
    // A title with no look-alike is one run of text, cut at its end.
    expect(ending("t-alone")).toBeNull();
  });
});
