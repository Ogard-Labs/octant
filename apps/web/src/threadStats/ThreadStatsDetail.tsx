import { turnDetail, type PickerGroup, type TurnDetailRow } from "@octant/domain";
import type { TurnMetricsRecord } from "@octant/contracts";
import { ChevronLeft, ChevronRight } from "../ui/icons";
import { useEffect, useId, useMemo, useState } from "react";
import { displayModelName, modelDisplayName } from "../providers/providerModelLabel";
import { useSettingsDisplay } from "../privacy/displayMask";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { formatClockTime, type TimestampFormatPreference } from "../theme/timestampFormat";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialog } from "../ui/base/OctantDialog";
import type { useThreadStatsScope } from "./threadStatsScope";
import { useVisibleThreadStats } from "./useVisibleThreadStats";
import "./threadStatsDetail.css";

export function ThreadStatsDetail(props: {
  readonly modelGroups: ReadonlyArray<PickerGroup>;
  readonly onClose: () => void;
  readonly summary: NonNullable<ReturnType<typeof useThreadStatsScope>["summary"]>;
}) {
  const titleId = useId();
  const stats = useVisibleThreadStats(props.summary);
  const { turns, turnCount } = props.summary;
  const [index, setIndex] = useState(turns.length - 1);
  useEffect(() => {
    // A new turn lands at the end; a reader on the latest stays on the latest.
    setIndex(turns.length - 1);
  }, [turns.length]);
  const turn = turns[Math.min(Math.max(index, 0), turns.length - 1)];
  const position = turn === undefined ? 0 : turnCount - turns.length + turns.indexOf(turn) + 1;
  return (
    <OctantDialog
      className="thread-stats-dialog"
      label="Turn details"
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <div className="thread-stats-detail" data-testid="thread-stats-detail">
        <header className="thread-stats-detail__header">
          <OctantDialogHeader onClose={props.onClose} title="Turn details" titleId={titleId} />
          {turn === undefined ? null : (
            <div className="thread-stats-detail__nav">
              {turns.length > 1 ? (
                <OctantButton
                  aria-label="Previous turn"
                  disabled={index <= 0}
                  onClick={() => setIndex((current) => current - 1)}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <ChevronLeft aria-hidden="true" size={16} />
                </OctantButton>
              ) : null}
              <span aria-live="polite" className="thread-stats-detail__position">
                Turn {position} of {turnCount}
              </span>
              {turns.length > 1 ? (
                <OctantButton
                  aria-label="Next turn"
                  disabled={index >= turns.length - 1}
                  onClick={() => setIndex((current) => current + 1)}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <ChevronRight aria-hidden="true" size={16} />
                </OctantButton>
              ) : null}
            </div>
          )}
        </header>
        <div className="thread-stats-detail__body" key={position}>
          {turn === undefined ? null : <TurnSections modelGroups={props.modelGroups} turn={turn} />}
          {stats.length === 0 || (turnCount === 1 && turn !== undefined) ? null : (
            <section aria-label="Whole thread" className="thread-stats-detail__section">
              <h3>Whole thread</h3>
              <ul className="thread-stats-detail__totals">
                {stats.map((stat) => (
                  <li key={stat.key}>
                    {stat.label}
                    {stat.hint === undefined ? null : (
                      <span className="thread-stats-detail__hint">{stat.hint}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </OctantDialog>
  );
}

function TurnSections(props: {
  readonly modelGroups: ReadonlyArray<PickerGroup>;
  readonly turn: TurnMetricsRecord;
}) {
  const timestampFormat = useTimestampFormat();
  const display = useSettingsDisplay();
  const model = displayModelName(modelDisplayName(props.modelGroups, props.turn), display.label);
  const detail = useMemo(() => turnDetail(props.turn), [props.turn]);
  return (
    <>
      <p className="thread-stats-detail__subject">
        {model} · {formatClock(props.turn.endedAt, timestampFormat)}
      </p>
      {detail.tokens.length === 0 ? null : <DetailSection rows={detail.tokens} title="Tokens" />}
      <DetailSection rows={detail.timing} title="Timing" />
      {display.enabled || detail.cost === undefined ? null : (
        <DetailSection rows={[detail.cost]} title="Cost" />
      )}
      {detail.notes.map((note) => (
        <p className="thread-stats-detail__note" key={note}>
          {note}
        </p>
      ))}
    </>
  );
}

function DetailSection(props: {
  readonly rows: ReadonlyArray<TurnDetailRow>;
  readonly title: string;
}) {
  return (
    <section aria-label={props.title} className="thread-stats-detail__section">
      <h3>{props.title}</h3>
      <dl className="thread-stats-detail__rows">
        {props.rows.map((row) => (
          <div key={row.key}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
            {row.hint === undefined ? null : (
              <dd className="thread-stats-detail__hint">{row.hint}</dd>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}

function formatClock(iso: string, timestampFormat?: TimestampFormatPreference): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return formatClockTime(date, { hour: "2-digit", minute: "2-digit" }, timestampFormat);
}
