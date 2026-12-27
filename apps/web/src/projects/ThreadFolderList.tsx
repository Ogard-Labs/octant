import {
  useCallback,
  useContext,
  useMemo,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import type { ThreadFolderProposal } from "@octant/contracts/thread-folders";
import { threadFolderList } from "@octant/domain/thread-folder-catalog";
import {
  isListedWorking,
  PINNED_GROUP_ID,
  type SidebarActivityThread,
} from "../shell/activityViewModel";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import { SidebarFoldRow, SidebarGroup } from "../shell/SidebarGroup";
import { UNFILED_GROUP_ID, useListFolds } from "../shell/sidebarFolds";
import { SidebarThreadDragContext } from "../shell/useWorkspaceTabDrag";
import {
  ArrowDown,
  ArrowUp,
  Ellipsis,
  Palette,
  Pencil,
  Pin,
  PinOff,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  type IconComponent,
} from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantContextMenuContent,
  OctantContextMenuGroup,
  OctantContextMenuItem,
  OctantContextMenuRoot,
  OctantContextMenuTrigger,
} from "../ui/base/OctantContextMenu";
import {
  OctantMenuGroup,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { ProjectStatusMarks } from "./ProjectSidebarSection";
import { ProjectThreadRows, SimilarTitlesContext, useSimilarTitles } from "./ProjectThreadList";
import { projectThreadRowKey } from "./projectThreadGrouping";
import { ThreadRenameField } from "./ThreadRenameField";
import type { SelectSidebarThread, ThreadListActions } from "./mergeThreadRowActions";
import type { GroupThread, ThreadGroup, ThreadGroupsController } from "./threadGroupStore";
import { ThreadFolderCustomizeDialog } from "./ThreadFolderCustomizeDialog";
import { ThreadFolderMark } from "./threadFolderIcons";
import { ThreadFolderProposalCard } from "./ThreadFolderProposalCard";
import { ThreadFolderRelatedDialog } from "./ThreadFolderRelatedDialog";
import { ThreadFolderRuleDialog } from "./ThreadFolderRuleDialog";
import "../styles/thread-folders.css";

const GROUP_DRAG_MIME = "application/x-octant-thread-group";

export interface ThreadFolderListProps {
  readonly groups: ThreadGroupsController;
  /** Every open thread the sidebar lists, pinned and working ones too. */
  readonly threads: ReadonlyArray<SidebarActivityThread>;
  readonly lineageThreads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly projects: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly collapsedLimit: number;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly threadActions: ThreadListActions;
  readonly onSelectThread: SelectSidebarThread;
  readonly onRenameThread?: (threadId: string, title: string) => void;
  /** Absent while agents may not suggest groups. */
  readonly onAskAgentToOrganize?: () => void;
}

interface GroupCommand {
  readonly label: string;
  readonly Icon: IconComponent;
  readonly run: () => void;
  readonly disabled?: boolean;
}

/** The thread as a group holds it; a Tools off conversation is in none. */
function groupThread(thread: ChatThreadNavigationItem): GroupThread | undefined {
  const { mode, threadId, toolsOff } = thread;
  return mode === undefined || toolsOff === true ? undefined : { mode, threadId };
}

/** One id can name a Code thread and another kind's, so a title is found by both. */
const titleKey = ({ mode, threadId }: GroupThread) => `${threadFolderList(mode)}:${threadId}`;

/** The titles of the threads a group can hold. */
function useThreadTitles(threads: ReadonlyArray<ChatThreadNavigationItem>) {
  const titles = useMemo(
    () =>
      new Map(
        threads.flatMap((thread) => {
          const place = groupThread(thread);
          return place === undefined ? [] : [[titleKey(place), thread.title] as const];
        }),
      ),
    [threads],
  );
  return useCallback((thread: GroupThread) => titles.get(titleKey(thread)), [titles]);
}

export function ThreadFolderList(props: ThreadFolderListProps) {
  // One list drawn as Pinned, the groups and "Ungrouped": look-alike
  // titles are counted over all of it, so moving a thread to a group or
  // pinning it changes no row's cut.
  const similar = useSimilarTitles(props.threads);
  return (
    <SimilarTitlesContext.Provider value={similar}>
      <ThreadGroups {...props} />
    </SimilarTitlesContext.Provider>
  );
}

function ThreadGroups(props: ThreadFolderListProps) {
  const { activeThreadId, groups, projects } = props;
  const folds = useListFolds();
  const dragging = useContext(SidebarThreadDragContext)?.draggingRow != null;
  const titleOf = useThreadTitles(props.threads);
  const [renamingId, setRenamingId] = useState<string>();
  const [dialog, setDialog] = useState<{
    readonly kind: "look" | "rule" | "related";
    readonly group: ThreadGroup;
  }>();
  const [openMenuId, setOpenMenuId] = useState<string>();
  const [dragOverId, setDragOverId] = useState<string>();
  const [announcement, setAnnouncement] = useState("");

  const { pinned, listed, held, ungrouped } = useMemo(() => {
    const pinned: Array<SidebarActivityThread> = [];
    const listed = new Map<ThreadGroup, Array<SidebarActivityThread>>();
    const held = new Map<ThreadGroup, Array<SidebarActivityThread>>();
    const ungrouped: Array<SidebarActivityThread> = [];
    const add = (to: typeof listed, group: ThreadGroup, thread: SidebarActivityThread) => {
      const rows = to.get(group);
      if (rows === undefined) to.set(group, [thread]);
      else rows.push(thread);
    };
    for (const thread of props.threads) {
      const place = groupThread(thread);
      const group = place === undefined ? undefined : groups.groupOf(place);
      if (group !== undefined) add(held, group, thread);
      // Pinned threads stand at the top and working ones on the Working shelf.
      if (thread.pinned === true) pinned.push(thread);
      else if (isListedWorking(thread)) continue;
      else if (group === undefined) ungrouped.push(thread);
      else add(listed, group, thread);
    }
    return { pinned, listed, held, ungrouped };
  }, [groups, props.threads]);

  const projectNameForThread = useCallback(
    (thread: ChatThreadNavigationItem) =>
      projects.find((project) => project.id === thread.projectId)?.name,
    [projects],
  );

  /** A group's rows; folded, the one the window has open, as under a folded Project. */
  const rows = (
    threads: ReadonlyArray<SidebarActivityThread>,
    folded: boolean,
    takesDrops = false,
  ) => (
    <ProjectThreadRows
      actions={props.threadActions}
      {...(activeThreadId === undefined ? {} : { activeThreadId })}
      collapsedLimit={props.collapsedLimit}
      {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
      {...(props.onRenameThread === undefined ? {} : { onRenameThread: props.onRenameThread })}
      lineageThreads={props.lineageThreads}
      onSelectThread={props.onSelectThread}
      projectNameForThread={projectNameForThread}
      {...(takesDrops ? { takesDrops } : {})}
      threads={
        folded
          ? threads.filter((thread) => projectThreadRowKey(thread) === activeThreadId)
          : threads
      }
    />
  );

  const move = (group: ThreadGroup, direction: "up" | "down") => {
    void groups.moveGroup(group.id, direction);
    setAnnouncement(`Moved group ${group.name} ${direction}.`);
  };
  const remove = (group: ThreadGroup) => {
    void groups.deleteGroup(group.id);
    setAnnouncement(`Deleted group ${group.name}. Its threads are in Ungrouped.`);
  };

  const commandsFor = (
    group: ThreadGroup,
    index: number,
  ): ReadonlyArray<ReadonlyArray<GroupCommand>> => [
    [
      { label: "Rename", Icon: Pencil, run: () => setRenamingId(group.id) },
      { label: "Customize…", Icon: Palette, run: () => setDialog({ kind: "look", group }) },
      {
        label: group.pinned ? "Unpin group" : "Pin group",
        Icon: group.pinned ? PinOff : Pin,
        run: () => void groups.pinGroup(group.id, !group.pinned),
      },
    ],
    [
      {
        label: "Collect new threads…",
        Icon: SlidersHorizontal,
        run: () => setDialog({ kind: "rule", group }),
      },
      {
        label: "Add related threads…",
        Icon: Sparkles,
        run: () => setDialog({ kind: "related", group }),
      },
    ],
    [
      {
        label: "Move up",
        Icon: ArrowUp,
        disabled: groups.groups[index - 1]?.pinned !== group.pinned,
        run: () => move(group, "up"),
      },
      {
        label: "Move down",
        Icon: ArrowDown,
        disabled: groups.groups[index + 1]?.pinned !== group.pinned,
        run: () => move(group, "down"),
      },
    ],
    [{ label: "Delete group", Icon: Trash2, run: () => remove(group) }],
  ];

  const headerKeyDown = (event: KeyboardEvent<HTMLElement>, group: ThreadGroup) => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches(".sidebar-fold")) return;
    if (event.altKey && event.key === "ArrowUp") move(group, "up");
    else if (event.altKey && event.key === "ArrowDown") move(group, "down");
    else if (event.key === "F2") setRenamingId(group.id);
    else if (event.key === "Delete") remove(group);
    else if ((event.shiftKey && event.key === "F10") || event.key === "ContextMenu")
      setOpenMenuId(group.id);
    else return;
    event.preventDefault();
  };

  // Threads are dragged with the pointer, by the sidebar's own row drag. Only
  // a group's header is a native drag, and only to put the groups in order.
  const dropGroup = (event: DragEvent<HTMLElement>, target: ThreadGroup) => {
    event.preventDefault();
    setDragOverId(undefined);
    const ids = groups.groups.map(({ id }) => id);
    const from = ids.indexOf(event.dataTransfer.getData(GROUP_DRAG_MIME));
    const to = ids.indexOf(target.id);
    if (from === -1 || from === to) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    void groups.reorderGroups(ids);
  };

  const groupSection = (group: ThreadGroup, index: number) => {
    const { id, name } = group;
    const folded = folds.folded(id);
    const panelId = `thread-folder-panel-${id}`;
    const all = held.get(group) ?? [];
    const commands = commandsFor(group, index);
    const doneNaming = () => {
      setRenamingId(undefined);
      groups.doneNaming();
    };
    const mark = <ThreadFolderMark colour={group.colour} icon={group.icon} />;
    return (
      <section
        aria-label={name}
        className="thread-folder"
        data-drag-over={dragOverId === id ? "true" : undefined}
        data-group={id}
        data-sidebar-row-drop={`group:${id}`}
        key={id}
        onDragLeave={() => setDragOverId((current) => (current === id ? undefined : current))}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(GROUP_DRAG_MIME)) return;
          event.preventDefault();
          setDragOverId(id);
        }}
        onDrop={(event) => dropGroup(event, group)}
      >
        {(renamingId ?? groups.unnamedGroupId) === id ? (
          <div className="thread-folder__naming">
            {mark}
            <ThreadRenameField
              label={`Rename group ${name}`}
              onCancel={doneNaming}
              onRename={(next) => {
                void groups.updateGroup(id, { name: next });
                doneNaming();
              }}
              title={name}
            />
          </div>
        ) : (
          <OctantContextMenuRoot>
            <OctantContextMenuTrigger
              render={
                <div
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(GROUP_DRAG_MIME, id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onKeyDown={(event) => headerKeyDown(event, group)}
                />
              }
            >
              <SidebarFoldRow
                controls={panelId}
                count={all.length}
                folded={folded}
                name={name}
                onFold={(next) => folds.setFolded([id], next)}
                trailing={
                  <>
                    {folded ? <ProjectStatusMarks projectName={name} threads={all} /> : null}
                    <OctantMenuRoot
                      onOpenChange={(open) => setOpenMenuId(open ? id : undefined)}
                      open={openMenuId === id}
                    >
                      <OctantMenuTrigger
                        aria-label={`Actions for ${name}`}
                        className="project-row__action project-row__action--icon inline-flex items-center justify-center window-no-drag"
                        render={<OctantButton size="icon-sm" variant="ghost" />}
                      >
                        <Ellipsis aria-hidden="true" size={16} />
                      </OctantMenuTrigger>
                      <OctantMenuPortal>
                        <OctantMenuPositioner align="end" side="bottom">
                          <OctantMenuPopup aria-label={`Actions for ${name}`}>
                            {commands.map((items) => (
                              <OctantMenuGroup key={items[0]?.label}>
                                {items.map(({ Icon, disabled, label, run }) => (
                                  <OctantMenuItem
                                    disabled={disabled === true}
                                    key={label}
                                    onClick={run}
                                  >
                                    <Icon aria-hidden="true" size={16} />
                                    {label}
                                  </OctantMenuItem>
                                ))}
                              </OctantMenuGroup>
                            ))}
                          </OctantMenuPopup>
                        </OctantMenuPositioner>
                      </OctantMenuPortal>
                    </OctantMenuRoot>
                  </>
                }
              >
                {mark}
                <span className="project-row__copy">
                  <span>{name}</span>
                </span>
              </SidebarFoldRow>
            </OctantContextMenuTrigger>
            <OctantContextMenuContent aria-label={`Group actions for ${name}`}>
              {commands.map((items) => (
                <OctantContextMenuGroup key={items[0]?.label}>
                  {items.map(({ disabled, label, run }) => (
                    <OctantContextMenuItem
                      disabled={disabled === true}
                      key={label}
                      label={label}
                      onClick={run}
                    >
                      {label}
                    </OctantContextMenuItem>
                  ))}
                </OctantContextMenuGroup>
              ))}
            </OctantContextMenuContent>
          </OctantContextMenuRoot>
        )}
        <div className="thread-folder__rows" id={panelId}>
          {rows(listed.get(group) ?? [], folded)}
        </div>
      </section>
    );
  };

  return (
    <div aria-label="Thread groups" className="activity-nav" role="region">
      <span aria-live="polite" className="sr-only">
        {announcement}
      </span>
      {pinned.length === 0 ? null : (
        <SidebarGroup
          count={pinned.length}
          dropZone="pinned"
          foldedMarks={<ProjectStatusMarks threads={pinned} />}
          folds={folds}
          id={PINNED_GROUP_ID}
          label="Pinned"
        >
          {(folded) => rows(pinned, folded)}
        </SidebarGroup>
      )}
      {groups.groups.length === 0 ? (
        <div className="thread-folders__empty" data-testid="thread-folders-empty">
          <h3 className="thread-folders__empty-title">Drag a thread onto another to group them</h3>
          <p className="thread-folders__empty-copy">
            A group can hold any kind of thread, from any Project. The threads stay where they are.
          </p>
          <div className="thread-folders__empty-actions">
            {props.onAskAgentToOrganize === undefined ? null : (
              <OctantButton
                onClick={props.onAskAgentToOrganize}
                size="sm"
                type="button"
                variant="secondary"
              >
                <Sparkles aria-hidden="true" size={16} />
                Ask an agent to organize
              </OctantButton>
            )}
            <OctantButton
              onClick={() => void groups.groupThreads([])}
              size="sm"
              type="button"
              variant="secondary"
            >
              <Plus aria-hidden="true" size={16} />
              New group
            </OctantButton>
          </div>
        </div>
      ) : (
        <div className="thread-folders">{groups.groups.map(groupSection)}</div>
      )}
      {ungrouped.length === 0 ? (
        dragging ? (
          <div
            aria-hidden="true"
            className="sidebar-row-drop-slot"
            data-sidebar-row-drop="ungrouped"
          >
            Ungrouped
          </div>
        ) : null
      ) : (
        <SidebarGroup
          count={ungrouped.length}
          dropZone="ungrouped"
          foldedMarks={<ProjectStatusMarks threads={ungrouped} />}
          folds={folds}
          id={UNFILED_GROUP_ID}
          label="Ungrouped"
        >
          {(folded) => rows(ungrouped, folded, true)}
        </SidebarGroup>
      )}

      {dialog?.kind === "look" ? (
        <ThreadFolderCustomizeDialog
          group={dialog.group}
          onClose={() => setDialog(undefined)}
          onSave={(look) => {
            void groups.updateGroup(dialog.group.id, look);
            setDialog(undefined);
          }}
          open
        />
      ) : null}
      {dialog?.kind === "rule" ? (
        <ThreadFolderRuleDialog
          group={dialog.group}
          onClose={() => setDialog(undefined)}
          onPreviewRule={groups.previewRule}
          onSave={(rule, applyToExisting) => {
            void groups.saveRule(dialog.group.id, rule, applyToExisting);
            setDialog(undefined);
          }}
          open
          projects={projects}
          titleOf={titleOf}
        />
      ) : null}
      {dialog?.kind === "related" ? (
        <ThreadFolderRelatedDialog
          group={dialog.group}
          onClose={() => setDialog(undefined)}
          onConfirmAdd={(threads) => {
            void groups.fileThreads(threads, dialog.group.id);
            setDialog(undefined);
          }}
          onLoadSuggestions={groups.suggestRelated}
          open
          titleOf={titleOf}
        />
      ) : null}
    </div>
  );
}

/** The groupings agents have asked for, over whichever list the sidebar shows. */
export function ThreadGroupProposals(props: {
  readonly groups: ThreadGroupsController;
  /** Every thread the sidebar knows, for the titles. */
  readonly threads: ReadonlyArray<ChatThreadNavigationItem>;
}) {
  const { groups } = props;
  const titleOf = useThreadTitles(props.threads);
  return groups.proposals.map((proposal: ThreadFolderProposal) => (
    <ThreadFolderProposalCard
      key={String(proposal.proposalId)}
      onApprove={(approved) => void groups.approveProposal(proposal, approved)}
      onDismiss={() => void groups.dismissProposal(proposal)}
      proposal={proposal}
      titleOf={(threadId) => titleOf({ mode: proposal.mode, threadId })}
    />
  ));
}
