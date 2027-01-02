import {
  createContext,
  lazy,
  memo,
  Suspense,
  useCallback,
  cloneElement,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { threadRowShortAge, threadWakeTitle } from "./threadRowShortAge";
import { snoozeRow, threadRowRestState } from "./threadRowRest";
import { pointerAtRest, watchPointerRest } from "./pointerRest";
import { SidebarSelectionContext } from "./sidebarSelection";
import type { ComponentType, ReactElement, ReactNode } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  Archive,
  Ban,
  BellRing,
  ChevronRight,
  Check,
  CircleCheck,
  Clock,
  FolderInput,
  FolderPlus,
  GitBranch,
  GitFork,
  GitPullRequest,
  type IconComponent,
  Ellipsis,
  MessageSquare,
  Pin,
  PinOff,
  RotateCcw,
  Undo2,
  Worktree,
} from "../ui/icons";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import type { TimestampFormatPreference } from "../theme/timestampFormat";
import { useSnoozeDialog } from "./ThreadSnooze";
import { answerThreadRowAsk, ThreadRowAskContext } from "./threadRowAsk";
import {
  threadRowActivity,
  threadRowStatusInput,
  type ThreadNavigationItem,
} from "../shell/navigationModel";
import {
  morePullRequestsThanTheFirst,
  NO_THREAD_ROW_COUNTS,
  threadRowCounts,
  THREAD_ROW_MENU_INLINE_PULL_REQUESTS,
  threadRowPullRequestDestinations,
} from "./threadRowPullRequests";
import {
  mergeThreadRowActions,
  selectThreadFromRow,
  type SelectSidebarThread,
  type ThreadListActions,
} from "./mergeThreadRowActions";
import { SidebarThreadDragContext } from "../shell/useWorkspaceTabDrag";
import { coordinatorDropTarget, threadRowFileDrop } from "./sidebarRowDrop";
import { LazyPartBoundary } from "../shell/windowNotice";
import { SidebarThreadTabsContext } from "../shell/sidebarThreadTabs";
import { useSidebarRowLayout, useSidebarRowProperties } from "../shell/sidebarRowProperties";
import { sidebarRowLayoutHasField } from "@octant/domain";
import {
  coordinatorOwnerKey,
  groupCoordinatorThreads,
  groupThreadsByCheckout,
  nestFollowUpThreads,
  projectThreadRowKey,
  sidebarThreadKey,
  type CheckoutThreadGroup,
  type CoordinatorThreadGroup,
} from "./projectThreadGrouping";
import { readFoldedCoordinators, writeFoldedCoordinators } from "../shell/activityViewModel";
import { useMinuteClock } from "./minuteClock";
import { FollowUpLineageContext } from "../followUps/followUpLineage";
import {
  SidebarThreadRowContent,
  sidebarRowOpensOnTitle,
  sidebarRowShowsComputer,
  sidebarThreadRowLabel,
  similarTitles,
} from "./SidebarThreadRowContent";
import {
  NO_THREAD_ROW_STATE,
  threadRowState,
  threadRowTime,
  threadStatusCount,
} from "./threadRowState";
import {
  useMaskedProgressLine,
  useThreadRowEnvironment,
  useWorkingRowLine,
} from "./useWorkingRowLine";
import { THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import { StatusMark } from "../ui/StatusMark";
import { ThreadRenameField } from "./ThreadRenameField";
import {
  ThreadCoordinatorMenuItems,
  threadCoordinatorMenuOffers,
  type ThreadRowActions,
  threadRowMenuIsEmpty,
} from "./ThreadRowMenu";
import {
  lineageParentTitle,
  threadAncestorChain,
  threadDirectDescendants,
  threadHasLineage,
} from "./threadLineage";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantContextMenuRoot, OctantContextMenuTrigger } from "../ui/base/OctantContextMenu";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantPreviewCard } from "../ui/base/OctantPreviewCard";
import { formatDateTime } from "../theme/timestampFormat";

/**
 * Thread rows and their honest states, shared by the Project sidebar and the
 * Project Overview.
 *
 * The sidebar composes the pieces itself — one status for the list, one
 * row list per Project — while the Overview renders {@link ProjectThreadList},
 * which puts the same status above the same rows for a single Project. Neither
 * surface owns its own row markup, so the unread and follow-up markers, the
 * selection handler, and the empty-versus-unavailable distinction cannot drift
 * apart.
 */
export type ProjectThreadListStatus = "loading" | "ready" | "unavailable";

export interface ProjectThreadSource {
  readonly errorMessage?: string | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly status: Exclude<ProjectThreadListStatus, "ready">;
}

/**
 * Says why threads are missing. A list that is still loading, or that the host
 * refused, must never render as an empty list that reads as "no threads".
 */
export function ProjectThreadStatus(props: { readonly sources: readonly ProjectThreadSource[] }) {
  if (props.sources.length === 0) return null;
  const failed = props.sources.filter((source) => source.status === "unavailable");
  if (failed.length === 0) {
    return (
      <p className="project-nav__status" role="status">
        Loading threads…
      </p>
    );
  }

  const reasons = new Set(failed.map((source) => source.errorMessage).filter(Boolean));
  function retryFailed() {
    for (const source of failed) source.onRetry?.();
  }
  return (
    <div aria-label="Thread list status" className="project-nav__status" role="status">
      <span>{reasons.size === 0 ? "Threads are unavailable." : [...reasons].join(" ")}</span>
      {failed.some((source) => source.onRetry !== undefined) ? (
        <OctantButton onClick={retryFailed} type="button" variant="ghost">
          Retry threads
        </OctantButton>
      ) : null}
    </div>
  );
}

/**
 * Distance from now in the coarsest unit that still reads as true, so the
 * header carries recency without the reader parsing a date. Falls back to the
 * absolute date past a year, where "14mo ago" stops being useful.
 */

/**
 * The time a row shows: when a snoozed thread returns, otherwise how long ago
 * it last moved, and only while the view shows Last updated.
 */
export { threadRowShortAge };

export function threadRowAgeFact(
  thread: {
    readonly wakeLabel?: string;
    readonly checkWait?: ThreadNavigationItem["checkWait"];
    readonly snooze?: { readonly until: string };
    readonly updatedAt?: string;
  },
  showsLastUpdated: boolean,
  now: number = Date.now(),
  format?: TimestampFormatPreference,
): { readonly label: string; readonly title?: string; readonly wakes?: true } | undefined {
  // A snoozed thread's time counts forward to when it wakes, so it says so:
  // beside a state's word it must not read as time since the thread moved.
  if (thread.wakeLabel !== undefined) {
    return {
      label: thread.wakeLabel,
      ...(thread.snooze === undefined
        ? {}
        : { title: threadWakeTitle(thread.snooze.until, format, thread.checkWait) }),
      wakes: true,
    };
  }
  if (!showsLastUpdated) return undefined;
  const label = threadRowShortAge(thread.updatedAt, now);
  if (label === undefined || thread.updatedAt === undefined) return undefined;
  // The tooltip and the spoken label carry the full moment, which the one
  // short word at the row's edge cannot.
  const title = `Updated ${formatDateTime(thread.updatedAt, { dateStyle: "medium", timeStyle: "short" })}`;
  return { label, title };
}

interface ThreadRowInfoCardProps {
  readonly actions: ThreadRowActions;
  readonly lineageParentTitle?: string;
  readonly projectName: string | undefined;
  readonly thread: ThreadNavigationItem;
  readonly threadInView?: boolean;
}

interface LoadedThreadRowInfoCard {
  readonly default: ComponentType<ThreadRowInfoCardProps>;
}

/**
 * The card and its styles load on the first approach to a row, not with the
 * window: a row is drawn at startup, its card only when someone asks for it.
 * A card that cannot load (a tab left open across an update asks for a file
 * the host no longer has) names the thread instead: thrown out of render, the
 * failure would take the whole window down for a hover.
 *
 * Awaited in a try rather than given a rejection handler: the window build
 * moves a `.then` on an import inside its own stylesheet wait, where the
 * handler never sees a stylesheet that failed.
 */
async function importThreadRowInfoCard(): Promise<LoadedThreadRowInfoCard> {
  try {
    const module = await import("./ThreadRowInfoCard");
    return { default: module.ThreadRowInfoCard };
  } catch {
    return { default: ({ thread }) => <span>{thread.title}</span> };
  }
}

// Shared by the approach and the card: a second import would not wait for a
// stylesheet the first is still loading, and would draw the card unstyled.
let threadRowInfoCard: Promise<LoadedThreadRowInfoCard> | undefined;
const loadThreadRowInfoCard = () => (threadRowInfoCard ??= importThreadRowInfoCard());
const ThreadRowInfoCard = lazy(loadThreadRowInfoCard);

/**
 * Wraps a row trigger so the info card appears after a short delay on hover or
 * keyboard focus. The popup is rendered in a portal so it is never clipped by
 * the sidebar, and it is a preview card rather than a tooltip because the
 * pull-request references inside it are controls the pointer has to reach.
 */
export function ThreadRowInfoPopup(props: {
  readonly actions: ThreadRowActions;
  readonly children: ReactElement;
  readonly lineageParentTitle?: string;
  readonly menuOpen?: boolean;
  readonly projectName: string | undefined;
  readonly thread: ThreadNavigationItem;
  readonly threadInView?: boolean;
}) {
  // A notice stands over everything at the window's top: a card opened while
  // one shows would sit under it, so it waits until the row is approached
  // again with no notice showing.
  const [underNotice, setUnderNotice] = useState(false);
  // Where the side panel is a sheet (960px and below) the thread's text
  // starts a few pixels past the sidebar, and a card beside the sidebar lay
  // over it: there the card opens under its row, in the sidebar's column.
  const [underRow, setUnderRow] = useState(false);
  // A row that slid under a pointer at rest was not approached.
  const resting = useSyncExternalStore(watchPointerRest, pointerAtRest, () => false);
  return (
    <OctantPreviewCard
      align="start"
      besideSidebar={!underRow}
      delay={400}
      held={underNotice || resting}
      menuOpen={props.menuOpen === true}
      content={
        <Suspense fallback={null}>
          <ThreadRowInfoCard
            actions={props.actions}
            {...(props.lineageParentTitle === undefined
              ? {}
              : { lineageParentTitle: props.lineageParentTitle })}
            projectName={props.projectName}
            thread={props.thread}
            {...(props.threadInView === true ? { threadInView: true } : {})}
          />
        </Suspense>
      }
      label="Thread details"
      onApproach={() => {
        setUnderNotice(document.querySelector(".toast-stack .toast") !== null);
        setUnderRow(globalThis.matchMedia?.("(max-width: 960px)").matches === true);
        void loadThreadRowInfoCard();
      }}
      side={underRow ? "bottom" : "right"}
    >
      {props.children}
    </OctantPreviewCard>
  );
}

interface ThreadRowTrailingProps {
  readonly actions: ThreadRowActions;
  /** The fork mark, before the actions: it shows and hides with them. */
  readonly lineage?: ReactNode;
  readonly thread: ThreadNavigationItem;
}

/** What stands over a row's end while it is pointed at: its actions, or a fork mark alone. */
function ThreadRowTrailing(props: ThreadRowTrailingProps & { readonly inlineActions: boolean }) {
  if (props.inlineActions) {
    return (
      <ThreadRowActionsGutter
        actions={props.actions}
        lineage={props.lineage}
        thread={props.thread}
      />
    );
  }
  return props.lineage === undefined ? null : (
    <span className="sidebar-navigation__thread-actions">{props.lineage}</span>
  );
}

/**
 * What a pointed-at row offers without its menu: Snooze and Settle, the two
 * ways to put a thread away. A snoozed row offers Wake first, and a settled one
 * only its way back; Pin and the rest are in the menus, and Pin stands in where
 * a thread cannot be snoozed. Coarse pointers and narrow windows use the
 * overflow menu.
 */
export function ThreadRowActionsGutter(props: ThreadRowTrailingProps) {
  const threadId = props.thread.navigationId ?? props.thread.threadId;
  const { grouping } = props.actions;
  const { pinned, closed, reopenLabel, snoozed } = threadRowRestState(props.thread);
  const pinLabel = pinned ? "Unpin thread" : "Pin thread";
  const PinIcon = pinned ? PinOff : Pin;
  const wake = snoozed ? props.actions.onWakeThread : undefined;
  // Over a quiet line there is room for the second action's word; over the
  // title it would cover the name, so both stay marks there.
  const worded = !sidebarRowOpensOnTitle(useSidebarRowLayout());
  // The overflow menu is flat, so it lists only the first few pull requests;
  // the right-click menu and the hover card reach the rest.
  const pullRequestDestinations = threadRowPullRequestDestinations(
    props.thread,
    props.actions,
    THREAD_ROW_MENU_INLINE_PULL_REQUESTS,
  );
  const openSnooze = useSnoozeDialog();
  // A waiting thread's answers lead the menu, as they do its right-click menu.
  const waiting = useContext(ThreadRowAskContext);
  const answers = waiting?.ask?.deny === undefined ? undefined : waiting;
  const overflowItems: ReadonlyArray<OctantMenuItem> = [
    ...(answers === undefined
      ? []
      : [
          answers.ask?.allowOnce === undefined
            ? {
                icon: <MessageSquare aria-hidden="true" size={16} />,
                label: "Open thread",
                value: "open-thread",
              }
            : {
                icon: <Check aria-hidden="true" size={16} />,
                label: "Allow once",
                value: "allow-once",
              },
          { icon: <Ban aria-hidden="true" size={16} />, label: "Deny", value: "deny" },
        ]),
    ...(props.actions.onTurnIntoProject !== undefined &&
    props.actions.canTurnIntoProject?.(threadId, props.thread.projectId) !== false
      ? [
          {
            icon: <FolderPlus aria-hidden="true" size={16} />,
            label: "Turn into Project…",
            value: "turn-into-project",
          } as const,
        ]
      : []),
    ...(props.actions.onPinThread === undefined
      ? []
      : [
          {
            icon: <PinIcon aria-hidden="true" size={16} />,
            label: pinLabel,
            value: "pin",
          } as const,
        ]),
    ...(closed
      ? props.actions.onReopenThread === undefined
        ? []
        : [
            {
              icon: <RotateCcw aria-hidden="true" size={16} />,
              label: `${reopenLabel} thread`,
              value: "reopen",
            } as const,
          ]
      : props.actions.onCompleteThread === undefined
        ? []
        : [
            {
              icon: <CircleCheck aria-hidden="true" size={16} />,
              label: "Settle thread",
              value: "complete",
            } as const,
          ]),
    ...(snoozed
      ? props.actions.onWakeThread === undefined
        ? []
        : [
            {
              icon: <BellRing aria-hidden="true" size={16} />,
              label: "Wake thread",
              value: "wake",
            } as const,
          ]
      : props.actions.onSnoozeThread === undefined
        ? []
        : [{ icon: <Clock aria-hidden="true" size={16} />, label: "Snooze…", value: "snooze" }]),
    ...pullRequestDestinations.map((destination) => ({
      icon: <GitPullRequest aria-hidden="true" size={16} />,
      label: destination.label,
      value: destination.key,
    })),
    ...(grouping === undefined
      ? []
      : [
          ...grouping.groups.groups.map((group) => ({
            icon: <FolderInput aria-hidden="true" size={16} />,
            label: `Move to group · ${group.name}`,
            value: `move-group:${group.id}`,
          })),
          {
            icon: <FolderPlus aria-hidden="true" size={16} />,
            label: "New group",
            value: "new-group",
          } as const,
          ...(grouping.groups.groupOf(grouping.thread) === undefined
            ? []
            : [
                {
                  icon: <FolderInput aria-hidden="true" size={16} />,
                  label: "Remove from group",
                  value: "leave-group",
                } as const,
              ]),
        ]),
  ];
  function chooseSnooze() {
    openSnooze?.({
      title: props.thread.title,
      choosePreset: true,
      checkChoices: props.actions.checkChoicesFor?.(threadId),
      onSnooze: (until) => snoozeRow(props.thread, props.actions, until),
    });
  }
  function inlineAction(label: string, Icon: IconComponent, onClick: () => void, word?: string) {
    return (
      <OctantIconButton
        className="sidebar-navigation__thread-action sidebar-navigation__thread-action--inline"
        data-worded={word === undefined ? undefined : "true"}
        size="icon-sm"
        label={label}
        onClick={onClick}
        title={label}
        type="button"
        variant="bare"
      >
        <Icon aria-hidden="true" size={16} />
        {word === undefined ? null : <span aria-hidden="true">{word}</span>}
      </OctantIconButton>
    );
  }
  const { onPinThread, onReopenThread, onCompleteThread, onArchiveThread } = props.actions;
  const snoozes = props.actions.onSnoozeThread !== undefined && openSnooze !== undefined;
  const wordFor = (word: string) => (worded ? word : undefined);
  return (
    <span
      className="sidebar-navigation__thread-actions"
      data-over={worded ? "quiet-line" : undefined}
    >
      {props.lineage}
      {wake
        ? inlineAction("Wake thread", BellRing, () => wake(threadId))
        : closed
          ? null
          : snoozes
            ? inlineAction("Snooze thread", Clock, chooseSnooze)
            : onPinThread && inlineAction(pinLabel, PinIcon, () => onPinThread(threadId, !pinned))}
      {closed && onReopenThread
        ? inlineAction(
            `${reopenLabel} thread`,
            Undo2,
            () => onReopenThread(threadId),
            wordFor(reopenLabel),
          )
        : !closed && onCompleteThread
          ? inlineAction(
              "Settle thread",
              worded ? Check : CircleCheck,
              () => onCompleteThread(threadId),
              wordFor("Settle"),
            )
          : onArchiveThread &&
            inlineAction(
              "Archive thread",
              Archive,
              () => onArchiveThread(threadId),
              wordFor("Archive"),
            )}
      {overflowItems.length === 0 && props.actions.onArchiveThread === undefined ? null : (
        <OctantMenu
          actions={
            props.actions.onArchiveThread === undefined
              ? []
              : [
                  {
                    icon: <Archive aria-hidden="true" size={16} />,
                    label: "Archive thread",
                    onSelect: () => props.actions.onArchiveThread?.(threadId),
                  },
                ]
          }
          items={overflowItems}
          onValueChange={(value) => {
            if (answers !== undefined) {
              if (value === "open-thread") answers.onOpen();
              if (value === "allow-once") void answerThreadRowAsk(answers, "allowOnce");
              if (value === "deny") void answerThreadRowAsk(answers, "deny");
            }
            if (value === "turn-into-project") {
              props.actions.onTurnIntoProject?.(
                threadId,
                props.thread.title,
                props.thread.projectId,
              );
            }
            if (value === "pin") props.actions.onPinThread?.(threadId, !pinned);
            if (value === "complete") props.actions.onCompleteThread?.(threadId);
            if (value === "reopen") props.actions.onReopenThread?.(threadId);
            if (value === "wake") props.actions.onWakeThread?.(threadId);
            if (value === "snooze") chooseSnooze();
            if (grouping !== undefined) {
              const { groups, thread } = grouping;
              if (value === "leave-group") void groups.unfileThreads([thread]);
              if (value === "new-group") void groups.groupThreads([thread]);
              if (value.startsWith("move-group:"))
                void groups.fileThreads([thread], value.slice("move-group:".length));
            }
            pullRequestDestinations.find((destination) => destination.key === value)?.run();
          }}
          selectionMode="action"
          trigger={<Ellipsis aria-hidden="true" size={16} />}
          triggerClassName="sidebar-navigation__thread-action sidebar-navigation__thread-action--overflow"
          triggerLabel="Thread actions"
          value=""
        />
      )}
    </span>
  );
}

/**
 * Whether the caller has supplied any action that should be rendered as an
 * inline thread-row button. Renaming alone does not count as an inline action.
 */
export function hasInlineActions(actions: ThreadRowActions | undefined): boolean {
  if (actions === undefined) return false;
  return (
    actions.onPinThread !== undefined ||
    actions.onArchiveThread !== undefined ||
    actions.onCompleteThread !== undefined ||
    actions.onReopenThread !== undefined ||
    actions.onSnoozeThread !== undefined ||
    actions.onWakeThread !== undefined
  );
}

/**
 * Fork mark on a thread row. It is its own control among the row's actions,
 * so activating it cannot be mistaken for selecting the row, and so a nested
 * button never lands inside the row's own button. The row's details card says
 * the same in words.
 */
function ThreadLineagePopover(props: {
  readonly onSelectThread: SelectSidebarThread;
  readonly thread: ThreadNavigationItem;
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
}) {
  const [open, setOpen] = useState(false);
  const ancestors = threadAncestorChain(props.thread.threadId, props.threads);
  const descendants = threadDirectDescendants(props.thread.threadId, props.threads);
  const select = (threadId: string) => {
    const row = props.threads.find((thread) => thread.threadId === threadId);
    if (row !== undefined) selectThreadFromRow(row, props.onSelectThread);
    setOpen(false);
  };
  return (
    <OctantPopover
      className="thread-lineage"
      onOpenChange={setOpen}
      open={open}
      side="bottom"
      title="Fork lineage"
      trigger={<GitFork aria-hidden="true" size={16} />}
      triggerClassName="sidebar-navigation__thread-action"
      triggerLabel="Fork lineage"
      triggerVariant="ghost-icon"
    >
      <ol className="thread-lineage__chain">
        {ancestors.map((ancestor) =>
          ancestor.kind === "origin-unavailable" ? (
            <li className="thread-lineage__unavailable" key="origin-unavailable">
              origin no longer available
            </li>
          ) : (
            <li key={ancestor.threadId}>
              <OctantButton
                className="thread-lineage__entry justify-start"
                onClick={() => select(ancestor.threadId)}
                type="button"
                variant="ghost"
              >
                {ancestor.title}
              </OctantButton>
            </li>
          ),
        )}
        <li>
          <OctantButton
            aria-current="true"
            className="thread-lineage__entry justify-start"
            onClick={() => select(props.thread.threadId)}
            type="button"
            variant="ghost"
          >
            <span>{props.thread.title}</span>
            <span>Current</span>
          </OctantButton>
        </li>
      </ol>
      {descendants.length === 0 ? null : (
        <div>
          <h3 className="thread-lineage__heading">Forks</h3>
          <ul className="thread-lineage__forks">
            {descendants.map((fork) => (
              <li key={fork.threadId}>
                <OctantButton
                  className="thread-lineage__entry justify-start"
                  onClick={() => select(fork.threadId)}
                  type="button"
                  variant="ghost"
                >
                  {fork.title}
                </OctantButton>
              </li>
            ))}
          </ul>
        </div>
      )}
    </OctantPopover>
  );
}

export interface ProjectThreadRowsProps {
  /** What the row offers on right-click. Absent leaves the rows without a menu. */
  readonly actions?: ThreadListActions;
  readonly activeThreadId?: string;
  /** Every thread this window has open, so a split view marks all of them. */
  readonly openThreadIds?: ReadonlyArray<string>;
  /** Absent when the host cannot accept a rename, which hides the affordance. */
  readonly onRenameThread?: (threadId: string, title: string) => void;
  readonly onSelectThread: SelectSidebarThread;
  /** Resolves the Project name for the thread; used only by the hover info card. */
  readonly projectNameForThread?: (thread: ThreadNavigationItem) => string | undefined;
  /**
   * The threads fork and lineage marks resolve against. A list that shows only
   * part of a Project's threads passes them all, so a fork on another
   * checkout still finds its parent. Absent uses the rows themselves.
   */
  readonly lineageThreads?: ReadonlyArray<ThreadNavigationItem>;
  /**
   * Leaves the branch fact off every row. A checkout heading above the rows
   * already says it once, and repeating it on each row only adds a line.
   */
  readonly hideCheckoutFact?: boolean;
  /**
   * Whether a thread's row takes one more step in. A worker's row already sits
   * one step in, so a thread it started takes another.
   */
  readonly indents?: ((thread: ThreadNavigationItem) => boolean) | undefined;
  /** Compact scope label for multi-Project coordinator rows. */
  readonly scopeForCoordinator?: ((thread: ThreadNavigationItem) => string | undefined) | undefined;
  /** An owner's worker counts, drawn in its row beside the title. */
  readonly workerCountsFor?: ((thread: ThreadNavigationItem) => ReactNode) | undefined;
  /** Destination Project name for workers folded under an owner in another Project or Across Projects. */
  readonly destinationProjectNameForThread?:
    | ((thread: ThreadNavigationItem) => string | undefined)
    | undefined;
  /** Shows a worker's owning coordinator on the row when its parent is not drawn above it. */
  readonly showWorkerOwner?: boolean;
  /** Opens a Project's permanent conversation from a read-only shortcut row without creating threads on render. */
  readonly onOpenProjectConversationShortcut?: ((projectId: string) => void) | undefined;
  /** Whether a thread dropped on a row makes a group of the two. */
  readonly takesDrops?: boolean;
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
  /**
   * Rows shown before the list folds behind Show more. Absent shows every
   * row. The active thread always stays visible, so folding never hides the
   * row the person is reading.
   */
  readonly collapsedLimit?: number;
}

/** Runs of thread rows longer than this draw only the rows in view. */
export const THREAD_VIRTUALIZATION_THRESHOLD = 40;
const THREAD_ROW_ESTIMATE = 36;
const THREAD_ROW_OVERSCAN = 6;

function nearestScrollableAncestor(element: HTMLElement | null): HTMLElement | null {
  let ancestor = element?.parentElement ?? null;
  while (ancestor !== null) {
    const style = getComputedStyle(ancestor);
    if (/^(auto|overlay|scroll)$/.test(style.overflowY)) {
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }
  return null;
}

function scrollMarginFor(list: HTMLElement, scrollElement: HTMLElement): number {
  const listRect = list.getBoundingClientRect();
  const scrollRect = scrollElement.getBoundingClientRect();
  return listRect.top - scrollRect.top + scrollElement.scrollTop;
}

// The right-click menu's items load with the first right-click rather than
// with the window.
const DeferredThreadRowMenu = lazy(() =>
  import("./ThreadRowMenuItems").then((module) => ({ default: module.ThreadRowMenu })),
);

const DeferredSidebarSelectionMenu = lazy(() =>
  import("./SidebarSelectionMenu").then((module) => ({ default: module.SidebarSelectionMenu })),
);

const NO_SUBSCRIPTION = () => () => {};

interface ProjectThreadRowProps {
  readonly actions: ThreadRowActions;
  readonly activeThreadId?: string;
  /** Every thread this window has open, so a split view marks all of them. */
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly hideCheckoutFact?: boolean;
  readonly isRenaming: boolean;
  readonly lineageThreads: ReadonlyArray<ThreadNavigationItem>;
  readonly onCancelRename: () => void;
  readonly onRenameThread?: (threadId: string, title: string) => void;
  readonly onSelectThread: SelectSidebarThread;
  readonly onOpenProjectConversationShortcut?: ((projectId: string) => void) | undefined;
  readonly projectNameForThread?: (thread: ThreadNavigationItem) => string | undefined;
  readonly coordinatorScope?: string;
  readonly destinationProjectName?: string;
  readonly showWorkerOwner?: boolean;
  /** An owner's worker counts, drawn beside its title. */
  readonly workerCounts?: ReactNode;
  /** Another thread in the list starts with the same two words. */
  readonly similarTitle?: boolean;
  /** A thread dropped on this one makes a group of the two. */
  readonly takesDrop?: boolean;
  readonly thread: ThreadNavigationItem;
}

const ProjectThreadRow = memo(function ProjectThreadRow(props: ProjectThreadRowProps) {
  const isShortcut = props.thread.projectConversationShortcut === true;
  const isProjectConversation = props.thread.projectConversation === true;
  const isNamedCoordinator = props.thread.coordinator === true && !isProjectConversation;
  const isWorker =
    props.thread.coordinatorThreadId !== undefined && !isProjectConversation && !isNamedCoordinator;
  const displayTitle = isProjectConversation ? "Project conversation" : props.thread.title;
  const dragTargets = useContext(SidebarThreadDragContext);
  const drag = props.thread.toolsOff === true || isShortcut ? null : dragTargets;
  const tabs = useContext(SidebarThreadTabsContext);
  const followUpParent = useContext(FollowUpLineageContext).get(props.thread.threadId);
  const nestedUnderParent =
    followUpParent !== undefined &&
    props.lineageThreads.some(
      (thread) => thread.mode === props.thread.mode && thread.threadId === followUpParent,
    );
  const shows = useSidebarRowProperties();
  const rowLayout = useSidebarRowLayout();
  const environment = useThreadRowEnvironment(props.thread.projectId);
  const now = useMinuteClock();
  const clockFormat = useTimestampFormat();
  const rowId = props.thread.navigationId ?? props.thread.threadId;
  const rowKey = projectThreadRowKey(props.thread);
  const projectName = props.projectNameForThread?.(props.thread);
  const rowProject =
    rowLayout !== undefined &&
    (sidebarRowLayoutHasField(rowLayout, "project-icon") ||
      sidebarRowLayoutHasField(rowLayout, "project-name"))
      ? (projectName ?? "No Project")
      : undefined;
  const hasMenu = !threadRowMenuIsEmpty(props.actions);
  const inlineActions = hasInlineActions(props.actions);
  const showLineage = threadHasLineage(props.thread, props.lineageThreads);
  const parentTitle = lineageParentTitle(props.thread, props.lineageThreads);
  const lineageMark = showLineage ? (
    <ThreadLineagePopover
      onSelectThread={props.onSelectThread}
      thread={props.thread}
      threads={props.lineageThreads}
    />
  ) : undefined;
  const onSelect = useCallback(() => {
    if (isShortcut) {
      if (props.thread.projectId !== undefined) {
        props.onOpenProjectConversationShortcut?.(props.thread.projectId);
      }
      return;
    }
    if (drag?.consumeThreadClickSuppression(rowId) === true) return;
    tabs?.openAsPreview(props.thread.threadId);
    selectThreadFromRow(props.thread, props.onSelectThread);
  }, [
    drag,
    isShortcut,
    props.onOpenProjectConversationShortcut,
    props.onSelectThread,
    props.thread,
    rowId,
    tabs,
  ]);
  const onRename = useCallback(
    (title: string) => {
      props.onCancelRename();
      props.onRenameThread?.(rowId, title);
    },
    [props.onCancelRename, props.onRenameThread, rowId],
  );
  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (drag === null) return;
      drag.beginThreadDrag(event, {
        rowId,
        ...(props.thread.mode === undefined ? {} : { mode: props.thread.mode }),
        threadId: props.thread.threadId,
        title: props.thread.title,
        ...(props.thread.projectId === undefined ? {} : { projectId: props.thread.projectId }),
        ...(props.thread.pinned === true ? { pinned: true } : {}),
        ...(props.thread.shelf === undefined ? {} : { shelf: props.thread.shelf }),
        ...(props.thread.projectConversation === true ? { pinOnly: true } : {}),
        ...(props.thread.coordinatable === true ? { coordinatable: true } : {}),
      });
    },
    [drag, props.thread, rowId],
  );

  const activity = threadRowActivity(props.thread);
  const unread = activity === "unread" || props.thread.unread === true;
  const showsTimeAndStatus =
    rowLayout === undefined
      ? shows.lastUpdated
      : sidebarRowLayoutHasField(rowLayout, "time-and-status");
  const showsStatus = rowLayout === undefined ? shows.status : true;
  const showsLiveStep =
    rowLayout === undefined ? shows.status : sidebarRowLayoutHasField(rowLayout, "live-step");
  const showsBranch =
    rowLayout === undefined ? shows.branch : sidebarRowLayoutHasField(rowLayout, "branch");
  const showsPullRequest =
    rowLayout === undefined
      ? shows.pullRequest
      : sidebarRowLayoutHasField(rowLayout, "pull-request");
  const showsIssues =
    rowLayout === undefined
      ? shows.pullRequest
      : sidebarRowLayoutHasField(rowLayout, "linked-issues");
  const showsEnvironment =
    rowLayout !== undefined &&
    sidebarRowLayoutHasField(rowLayout, "environment") &&
    sidebarRowShowsComputer(environment, rowLayout);
  const showsTerminals =
    rowLayout === undefined || sidebarRowLayoutHasField(rowLayout, "running-terminals");
  const showsSubagents =
    rowLayout === undefined || sidebarRowLayoutHasField(rowLayout, "running-subagents");
  // Working outranks every other status, so the row's activity alone says it.
  const workingLine = useWorkingRowLine(props.thread, showsLiveStep && activity === "working");
  const coordinatorProgress = useMaskedProgressLine(
    showsStatus && (props.thread.coordinator === true || props.thread.projectConversation === true)
      ? props.thread.coordinatorProgress
      : undefined,
    now,
    { projectId: props.thread.projectId },
  );
  if (props.isRenaming) {
    return (
      <ThreadRenameField
        onCancel={props.onCancelRename}
        onRename={onRename}
        title={props.thread.title}
      />
    );
  }
  const rowPullRequest = showsPullRequest ? props.thread.pullRequests?.items[0] : undefined;
  const morePullRequests = morePullRequestsThanTheFirst(props.thread.pullRequests);
  const rawCounts =
    showsPullRequest || showsIssues ? threadRowCounts(props.thread) : NO_THREAD_ROW_COUNTS;
  const rowCounts = {
    ...(showsPullRequest && rawCounts.stack !== undefined ? { stack: rawCounts.stack } : {}),
    ...(showsIssues && rawCounts.issueKey !== undefined ? { issueKey: rawCounts.issueKey } : {}),
    ...(showsIssues && rawCounts.issueCount !== undefined
      ? { issueCount: rawCounts.issueCount }
      : {}),
  };
  // The one line of a thread at rest has room for one mark of its linked work:
  // its pull request, or without one its issue. The row's name says them all.
  const drawnCounts =
    rowLayout?.resting === true && rowPullRequest !== undefined ? NO_THREAD_ROW_COUNTS : rowCounts;
  const rowCheckout =
    showsBranch && props.hideCheckoutFact !== true ? props.thread.checkoutChip : undefined;
  const rowTerminalCount = showsTerminals ? props.thread.runningTerminalCount : undefined;
  const rowSubagentCount = showsSubagents ? props.thread.runningSubagentCount : undefined;
  // A snoozed row says when it comes back, not when it was last touched; a row
  // whose snooze ended says so until it is opened, because it reappears where
  // it was rather than at the top. Hiding Last updated hides the timestamp,
  // never the wake time: a rested thread that never says when it returns reads
  // as one that is simply gone.
  const rowAge = threadRowAgeFact(props.thread, showsTimeAndStatus, now, clockFormat);
  const rowState = showsStatus
    ? threadRowState({
        activity,
        unread,
        woke: props.thread.woke === true,
        checkWait: props.thread.checkWait,
        followUp: props.thread.followUp === true,
        startedAt: props.thread.turnStartedAt,
        waitingSince: props.thread.waitingSince,
        awaitingKind: props.thread.awaitingKind,
        limited: props.thread.limited,
        failed: props.thread.latestTurnFailed === true,
        shelf: props.thread.shelf,
        updatedAt: props.thread.updatedAt,
        now,
      })
    : NO_THREAD_ROW_STATE;
  const rowTime = threadRowTime(rowState.state, rowAge, showsTimeAndStatus);
  const workerOwnerName =
    props.showWorkerOwner === true && isWorker
      ? props.thread.coordinatorTitle
      : // It lies nowhere under that coordinator, so its row says who directs it.
        props.thread.directorTitle;
  const row = (
    <OctantButton
      aria-current={props.activeThreadId === rowKey ? "page" : undefined}
      aria-label={sidebarThreadRowLabel({
        title: displayTitle,
        ...(isProjectConversation && projectName !== undefined
          ? { projectName }
          : rowProject === undefined
            ? {}
            : { projectName: rowProject }),
        ...(props.coordinatorScope === undefined
          ? {}
          : { coordinatorScope: props.coordinatorScope }),
        ...(props.destinationProjectName === undefined
          ? {}
          : { destinationProjectName: props.destinationProjectName }),
        ...(workerOwnerName === undefined ? {} : { coordinatorName: workerOwnerName }),
        ...(showsEnvironment ? { environment: environment.label } : {}),
        ...(rowCheckout === undefined ? {} : { branch: rowCheckout.label }),
        ...(rowPullRequest === undefined ? {} : { pullRequest: rowPullRequest, morePullRequests }),
        ...rowCounts,
        ...(rowTerminalCount === undefined ? {} : { runningTerminalCount: rowTerminalCount }),
        ...(rowSubagentCount === undefined ? {} : { runningSubagentCount: rowSubagentCount }),
        ...(props.thread.pinned === true ? { pinned: true } : {}),
        ...(rowState.label === undefined ? {} : { state: rowState.label }),
        ...workingLine,
        ...(coordinatorProgress === undefined ? {} : { activity: coordinatorProgress }),
        age: rowAge?.title ?? rowAge?.label,
        wakes: rowAge?.wakes,
      })}
      className="sidebar-navigation__thread project-threads__thread justify-start"
      /* Open is not the same as focused. With several panes showing several
         threads, marking only the focused row misstates what the window
         holds, so every open thread carries a quiet mark and the focused one
         keeps the stronger current-page treatment on top of it. */
      data-open={props.openThreadIds?.includes(rowKey) === true ? "true" : undefined}
      data-idle={activity === "idle" && rowState.state === undefined ? "true" : undefined}
      data-follow-up={
        props.thread.followUp === undefined ? undefined : props.thread.followUp ? "true" : "false"
      }
      data-nested-task={nestedUnderParent ? "true" : undefined}
      data-pinned={props.thread.pinned === true ? "true" : undefined}
      data-project-conversation={isProjectConversation ? "true" : undefined}
      data-project-conversation-shortcut={isShortcut ? props.thread.projectId : undefined}
      data-shelf={props.thread.shelf}
      data-thread-id={isShortcut ? undefined : props.thread.threadId}
      data-thread-mode={isShortcut ? undefined : props.thread.mode}
      data-sidebar-row-drop={
        !isShortcut && props.takesDrop === true
          ? `thread:${props.thread.mode}:${props.thread.threadId}`
          : undefined
      }
      {...coordinatorDropTarget(props.thread)}
      data-unread={
        props.thread.unread === undefined ? undefined : props.thread.unread ? "true" : "false"
      }
      onClick={onSelect}
      onDoubleClick={isShortcut ? undefined : () => tabs?.keep(props.thread.threadId)}
      {...(isShortcut
        ? {}
        : threadRowFileDrop(
            () => {
              tabs?.openAsPreview(props.thread.threadId);
              selectThreadFromRow(props.thread, props.onSelectThread);
            },
            drag === null
              ? undefined
              : (files) => drag.offerFiles(props.thread.threadId, files, props.thread.mode),
          ))}
      {...(drag === null
        ? {}
        : {
            onPointerCancel: drag.onPointerCancel,
            onPointerDown,
            onPointerMove: drag.onPointerMove,
            onPointerUp: drag.onPointerUp,
          })}
      type="button"
      variant="bare"
    >
      <SidebarThreadRowContent
        {...(rowLayout === undefined ? {} : { layout: rowLayout })}
        {...(rowProject === undefined ? {} : { projectName: rowProject })}
        {...(rowProject === undefined || props.thread.projectId === undefined
          ? {}
          : { projectId: String(props.thread.projectId) })}
        {...(showsEnvironment ? { environment } : {})}
        {...(rowTime === undefined ? {} : { age: rowTime })}
        {...(rowCheckout === undefined ? {} : { checkout: rowCheckout })}
        {...(isProjectConversation ? { projectConversation: true } : {})}
        {...(isNamedCoordinator ? { coordinator: true } : {})}
        {...(isWorker ? { isWorker: true } : {})}
        {...(props.coordinatorScope === undefined
          ? {}
          : { coordinatorScope: props.coordinatorScope })}
        {...(props.destinationProjectName === undefined
          ? {}
          : {
              destinationProjectName: props.destinationProjectName,
              ...(props.thread.projectId === undefined
                ? {}
                : { destinationProjectId: String(props.thread.projectId) }),
            })}
        {...(workerOwnerName === undefined ? {} : { coordinatorName: workerOwnerName })}
        {...(props.thread.coordinatorTitle === undefined
          ? {}
          : { workerOf: props.thread.coordinatorTitle })}
        {...(props.thread.provider === undefined ? {} : { provider: props.thread.provider })}
        {...(rowPullRequest === undefined ? {} : { pullRequest: rowPullRequest, morePullRequests })}
        {...drawnCounts}
        {...(rowTerminalCount === undefined ? {} : { runningTerminalCount: rowTerminalCount })}
        {...(rowSubagentCount === undefined ? {} : { runningSubagentCount: rowSubagentCount })}
        {...(props.thread.pinned === true ? { pinned: true } : {})}
        {...(rowState.state === undefined ? {} : { state: rowState.state })}
        {...workingLine}
        {...(coordinatorProgress === undefined ? {} : { coordinatorProgress })}
        {...(props.similarTitle === true ? { similarTitle: true } : {})}
        {...(props.workerCounts === undefined ? {} : { workerCounts: props.workerCounts })}
        threadId={props.thread.threadId}
        title={displayTitle}
      />
    </OctantButton>
  );
  const threadInView = props.activeThreadId === rowKey;
  const wrappedRow = isShortcut ? (
    row
  ) : (
    <ThreadRowInfoPopup
      actions={props.actions}
      {...(parentTitle === undefined ? {} : { lineageParentTitle: parentTitle })}
      projectName={projectName}
      thread={props.thread}
      {...(threadInView ? { threadInView: true } : {})}
    >
      {row}
    </ThreadRowInfoPopup>
  );
  if (!hasMenu) {
    return (
      <div
        className="sidebar-navigation__thread-row"
        data-has-actions={inlineActions || lineageMark !== undefined ? "true" : undefined}
        data-has-lineage={lineageMark === undefined ? undefined : "true"}
      >
        {wrappedRow}
        <ThreadRowTrailing
          actions={props.actions}
          inlineActions={inlineActions}
          lineage={lineageMark}
          thread={props.thread}
        />
      </div>
    );
  }
  return (
    <ThreadRowContextMenu
      actions={props.actions}
      inlineActions={inlineActions}
      lineage={lineageMark}
      {...(parentTitle === undefined ? {} : { lineageParentTitle: parentTitle })}
      projectName={projectName}
      row={row}
      thread={props.thread}
      {...(threadInView ? { threadInView: true } : {})}
    />
  );
});

/**
 * The look-alike titles of the whole list, when one list is drawn as several
 * groups of rows (a Project's checkouts and coordinators, the person's own
 * groups). Two threads that start alike then keep their endings in whichever
 * groups they sit, and pinning one or moving it to a group changes no row's
 * cut. Without it a group of rows is its own list.
 */
export const SimilarTitlesContext = createContext<ReadonlySet<string> | undefined>(undefined);

const NO_THREADS: ReadonlyArray<{ readonly title: string }> = [];

/** The look-alike titles among a list's threads, for `SimilarTitlesContext`. */
export function useSimilarTitles(
  threads: ReadonlyArray<{ readonly title: string }>,
): ReadonlySet<string> {
  return useMemo(() => similarTitles(threads.map((thread) => thread.title)), [threads]);
}

/**
 * One button per thread. Attention markers are never colour alone: the unread
 * mark is a dot glyph carrying its own label, the way the Recents rows already
 * mark one, so a reader who cannot see the colour still reads the state.
 *
 * The row ends with the provider's mark rather than the model name. Right-click
 * opens the row's own menu when the caller passed actions for it; renaming
 * happens in place, replacing the row with its field. Hover or keyboard focus
 * reveals up to two actions, including Wake on the Snoozed shelf.
 */
export function ProjectThreadRows(props: ProjectThreadRowsProps) {
  const [renamingRowKey, setRenamingRowKey] = useState<string>();
  const renameable = props.onRenameThread !== undefined;
  const onCancelRename = useCallback(() => {
    setRenamingRowKey(undefined);
  }, []);
  const actions = useMemo<ThreadListActions>(
    () => ({
      ...props.actions,
      ...(renameable ? { onStartRenameThread: setRenamingRowKey } : {}),
    }),
    [props.actions, renameable],
  );
  const [showingAll, setShowingAll] = useState(false);
  const collapsedThreads = useMemo(() => {
    if (props.collapsedLimit === undefined || props.threads.length <= props.collapsedLimit)
      return props.threads;
    const shown = props.threads.slice(0, props.collapsedLimit);
    if (props.activeThreadId === undefined) return shown;
    const active = props.threads.find(
      (thread) => projectThreadRowKey(thread) === props.activeThreadId,
    );
    return active !== undefined && !shown.includes(active) ? [...shown, active] : shown;
  }, [props.activeThreadId, props.collapsedLimit, props.threads]);
  const foldedCount = props.threads.length - collapsedThreads.length;
  const threads = showingAll ? props.threads : collapsedThreads;
  // Counted over the whole list, folded rows too, so opening the fold changes
  // no row's cut; over every group of rows where the list is drawn as several.
  const listSimilar = useContext(SimilarTitlesContext);
  const ownSimilar = useSimilarTitles(listSimilar === undefined ? props.threads : NO_THREADS);
  const similar = listSimilar ?? ownSimilar;
  const row = (thread: ThreadNavigationItem) => {
    if (props.indents?.(thread) !== true) return threadRow(thread);
    // Set here, not in the sidebar's stylesheet: that loads before first paint
    // and has no room under its budget.
    return (
      <div key={projectThreadRowKey(thread)} style={{ marginInlineStart: "var(--oct-space-3)" }}>
        {threadRow(thread)}
      </div>
    );
  };
  const threadRow = (thread: ThreadNavigationItem) => {
    const scope = props.scopeForCoordinator?.(thread);
    const destination = props.destinationProjectNameForThread?.(thread);
    const workerCounts = props.workerCountsFor?.(thread);
    return (
      <ProjectThreadRow
        actions={mergeThreadRowActions(thread, actions)}
        {...(props.activeThreadId === undefined ? {} : { activeThreadId: props.activeThreadId })}
        {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
        isRenaming={
          renameable &&
          thread.toolsOff !== true &&
          thread.projectConversation !== true &&
          projectThreadRowKey(thread) === renamingRowKey
        }
        onCancelRename={onCancelRename}
        {...(props.onRenameThread === undefined ? {} : { onRenameThread: props.onRenameThread })}
        onSelectThread={props.onSelectThread}
        {...(props.onOpenProjectConversationShortcut === undefined
          ? {}
          : { onOpenProjectConversationShortcut: props.onOpenProjectConversationShortcut })}
        lineageThreads={props.lineageThreads ?? props.threads}
        {...(props.hideCheckoutFact === true ? { hideCheckoutFact: true } : {})}
        {...(props.projectNameForThread === undefined
          ? {}
          : { projectNameForThread: props.projectNameForThread })}
        {...(scope === undefined ? {} : { coordinatorScope: scope })}
        {...(destination === undefined ? {} : { destinationProjectName: destination })}
        {...(workerCounts === undefined || workerCounts === null ? {} : { workerCounts })}
        {...(props.showWorkerOwner === true ? { showWorkerOwner: true } : {})}
        key={projectThreadRowKey(thread)}
        {...(similar.has(thread.title) ? { similarTitle: true } : {})}
        {...(props.takesDrops === true &&
        thread.mode !== undefined &&
        thread.toolsOff !== true &&
        thread.projectConversation !== true
          ? { takesDrop: true }
          : {})}
        thread={thread}
      />
    );
  };

  // Keeping the active thread visible can leave nothing to fold in either direction.
  const fold =
    foldedCount === 0 ? null : (
      <OctantButton
        aria-expanded={showingAll}
        className="project-threads__more justify-start window-no-drag"
        onClick={() => setShowingAll((current) => !current)}
        type="button"
        variant="bare"
      >
        {showingAll ? "Show less" : `Show ${String(foldedCount)} more`}
      </OctantButton>
    );
  // The fold sits outside the measured list: expanding a long list is what
  // turns windowing on, so leaving it inside takes Show less away exactly
  // when it is needed.
  return (
    <>
      {threads.length > THREAD_VIRTUALIZATION_THRESHOLD ? (
        <VirtualThreadRows
          activeId={props.activeThreadId}
          id={projectThreadRowKey}
          items={threads}
          keptId={renamingRowKey}
          row={row}
        />
      ) : (
        threads.map((thread) => row(thread))
      )}
      {fold}
    </>
  );
}

/**
 * A long run of thread rows draws the rows in view and a few either side, not
 * every row: with 6,000 threads the sidebar mounted thousands of rows and
 * showed none of them for over a second after first paint. Next and previous
 * thread, the numbered jumps, the arrow keys and Shift+Arrow read the rows that
 * are drawn, so the open row, the focused row, their neighbours, the run's first
 * nine rows and its last row stay mounted: a step from any of them finds the row
 * beside it, focus is never dropped by scrolling, and one off either end reaches
 * the next run. Each row
 * says its place in the whole run, so a screen reader still hears how long the
 * list is.
 */
export function VirtualThreadRows<T>(props: {
  readonly items: ReadonlyArray<T>;
  readonly id: (item: T) => string;
  /** The open thread: kept mounted with its neighbours. */
  readonly activeId?: string | undefined;
  /** A row being renamed: kept mounted so its field keeps what was typed. */
  readonly keptId?: string | undefined;
  /** The room between two rows, as the list's own stylesheet gives a short one. */
  readonly gap?: number;
  readonly row: (item: T) => ReactNode;
}) {
  const { items, id } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [focusedId, setFocusedId] = useState<string>();
  const virtualizer = useVirtualizer({
    count: items.length,
    estimateSize: () => THREAD_ROW_ESTIMATE,
    useAnimationFrameWithResizeObserver: true,
    getItemKey: (index) => {
      const item = items[index];
      return item === undefined ? index : id(item);
    },
    getScrollElement: () => nearestScrollableAncestor(listRef.current),
    gap: props.gap ?? 2,
    overscan: THREAD_ROW_OVERSCAN,
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      const pinned = new Set(indexes);
      const last = items.length - 1;
      for (const kept of [props.keptId, props.activeId, focusedId]) {
        const index = kept === undefined ? -1 : items.findIndex((item) => id(item) === kept);
        if (index < 0) continue;
        pinned.add(index);
        if (kept !== props.keptId) {
          pinned.add(Math.max(0, index - 1));
          pinned.add(Math.min(last, index + 1));
        }
      }
      // Mod+1 to Mod+9 open the nth row the sidebar draws, so a scrolled
      // list keeps its first nine rows where the jumps can read them.
      for (let index = 0; index < 9; index += 1) pinned.add(Math.min(index, last));
      pinned.add(last);
      return [...pinned].sort((left, right) => left - right);
    },
    scrollMargin,
  });

  useLayoutEffect(() => {
    const list = listRef.current;
    const scrollElement = nearestScrollableAncestor(list);
    if (list === null || scrollElement === null) return;
    const update = () => {
      const nextScrollMargin = scrollMarginFor(list, scrollElement);
      setScrollMargin((currentScrollMargin) =>
        currentScrollMargin === nextScrollMargin ? currentScrollMargin : nextScrollMargin,
      );
    };
    update();
    // A sibling project block can grow without resizing this list or the
    // scroller viewport; ignore mutations strictly inside this list so
    // virtualized row recycling does not re-trigger its own observer.
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update);
    const observeLayout = () => {
      observer?.observe(list);
      observer?.observe(scrollElement);
      for (const child of scrollElement.children) {
        if (child instanceof Element) observer?.observe(child);
      }
    };
    observeLayout();
    const mutations =
      typeof MutationObserver === "undefined"
        ? undefined
        : new MutationObserver((records) => {
            if (records.every((record) => list.contains(record.target))) return;
            observeLayout();
            update();
          });
    mutations?.observe(scrollElement, { childList: true, subtree: true });
    return () => {
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [items.length]);

  return (
    <div
      className="project-threads__virtual-list"
      // The last row focused stays kept after focus leaves the list. Clearing
      // it on blur would let the render between one row's blur and the next
      // row's focus unmount the row focus is moving to.
      onFocus={(event) => {
        const item =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>("[data-index]")
            : null;
        const focused = item === null ? undefined : items[Number(item.dataset.index)];
        if (focused !== undefined) setFocusedId(id(focused));
      }}
      ref={listRef}
      role="list"
      style={{ height: virtualizer.getTotalSize() }}
    >
      {virtualizer.getVirtualItems().map((virtualItem) => {
        const item = items[virtualItem.index];
        return item === undefined ? null : (
          <div
            aria-posinset={virtualItem.index + 1}
            aria-setsize={items.length}
            data-index={virtualItem.index}
            key={virtualItem.key}
            ref={virtualizer.measureElement}
            role="listitem"
            style={{
              left: 0,
              position: "absolute",
              top: 0,
              transform: `translateY(${String(virtualItem.start - scrollMargin)}px)`,
              width: "100%",
            }}
          >
            {props.row(item)}
          </div>
        );
      })}
    </div>
  );
}

export function ThreadRowContextMenu(props: {
  readonly actions: ThreadRowActions;
  readonly inlineActions: boolean;
  readonly lineage?: ReactNode;
  readonly lineageParentTitle?: string;
  readonly projectName: string | undefined;
  readonly row: ReactElement;
  readonly thread: ThreadNavigationItem;
  readonly threadInView?: boolean;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  // The items load when the menu first opens and stay drawn after, so the
  // menu's close animation runs as it always has.
  const [wanted, setWanted] = useState(false);
  // Each opening, so a menu that failed to load says so again when reopened.
  const [asked, setAsked] = useState(0);
  const selection = useContext(SidebarSelectionContext);
  const element = useRef<HTMLDivElement>(null);
  const rowId = sidebarThreadKey(props.thread.mode, props.thread.threadId);
  // The selection reads the row's latest thread and commands without
  // registering again on every list refresh, which would drop the row's place.
  const latest = useRef({ thread: props.thread, actions: props.actions });
  latest.current = { thread: props.thread, actions: props.actions };
  useEffect(
    () =>
      selection?.register(rowId, {
        get thread() {
          return latest.current.thread;
        },
        get actions() {
          return latest.current.actions;
        },
        element: () => element.current,
      }),
    [rowId, selection],
  );
  const selected = useSyncExternalStore(
    selection?.subscribe ?? NO_SUBSCRIPTION,
    () => selection?.isSelected(rowId) === true,
    () => false,
  );
  const inSelection = useSyncExternalStore(
    selection?.subscribe ?? NO_SUBSCRIPTION,
    () => selection !== null && selection.isSelected(rowId) && selection.count() > 1,
    () => false,
  );
  const pointerPressed = useRef(false);
  const row = selected
    ? cloneElement(props.row as ReactElement<{ "aria-label"?: string; "data-selected"?: string }>, {
        "data-selected": "true",
        "aria-label": `Selected, ${(props.row as ReactElement<{ "aria-label"?: string; "data-selected"?: string }>).props["aria-label"] ?? props.thread.title}`,
      })
    : props.row;
  return (
    <div
      className={["sidebar-navigation__thread-row", props.className].filter(Boolean).join(" ")}
      data-has-actions={props.inlineActions || props.lineage !== undefined ? "true" : undefined}
      data-has-lineage={props.lineage === undefined ? undefined : "true"}
      onClickCapture={
        selection === null
          ? undefined
          : (event) => {
              pointerPressed.current = false;
              if (
                !(event.target instanceof Element) ||
                event.target.closest("button[data-thread-id]") === null
              ) {
                return;
              }
              // A press with a modifier selects the row instead of opening it;
              // a plain one opens it as it always did, and drops the selection.
              if (event.shiftKey) {
                event.preventDefault();
                event.stopPropagation();
                selection.extendTo(rowId);
              } else if (event.metaKey || event.ctrlKey) {
                event.preventDefault();
                event.stopPropagation();
                selection.toggle(rowId);
              } else {
                selection.clear();
                selection.setAnchor(rowId);
              }
            }
      }
      onFocusCapture={
        selection === null
          ? undefined
          : () => {
              // A run starts from the row the keyboard last reached; a pointer
              // press moves focus too, and must not move the start under a click.
              if (!pointerPressed.current) selection.setAnchor(rowId);
              pointerPressed.current = false;
            }
      }
      onPointerDownCapture={
        selection === null
          ? undefined
          : () => {
              pointerPressed.current = true;
            }
      }
      ref={element}
    >
      <OctantContextMenuRoot
        onOpenChange={(next) => {
          setOpen(next);
          if (next && selection !== null && !selection.isSelected(rowId)) selection.clear();
          if (next) {
            setWanted(true);
            setAsked((count) => count + 1);
          }
        }}
      >
        <ThreadRowInfoPopup
          actions={props.actions}
          menuOpen={open}
          {...(props.lineageParentTitle === undefined
            ? {}
            : { lineageParentTitle: props.lineageParentTitle })}
          projectName={props.projectName}
          thread={props.thread}
          {...(props.threadInView === true ? { threadInView: true } : {})}
        >
          <OctantContextMenuTrigger aria-expanded={open} aria-haspopup="menu" render={row} />
        </ThreadRowInfoPopup>
        <ThreadRowTrailing
          actions={props.actions}
          inlineActions={props.inlineActions}
          lineage={props.lineage}
          thread={props.thread}
        />
        {wanted ? (
          <LazyPartBoundary asked={asked} what="this thread's menu">
            <Suspense fallback={null}>
              {inSelection && selection !== null ? (
                <DeferredSidebarSelectionMenu store={selection} />
              ) : (
                <DeferredThreadRowMenu
                  actions={props.actions}
                  {...(threadCoordinatorMenuOffers(props.thread, props.actions)
                    ? {
                        coordinatorItems: (
                          <ThreadCoordinatorMenuItems
                            actions={props.actions}
                            thread={props.thread}
                          />
                        ),
                      }
                    : {})}
                  thread={props.thread}
                />
              )}
            </Suspense>
          </LazyPartBoundary>
        ) : null}
      </OctantContextMenuRoot>
    </div>
  );
}

export interface ProjectThreadListProps {
  /** Rows shown before the list folds behind Show more; absent shows every row. */
  readonly collapsedLimit?: number;
  readonly actions?: ThreadListActions;
  readonly activeThreadId?: string;
  /** Every thread this window has open, so a split view marks all of them. */
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly onRenameThread?: (threadId: string, title: string) => void;
  /**
   * Nests the rows under the checkout they run in, when the list has threads in
   * two or more. The Project tree opts in; a flat list of one Project's threads
   * elsewhere has no use for the extra level.
   */
  readonly groupByCheckout?: boolean;
  /**
   * Lists the Project's coordinators first, each with its open workers folded
   * beneath it, and leaves those workers out of the rows below. The sidebar's
   * Project tree opts in (docs/design/workspace.md#coordinators).
   */
  readonly groupCoordinators?: boolean;
  /** Shown only when the list is ready and genuinely holds no threads. */
  readonly emptyMessage?: string;
  readonly errorMessage?: string;
  readonly id?: string;
  /**
   * Names the list as its own region. Omit when an enclosing region already
   * names it: two landmarks holding the same rows under the same name is worse
   * for landmark navigation than one.
   */
  readonly label?: string;
  readonly onRetry?: () => void;
  readonly onSelectThread: SelectSidebarThread;
  readonly onOpenProjectConversationShortcut?: ((projectId: string) => void) | undefined;
  /** Resolves the Project name for the thread; used only by the hover info card. */
  readonly projectNameForThread?: (thread: ThreadNavigationItem) => string | undefined;
  /** Resolves an authorized destination Project name for cross-Project workers; omits unknown/unauthorized IDs. */
  readonly destinationProjectNameForThread?: (thread: ThreadNavigationItem) => string | undefined;
  readonly status?: ProjectThreadListStatus;
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
}

/**
 * A list of one Project's threads, optionally its own focusable region. A
 * partial list keeps its status above the rows it did receive rather than
 * hiding them.
 */
export function ProjectThreadList(props: ProjectThreadListProps) {
  const status = props.status ?? "ready";
  // A thread started from a suggested task sits under the thread that
  // suggested it; grouping by checkout happens on the rest, so a worktree
  // child stays under its primary-checkout parent.
  const followUpParents = useContext(FollowUpLineageContext);
  // Nesting runs on the whole list first: a coordinator's or worker's
  // follow-up child must not be left at the top level just because the
  // coordinator split removed its parent before nesting saw it.
  const nesting = useMemo(() => {
    if (!props.groupCoordinators) return nestFollowUpThreads(props.threads, followUpParents);
    const parents = new Map(followUpParents);
    // A thread can become a coordinator after it started as a follow-up.
    // Its section and its managed workers take precedence over that origin.
    for (const { coordinator, workers } of groupCoordinatorThreads(props.threads).coordinators) {
      parents.delete(coordinator.threadId);
      for (const worker of workers) parents.delete(worker.threadId);
    }
    return nestFollowUpThreads(props.threads, parents);
  }, [props.groupCoordinators, props.threads, followUpParents]);
  const coordinatorSplit = useMemo(
    () =>
      props.groupCoordinators === true
        ? groupCoordinatorThreads(nesting.topLevel)
        : { coordinators: [], others: nesting.topLevel },
    [props.groupCoordinators, nesting.topLevel],
  );
  const groups =
    props.groupByCheckout === true ? groupThreadsByCheckout(coordinatorSplit.others) : undefined;
  const similar = useSimilarTitles(props.threads);
  const rows = (threads: ReadonlyArray<ThreadNavigationItem>, grouped: boolean) => (
    <ProjectThreadRows
      {...(props.actions === undefined ? {} : { actions: props.actions })}
      {...(props.activeThreadId === undefined ? {} : { activeThreadId: props.activeThreadId })}
      {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
      {...(props.onRenameThread === undefined ? {} : { onRenameThread: props.onRenameThread })}
      onSelectThread={props.onSelectThread}
      {...(props.projectNameForThread === undefined
        ? {}
        : { projectNameForThread: props.projectNameForThread })}
      {...(props.collapsedLimit === undefined ? {} : { collapsedLimit: props.collapsedLimit })}
      {...(grouped ? { hideCheckoutFact: true, lineageThreads: props.threads } : {})}
      showWorkerOwner
      threads={threads}
    />
  );
  return (
    <SimilarTitlesContext.Provider value={similar}>
      <div
        {...(props.label === undefined
          ? {}
          : { "aria-label": props.label, role: "region", tabIndex: -1 })}
        className="project-threads"
        {...(props.id === undefined ? {} : { id: props.id })}
      >
        {status === "ready" ? null : (
          <ProjectThreadStatus
            sources={[{ status, errorMessage: props.errorMessage, onRetry: props.onRetry }]}
          />
        )}
        {coordinatorSplit.coordinators.length === 0 ? null : (
          <CoordinatorThreadSection
            {...(props.actions === undefined ? {} : { actions: props.actions })}
            {...(props.activeThreadId === undefined
              ? {}
              : { activeThreadId: props.activeThreadId })}
            {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
            {...(props.onRenameThread === undefined
              ? {}
              : { onRenameThread: props.onRenameThread })}
            {...(props.onOpenProjectConversationShortcut === undefined
              ? {}
              : { onOpenProjectConversationShortcut: props.onOpenProjectConversationShortcut })}
            {...(props.projectNameForThread === undefined
              ? {}
              : { projectNameForThread: props.projectNameForThread })}
            {...(props.destinationProjectNameForThread === undefined
              ? {}
              : { destinationProjectNameForThread: props.destinationProjectNameForThread })}
            groups={coordinatorSplit.coordinators}
            expandThreads={nesting.expand}
            lineageThreads={props.threads}
            onSelectThread={props.onSelectThread}
          />
        )}
        {coordinatorSplit.others.length > 0 ? (
          groups === undefined ? (
            rows(nesting.expand(coordinatorSplit.others), false)
          ) : (
            groups.map((group) => (
              <ProjectCheckoutGroup group={group} key={group.key}>
                {rows(nesting.expand(group.threads), true)}
              </ProjectCheckoutGroup>
            ))
          )
        ) : props.threads.length === 0 && status === "ready" && props.emptyMessage !== undefined ? (
          <p className="project-threads__empty">{props.emptyMessage}</p>
        ) : null}
      </div>
    </SimilarTitlesContext.Provider>
  );
}

/**
 * Coordinators and permanent Project conversations above a Project's ordinary
 * threads (or inside Across Projects). Kept compact with no extra visible
 * sub-heading inside each Project. Each coordinator with workers has a fold
 * button that shows or hides its open workers beneath it; folded or unlisted,
 * the row carries Working and Needs you counts without duplicating totals.
 */
export function CoordinatorThreadSection(props: {
  readonly actions?: ThreadListActions;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly onRenameThread?: (threadId: string, title: string) => void;
  readonly onSelectThread: SelectSidebarThread;
  readonly onOpenProjectConversationShortcut?: ((projectId: string) => void) | undefined;
  readonly projectNameForThread?: (thread: ThreadNavigationItem) => string | undefined;
  readonly destinationProjectNameForThread?: (thread: ThreadNavigationItem) => string | undefined;
  readonly scopeForCoordinator?: ((thread: ThreadNavigationItem) => string | undefined) | undefined;
  readonly inAcrossProjects?: boolean;
  readonly sectionLabel?: string;
  readonly groups: ReadonlyArray<CoordinatorThreadGroup>;
  /** Re-attaches each listed thread's nested follow-up children, depth first. */
  readonly expandThreads: (
    list: ReadonlyArray<ThreadNavigationItem>,
  ) => ReadonlyArray<ThreadNavigationItem>;
  readonly lineageThreads: ReadonlyArray<ThreadNavigationItem>;
}) {
  const [folded, setFolded] = useState(() => readFoldedCoordinators());
  const workersId = useId();
  function toggle(coordinatorId: string) {
    const next = new Set(folded);
    if (next.has(coordinatorId)) next.delete(coordinatorId);
    else next.add(coordinatorId);
    setFolded(next);
    writeFoldedCoordinators(next);
  }
  const rows = (
    threads: ReadonlyArray<ThreadNavigationItem>,
    options?: {
      readonly indents?: ((thread: ThreadNavigationItem) => boolean) | undefined;
      readonly destinationFor?: ((thread: ThreadNavigationItem) => string | undefined) | undefined;
      readonly scopeFor?: ((thread: ThreadNavigationItem) => string | undefined) | undefined;
      readonly countsFor?: ((thread: ThreadNavigationItem) => ReactNode) | undefined;
    },
  ) => (
    <ProjectThreadRows
      {...(props.actions === undefined ? {} : { actions: props.actions })}
      {...(props.activeThreadId === undefined ? {} : { activeThreadId: props.activeThreadId })}
      indents={options?.indents}
      {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
      {...(props.onRenameThread === undefined ? {} : { onRenameThread: props.onRenameThread })}
      {...(props.onOpenProjectConversationShortcut === undefined
        ? {}
        : { onOpenProjectConversationShortcut: props.onOpenProjectConversationShortcut })}
      {...(props.projectNameForThread === undefined
        ? {}
        : { projectNameForThread: props.projectNameForThread })}
      {...(options?.scopeFor === undefined ? {} : { scopeForCoordinator: options.scopeFor })}
      {...(options?.countsFor === undefined ? {} : { workerCountsFor: options.countsFor })}
      {...(options?.destinationFor === undefined
        ? {}
        : { destinationProjectNameForThread: options.destinationFor })}
      lineageThreads={props.lineageThreads}
      onSelectThread={props.onSelectThread}
      threads={threads}
    />
  );
  return (
    <div
      aria-label={props.sectionLabel ?? "Coordinators"}
      className="project-coordinators"
      role="group"
    >
      {props.groups.map((group) => {
        const coordinatorId = group.coordinator.threadId;
        const coordinatorKey = sidebarThreadKey(group.coordinator.mode, coordinatorId);
        const isShortcut = group.coordinator.projectConversationShortcut === true;
        const coordinatorLabel =
          group.coordinator.projectConversation === true
            ? "Project conversation"
            : group.coordinator.title;
        const open = !folded.has(coordinatorKey);
        const listId = `${workersId}-${coordinatorKey}`;
        const hasWorkers = group.workers.length > 0;
        // The coordinator's own follow-up children sit between its row and
        // its counted workers; a worker's children ride inside the worker
        // rows. Neither is a managed worker, so the counts stay workers-only.
        const childRows = isShortcut ? [] : props.expandThreads([group.coordinator]).slice(1);
        const workerRows = isShortcut ? [] : props.expandThreads(group.workers);
        const hasRows = hasWorkers || childRows.length > 0;
        // Workers the Show workers setting leaves out of the list: the row
        // keeps saying how many are working and how many need you, always.
        const hidden = group.coordinator.hiddenWorkers;
        const destinationForWorker = (worker: ThreadNavigationItem): string | undefined => {
          if (coordinatorOwnerKey(worker) !== coordinatorKey) return undefined;
          if (
            worker.projectId !== undefined &&
            (props.inAcrossProjects === true ||
              (group.coordinator.projectId !== undefined &&
                worker.projectId !== group.coordinator.projectId))
          ) {
            return props.destinationProjectNameForThread !== undefined
              ? props.destinationProjectNameForThread(worker)
              : props.projectNameForThread?.(worker);
          }
          return undefined;
        };
        return (
          <div className="project-coordinator" key={projectThreadRowKey(group.coordinator)}>
            <div className="project-coordinator__row" data-open={open ? "true" : "false"}>
              {isShortcut && !hasRows ? (
                <span aria-hidden="true" className="project-coordinator__fold" />
              ) : (
                <OctantIconButton
                  aria-controls={open && hasRows ? listId : undefined}
                  aria-expanded={open}
                  className="project-coordinator__fold window-no-drag"
                  disabled={!hasRows}
                  label={
                    hasRows
                      ? hasWorkers
                        ? `${open ? "Hide" : "Show"} workers of ${coordinatorLabel}`
                        : `${open ? "Hide" : "Show"} threads of ${coordinatorLabel}`
                      : hidden !== undefined
                        ? `Workers of ${coordinatorLabel} are in its thread`
                        : `${coordinatorLabel} has no open workers`
                  }
                  onClick={() => toggle(coordinatorKey)}
                  type="button"
                  variant="bare"
                >
                  <ChevronRight aria-hidden="true" size={12} />
                </OctantIconButton>
              )}
              <div className="project-coordinator__thread">
                {rows([group.coordinator], {
                  scopeFor: props.scopeForCoordinator,
                  // In the row, beside the title, so the row's time and menu
                  // stay in the column every other row's stand in.
                  countsFor: () =>
                    open && hidden === undefined ? undefined : (
                      <CoordinatorWorkerCounts
                        coordinatorTitle={coordinatorLabel}
                        {...(hidden === undefined ? {} : { hidden })}
                        workers={open ? [] : group.workers}
                      />
                    ),
                })}
              </div>
            </div>
            {open && hasRows ? (
              <div className="project-coordinator__workers" id={listId}>
                {rows(childRows)}
                {rows(workerRows, {
                  indents: (thread) => !group.workers.includes(thread),
                  destinationFor: destinationForWorker,
                })}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/**
 * What a folded coordinator says about its workers: how many are working and
 * how many need input, read through the sidebar status policy's facts so the
 * counts match the marks the worker rows wear once unfolded. It obeys the
 * Status row property, as a folded Project's roll-up does.
 */
export function CoordinatorWorkerCounts(props: {
  readonly coordinatorTitle: string;
  readonly workers: ReadonlyArray<ThreadNavigationItem>;
  /** Workers the list leaves out, already counted. */
  readonly hidden?: { readonly working: number; readonly attention: number };
}) {
  const shows = useSidebarRowProperties();
  if (!shows.status) return null;
  const counts = {
    working: props.hidden?.working ?? 0,
    attention: props.hidden?.attention ?? 0,
  };
  for (const worker of props.workers) {
    const facts = threadRowStatusInput(worker);
    if (facts.working) counts.working += 1;
    if (facts.attention) counts.attention += 1;
  }
  const reported = (["attention", "working"] as const).filter((status) => counts[status] > 0);
  if (reported.length === 0) return null;
  const label = `${props.coordinatorTitle}: ${reported
    .map((status) => threadStatusCount(status, counts[status]))
    .join(", ")}`;
  return (
    <span aria-label={label} className="project-coordinator__counts" role="img" title={label}>
      {reported.map((status) => (
        <span className="project-coordinator__count" key={status}>
          <StatusMark state={THREAD_STATUS_PRESENTATION[status]} />
          <span aria-hidden="true">{counts[status]}</span>
        </span>
      ))}
    </span>
  );
}

/**
 * The checkout a run of threads belongs to: a heading that names the branch and
 * what kind of checkout it is, and the threads indented one step beneath it.
 *
 * The heading is inert. Nothing about a checkout is opened or changed from the
 * tree, so making it a button would add a tab stop that does nothing; the group
 * carries the same text as its accessible name instead.
 */
function ProjectCheckoutGroup(props: {
  readonly children: ReactNode;
  readonly group: CheckoutThreadGroup;
}) {
  const kind = props.group.kind === "primary" ? "Primary checkout" : "Worktree";
  return (
    <div
      aria-label={props.group.branch === undefined ? kind : `${kind}, ${props.group.branch}`}
      className="project-checkout"
      data-kind={props.group.kind}
      role="group"
    >
      <div aria-hidden="true" className="project-checkout__row">
        <span className="project-checkout__glyph">
          {props.group.kind === "primary" ? (
            <GitBranch aria-hidden="true" size={16} />
          ) : (
            <Worktree aria-hidden="true" size={16} />
          )}
        </span>
        {props.group.branch === undefined ? null : (
          <span className="project-checkout__branch" title={props.group.branch}>
            {props.group.branch}
          </span>
        )}
        <span className="project-checkout__kind">{kind}</span>
      </div>
      <div className="project-checkout__threads">{props.children}</div>
    </div>
  );
}
