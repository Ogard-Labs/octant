import { THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import {
  type ThreadStat,
  turnDetail,
  type TurnDetailRow,
  usageThreadColumns,
  usageThreadReading,
  type UsageThreadFigureKey,
  type UsageThreadRow,
} from "@octant/domain";
import type { TurnMetricsRecord, TurnMetricsSummary } from "@octant/contracts";
import { useId, useState } from "react";
import { SurfaceSection } from "../surface/SurfaceHeader";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { formatDateTime } from "../theme/timestampFormat";
import { OctantButton } from "../ui/base/OctantButton";
import { ChevronDown, ChevronUp } from "../ui/icons";
import "../styles/usage.css";
import { UsageName } from "./UsageName";
import { useSettingsDisplay } from "../privacy/displayMask";
import { displayModelName } from "../providers/providerModelLabel";
import { compactTokens } from "./usageHistoryPresentation";

const COLUMN_LABEL: Readonly<Record<UsageThreadFigureKey, string>> = {
  input: "Input",
  output: "Output",
  cache: "Input cache hit",
  speed: "Speed",
  "first-token": "First token",
  cost: "Cost",
};

/**
 * Per-thread rows and the turn drill-in for a usage reading.
 *
 * Shares readings with Thread info and omits columns no thread measured.
 */
export function UsageThreadMetrics(props: {
  readonly summary: TurnMetricsSummary | undefined;
  /** The query named one thread, so its totals are that thread's. */
  readonly scopedToThread?: boolean;
}) {
  const reading = usageThreadReading(
    props.summary,
    props.scopedToThread === undefined ? {} : { scopedToThread: props.scopedToThread },
  );
  const display = useSettingsDisplay();
  const columns = usageThreadColumns(reading.rows).filter(
    (column) => !display.enabled || column !== "cost",
  );
  const [openThreadId, setOpenThreadId] = useState<string | undefined>(undefined);
  if (reading.rows.length === 0) return null;
  return (
    <SurfaceSection
      className="usage-dashboard__section usage-thread-section"
      label="Threads"
      note={
        reading.listedTurnsOnly
          ? "These figures cover only the turns listed."
          : "Added up turn by turn, as each provider reported them."
      }
    >
      <div className="usage-thread-metrics-scroll">
        <table aria-label="Usage by thread" className="usage-dashboard__table usage-thread-metrics">
          <thead>
            <tr>
              <th scope="col">Thread</th>
              {columns.map((column) => (
                <th key={column} scope="col">
                  {COLUMN_LABEL[column]}
                </th>
              ))}
              <th scope="col">
                <span className="visually-hidden">Turns</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {reading.rows.map((row) => (
              <ThreadRows
                key={row.threadId}
                columns={columns}
                open={openThreadId === row.threadId}
                row={row}
                onToggle={() =>
                  setOpenThreadId((current) =>
                    current === row.threadId ? undefined : row.threadId,
                  )
                }
              />
            ))}
          </tbody>
        </table>
      </div>
    </SurfaceSection>
  );
}

function ThreadRows(props: {
  readonly columns: ReadonlyArray<UsageThreadFigureKey>;
  readonly open: boolean;
  readonly row: UsageThreadRow;
  readonly onToggle: () => void;
}) {
  const headingId = useId();
  const panelId = useId();
  const kind = THREAD_STREAM_BY_ROUTE[props.row.mode];
  // A note every turn carries ("Speed was not measured…") is said once, under
  // the turns, instead of under each of them.
  const sharedNotes = props.open ? notesOfEveryTurn(props.row.turns) : [];
  const uncounted = !props.columns.some((column) =>
    props.row.stats.some((stat) => stat.key === column),
  );
  return (
    <>
      <tr className="usage-thread-metrics__summary">
        <th id={headingId} scope="row">
          <UsageName id={props.row.threadId} kind={kind} />
        </th>
        {uncounted && props.columns.length > 0 ? (
          <td className="usage-thread-metrics__uncounted" colSpan={props.columns.length}>
            {props.row.turns.length > 0 &&
            props.row.turns.every((turn) => turn.stopReason === "failed")
              ? "Failed before anything was counted"
              : "Nothing was reported"}
          </td>
        ) : null}
        {(uncounted ? [] : props.columns).map((column) => {
          const stat = props.row.stats.find((candidate) => candidate.key === column);
          if (stat === undefined) {
            return (
              <td className="usage-thread-metrics__missing" key={column}>
                <span aria-hidden="true">–</span>
                <span className="visually-hidden">Not reported</span>
              </td>
            );
          }
          return (
            <td
              key={column}
              aria-label={stat.label}
              className="usage-thread-metrics__reading"
              title={stat.hint}
            >
              <span className="usage-thread-metrics__key" aria-hidden="true">
                {COLUMN_LABEL[column]}
              </span>
              <span>{usageFigure(stat)}</span>
            </td>
          );
        })}
        <td className="usage-thread-metrics__action">
          <OctantButton
            aria-controls={props.open ? panelId : undefined}
            aria-describedby={headingId}
            aria-expanded={props.open}
            onClick={props.onToggle}
            type="button"
            variant="ghost"
          >
            {props.open ? "Hide turns" : "Show turns"}
            {props.open ? (
              <ChevronUp aria-hidden="true" size={16} />
            ) : (
              <ChevronDown aria-hidden="true" size={16} />
            )}
          </OctantButton>
        </td>
      </tr>
      {props.open ? (
        <tr>
          <td colSpan={props.columns.length + 2}>
            <div className="usage-thread-metrics__drill" id={panelId}>
              {[...props.row.turns].reverse().map((turn, index) => (
                <TurnDrill
                  key={`${turn.threadId}-${turn.endedAt}-${String(index)}`}
                  shared={sharedNotes}
                  turn={turn}
                />
              ))}
              {sharedNotes.map((note) => (
                <p className="usage-thread-metrics__note" key={note}>
                  {note}
                </p>
              ))}
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function notesOfEveryTurn(turns: ReadonlyArray<TurnMetricsRecord>): ReadonlyArray<string> {
  if (turns.length < 2) return [];
  const [first, ...rest] = turns.map((turn) => turnDetail(turn).notes);
  return (first ?? []).filter((note) => rest.every((notes) => notes.includes(note)));
}

function TurnDrill(props: {
  readonly turn: TurnMetricsRecord;
  /** Notes said once for the whole list, left out here. */
  readonly shared: ReadonlyArray<string>;
}) {
  const detail = turnDetail(props.turn);
  const display = useSettingsDisplay();
  const model = displayModelName(props.turn.modelId, display.label);
  const when = formatDateTime(
    props.turn.endedAt,
    { hour: "2-digit", minute: "2-digit", month: "short", day: "numeric" },
    useTimestampFormat(),
  );
  return (
    <section aria-label={`Turn on ${model}`} className="usage-thread-metrics__turn">
      <header>
        <h3 title={display.label(props.turn.modelId)}>{model}</h3>
        <time dateTime={props.turn.endedAt}>{when}</time>
      </header>
      <div className="usage-thread-metrics__details">
        {detail.tokens.length === 0 ? null : <DetailList rows={detail.tokens} title="Tokens" />}
        <DetailList rows={detail.timing} title="Timing" />
        {display.enabled || detail.cost === undefined ? null : (
          <DetailList rows={[detail.cost]} title="Cost" />
        )}
      </div>
      {detail.notes
        .filter((note) => !props.shared.includes(note))
        .map((note) => (
          <p className="usage-thread-metrics__note" key={note}>
            {note}
          </p>
        ))}
    </section>
  );
}

function DetailList(props: {
  readonly rows: ReadonlyArray<TurnDetailRow>;
  readonly title: string;
}) {
  return (
    <div>
      <h4 className="usage-thread-metrics__label">{props.title}</h4>
      <dl className="usage-thread-metrics__rows">
        {props.rows.map((row) => (
          <div key={row.key}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
            {row.hint === undefined ? null : (
              <dd className="usage-thread-metrics__note">{row.hint}</dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Thread info writes a count as "55k"; the Usage pages write every count as
 * their tables do ("55.2K"), so a thread's row reads in the same form as the
 * totals and the provider table beside it. The exact count is the one the
 * figure's label states.
 */
function usageFigure(stat: ThreadStat): string {
  if (stat.key === "input" || stat.key === "output") {
    const exact = Number((stat.label.split(" ")[0] ?? "").replaceAll(",", ""));
    if (stat.label !== "" && Number.isFinite(exact)) return compactTokens(exact);
  }
  return stat.value ?? stat.text;
}
