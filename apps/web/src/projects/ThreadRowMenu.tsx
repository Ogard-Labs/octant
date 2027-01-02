import type { CoordinatorWorkerLevel, ThreadBoardPullRequestIdentity } from "@octant/contracts";
import type { ThreadRowGrouping } from "./threadGroupStore";
import type { SnoozeTarget } from "./ThreadSnooze";
import { COORDINATOR_WORKER_LEVELS } from "./coordinatorChoices";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import {
  BellRing,
  ClipboardCheck,
  Folder,
  Gauge,
  Network,
  RotateCw,
  Undo2,
  type IconComponent,
} from "../ui/icons";
import type { ReactNode } from "react";
import {
  OctantContextMenuCheckboxItem,
  OctantContextMenuGroup,
  OctantContextMenuItem,
  OctantContextMenuLabel,
  OctantContextMenuSeparator,
  OctantContextMenuSub,
  OctantContextMenuSubContent,
  OctantContextMenuSubTrigger,
} from "../ui/base/OctantContextMenu";

/**
 * What a thread row can be asked to do without leaving the sidebar.
 *
 * Every action is optional, and an absent one renders no item. A menu that
 * offers what the host cannot carry out reads as a broken feature, so the
 * shorter menu is the honest one — the same rule the pin affordance in the Code
 * sidebar already follows.
 */
export interface ThreadRowActions {
  /** Absent when the host cannot archive this thread. */
  readonly onArchiveThread?: (threadId: string) => void;
  /**
   * Settles a thread, filing it under Settled without archiving it.
   * Paired with {@link onReopenThread}: the menu offers whichever of the two
   * would change the thread. Absent when the host cannot put threads away.
   */
  readonly onCompleteThread?: (threadId: string) => void;
  readonly onReopenThread?: (threadId: string) => void;
  /**
   * Hides the thread until the ISO wake time. Paired with
   * {@link onWakeThread} the same way. Absent when the host cannot snooze.
   */
  readonly checkChoicesFor?: (threadId: string) => SnoozeTarget["checkChoices"];
  readonly onSnoozeThread?: (
    threadId: string,
    until: string,
    expectedVersion?: ThreadNavigationItem["codeVersion"],
  ) => void;
  readonly onWakeThread?: (threadId: string) => void;
  /**
   * Clears the thread's open follow-up. Paired with {@link onMarkFollowUp}: a
   * host that can set the mark can clear it, so the menu offers whichever of
   * the two would change the thread.
   */
  readonly onCompleteFollowUp?: (threadId: string) => void;
  /** Absent when the host cannot record a follow-up on this thread. */
  readonly onMarkFollowUp?: (threadId: string) => void;
  /** Prepare a private Canvas. The person approves publication separately. */
  readonly onShareThread?: (threadId: string) => void;
  /**
   * Absent when no export client resolves for this window, which is the same
   * test the thread actions menu applies before offering Export.
   */
  readonly onExportThread?: (threadId: string, title: string) => void;
  /**
   * Absent when no hand-off client resolves for this window. The row's Project
   * id is passed so the dialog can say first that a thread outside a Project
   * has nowhere to keep the document.
   */
  readonly onHandOffThread?: (
    threadId: string,
    title: string,
    projectId: string | undefined,
  ) => void;
  /**
   * Keeps the thread out of person memory: nothing is learned from it and
   * what was is forgotten. Undone in Settings › Memory. Absent when this
   * window cannot change memory.
   */
  readonly onLeaveNoTrace?: (threadId: string, title: string) => void;
  /** Absent when nothing tracks read state for this thread. */
  readonly onMarkThreadRead?: (threadId: string) => void;
  /** Absent when nothing tracks read state for this thread. */
  readonly onMarkThreadUnread?: (threadId: string) => void;
  /**
   * Places the thread in a new split pane of this window. Absent when the
   * workspace cannot accept a split. Distinct from {@link onPinThread}, which
   * only marks the thread in the list.
   */
  readonly onPinInPane?: (threadId: string) => void;
  /**
   * Attaches this thread as read-only context on the focused composer, the
   * same mention a drop would add. Absent when no composer can receive it.
   */
  readonly onAttachAsContext?: (threadId: string, title: string) => void;
  /** Absent when the host cannot accept a list pin. */
  readonly onPinThread?: (threadId: string, pinned: boolean) => void;
  /**
   * Opens one of the row's exact linked pull requests in the read-only Review
   * dock. Absent when this window has no Review dock to open it in.
   */
  readonly onOpenPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  /**
   * Opens the same pull request on github.com in the default browser. Absent
   * when no external route is offered, which also hides Cmd-click.
   */
  readonly onOpenPullRequestOnGithub?: (identity: ThreadBoardPullRequestIdentity) => void;
  /** Asks the list to open its rename field; the list owns the commit. */
  readonly onStartRenameThread?: (rowKey: string) => void;
  /**
   * Opens the choice of Project to file a folder or checkout thread into. The row's
   * Project id is passed so the dialog can compare folders. Absent when the
   * host cannot move this kind of thread.
   */
  readonly onMoveToProject?: (
    threadId: string,
    title: string,
    projectId: string | undefined,
  ) => void;
  /**
   * Whether this row's kind can move at all. A list that mixes kinds sets it so
   * a row of a kind with no move never offers an item that would do nothing.
   */
  readonly canMoveToProject?: (threadId: string) => boolean;
  /**
   * Turns a scratch-folder folder thread's Project into an ordinary folder Project
   * in place. Only offered on rows belonging to a scratch Project.
   */
  readonly onTurnIntoProject?: (
    threadId: string,
    title: string,
    projectId: string | undefined,
  ) => void;
  /**
   * Whether this row lives in a scratch folder and can be turned into a
   * Project. Lets mixed lists and ordinary Projects hide the item cleanly.
   */
  readonly canTurnIntoProject?: (threadId: string, projectId: string | undefined) => boolean;
  /**
   * Make coordinator and Stop coordinating (docs/design/coordinator-threads.md).
   * Never offered on a worker, which the host refuses as a coordinator. Absent
   * where the host has no coordinators, such as Chat and Work rows.
   */
  readonly onSetCoordinator?: (
    threadId: string,
    coordinator: boolean,
    /** Fixes every worker's level; read only while making a coordinator. */
    workerLevel?: CoordinatorWorkerLevel,
  ) => void;
  /** Opens a running coordinator's limits. Absent where the host has no coordinators. */
  readonly onEditCoordinatorBounds?: (threadId: string) => void;
  /** Opens Projects & folders, on a coordinator and on a thread about to become one. */
  readonly onEditCoordinatorPlaces?: (threadId: string) => void;
  /**
   * Opens the Coordinate review for these threads, with the coordinator they
   * were dropped on. Absent where the host has no coordinators.
   */
  readonly onCoordinateThreads?: (threadIds: ReadonlyArray<string>, coordinatorId?: string) => void;
  /** Hand back: ends the direction of each of these threads. */
  readonly onHandBackThreads?: (threadIds: ReadonlyArray<string>) => void;
  /** The thread's Wake when a message arrives switch, in Code and Work. Absent in Chat. */
  readonly onSetMessageWake?: (threadId: string, wake: boolean) => void;
  /** Whether this row's kind has the message wake, in a list that mixes kinds. */
  readonly canSetMessageWake?: (threadId: string) => boolean;
  /** Wake for coordinator on a worker, and Wake automatically on a directed thread. */
  readonly onSetCoordinatorWake?: (threadId: string, wake: boolean) => void;
  /** The thread's Continue after restart switch, in every mode. */
  readonly onSetRestartContinuation?: (threadId: string, continueAfterRestart: boolean) => void;
  /** Whether the host may settle this thread on its own, in every mode. */
  readonly onSetAutoSettle?: (threadId: string, autoSettle: "default" | "never") => void;
  /** The groups this thread can be put in without dragging it; absent while groups are off. */
  readonly grouping?: ThreadRowGrouping;
}

export function threadRowMenuIsEmpty(actions: ThreadRowActions | undefined): boolean {
  if (actions === undefined) return true;
  return (
    actions.onArchiveThread === undefined &&
    actions.onCompleteThread === undefined &&
    actions.onReopenThread === undefined &&
    actions.onSnoozeThread === undefined &&
    actions.onWakeThread === undefined &&
    actions.onCompleteFollowUp === undefined &&
    actions.onMarkFollowUp === undefined &&
    actions.onShareThread === undefined &&
    actions.onExportThread === undefined &&
    actions.onHandOffThread === undefined &&
    actions.onLeaveNoTrace === undefined &&
    actions.onMarkThreadRead === undefined &&
    actions.onMarkThreadUnread === undefined &&
    actions.onPinInPane === undefined &&
    actions.onAttachAsContext === undefined &&
    actions.onPinThread === undefined &&
    actions.onOpenPullRequest === undefined &&
    actions.onOpenPullRequestOnGithub === undefined &&
    actions.onStartRenameThread === undefined &&
    actions.onMoveToProject === undefined &&
    actions.onTurnIntoProject === undefined &&
    actions.onSetCoordinator === undefined &&
    actions.onEditCoordinatorBounds === undefined &&
    actions.onEditCoordinatorPlaces === undefined &&
    actions.onCoordinateThreads === undefined &&
    actions.onHandBackThreads === undefined &&
    actions.onSetMessageWake === undefined &&
    actions.onSetCoordinatorWake === undefined &&
    actions.onSetRestartContinuation === undefined &&
    actions.onSetAutoSettle === undefined &&
    actions.grouping === undefined
  );
}

export type ThreadCoordinatorActions = Pick<
  ThreadRowActions,
  | "onSetCoordinator"
  | "onEditCoordinatorBounds"
  | "onEditCoordinatorPlaces"
  | "onCoordinateThreads"
  | "onHandBackThreads"
  | "onSetMessageWake"
  | "onSetCoordinatorWake"
  | "onSetRestartContinuation"
  | "onSetAutoSettle"
>;

/**
 * The coordinator items a checkout thread's menu offers, in the row menu and the
 * thread pane's header menu alike (docs/design/workspace.md#coordinators).
 * A worker belongs to the coordinator that started it and never becomes one,
 * so it offers the worker's own switch in place of the role. The designated
 * planner coordinates because of its designation, which a person removes
 * from the Project overview, so the role item would do nothing there. A
 * thread a person put under a coordinator can be handed back, and takes no role
 * of its own until then.
 */
export function coordinatorMenuChoices(
  thread: ThreadNavigationItem,
  actions: ThreadCoordinatorActions & Pick<ThreadRowActions, "canSetMessageWake">,
) {
  const worker = thread.coordinatorThreadId !== undefined;
  const directed = thread.directorThreadId !== undefined;
  return {
    role: worker || directed || thread.planner === true ? undefined : actions.onSetCoordinator,
    coordinate: thread.coordinatable === true ? actions.onCoordinateThreads : undefined,
    handBack: directed ? actions.onHandBackThreads : undefined,
    directionWake: directed ? actions.onSetCoordinatorWake : undefined,
    // The designated planner holds no bounds of its own: it is not a
    // coordinator on its record, and the host refuses bounds for it.
    bounds:
      thread.coordinator === true && thread.planner !== true
        ? actions.onEditCoordinatorBounds
        : undefined,
    // The planner stays with its Project, as its designation does.
    places:
      worker || directed || thread.planner === true ? undefined : actions.onEditCoordinatorPlaces,
    messageWake:
      actions.canSetMessageWake?.(thread.navigationId ?? thread.threadId) === false
        ? undefined
        : actions.onSetMessageWake,
    coordinatorWake: worker ? actions.onSetCoordinatorWake : undefined,
    restartContinuation: actions.onSetRestartContinuation,
    autoSettle: actions.onSetAutoSettle,
  };
}

export function threadCoordinatorMenuOffers(
  thread: ThreadNavigationItem,
  actions: ThreadCoordinatorActions & Pick<ThreadRowActions, "canSetMessageWake">,
): boolean {
  const choices = coordinatorMenuChoices(thread, actions);
  return (
    choices.role !== undefined ||
    choices.bounds !== undefined ||
    choices.places !== undefined ||
    choices.coordinate !== undefined ||
    choices.handBack !== undefined ||
    choices.directionWake !== undefined ||
    choices.messageWake !== undefined ||
    choices.coordinatorWake !== undefined ||
    choices.restartContinuation !== undefined ||
    choices.autoSettle !== undefined
  );
}

export function ThreadCoordinatorMenuItems(props: {
  readonly thread: ThreadNavigationItem;
  readonly actions: ThreadCoordinatorActions & Pick<ThreadRowActions, "canSetMessageWake">;
}) {
  const threadId = props.thread.navigationId ?? props.thread.threadId;
  const {
    role,
    coordinate,
    handBack,
    directionWake,
    bounds,
    places,
    messageWake,
    coordinatorWake,
    restartContinuation,
    autoSettle,
  } = coordinatorMenuChoices(props.thread, props.actions);
  const coordinator = props.thread.coordinator === true;
  return (
    <OctantContextMenuGroup>
      {role === undefined ? null : coordinator ? (
        <OctantContextMenuItem
          className="thread-row-context-menu__item"
          label="Stop coordinating"
          onClick={() => role(threadId, false)}
        >
          <MenuContent icon={Network}>Stop coordinating</MenuContent>
        </OctantContextMenuItem>
      ) : (
        // The level its workers start at is fixed only while the thread is
        // made a coordinator, so the choice a coordinator draft's Limits
        // offers is offered here too.
        <OctantContextMenuSub>
          <OctantContextMenuSubTrigger
            className="thread-row-context-menu__item"
            label="Make coordinator"
          >
            <MenuContent icon={Network}>Make coordinator</MenuContent>
          </OctantContextMenuSubTrigger>
          {/* The full sentences overran a submenu at 420px, so the shared
              start of each choice is the group's heading. */}
          <OctantContextMenuSubContent className="thread-row-context-menu">
            <OctantContextMenuGroup>
              <OctantContextMenuLabel>Workers start at</OctantContextMenuLabel>
              {COORDINATOR_WORKER_LEVELS.map((choice) => (
                <OctantContextMenuItem
                  className="thread-row-context-menu__item"
                  key={choice.id}
                  label={choice.label}
                  onClick={() => role(threadId, true, choice.level)}
                >
                  <span className="thread-row-context-menu__item-label">{choice.menuLabel}</span>
                </OctantContextMenuItem>
              ))}
            </OctantContextMenuGroup>
            {/* A level above keeps the home Project alone, in one press. This
                asks where the workers may start as well. */}
            {places === undefined ? null : (
              <>
                <OctantContextMenuSeparator />
                <OctantContextMenuItem
                  className="thread-row-context-menu__item"
                  label="Projects & folders…"
                  onClick={() => places(threadId)}
                >
                  <span className="thread-row-context-menu__item-label">
                    Projects &amp; folders…
                  </span>
                </OctantContextMenuItem>
              </>
            )}
          </OctantContextMenuSubContent>
        </OctantContextMenuSub>
      )}
      {coordinate === undefined ? null : (
        <OctantContextMenuItem
          className="thread-row-context-menu__item"
          label="Coordinate…"
          onClick={() => coordinate([threadId])}
        >
          <MenuContent icon={Network}>Coordinate…</MenuContent>
        </OctantContextMenuItem>
      )}
      {handBack === undefined ? null : (
        <OctantContextMenuItem
          className="thread-row-context-menu__item"
          label="Hand back"
          onClick={() => handBack([threadId])}
        >
          <MenuContent icon={Undo2}>Hand back</MenuContent>
        </OctantContextMenuItem>
      )}
      {directionWake === undefined ? null : (
        <OctantContextMenuCheckboxItem
          checked={props.thread.directionWake === true}
          className="thread-row-context-menu__item"
          label="Wake automatically"
          onCheckedChange={(checked) => directionWake(threadId, checked)}
        >
          <MenuContent icon={BellRing}>Wake automatically</MenuContent>
        </OctantContextMenuCheckboxItem>
      )}
      {bounds === undefined ? null : (
        <OctantContextMenuItem
          className="thread-row-context-menu__item"
          label="Coordinator limits…"
          onClick={() => bounds(threadId)}
        >
          <MenuContent icon={Gauge}>Coordinator limits…</MenuContent>
        </OctantContextMenuItem>
      )}
      {places === undefined || !coordinator ? null : (
        <OctantContextMenuItem
          className="thread-row-context-menu__item"
          label="Projects & folders…"
          onClick={() => places(threadId)}
        >
          <MenuContent icon={Folder}>Projects &amp; folders…</MenuContent>
        </OctantContextMenuItem>
      )}
      {messageWake === undefined ? null : (
        <OctantContextMenuCheckboxItem
          checked={props.thread.messageWake === true}
          className="thread-row-context-menu__item"
          label="Wake when a message arrives"
          onCheckedChange={(checked) => messageWake(threadId, checked)}
        >
          <MenuContent icon={BellRing}>Wake when a message arrives</MenuContent>
        </OctantContextMenuCheckboxItem>
      )}
      {coordinatorWake === undefined ? null : (
        <OctantContextMenuCheckboxItem
          checked={props.thread.coordinatorWakeOff !== true}
          className="thread-row-context-menu__item"
          label="Wake for coordinator"
          onCheckedChange={(checked) => coordinatorWake(threadId, checked)}
        >
          <MenuContent icon={BellRing}>Wake for coordinator</MenuContent>
        </OctantContextMenuCheckboxItem>
      )}
      {restartContinuation === undefined ? null : (
        <OctantContextMenuCheckboxItem
          checked={props.thread.restartContinuationOff !== true}
          className="thread-row-context-menu__item"
          label="Continue after restart"
          onCheckedChange={(checked) => restartContinuation(threadId, checked)}
        >
          <MenuContent icon={RotateCw}>Continue after restart</MenuContent>
        </OctantContextMenuCheckboxItem>
      )}
      {autoSettle === undefined ? null : (
        <OctantContextMenuCheckboxItem
          checked={props.thread.autoSettle === "never"}
          className="thread-row-context-menu__item"
          label="Never settle automatically"
          onCheckedChange={(checked) => autoSettle(threadId, checked ? "never" : "default")}
        >
          <MenuContent icon={ClipboardCheck}>Never settle automatically</MenuContent>
        </OctantContextMenuCheckboxItem>
      )}
    </OctantContextMenuGroup>
  );
}

export function MenuContent(props: { readonly icon: IconComponent; readonly children: ReactNode }) {
  const Icon = props.icon;
  return (
    <>
      <span aria-hidden="true" className="thread-row-context-menu__icon">
        <Icon size={16} />
      </span>
      <span className="thread-row-context-menu__item-label">{props.children}</span>
    </>
  );
}
