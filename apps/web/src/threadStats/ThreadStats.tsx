import { threadStats, threadStatsInputOf, type ThreadStat } from "@octant/domain";
import { ChevronRight } from "../ui/icons";
import { useMemo } from "react";
import { useComposerContextMeterScope } from "../context/composerContextMeterScope";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { useThreadStatsScope } from "./threadStatsScope";
import "./threadStats.css";

function Figure({ stat, labelled }: { readonly stat: ThreadStat; readonly labelled?: boolean }) {
  const figure = (
    <span className="thread-stats__item" data-hinted={stat.hint === undefined ? undefined : "true"}>
      {labelled ? (stat.value ?? stat.text) : stat.text}
    </span>
  );
  return stat.hint === undefined ? (
    figure
  ) : (
    <OctantTooltip label={stat.hint} side="top">
      {figure}
    </OctantTooltip>
  );
}

// The scope is shared across panes. Only the active pane owns these figures.
export function ThreadStatsBlock() {
  const scope = useThreadStatsScope();
  const meter = useComposerContextMeterScope();
  const stats = useMemo(
    () => (scope.summary === undefined ? [] : threadStats(threadStatsInputOf(scope.summary))),
    [scope.summary],
  );
  if (!meter.visible || scope.summary === undefined) return null;
  const details = (
    <OctantButton
      className="thread-stats__details"
      onClick={scope.openDetail}
      size="sm"
      type="button"
      variant="ghost"
    >
      <span>Turn details</span>
      <ChevronRight aria-hidden="true" size={16} />
    </OctantButton>
  );
  // Turns with no figure to add up still have a time and an outcome each. The
  // context ring is not there without a figure, so this row is the way to them.
  if (stats.length === 0) return details;
  const summary = stats.filter((stat) => stat.key === "turns" || stat.key === "cost");
  const readings = [
    { label: "Speed", stat: stats.find((stat) => stat.key === "speed") },
    { label: "Cache hit", stat: stats.find((stat) => stat.key === "cache") },
    { label: "First token", stat: stats.find((stat) => stat.key === "first-token") },
  ];
  const tokens = stats.filter(
    (stat) => stat.key === "input" || stat.key === "output" || stat.key === "reasoning",
  );
  return (
    <div
      aria-label={`Thread stats: ${stats.map((stat) => stat.label).join(", ")}`}
      className="thread-stats"
      data-testid="thread-stats-block"
      role="group"
    >
      {summary.length === 0 ? null : (
        <div className="thread-stats__summary">
          {summary.map((stat) => (
            <Figure key={stat.key} stat={stat} />
          ))}
        </div>
      )}
      {readings.some(({ stat }) => stat !== undefined) ? (
        <dl className="thread-stats__readings">
          {readings.map(({ label, stat }) =>
            stat === undefined ? null : (
              <div key={stat.key}>
                <dt>{label}</dt>
                <dd>
                  <Figure labelled stat={stat} />
                </dd>
              </div>
            ),
          )}
        </dl>
      ) : null}
      {tokens.length === 0 ? null : (
        <div className="thread-stats__tokens">
          {tokens.map((stat) => (
            <Figure key={stat.key} stat={stat} />
          ))}
        </div>
      )}
      {details}
    </div>
  );
}
