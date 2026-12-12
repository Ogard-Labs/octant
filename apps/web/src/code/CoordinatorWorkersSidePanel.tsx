import { useState } from "react";
import { relativeTimeLabel } from "../lib/relativeTime";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";
import { PullRequestChip } from "./PullRequestChip";
import {
  COORDINATOR_WORKER_STATE_WORDS,
  coordinatorWorkerSections,
  type CoordinatorWorkerRow,
} from "./coordinatorWorkerPanel";
import { useCoordinatorWorkersPanel } from "./coordinatorWorkersPanelStore";
import type { CoordinatorWorkersSource } from "./CoordinatorWorkersPanel";

/**
 * The Workers panel beside a coordinator's transcript. It loads when Workers
 * is first opened, so it costs the window's first load nothing.
 */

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

export default function CoordinatorWorkersPanel(props: {
  readonly coordinatorThreadId: string;
  readonly coordinatorTitle: string;
  readonly source: CoordinatorWorkersSource;
  readonly now?: number;
  readonly onSelectPullRequest?: (row: CoordinatorWorkerRow) => void;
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
        <OctantIconButton label="Close Workers" onClick={() => setOpen(false)}>
          <X aria-hidden="true" size={16} />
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
