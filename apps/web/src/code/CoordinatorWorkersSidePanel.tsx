import { WORKER_STATE_PRESENTATION } from "@octant/theme/work-presentation";
import { useId, useState } from "react";
import { relativeTimeLabel } from "../lib/relativeTime";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { StatusMark } from "../ui/StatusMark";
import { X } from "../ui/icons";
import { PullRequestChip } from "./PullRequestChip";
import {
  COORDINATOR_WORKER_SECTION_ORDER,
  type CoordinatorWorkerRow,
  type CoordinatorWorkerState,
} from "./coordinatorWorkerPanel";
import { useCoordinatorWorkersPanel } from "./coordinatorWorkersPanelStore";
import type { CoordinatorWorkersSource } from "./CoordinatorWorkersPanel";

/**
 * The Workers panel beside a coordinator's transcript. It loads when Workers
 * is first opened, so it costs the window's first load nothing.
 */

function WorkerRow(props: {
  readonly row: CoordinatorWorkerRow;
  readonly headingId: string;
  readonly now: number;
  readonly onOpen: (threadId: string) => void;
  readonly onSelectPullRequest?: ((row: CoordinatorWorkerRow) => void) | undefined;
}) {
  const { row } = props;
  const select = props.onSelectPullRequest;
  return (
    <li className="coordinator-workers-panel__row" data-state={row.state}>
      <OctantButton
        aria-describedby={props.headingId}
        className="coordinator-workers-panel__open"
        onClick={() => props.onOpen(row.threadId)}
        type="button"
        variant="bare"
      >
        <span className="coordinator-workers-panel__title" title={row.title}>
          {row.title}
        </span>
        <span className="coordinator-workers-panel__facts">
          <span className="coordinator-workers-panel__model" title={row.modelLabel}>
            {row.modelLabel}
          </span>
          {/* The flow the worker was started with: one more fact on the line,
              shortened like the model beside it. */}
          {row.flow === undefined ? null : (
            <span
              className="coordinator-workers-panel__model"
              data-fact="flow"
              title={`Review flow: ${row.flow}`}
            >
              <span className="sr-only">Review flow: </span>
              {row.flow}
            </span>
          )}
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
  readonly state: CoordinatorWorkerState;
  readonly rows: ReadonlyArray<CoordinatorWorkerRow>;
  readonly now: number;
  readonly onOpen: (threadId: string) => void;
  readonly onSelectPullRequest?: ((row: CoordinatorWorkerRow) => void) | undefined;
}) {
  const headingId = useId();
  const folded = props.state === "settled";
  const [shown, setShown] = useState(!folded);
  if (props.rows.length === 0) return null;
  const presentation = WORKER_STATE_PRESENTATION[props.state];
  return (
    <section aria-label={presentation.label} className="coordinator-workers-panel__section">
      <h3 id={headingId}>
        <StatusMark state={presentation} />
        {`${presentation.label} · ${String(props.rows.length)}`}
      </h3>
      {shown ? (
        <ul>
          {props.rows.map((row) => (
            <WorkerRow
              headingId={headingId}
              key={row.threadId}
              now={props.now}
              onOpen={props.onOpen}
              onSelectPullRequest={props.onSelectPullRequest}
              row={row}
            />
          ))}
        </ul>
      ) : null}
      {folded ? (
        <OctantButton
          aria-expanded={shown}
          onClick={() => setShown((current) => !current)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {shown ? "Show less" : "Show more"}
        </OctantButton>
      ) : null}
    </section>
  );
}

export default function CoordinatorWorkersPanel(props: {
  readonly coordinatorThreadId: string;
  readonly coordinatorTitle: string;
  readonly source: CoordinatorWorkersSource;
  readonly now?: number;
  readonly onSelectPullRequest?: (row: CoordinatorWorkerRow) => void;
}) {
  const [, setOpen] = useCoordinatorWorkersPanel(props.coordinatorThreadId);
  const now = props.now ?? Date.now();
  return (
    <aside
      aria-label={`Workers of ${props.coordinatorTitle}`}
      className="coordinator-workers-panel"
    >
      <header className="coordinator-workers-panel__header">
        <h2>Workers</h2>
        <OctantIconButton label="Close Workers" onClick={() => setOpen(false)}>
          <X aria-hidden="true" size={16} />
        </OctantIconButton>
      </header>
      {props.source.rows.length === 0 ? (
        <p className="coordinator-workers-panel__empty">
          No workers yet. Ask the coordinator to start some.
        </p>
      ) : null}
      {COORDINATOR_WORKER_SECTION_ORDER.map((state) => (
        <Section
          key={state}
          now={now}
          onOpen={props.source.onOpenWorker}
          onSelectPullRequest={props.onSelectPullRequest}
          rows={props.source.rows.filter((row) => row.state === state)}
          state={state}
        />
      ))}
    </aside>
  );
}
