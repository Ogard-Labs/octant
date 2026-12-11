import { ChevronDown, Network } from "../ui/icons";
import { Suspense, useRef, useState } from "react";
import { WorkerMark } from "../projects/coordinatorMarks";
import { coordinatorMenuChoices, type ThreadCoordinatorActions } from "../projects/ThreadRowMenu";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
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
import {
  COORDINATOR_WORKER_STATE_WORDS,
  type CoordinatorWorkerRow,
} from "./coordinatorWorkerPanel";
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
      type="button"
      variant="ghost"
    >
      <Network aria-hidden="true" size={16} />
      Workers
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
 * opens the worker.
 */
export function CoordinatorWorkerCards(props: {
  readonly rows: ReadonlyArray<CoordinatorWorkerRow>;
  readonly onOpenWorker: (threadId: string) => void;
  readonly onOpenBeside?: ((threadId: string) => void) | undefined;
}) {
  if (props.rows.length === 0) return null;
  return (
    <div className="coordinator-worker-cards thread-column">
      {props.rows.map((row) => (
        <div key={row.threadId} className="coordinator-worker-card-actions">
          <OctantButton
            aria-label={`Worker ${row.title}, ${COORDINATOR_WORKER_STATE_WORDS[row.state]}`}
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
              {COORDINATOR_WORKER_STATE_WORDS[row.state]}
            </span>
          </OctantButton>
          {props.onOpenBeside && (
            <OctantButton
              size="sm"
              variant="ghost"
              aria-label={`Open ${row.title} beside the Project`}
              onClick={() => props.onOpenBeside?.(row.threadId)}
            >
              Open beside
            </OctantButton>
          )}
        </div>
      ))}
    </div>
  );
}

// The Workers panel and the Playbooks dialog load on first open, so a
// coordinator's pane adds only its header buttons to the window's first load.
const CoordinatorWorkersSidePanel = retryableLazy(() => import("./CoordinatorWorkersSidePanel"));
const CoordinatorPlaybooksPanel = retryableLazy(() => import("./CoordinatorPlaybooksPanel"));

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
 * Keep Playbooks outside the popup so closing the menu leaves its lazy
 * dialog mounted and the Coordinator trigger can take focus again.
 */
export function CoordinatorMenu(props: {
  readonly thread: ChatThreadNavigationItem;
  readonly actions: ThreadCoordinatorActions;
  readonly doneWhenCount?: number;
  readonly onOpenModelRouting: () => void;
  readonly serverUrl: string;
  readonly windowCapability: string;
}) {
  const [playbooksOpen, setPlaybooksOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { bounds, messageWake } = coordinatorMenuChoices(props.thread, props.actions);
  const threadId = props.thread.navigationId ?? props.thread.threadId;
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
              {bounds === undefined || props.doneWhenCount === undefined ? null : (
                <OctantMenuItem onClick={() => bounds(threadId)}>
                  Done when{props.doneWhenCount > 0 ? ` (${props.doneWhenCount})` : ""}
                </OctantMenuItem>
              )}
              <OctantMenuItem onClick={() => setPlaybooksOpen(true)}>Playbooks</OctantMenuItem>
              {bounds === undefined ? null : (
                <OctantMenuItem onClick={() => bounds(threadId)}>
                  Coordinator limits…
                </OctantMenuItem>
              )}
              <OctantMenuItem onClick={props.onOpenModelRouting}>Model routing…</OctantMenuItem>
              {messageWake === undefined ? null : (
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
    </>
  );
}
