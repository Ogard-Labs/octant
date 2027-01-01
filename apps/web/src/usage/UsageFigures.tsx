import type { ReactNode } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { InSettingsPageBar } from "../settings/SettingsPageBar";
import { DotMeter } from "../ui/DotMeter";
import { tightestUsageLine, useAccountUsage } from "./accountUsage";
import { limitWindowRowName } from "./railUsageReading";
import "./usageFigures.css";

/** What a Usage tab offers beside the tabs, at the end of the page's bar. */
export function UsageBarTools(props: { readonly children: ReactNode }) {
  return (
    <InSettingsPageBar>
      <div className="usage-toolbar__end">{props.children}</div>
    </InSettingsPageBar>
  );
}

/** A tab's headline figures: columns with a hairline between them, not tiles. */
export function UsageFigures(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="usage-figures">
      <div aria-label={props.label} className="usage-figures__row" role="group">
        {props.children}
      </div>
    </div>
  );
}

export function UsageFigure(props: {
  readonly label: ReactNode;
  readonly value: ReactNode;
  /** What qualifies the figure, on the line under its label. */
  readonly children?: ReactNode;
}) {
  return (
    <div className="usage-figure">
      <span className="usage-figure__value">{props.value}</span>
      <span className="oct-meta">{props.label}</span>
      {props.children}
    </div>
  );
}

/**
 * What is left of the plan that stops work first, the one the ring round the
 * person's face shows, from the reading the window already holds. Of several
 * accounts it says which; the limits under the figures list them all.
 */
export function UsagePlanFigure() {
  const display = useSettingsDisplay();
  const lines = useAccountUsage();
  const line = tightestUsageLine(lines);
  if (line === undefined) return null;
  const account = display.label(line.instance.displayName);
  // An account can report a window per model: the shortest two and the one that
  // stops work first.
  const windows = line.windows.filter(
    (window, index) => line.windows.length <= 3 || index < 2 || window === line.lowest,
  );
  const rows = windows.map((window) => ({ window, name: limitWindowRowName(window.window) }));
  return (
    <div aria-label={`Plan limits, ${account}`} className="usage-plan-figure" role="group">
      {rows.map(({ window, name }) => (
        <div
          className="usage-plan-figure__window"
          key={window.window}
          title={window.reset ?? undefined}
        >
          <span className="oct-meta usage-plan-figure__name" title={window.name}>
            {rows.filter((row) => row.name === name).length === 1 ? name : window.name}
          </span>
          <DotMeter
            className="usage-plan-figure__meter"
            level={window.level}
            share={window.level === "spent" ? 0 : window.percent / 100}
          />
          <span className="usage-plan-figure__left" data-level={window.level}>
            {window.standing}
          </span>
        </div>
      ))}
      {lines.length < 2 && line.age === undefined ? null : (
        <span className="oct-meta usage-plan-figure__account">
          {[lines.length < 2 ? undefined : account, line.age].filter(Boolean).join(" · ")}
        </span>
      )}
    </div>
  );
}
