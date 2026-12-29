import { WORKER_STATE_PRESENTATION } from "@octant/theme/work-presentation";
import type { NavigatorSavedTarget } from "@octant/contracts";
import { ChevronDown, Network } from "../ui/icons";
import { Suspense, useContext, useId, useReducer, useRef, useState } from "react";
import { placeByTurn, type ThreadTurnSpan } from "../canvas/threadCanvasPlacement";
import { buildNavigatorSavedTarget } from "../navigator/NavigatorFollowing";
import { useNavigatorSavedFollowingContext } from "../navigator/useNavigatorSavedFollowing";
import { WorkerMark } from "../projects/coordinatorMarks";
import { coordinatorMenuChoices, type ThreadCoordinatorActions } from "../projects/ThreadRowMenu";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { RevealHiddenStepsContext } from "../transcript/revealHiddenSteps";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuSwitchItem,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { StatusMark } from "../ui/StatusMark";
import {
  coordinatorWorkerCount,
  coordinatorWorkersStanding,
  type CoordinatorWorkerRow,
} from "./coordinatorWorkerPanel";
import type { CoordinatorModelRoutingDialogProps } from "./CoordinatorModelRoutingDialog";
import type { CoordinatorBranchPreviewContext } from "./CoordinatorWorkersSidePanel";
import { useCoordinatorWorkersPanel } from "./coordinatorWorkersPanelStore";
import { RetryOnLoadFailure, retryableLazy, type RetryableLazy } from "./RetryOnLoadFailure";
import "./coordinator-workers.css";

/** The workers a coordinator's thread shows, and the action that opens one. */
export interface CoordinatorWorkersSource {
  readonly rows: ReadonlyArray<CoordinatorWorkerRow>;
  readonly onOpenWorker: (threadId: string) => void;
  readonly onOpenBeside?: ((threadId: string) => void) | undefined;
}

/**
 * The Workers button in a coordinator's pane header. It opens the panel beside
 * the transcript, and the count says how many workers need you so a closed
 * panel hides nothing.
 */
export function CoordinatorWorkersToggle(props: {
  readonly coordinatorThreadId: string;
  readonly workerCount: number;
  readonly needsYouCount: number;
}) {
  const [open, setOpen] = useCoordinatorWorkersPanel(props.coordinatorThreadId);
  return (
    <OctantButton
      aria-expanded={open}
      className="coordinator-workers-toggle window-no-drag"
      onClick={() => setOpen(!open)}
      // The pane header's grip starts a drag on pointerdown; a press that
      // begins on this control must stay a click.
      onPointerDown={(event) => event.stopPropagation()}
      size="sm"
      title="Workers"
      type="button"
      variant="ghost"
    >
      <Network aria-hidden="true" size={16} />
      <span className="coordinator-workers-toggle__word">Workers</span>
      {props.workerCount === 0 ? null : (
        <span className="coordinator-workers-toggle__count">{props.workerCount}</span>
      )}
      {props.needsYouCount === 0 ? null : (
        <span className="sr-only">{`, ${String(props.needsYouCount)} need you`}</span>
      )}
    </OctantButton>
  );
}

/**
 * What a worker's pane header says: whose worker it is and the way back. The
 * worker is listed nowhere new by being open (docs/design/workspace.md#coordinators).
 */
export function WorkerOfStrip(props: {
  readonly backLabel?: string;
  readonly onOpenProject?: () => void;
  readonly coordinatorTitle: string;
  readonly onBack: () => void;
}) {
  return (
    <span className="worker-of-strip window-no-drag">
      <WorkerMark coordinatorName={props.coordinatorTitle} size={16} />
      <span className="worker-of-strip__label" title={`Worker of ${props.coordinatorTitle}`}>
        {`Worker of ${props.coordinatorTitle}`}
      </span>
      <OctantButton
        onClick={props.onBack}
        onPointerDown={(event) => event.stopPropagation()}
        size="sm"
        type="button"
        variant="ghost"
      >
        {props.backLabel ?? "Back to coordinator"}
      </OctantButton>
      {props.onOpenProject && (
        <OctantButton type="button" variant="ghost" size="sm" onClick={props.onOpenProject}>
          Back to Project
        </OctantButton>
      )}
    </span>
  );
}

/**
 * A small card in the coordinator's transcript for a worker it started: its
 * title, model and live state, from host facts and never agent text. Clicking
 * opens the worker. Of a worker's progress it says the count alone: the card
 * is as wide as its words, and the step in hand changes many times a minute.
 */
function WorkerCard(props: {
  readonly row: CoordinatorWorkerRow;
  readonly onOpenWorker: (threadId: string) => void;
  readonly onOpenBeside?: ((threadId: string) => void) | undefined;
}) {
  const { onOpenBeside, row } = props;
  const presentation = WORKER_STATE_PRESENTATION[row.state];
  const done = row.progress?.count;
  return (
    <div className="coordinator-worker-card-actions">
      <OctantButton
        aria-label={`Worker ${row.title}, ${presentation.label}${done === undefined ? "" : `, ${done} tasks done`}`}
        className="coordinator-worker-card"
        data-state={row.state}
        onClick={() => props.onOpenWorker(row.threadId)}
        type="button"
        variant="bare"
      >
        <WorkerMark size={16} />
        <span className="coordinator-worker-card__title" title={row.title}>
          {row.title}
        </span>
        <span className="coordinator-worker-card__model">{row.modelLabel}</span>
        <span className="coordinator-worker-card__state">
          <StatusMark state={presentation} />
          {done === undefined ? presentation.label : `${presentation.label} · ${done}`}
        </span>
      </OctantButton>
      {onOpenBeside && (
        <OctantButton
          size="sm"
          variant="ghost"
          aria-label={`Open ${row.title} beside the Project`}
          onClick={() => onOpenBeside(row.threadId)}
        >
          Open beside
        </OctantButton>
      )}
    </div>
  );
}

/** A card for each worker, as a Project's page lists them. */
export function CoordinatorWorkerCards(props: CoordinatorWorkersSource) {
  if (props.rows.length === 0) return null;
  return (
    <div className="coordinator-worker-cards thread-column">
      {props.rows.map((row) => (
        <WorkerCard key={row.threadId} {...props} row={row} />
      ))}
    </div>
  );
}

/**
 * Workers that stand together in the coordinator's transcript. One worker is
 * its card. Several are one line that counts them and says where they stand,
 * and opens in place to a card each. Find reads what is drawn, so the line
 * stands open while it searches.
 */
export function CoordinatorWorkerGroup(
  props: CoordinatorWorkersSource & {
    /**
     * The workers whose line the person opened. The pane keeps them, since a
     * line is drawn anew when its turn gets another row and when it scrolls out
     * and back. One of them holds the line open, whichever others come and go.
     */
    readonly openedWorkers: Set<string>;
  },
) {
  const { openedWorkers, rows } = props;
  const listId = useId();
  const [, redraw] = useReducer((drawn: number) => drawn + 1, 0);
  const revealed = useContext(RevealHiddenStepsContext);
  const open = revealed || rows.some((row) => openedWorkers.has(row.threadId));
  if (rows.length < 2) return <CoordinatorWorkerCards {...props} />;
  const toggle = () => {
    for (const { threadId } of rows) {
      if (open) openedWorkers.delete(threadId);
      else openedWorkers.add(threadId);
    }
    redraw();
  };
  const count = coordinatorWorkerCount(rows.length);
  const standing = coordinatorWorkersStanding(rows);
  return (
    <div className="coordinator-worker-cards thread-column">
      <div className="coordinator-worker-card-actions">
        <OctantButton
          aria-controls={open ? listId : undefined}
          aria-expanded={open}
          aria-label={`${count}, ${standing.words}`}
          className="coordinator-worker-card"
          data-state={standing.state}
          onClick={toggle}
          type="button"
          variant="bare"
        >
          <WorkerMark size={16} />
          <span className="coordinator-worker-card__count">{count}</span>
          <span className="coordinator-worker-card__standing">
            <StatusMark state={WORKER_STATE_PRESENTATION[standing.state]} />
            <span>{standing.words}</span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className="coordinator-worker-card__chevron"
            data-open={open}
            size={16}
          />
        </OctantButton>
      </div>
      {open ? (
        <div
          aria-label="Workers"
          className="coordinator-worker-cards__opened"
          id={listId}
          role="group"
        >
          {rows.map((row) => (
            <WorkerCard key={row.threadId} {...props} row={row} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Where a coordinator's workers go in its transcript. A turn's workers stand
 * after its last row, by the host's creation time for each. Those the
 * transcript cannot place yet (turns not loaded, or created before the first
 * turn) stand together at its end, so none is hidden.
 */
export function placeWorkerGroups(
  source: CoordinatorWorkersSource,
  turns: ReadonlyArray<ThreadTurnSpan>,
  openedWorkers: Set<string>,
) {
  const { byRow, placed } = placeByTurn(
    turns,
    source.rows,
    (row) => row.createdAt,
    (row) => row.threadId,
  );
  const group = (rows: ReadonlyArray<CoordinatorWorkerRow>) => (
    <CoordinatorWorkerGroup {...source} openedWorkers={openedWorkers} rows={rows} />
  );
  return {
    afterRow: (rowKey: string) => group(byRow.get(rowKey) ?? []),
    atEnd: group(source.rows.filter((row) => !placed.has(row.threadId))),
  };
}

// The Workers panel and the Playbooks and Model routing dialogs load on first
// open, so a coordinator's pane adds only its header buttons to the window's
// first load.
const CoordinatorWorkersSidePanel = retryableLazy(() => import("./CoordinatorWorkersSidePanel"));
const CoordinatorPlaybooksPanel = retryableLazy(() => import("./CoordinatorPlaybooksPanel"));
const CoordinatorModelRoutingDialog = retryableLazy(
  () => import("./CoordinatorModelRoutingDialog"),
);

/** Renders a part's latest load, read at render so a retry's fresh load replaces a failed one. */
function LoadedPart<P extends object>(input: {
  readonly part: RetryableLazy<P>;
  readonly props: P;
}) {
  const Part = input.part.current();
  return <Part {...input.props} />;
}

/** The panel beside the transcript while this coordinator's Workers button has it open. */
export function CoordinatorWorkersPanelSlot(props: {
  readonly coordinatorThreadId: string;
  readonly coordinatorTitle: string;
  readonly source: CoordinatorWorkersSource;
  readonly onSelectPullRequest?: (row: CoordinatorWorkerRow) => void;
  readonly onPreviewBranches?: () => void;
  readonly branchPreview?: CoordinatorBranchPreviewContext;
}) {
  const [open] = useCoordinatorWorkersPanel(props.coordinatorThreadId);
  return open ? (
    <RetryOnLoadFailure onRetry={CoordinatorWorkersSidePanel.retry} what="Workers">
      <Suspense fallback={null}>
        <LoadedPart part={CoordinatorWorkersSidePanel} props={props} />
      </Suspense>
    </RetryOnLoadFailure>
  ) : null;
}

/**
 * What the Model routing dialog shows and saves for the thread whose menu
 * opens it. The menu adds the thread's title, the host and where focus returns.
 */
export type CoordinatorModelRoutingSource = Omit<
  CoordinatorModelRoutingDialogProps,
  "title" | "serverUrl" | "windowCapability" | "onClose" | "restoreFocus"
>;

/**
 * Keep Playbooks and Model routing outside the popup so closing the menu
 * leaves the lazy dialog mounted and the Coordinator trigger can take focus
 * again.
 */
export function CoordinatorMenu(props: {
  readonly thread: ThreadNavigationItem;
  readonly actions: ThreadCoordinatorActions;
  readonly doneWhenCount?: number;
  /** Read when the dialog opens, so a closed menu costs the pane nothing. */
  readonly modelRouting: () => CoordinatorModelRoutingSource;
  /**
   * The Project conversation: it coordinates without the role a person gives,
   * so its menu omits named-coordinator role controls and shows Model routing,
   * with Limits and Done when before it while `allowWatches` is passed.
   */
  readonly routingOnly?: boolean;
  /** The host takes limits and Done when on this Project conversation. */
  readonly allowWatches?: boolean;
  /** Stable target for Follow / Unfollow in Navigator. */
  readonly navigatorTarget?: NavigatorSavedTarget;
  readonly serverUrl: string;
  readonly windowCapability: string;
}) {
  const [playbooksOpen, setPlaybooksOpen] = useState(false);
  const [modelRoutingOpen, setModelRoutingOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const savedFollowing = useNavigatorSavedFollowingContext();
  const { bounds, messageWake } = coordinatorMenuChoices(props.thread, props.actions);
  const threadId = props.thread.navigationId ?? props.thread.threadId;
  const routingOnly = props.routingOnly === true;
  const resolvedNavigatorTarget =
    props.navigatorTarget ??
    buildNavigatorSavedTarget({
      mode: "code",
      threadId: props.thread.threadId,
      projectId: props.thread.projectId,
      projectConversation: props.thread.projectConversation,
    });
  const followedInNavigator =
    savedFollowing?.supported === true &&
    resolvedNavigatorTarget !== undefined &&
    savedFollowing.isSaved(resolvedNavigatorTarget);
  return (
    <>
      <OctantMenuRoot>
        <OctantMenuTrigger
          className="coordinator-workers-toggle window-no-drag"
          onPointerDown={(event) => event.stopPropagation()}
          ref={button}
          render={<OctantButton size="sm" type="button" variant="ghost" />}
        >
          Coordinator
          <ChevronDown aria-hidden="true" size={12} />
        </OctantMenuTrigger>
        <OctantMenuPortal>
          <OctantMenuPositioner align="end">
            <OctantMenuPopup
              aria-label="Coordinator"
              onPointerDown={(event) => event.stopPropagation()}
            >
              {bounds === undefined || (routingOnly && props.allowWatches !== true) ? null : (
                <OctantMenuItem onClick={() => bounds(threadId)}>
                  Limits and Done when
                  {props.doneWhenCount ? ` (${props.doneWhenCount})` : ""}…
                </OctantMenuItem>
              )}
              {routingOnly ? null : (
                <OctantMenuItem onClick={() => setPlaybooksOpen(true)}>Playbooks</OctantMenuItem>
              )}
              <OctantMenuItem onClick={() => setModelRoutingOpen(true)}>
                Model routing…
              </OctantMenuItem>
              {savedFollowing?.supported === true && resolvedNavigatorTarget !== undefined ? (
                <>
                  <OctantMenuSeparator />
                  <OctantMenuItem
                    onClick={() => void savedFollowing.toggle(resolvedNavigatorTarget)}
                  >
                    {followedInNavigator ? "Unfollow in Navigator" : "Follow in Navigator"}
                  </OctantMenuItem>
                </>
              ) : null}
              {messageWake === undefined || routingOnly ? null : (
                <>
                  <OctantMenuSeparator />
                  <OctantMenuSwitchItem
                    checked={props.thread.messageWake === true}
                    label="Wake when a message arrives"
                    onCheckedChange={(checked) => messageWake(threadId, checked)}
                  />
                </>
              )}
            </OctantMenuPopup>
          </OctantMenuPositioner>
        </OctantMenuPortal>
      </OctantMenuRoot>
      {playbooksOpen ? (
        <RetryOnLoadFailure onRetry={CoordinatorPlaybooksPanel.retry} what="Playbooks">
          <Suspense fallback={null}>
            <LoadedPart
              part={CoordinatorPlaybooksPanel}
              props={{
                coordinatorThreadId: props.thread.threadId,
                onClose: () => setPlaybooksOpen(false),
                restoreFocus: button,
                serverUrl: props.serverUrl,
                windowCapability: props.windowCapability,
              }}
            />
          </Suspense>
        </RetryOnLoadFailure>
      ) : null}
      {modelRoutingOpen ? (
        <RetryOnLoadFailure onRetry={CoordinatorModelRoutingDialog.retry} what="Model routing">
          <Suspense fallback={null}>
            <LoadedPart
              part={CoordinatorModelRoutingDialog}
              props={{
                ...props.modelRouting(),
                onClose: () => setModelRoutingOpen(false),
                restoreFocus: button,
                serverUrl: props.serverUrl,
                title: props.thread.title,
                windowCapability: props.windowCapability,
              }}
            />
          </Suspense>
        </RetryOnLoadFailure>
      ) : null}
    </>
  );
}
