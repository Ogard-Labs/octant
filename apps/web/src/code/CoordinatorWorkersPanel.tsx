import { BookOpen, ListChecks, Network, X } from "../ui/icons";
import { lazy, Suspense, useRef, useState } from "react";
import { relativeTimeLabel } from "../lib/relativeTime";
import { WorkerMark } from "../projects/coordinatorMarks";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { PullRequestChip } from "./PullRequestChip";
import {
  COORDINATOR_WORKER_STATE_WORDS,
  coordinatorWorkerSections,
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

const CoordinatorPlaybooksPanel = lazy(() => import("./CoordinatorPlaybooksPanel"));

/**
 * The Playbooks button in the Workers panel's header. The dialog it opens, and
 * the client and schemas behind it, load on first press.
 */
function CoordinatorPlaybooksButton(props: {
  readonly coordinatorThreadId: string;
  readonly serverUrl: string;
  readonly windowCapability: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <OctantButton
        aria-expanded={open}
        onClick={() => setOpen(true)}
        ref={button}
        size="sm"
        type="button"
        variant="ghost"
      >
        <BookOpen aria-hidden="true" size={14} />
        Playbooks
      </OctantButton>
      {open ? (
        <Suspense fallback={null}>
          <CoordinatorPlaybooksPanel
            coordinatorThreadId={props.coordinatorThreadId}
            onClose={() => setOpen(false)}
            restoreFocus={button}
            serverUrl={props.serverUrl}
            windowCapability={props.windowCapability}
          />
        </Suspense>
      ) : null}
    </>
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

function WorkerRow(props: {
  readonly row: CoordinatorWorkerRow;
  readonly now: number;
  readonly onOpen: (threadId: string) => void;
  readonly onSelectPullRequest?: ((row: CoordinatorWorkerRow) => void) | undefined;
}) {
  const { row } = props;
  const select = props.onSelectPullRequest;
  return (
    <li className="coordinator-workers-panel__row" data-state={row.state}>
      <OctantButton
        className="coordinator-workers-panel__open"
        onClick={() => props.onOpen(row.threadId)}
        type="button"
        variant="bare"
      >
        <span className="coordinator-workers-panel__title" title={row.title}>
          {row.title}
        </span>
        <span className="coordinator-workers-panel__facts">
          <span className="coordinator-workers-panel__state">
            {COORDINATOR_WORKER_STATE_WORDS[row.state]}
          </span>
          <span className="coordinator-workers-panel__model" title={row.modelLabel}>
            {row.modelLabel}
          </span>
          {row.updatedAt === undefined ? null : (
            <span title={row.updatedAt}>{relativeTimeLabel(row.updatedAt, props.now)}</span>
          )}
        </span>
      </OctantButton>
      {row.pullRequest === undefined ? null : (
        <PullRequestChip
          checks={row.pullRequest.checks}
          className="coordinator-workers-panel__pull-request"
          number={row.pullRequest.identity.number}
          state={row.pullRequest.state}
          {...(select === undefined ? {} : { onOpen: () => select(row) })}
        />
      )}
    </li>
  );
}

function Section(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<CoordinatorWorkerRow>;
  readonly now: number;
  readonly onOpen: (threadId: string) => void;
  readonly onSelectPullRequest?: ((row: CoordinatorWorkerRow) => void) | undefined;
}) {
  if (props.rows.length === 0) return null;
  return (
    <section aria-label={props.label} className="coordinator-workers-panel__section">
      <h3>{`${props.label} · ${String(props.rows.length)}`}</h3>
      <ul>
        {props.rows.map((row) => (
          <WorkerRow
            key={row.threadId}
            now={props.now}
            onOpen={props.onOpen}
            onSelectPullRequest={props.onSelectPullRequest}
            row={row}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * A coordinator's workers beside its transcript: Needs you, Working, In
 * review, and Done folded. It reads the window's Code thread list, the same
 * rows the Agents tool's Workers section reads, so a worker this window cannot
 * see is never listed. A row opens the worker.
 */
/** A finished group, folded to its count until the person asks for the rows. */
function FoldedSection(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<CoordinatorWorkerRow>;
  readonly now: number;
  readonly onOpen: Parameters<typeof WorkerRow>[0]["onOpen"];
  readonly onSelectPullRequest: Parameters<typeof WorkerRow>[0]["onSelectPullRequest"];
}) {
  const [shown, setShown] = useState(false);
  if (props.rows.length === 0) return null;
  return (
    <section aria-label={props.label} className="coordinator-workers-panel__section">
      <h3>{`${props.label} · ${String(props.rows.length)}`}</h3>
      {shown ? (
        <ul>
          {props.rows.map((row) => (
            <WorkerRow
              key={row.threadId}
              now={props.now}
              onOpen={props.onOpen}
              onSelectPullRequest={props.onSelectPullRequest}
              row={row}
            />
          ))}
        </ul>
      ) : null}
      <OctantButton
        aria-expanded={shown}
        onClick={() => setShown((current) => !current)}
        size="sm"
        type="button"
        variant="ghost"
      >
        {shown ? "Show less" : "Show more"}
      </OctantButton>
    </section>
  );
}

export function CoordinatorWorkersPanel(props: {
  readonly coordinatorThreadId: string;
  readonly coordinatorTitle: string;
  readonly source: CoordinatorWorkersSource;
  readonly now?: number;
  readonly onSelectPullRequest?: (row: CoordinatorWorkerRow) => void;
  /** The host the coordinator's playbooks are read from; absent hides Playbooks. */
  readonly playbookHost?: { readonly serverUrl: string; readonly windowCapability: string };
}) {
  const [, setOpen] = useCoordinatorWorkersPanel(props.coordinatorThreadId);
  const now = props.now ?? Date.now();
  const sections = coordinatorWorkerSections(props.source.rows);
  return (
    <aside
      aria-label={`Workers of ${props.coordinatorTitle}`}
      className="coordinator-workers-panel"
    >
      <header className="coordinator-workers-panel__header">
        <h2>Workers</h2>
        {props.playbookHost === undefined ? null : (
          <CoordinatorPlaybooksButton
            coordinatorThreadId={props.coordinatorThreadId}
            {...props.playbookHost}
          />
        )}
        <OctantIconButton label="Close Workers" onClick={() => setOpen(false)}>
          <X aria-hidden="true" size={14} />
        </OctantIconButton>
      </header>
      {props.source.rows.length === 0 ? (
        <p className="coordinator-workers-panel__empty">
          No workers yet. Ask the coordinator to start some.
        </p>
      ) : null}
      <Section
        label="Needs you"
        now={now}
        onOpen={props.source.onOpenWorker}
        onSelectPullRequest={props.onSelectPullRequest}
        rows={sections.needsYou}
      />
      <Section
        label="Working"
        now={now}
        onOpen={props.source.onOpenWorker}
        onSelectPullRequest={props.onSelectPullRequest}
        rows={sections.working}
      />
      <Section
        label="In review"
        now={now}
        onOpen={props.source.onOpenWorker}
        onSelectPullRequest={props.onSelectPullRequest}
        rows={sections.inReview}
      />
      <FoldedSection
        label="Done"
        now={now}
        onOpen={props.source.onOpenWorker}
        onSelectPullRequest={props.onSelectPullRequest}
        rows={sections.done}
      />
      <FoldedSection
        label="Settled"
        now={now}
        onOpen={props.source.onOpenWorker}
        onSelectPullRequest={props.onSelectPullRequest}
        rows={sections.putAway}
      />
    </aside>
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

/** The panel beside the transcript while this coordinator's Workers button has it open. */
export function CoordinatorWorkersPanelSlot(props: {
  readonly coordinatorThreadId: string;
  readonly coordinatorTitle: string;
  readonly source: CoordinatorWorkersSource;
  readonly onSelectPullRequest?: (row: CoordinatorWorkerRow) => void;
  readonly playbookHost?: { readonly serverUrl: string; readonly windowCapability: string };
}) {
  const [open] = useCoordinatorWorkersPanel(props.coordinatorThreadId);
  return open ? <CoordinatorWorkersPanel {...props} /> : null;
}
