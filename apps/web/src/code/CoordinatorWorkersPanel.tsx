import { ListChecks, Network } from "../ui/icons";
import { lazy, Suspense } from "react";
import { WorkerMark } from "../projects/coordinatorMarks";
import { OctantButton } from "../ui/base/OctantButton";
import {
  COORDINATOR_WORKER_STATE_WORDS,
  type CoordinatorWorkerRow,
} from "./coordinatorWorkerPanel";
import { useCoordinatorWorkersPanel } from "./coordinatorWorkersPanelStore";
import "./coordinator-workers.css";

/** The workers a coordinator's thread shows, and the action that opens one. */
export interface CoordinatorWorkersSource {
  readonly rows: ReadonlyArray<CoordinatorWorkerRow>;
  readonly onOpenWorker: (threadId: string) => void;
  readonly onOpenBeside?: ((threadId: string) => void) | undefined;
}

/**
 * The Done when button in a coordinator's pane header beside Workers. Shows
 * how many host-checked conditions are configured and opens the coordinator's
 * limits and done-when dialog to view, edit, or clear them.
 */
export function CoordinatorDoneWhenButton(props: {
  readonly count: number;
  readonly onClick: () => void;
}) {
  return (
    <OctantButton
      className="coordinator-workers-toggle window-no-drag"
      onClick={props.onClick}
      onPointerDown={(event) => event.stopPropagation()}
      size="sm"
      type="button"
      variant="ghost"
    >
      <ListChecks aria-hidden="true" size={14} />
      Done when
      {props.count === 0 ? null : (
        <span className="coordinator-workers-toggle__count">{props.count}</span>
      )}
    </OctantButton>
  );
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
      <Network aria-hidden="true" size={14} />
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
      <WorkerMark coordinatorName={props.coordinatorTitle} size={14} />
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
            <WorkerMark size={14} />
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

// The panel, and the Playbooks dialog it opens, load when Workers is first
// opened, so a coordinator's pane adds nothing to the window's first load.
const CoordinatorWorkersSidePanel = lazy(() => import("./CoordinatorWorkersSidePanel"));

/** The panel beside the transcript while this coordinator's Workers button has it open. */
export function CoordinatorWorkersPanelSlot(props: {
  readonly coordinatorThreadId: string;
  readonly coordinatorTitle: string;
  readonly source: CoordinatorWorkersSource;
  readonly onSelectPullRequest?: (row: CoordinatorWorkerRow) => void;
  readonly playbookHost?: { readonly serverUrl: string; readonly windowCapability: string };
}) {
  const [open] = useCoordinatorWorkersPanel(props.coordinatorThreadId);
  return open ? (
    <Suspense fallback={null}>
      <CoordinatorWorkersSidePanel {...props} />
    </Suspense>
  ) : null;
}
