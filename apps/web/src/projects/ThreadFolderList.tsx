import {
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import type {
  ThreadFolder,
  ThreadFolderColour,
  ThreadFolderIcon,
  ThreadFolderId,
  ThreadFolderMembership,
  ThreadFolderMoveDirection,
  ThreadFolderProposal,
  ThreadFolderProposalGroup,
  ThreadFolderRelatedSuggestion,
  ThreadFolderRule,
  ThreadFolderRulePreviewResponse,
} from "@octant/contracts/thread-folders";
import { SidebarThreadDragContext } from "../shell/useWorkspaceTabDrag";
import type { SidebarActivityThread } from "../shell/activityViewModel";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Ellipsis,
  FolderPlus,
  Palette,
  Pin,
  PinOff,
  Plus,
  Pencil,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "../ui/icons";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import {
  OctantContextMenuContent,
  OctantContextMenuGroup,
  OctantContextMenuItem,
  OctantContextMenuRoot,
  OctantContextMenuSeparator,
  OctantContextMenuSub,
  OctantContextMenuSubContent,
  OctantContextMenuSubTrigger,
  OctantContextMenuTrigger,
} from "../ui/base/OctantContextMenu";
import {
  OctantMenuGroup,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuSub,
  OctantMenuSubPopup,
  OctantMenuSubTrigger,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { OctantStatusDot } from "../ui/base/OctantStatusDot";
import { OctantToast } from "../ui/base/OctantToast";
import { ProjectThreadRows, SimilarTitlesContext, useSimilarTitles } from "./ProjectThreadList";
import { ThreadRenameField } from "./ThreadRenameField";
import {
  threadCanUseFolders,
  type SelectSidebarThread,
  type ThreadListActions,
} from "./mergeThreadRowActions";
import { ThreadFolderCustomizeDialog } from "./ThreadFolderCustomizeDialog";
import { ThreadFolderMark } from "./threadFolderIcons";
import { ThreadFolderProposalCard } from "./ThreadFolderProposalCard";
import { ThreadFolderRelatedDialog } from "./ThreadFolderRelatedDialog";
import { ThreadFolderRuleDialog } from "./ThreadFolderRuleDialog";
import "../styles/thread-folders.css";

const FOLDER_DRAG_MIME = "application/x-octant-thread-folder";
const THREAD_DRAG_MIME = "application/x-octant-thread-id";

export interface ThreadFolderUndoNotice {
  readonly undoToken: string;
  readonly summary: string;
}

export interface ThreadFolderListProps {
  readonly folders: ReadonlyArray<ThreadFolder>;
  readonly memberships: ReadonlyArray<ThreadFolderMembership>;
  /** All open threads visible in this mode (including pinned and working for counts/indicators). */
  readonly threads: ReadonlyArray<SidebarActivityThread>;
  readonly lineageThreads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly projects: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly proposals: ReadonlyArray<ThreadFolderProposal>;
  readonly undoNotice?: ThreadFolderUndoNotice;
  readonly agentProposalsEnabled: boolean;
  readonly collapsedLimit: number;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly threadActions: ThreadListActions;
  readonly onSelectThread: SelectSidebarThread;
  readonly onRenameThread?: (threadId: string, title: string) => void;
  readonly onCreateFolder: (input: {
    readonly name: string;
    readonly icon: ThreadFolderIcon;
    readonly colour: ThreadFolderColour;
  }) => void;
  readonly onUpdateFolder: (input: {
    readonly folderId: ThreadFolderId;
    readonly name?: string;
    readonly icon?: ThreadFolderIcon;
    readonly colour?: ThreadFolderColour;
  }) => void;
  readonly onDeleteFolder: (folderId: ThreadFolderId) => void;
  readonly onTogglePinFolder: (folderId: ThreadFolderId, pinned: boolean) => void;
  readonly onMoveFolder: (folderId: ThreadFolderId, direction: ThreadFolderMoveDirection) => void;
  readonly onReorderFolders: (orderedFolderIds: ReadonlyArray<ThreadFolderId>) => void;
  readonly onAssignThread: (threadId: string, folderId: ThreadFolderId) => void;
  readonly onAssignThreads: (threadIds: ReadonlyArray<string>, folderId: ThreadFolderId) => void;
  readonly onUnassignThread: (threadId: string) => void;
  readonly onSaveFolderRule: (
    folderId: ThreadFolderId,
    rule: ThreadFolderRule | null,
    applyToExisting: boolean,
  ) => void;
  readonly onPreviewFolderRule: (
    folderId: ThreadFolderId,
    rule: ThreadFolderRule,
  ) => Promise<ThreadFolderRulePreviewResponse | undefined>;
  readonly onSuggestRelated: (
    folderId: ThreadFolderId,
  ) => Promise<ReadonlyArray<ThreadFolderRelatedSuggestion>>;
  readonly onApproveProposal: (
    proposal: ThreadFolderProposal,
    groups: ReadonlyArray<ThreadFolderProposalGroup>,
  ) => void;
  readonly onDismissProposal: (proposal: ThreadFolderProposal) => void;
  readonly onUndoProposal?: () => void;
  readonly onDismissUndoNotice?: () => void;
  readonly onAskAgentToOrganize?: () => void;
}

function threadNeedsAttention(thread: SidebarActivityThread): boolean {
  return (
    thread.attention === "follow-up" ||
    thread.attention === "unread" ||
    thread.followUp === true ||
    thread.unread === true
  );
}

function isDockedWorkingThread(thread: SidebarActivityThread): boolean {
  return thread.activity === "working" && thread.pinned !== true && thread.coordinator !== true;
}

export function ThreadFolderList(props: ThreadFolderListProps) {
  // One list drawn as Pinned, the folders and "Not in a folder": look-alike
  // titles are counted over all of it, so moving a thread to a folder or
  // pinning it changes no row's cut.
  const similar = useSimilarTitles(props.threads);
  return (
    <SimilarTitlesContext.Provider value={similar}>
      <ThreadFolders {...props} />
    </SimilarTitlesContext.Provider>
  );
}

function ThreadFolders(props: ThreadFolderListProps) {
  const draggingRow = useContext(SidebarThreadDragContext)?.draggingRow;
  const { folderMode } = props.threadActions;
  const allowsFolderDrop = !draggingRow || threadCanUseFolders(draggingRow, folderMode);
  const fileableTitles = useMemo(
    () =>
      new Map(
        props.threads
          .filter((thread) => threadCanUseFolders(thread, folderMode))
          .map((thread) => [thread.threadId, thread.title]),
      ),
    [folderMode, props.threads],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [renamingFolderId, setRenamingFolderId] = useState<ThreadFolderId | undefined>(undefined);
  const [customizingTarget, setCustomizingTarget] = useState<
    | { readonly mode: "create" }
    | { readonly mode: "edit"; readonly folder: ThreadFolder }
    | undefined
  >(undefined);
  const [ruleTarget, setRuleTarget] = useState<ThreadFolder | undefined>(undefined);
  const [relatedTarget, setRelatedTarget] = useState<ThreadFolder | undefined>(undefined);
  const [openMenuFolderId, setOpenMenuFolderId] = useState<string | undefined>(undefined);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | undefined>(undefined);
  const [dragOverUnfiled, setDragOverUnfiled] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const folderIdByThreadId = useMemo(
    () => new Map(props.memberships.map((entry) => [entry.threadId, String(entry.folderId)])),
    [props.memberships],
  );

  const pinnedThreads = useMemo(
    () => props.threads.filter((thread) => thread.pinned === true),
    [props.threads],
  );

  const { threadsByFolderId, allAssignedByFolderId, unfiledThreads } = useMemo(() => {
    const visibleByFolder = new Map<string, Array<SidebarActivityThread>>();
    const allByFolder = new Map<string, Array<SidebarActivityThread>>();
    const unfiled: Array<SidebarActivityThread> = [];
    const folderIds = new Set(props.folders.map((folder) => String(folder.id)));

    for (const thread of props.threads) {
      const assignedFolderId = threadCanUseFolders(thread, folderMode)
        ? folderIdByThreadId.get(thread.threadId)
        : undefined;
      const validFolderId =
        assignedFolderId !== undefined && folderIds.has(assignedFolderId)
          ? assignedFolderId
          : undefined;

      if (validFolderId !== undefined) {
        const allBucket = allByFolder.get(validFolderId);
        if (allBucket === undefined) allByFolder.set(validFolderId, [thread]);
        else allBucket.push(thread);
      }

      // Pinned threads stay in the top Pinned section; working threads stay on the Working shelf.
      if (thread.pinned === true || isDockedWorkingThread(thread)) continue;

      if (validFolderId !== undefined) {
        const visibleBucket = visibleByFolder.get(validFolderId);
        if (visibleBucket === undefined) visibleByFolder.set(validFolderId, [thread]);
        else visibleBucket.push(thread);
      } else {
        unfiled.push(thread);
      }
    }

    return {
      threadsByFolderId: visibleByFolder,
      allAssignedByFolderId: allByFolder,
      unfiledThreads: unfiled,
    };
  }, [folderIdByThreadId, folderMode, props.folders, props.threads]);

  const enrichedThreadActions = useMemo<ThreadListActions>(
    () => ({
      ...props.threadActions,
      folderMove: {
        folders: props.folders.map((folder) => ({ id: String(folder.id), name: folder.name })),
        folderIdForThread: (threadId) => folderIdByThreadId.get(threadId),
        onAssignFolder: (threadId, folderId) => {
          const target = props.folders.find((candidate) => String(candidate.id) === folderId);
          if (target !== undefined) props.onAssignThread(threadId, target.id);
        },
        onRemoveFromFolder: (threadId) => props.onUnassignThread(threadId),
      },
    }),
    [
      folderIdByThreadId,
      props.folders,
      props.onAssignThread,
      props.onUnassignThread,
      props.threadActions,
    ],
  );

  const toggleCollapsed = useCallback((folderId: string) => {
    setCollapsedIds((current) => {
      const next = new Set(current);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }, []);

  const setExpanded = useCallback((folderId: string, expanded: boolean) => {
    setCollapsedIds((current) => {
      const next = new Set(current);
      if (expanded) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }, []);

  const focusAdjacentItem = useCallback((currentElement: HTMLElement, delta: -1 | 1) => {
    const root = containerRef.current;
    if (root === null) return;
    const focusables = [
      ...root.querySelectorAll<HTMLElement>(
        "[data-folder-nav-item='true'], .sidebar-navigation__thread",
      ),
    ];
    const index = focusables.indexOf(currentElement);
    if (index === -1) return;
    const next = focusables[index + delta];
    next?.focus();
  }, []);

  const handleContainerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;

      if (event.key === "ArrowDown" && !event.altKey) {
        event.preventDefault();
        focusAdjacentItem(target, 1);
        return;
      }
      if (event.key === "ArrowUp" && !event.altKey) {
        event.preventDefault();
        focusAdjacentItem(target, -1);
        return;
      }
      if (event.key === "ArrowLeft" && target.matches(".sidebar-navigation__thread")) {
        const folderSection = target.closest<HTMLElement>("[data-thread-folder-id]");
        const headerTrigger = folderSection?.querySelector<HTMLElement>(
          "[data-folder-nav-item='true']",
        );
        if (headerTrigger !== null && headerTrigger !== undefined) {
          event.preventDefault();
          headerTrigger.focus();
        }
      }
    },
    [focusAdjacentItem],
  );

  const handleFolderHeaderKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, folder: ThreadFolder, collapsed: boolean) => {
      const key = String(folder.id);
      if (event.altKey && event.key === "ArrowUp") {
        event.preventDefault();
        props.onMoveFolder(folder.id, "up");
        setAnnouncement(`Moved folder ${folder.name} up.`);
        return;
      }
      if (event.altKey && event.key === "ArrowDown") {
        event.preventDefault();
        props.onMoveFolder(folder.id, "down");
        setAnnouncement(`Moved folder ${folder.name} down.`);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        if (collapsed) {
          setExpanded(key, true);
        } else {
          focusAdjacentItem(event.currentTarget, 1);
        }
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (!collapsed) {
          setExpanded(key, false);
        }
        return;
      }
      if (event.key === "F2") {
        event.preventDefault();
        setRenamingFolderId(folder.id);
        return;
      }
      if (event.key === "Delete") {
        event.preventDefault();
        props.onDeleteFolder(folder.id);
        setAnnouncement(`Deleted folder ${folder.name}. Threads returned to Not in a folder.`);
        return;
      }
      if ((event.shiftKey && event.key === "F10") || event.key === "ContextMenu") {
        event.preventDefault();
        setOpenMenuFolderId(key);
      }
    },
    [focusAdjacentItem, props, setExpanded],
  );

  const handleFolderAction = useCallback(
    (folder: ThreadFolder, action: string) => {
      switch (action) {
        case "pin":
          props.onTogglePinFolder(folder.id, !folder.pinned);
          return;
        case "rename":
          setRenamingFolderId(folder.id);
          return;
        case "customize":
          setCustomizingTarget({ mode: "edit", folder });
          return;
        case "rule":
          setRuleTarget(folder);
          return;
        case "rule-disable":
          if (folder.rule !== undefined) {
            props.onSaveFolderRule(folder.id, { ...folder.rule, enabled: false }, false);
          }
          return;
        case "related":
          setRelatedTarget(folder);
          return;
        case "move-up":
          props.onMoveFolder(folder.id, "up");
          return;
        case "move-down":
          props.onMoveFolder(folder.id, "down");
          return;
        case "delete":
          props.onDeleteFolder(folder.id);
          setAnnouncement(`Deleted folder ${folder.name}. Threads returned to Not in a folder.`);
          return;
      }
    },
    [props],
  );

  // A native drag carries only the ID. Another kind in the same list can
  // share it, even when only one of those rows can use this folder.
  const canDropThread = useCallback(
    (id: string) =>
      fileableTitles.has(id) &&
      props.threads.filter((thread) => thread.threadId === id).length === 1,
    [fileableTitles, props.threads],
  );

  const handleFolderDrop = useCallback(
    (event: DragEvent<HTMLElement>, targetFolder: ThreadFolder) => {
      event.preventDefault();
      setDragOverFolderId(undefined);
      const draggedFolderId = event.dataTransfer.getData(FOLDER_DRAG_MIME);
      if (draggedFolderId !== "" && draggedFolderId !== String(targetFolder.id)) {
        const ids = props.folders.map((folder) => folder.id);
        const fromIndex = ids.findIndex((id) => String(id) === draggedFolderId);
        const toIndex = ids.findIndex((id) => String(id) === String(targetFolder.id));
        if (fromIndex !== -1 && toIndex !== -1) {
          const moved = ids[fromIndex];
          if (moved !== undefined) {
            const reordered = [...ids];
            reordered.splice(fromIndex, 1);
            reordered.splice(toIndex, 0, moved);
            props.onReorderFolders(reordered);
          }
        }
        return;
      }
      const draggedThreadId = event.dataTransfer.getData(THREAD_DRAG_MIME);
      if (canDropThread(draggedThreadId)) {
        props.onAssignThread(draggedThreadId, targetFolder.id);
      }
    },
    [canDropThread, props],
  );

  const handleUnfiledDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      setDragOverUnfiled(false);
      const draggedThreadId = event.dataTransfer.getData(THREAD_DRAG_MIME);
      if (canDropThread(draggedThreadId)) {
        props.onUnassignThread(draggedThreadId);
      }
    },
    [canDropThread, props],
  );

  const projectNameForThread = useCallback(
    (thread: ChatThreadNavigationItem) =>
      props.projects.find((project) => project.id === thread.projectId)?.name,
    [props.projects],
  );

  return (
    <div
      aria-label="Thread folders"
      className="thread-folders"
      onKeyDown={handleContainerKeyDown}
      ref={containerRef}
      role="region"
    >
      <span aria-live="polite" className="sr-only">
        {announcement}
      </span>

      {props.undoNotice === undefined ? null : (
        <OctantToast
          {...(props.onUndoProposal === undefined
            ? {}
            : {
                action: {
                  label: "Undo",
                  onSelect: props.onUndoProposal,
                  inPlace: true,
                },
              })}
          detail={props.undoNotice.summary}
          leavesAfterMs={10_000}
          onDismiss={() => props.onDismissUndoNotice?.()}
          title="Threads organized into folders"
          tone="success"
        />
      )}

      {props.proposals.map((proposal) =>
        proposal.groups.every((group) => group.threadIds.every((id) => fileableTitles.has(id))) ? (
          <ThreadFolderProposalCard
            key={String(proposal.proposalId)}
            onApprove={(groups) => props.onApproveProposal(proposal, groups)}
            onDismiss={() => props.onDismissProposal(proposal)}
            proposal={proposal}
            threadTitleById={fileableTitles}
          />
        ) : null,
      )}

      {pinnedThreads.length === 0 ? null : (
        <section aria-label="Pinned" className="activity-group" data-sidebar-row-drop="pinned">
          <div className="project-section__header sidebar-section">
            <h2>Pinned</h2>
            <span className="thread-folder__count">{String(pinnedThreads.length)}</span>
          </div>
          <ProjectThreadRows
            actions={enrichedThreadActions}
            {...(props.activeThreadId === undefined
              ? {}
              : { activeThreadId: props.activeThreadId })}
            {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
            {...(props.onRenameThread === undefined
              ? {}
              : { onRenameThread: props.onRenameThread })}
            lineageThreads={props.lineageThreads}
            onSelectThread={props.onSelectThread}
            projectNameForThread={projectNameForThread}
            threads={pinnedThreads}
          />
        </section>
      )}

      {props.folders.length === 0 ? (
        <div className="thread-folders__empty" data-testid="thread-folders-empty">
          <h3 className="thread-folders__empty-title">Organize open threads into folders</h3>
          <p className="thread-folders__empty-copy">
            Group threads across Projects. Each thread belongs to at most one folder, and deleting a
            folder returns its threads to Not in a folder.
          </p>
          <div className="thread-folders__empty-actions">
            {props.agentProposalsEnabled && props.onAskAgentToOrganize !== undefined ? (
              <OctantButton
                onClick={props.onAskAgentToOrganize}
                size="sm"
                type="button"
                variant="secondary"
              >
                <Sparkles aria-hidden="true" size={16} />
                Ask an agent to organize
              </OctantButton>
            ) : null}
            <OctantButton
              onClick={() => setCustomizingTarget({ mode: "create" })}
              size="sm"
              type="button"
              variant="solid"
            >
              <Plus aria-hidden="true" size={16} />
              New folder
            </OctantButton>
          </div>
        </div>
      ) : (
        <>
          <div className="thread-folders__toolbar">
            <span className="thread-folders__toolbar-label">Folders</span>
            <div className="thread-folders__toolbar-actions">
              {props.agentProposalsEnabled && props.onAskAgentToOrganize !== undefined ? (
                <OctantIconButton
                  label="Ask an agent to organize"
                  onClick={props.onAskAgentToOrganize}
                  size="icon-sm"
                  title="Ask an agent to organize"
                  type="button"
                  variant="ghost"
                >
                  <Sparkles aria-hidden="true" size={16} />
                </OctantIconButton>
              ) : null}
              <OctantIconButton
                label="New folder"
                onClick={() => setCustomizingTarget({ mode: "create" })}
                size="icon-sm"
                title="New folder"
                type="button"
                variant="ghost"
              >
                <FolderPlus aria-hidden="true" size={16} />
              </OctantIconButton>
            </div>
          </div>

          {props.folders.map((folder, index) => {
            const key = String(folder.id);
            const collapsed = collapsedIds.has(key);
            const panelId = `thread-folder-panel-${key}`;
            const visibleRows = threadsByFolderId.get(key) ?? [];
            const allAssigned = allAssignedByFolderId.get(key) ?? [];
            const totalCount = allAssigned.length;
            const hasAttention = allAssigned.some(threadNeedsAttention);
            const hasWorking = allAssigned.some((thread) => thread.activity === "working");
            const prevFolder = props.folders[index - 1];
            const nextFolder = props.folders[index + 1];
            const canMoveUp = prevFolder !== undefined && prevFolder.pinned === folder.pinned;
            const canMoveDown = nextFolder !== undefined && nextFolder.pinned === folder.pinned;
            const isRenaming = renamingFolderId !== undefined && String(renamingFolderId) === key;

            const folderAriaLabel = [
              folder.name,
              `${String(totalCount)} ${totalCount === 1 ? "thread" : "threads"}`,
              ...(hasAttention ? ["needs you"] : []),
              ...(hasWorking ? ["working"] : []),
            ].join(", ");

            return (
              <section
                aria-label={folder.name}
                className="thread-folder"
                data-drag-over={dragOverFolderId === key ? "true" : undefined}
                data-folder-state={collapsed ? "closed" : "open"}
                data-sidebar-row-drop={allowsFolderDrop ? `folder:${key}` : "blocked"}
                data-sidebar-row-drop-label={folder.name}
                data-thread-folder-id={key}
                key={key}
                onDragLeave={() => {
                  setDragOverFolderId((current) => (current === key ? undefined : current));
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOverFolderId(key);
                }}
                onDrop={(event) => handleFolderDrop(event, folder)}
              >
                <OctantContextMenuRoot>
                  <OctantContextMenuTrigger
                    render={
                      <div
                        className="thread-folder__header"
                        draggable={!isRenaming}
                        onDragStart={(event) => {
                          event.dataTransfer.setData(FOLDER_DRAG_MIME, key);
                          event.dataTransfer.effectAllowed = "move";
                        }}
                      >
                        {isRenaming ? (
                          <div className="thread-folder__trigger">
                            <ThreadFolderMark colour={folder.colour} icon={folder.icon} />
                            <ThreadRenameField
                              label={`Rename folder ${folder.name}`}
                              onCancel={() => setRenamingFolderId(undefined)}
                              onRename={(nextName) => {
                                props.onUpdateFolder({ folderId: folder.id, name: nextName });
                                setRenamingFolderId(undefined);
                              }}
                              title={folder.name}
                            />
                          </div>
                        ) : (
                          <OctantButton
                            aria-controls={collapsed ? undefined : panelId}
                            aria-expanded={!collapsed}
                            aria-label={folderAriaLabel}
                            className="thread-folder__trigger window-no-drag"
                            data-folder-nav-item="true"
                            onClick={() => toggleCollapsed(key)}
                            onKeyDown={(event) =>
                              handleFolderHeaderKeyDown(event, folder, collapsed)
                            }
                            type="button"
                            variant="bare"
                          >
                            <ChevronRight
                              aria-hidden="true"
                              className="thread-folder__chevron"
                              size={12}
                            />
                            <ThreadFolderMark colour={folder.colour} icon={folder.icon} />
                            <span className="thread-folder__name">{folder.name}</span>
                            <span className="thread-folder__indicators">
                              {folder.pinned ? (
                                <Pin
                                  aria-hidden="true"
                                  className="thread-folder__pin-icon"
                                  size={12}
                                />
                              ) : null}
                              {collapsed && hasAttention ? (
                                <OctantStatusDot small tone="warning" />
                              ) : null}
                              {collapsed && hasWorking ? (
                                <OctantSpinner
                                  label={`${folder.name} has working threads`}
                                  size={16}
                                />
                              ) : null}
                              <span className="thread-folder__count">{String(totalCount)}</span>
                            </span>
                          </OctantButton>
                        )}
                        <OctantMenuRoot
                          onOpenChange={(open) => {
                            setOpenMenuFolderId(open ? key : undefined);
                          }}
                          open={openMenuFolderId === key}
                        >
                          <OctantMenuTrigger
                            aria-label={`Actions for ${folder.name}`}
                            className="thread-folder__menu-trigger window-no-drag"
                            title={`Actions for ${folder.name}`}
                          >
                            <Ellipsis aria-hidden="true" size={16} />
                          </OctantMenuTrigger>
                          <OctantMenuPortal>
                            <OctantMenuPositioner align="end" side="bottom">
                              <OctantMenuPopup aria-label={`Actions for ${folder.name}`}>
                                <OctantMenuGroup>
                                  <OctantMenuItem onClick={() => handleFolderAction(folder, "pin")}>
                                    {folder.pinned ? (
                                      <PinOff aria-hidden="true" size={16} />
                                    ) : (
                                      <Pin aria-hidden="true" size={16} />
                                    )}
                                    {folder.pinned ? "Unpin folder" : "Pin folder"}
                                  </OctantMenuItem>
                                  <OctantMenuItem
                                    onClick={() => handleFolderAction(folder, "rename")}
                                  >
                                    <Pencil aria-hidden="true" size={16} />
                                    Rename
                                  </OctantMenuItem>
                                  <OctantMenuItem
                                    onClick={() => handleFolderAction(folder, "customize")}
                                  >
                                    <Palette aria-hidden="true" size={16} />
                                    Customize…
                                  </OctantMenuItem>
                                </OctantMenuGroup>
                                <OctantMenuSeparator />
                                <OctantMenuGroup>
                                  <OctantMenuSub>
                                    <OctantMenuSubTrigger>
                                      <SlidersHorizontal aria-hidden="true" size={16} />
                                      Collect new threads
                                    </OctantMenuSubTrigger>
                                    <OctantMenuPortal>
                                      <OctantMenuPositioner side="right">
                                        <OctantMenuSubPopup>
                                          <OctantMenuItem
                                            onClick={() => handleFolderAction(folder, "rule")}
                                          >
                                            Configure rule…
                                          </OctantMenuItem>
                                          {folder.rule?.enabled === true ? (
                                            <OctantMenuItem
                                              onClick={() =>
                                                handleFolderAction(folder, "rule-disable")
                                              }
                                            >
                                              Pause rule
                                            </OctantMenuItem>
                                          ) : null}
                                        </OctantMenuSubPopup>
                                      </OctantMenuPositioner>
                                    </OctantMenuPortal>
                                  </OctantMenuSub>
                                  <OctantMenuItem
                                    onClick={() => handleFolderAction(folder, "related")}
                                  >
                                    <Sparkles aria-hidden="true" size={16} />
                                    Add related threads…
                                  </OctantMenuItem>
                                </OctantMenuGroup>
                                <OctantMenuSeparator />
                                <OctantMenuGroup>
                                  <OctantMenuItem
                                    disabled={!canMoveUp}
                                    onClick={() => handleFolderAction(folder, "move-up")}
                                  >
                                    <ArrowUp aria-hidden="true" size={16} />
                                    Move up
                                  </OctantMenuItem>
                                  <OctantMenuItem
                                    disabled={!canMoveDown}
                                    onClick={() => handleFolderAction(folder, "move-down")}
                                  >
                                    <ArrowDown aria-hidden="true" size={16} />
                                    Move down
                                  </OctantMenuItem>
                                </OctantMenuGroup>
                                <OctantMenuSeparator />
                                <OctantMenuItem
                                  onClick={() => handleFolderAction(folder, "delete")}
                                >
                                  <Trash2 aria-hidden="true" size={16} />
                                  Delete folder
                                </OctantMenuItem>
                              </OctantMenuPopup>
                            </OctantMenuPositioner>
                          </OctantMenuPortal>
                        </OctantMenuRoot>
                      </div>
                    }
                  />
                  <OctantContextMenuContent aria-label={`Folder actions for ${folder.name}`}>
                    <OctantContextMenuGroup>
                      <OctantContextMenuItem
                        label={folder.pinned ? "Unpin folder" : "Pin folder"}
                        onClick={() => handleFolderAction(folder, "pin")}
                      >
                        {folder.pinned ? "Unpin folder" : "Pin folder"}
                      </OctantContextMenuItem>
                      <OctantContextMenuItem
                        label="Rename"
                        onClick={() => handleFolderAction(folder, "rename")}
                      >
                        Rename
                      </OctantContextMenuItem>
                      <OctantContextMenuItem
                        label="Customize…"
                        onClick={() => handleFolderAction(folder, "customize")}
                      >
                        Customize…
                      </OctantContextMenuItem>
                    </OctantContextMenuGroup>
                    <OctantContextMenuSeparator />
                    <OctantContextMenuGroup>
                      <OctantContextMenuSub>
                        <OctantContextMenuSubTrigger label="Collect new threads">
                          Collect new threads
                        </OctantContextMenuSubTrigger>
                        <OctantContextMenuSubContent>
                          <OctantContextMenuItem
                            label="Configure rule…"
                            onClick={() => handleFolderAction(folder, "rule")}
                          >
                            Configure rule…
                          </OctantContextMenuItem>
                          {folder.rule?.enabled === true ? (
                            <OctantContextMenuItem
                              label="Pause rule"
                              onClick={() => handleFolderAction(folder, "rule-disable")}
                            >
                              Pause rule
                            </OctantContextMenuItem>
                          ) : null}
                        </OctantContextMenuSubContent>
                      </OctantContextMenuSub>
                      <OctantContextMenuItem
                        label="Add related threads…"
                        onClick={() => handleFolderAction(folder, "related")}
                      >
                        Add related threads…
                      </OctantContextMenuItem>
                    </OctantContextMenuGroup>
                    <OctantContextMenuSeparator />
                    <OctantContextMenuGroup>
                      <OctantContextMenuItem
                        disabled={!canMoveUp}
                        label="Move up"
                        onClick={() => handleFolderAction(folder, "move-up")}
                      >
                        Move up
                      </OctantContextMenuItem>
                      <OctantContextMenuItem
                        disabled={!canMoveDown}
                        label="Move down"
                        onClick={() => handleFolderAction(folder, "move-down")}
                      >
                        Move down
                      </OctantContextMenuItem>
                    </OctantContextMenuGroup>
                    <OctantContextMenuSeparator />
                    <OctantContextMenuItem
                      label="Delete folder"
                      onClick={() => handleFolderAction(folder, "delete")}
                    >
                      Delete folder
                    </OctantContextMenuItem>
                  </OctantContextMenuContent>
                </OctantContextMenuRoot>

                {collapsed ? null : (
                  <div className="thread-folder__rows" id={panelId}>
                    <ProjectThreadRows
                      actions={enrichedThreadActions}
                      {...(props.activeThreadId === undefined
                        ? {}
                        : { activeThreadId: props.activeThreadId })}
                      collapsedLimit={props.collapsedLimit}
                      {...(props.openThreadIds === undefined
                        ? {}
                        : { openThreadIds: props.openThreadIds })}
                      {...(props.onRenameThread === undefined
                        ? {}
                        : { onRenameThread: props.onRenameThread })}
                      lineageThreads={props.lineageThreads}
                      onSelectThread={props.onSelectThread}
                      projectNameForThread={projectNameForThread}
                      threads={visibleRows}
                    />
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}

      <section
        aria-label="Not in a folder"
        className="thread-folder"
        data-drag-over={dragOverUnfiled ? "true" : undefined}
        data-sidebar-row-drop={allowsFolderDrop ? "unfiled-folder" : "blocked"}
        onDragLeave={() => setDragOverUnfiled(false)}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOverUnfiled(true);
        }}
        onDrop={handleUnfiledDrop}
      >
        <div className="project-section__header sidebar-section">
          <h2>Not in a folder</h2>
          <span className="thread-folder__count">{String(unfiledThreads.length)}</span>
        </div>
        {unfiledThreads.length === 0 ? null : (
          <ProjectThreadRows
            actions={enrichedThreadActions}
            {...(props.activeThreadId === undefined
              ? {}
              : { activeThreadId: props.activeThreadId })}
            collapsedLimit={props.collapsedLimit}
            {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
            {...(props.onRenameThread === undefined
              ? {}
              : { onRenameThread: props.onRenameThread })}
            lineageThreads={props.lineageThreads}
            onSelectThread={props.onSelectThread}
            projectNameForThread={projectNameForThread}
            threads={unfiledThreads}
          />
        )}
      </section>

      {customizingTarget === undefined ? null : (
        <ThreadFolderCustomizeDialog
          {...(customizingTarget.mode === "edit" ? { folder: customizingTarget.folder } : {})}
          onClose={() => setCustomizingTarget(undefined)}
          onSave={(value) => {
            if (customizingTarget.mode === "create") {
              props.onCreateFolder(value);
            } else {
              props.onUpdateFolder({
                folderId: customizingTarget.folder.id,
                name: value.name,
                icon: value.icon,
                colour: value.colour,
              });
            }
            setCustomizingTarget(undefined);
          }}
          open
        />
      )}

      {ruleTarget === undefined ? null : (
        <ThreadFolderRuleDialog
          folder={ruleTarget}
          onClose={() => setRuleTarget(undefined)}
          onPreviewRule={(rule) => props.onPreviewFolderRule(ruleTarget.id, rule)}
          onSave={(rule, applyToExisting) => {
            props.onSaveFolderRule(ruleTarget.id, rule, applyToExisting);
            setRuleTarget(undefined);
          }}
          open
          projects={props.projects}
          threadTitleById={fileableTitles}
        />
      )}

      {relatedTarget === undefined ? null : (
        <ThreadFolderRelatedDialog
          folder={relatedTarget}
          onClose={() => setRelatedTarget(undefined)}
          onConfirmAdd={(threadIds) => {
            const allowed = threadIds.filter((id) => fileableTitles.has(id));
            if (allowed.length > 0) props.onAssignThreads(allowed, relatedTarget.id);
            setRelatedTarget(undefined);
          }}
          onLoadSuggestions={async () =>
            (await props.onSuggestRelated(relatedTarget.id)).filter((row) =>
              fileableTitles.has(row.threadId),
            )
          }
          open
          threadTitleById={fileableTitles}
        />
      )}
    </div>
  );
}
