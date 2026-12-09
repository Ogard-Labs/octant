import type { AccountUsageLine } from "./accountUsage";
import "./rail-usage.css";

/**
 * The ring's radius in its 28px box: a 2px stroke whose outer edge is 2px
 * inside the rail's 32px face and whose inner edge stands 2px clear of the
 * 20px avatar it goes round.
 */
const RING_RADIUS = 13;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/**
 * What is left of the plan that stops work first, as one ring round the
 * person's face at the rail's foot (maintainer decision, 2026-12-07). One arc,
 * not one per window or per account: five round things at the foot read as a
 * row of states, and the account menu and the card name every window.
 */
export function RailUsageRing(props: { readonly line: AccountUsageLine }) {
  const { lowest } = props.line;
  return (
    <span aria-hidden="true" className="rail-usage-ring__frame">
      <svg className="rail-usage-ring" data-level={lowest.level} viewBox="0 0 28 28">
        <circle className="rail-usage-ring__track" cx="14" cy="14" r={RING_RADIUS} />
        {/* A provider can call a window exhausted with a few percent unused,
            and that sliver would read as plan still left. */}
        {lowest.level === "spent" ? null : (
          <circle
            className="rail-usage-ring__arc"
            cx="14"
            cy="14"
            r={RING_RADIUS}
            strokeDasharray={`${((RING_LENGTH * lowest.percent) / 100).toFixed(2)} ${RING_LENGTH.toFixed(2)}`}
          />
        )}
      </svg>
    </span>
  );
}

/** Every window of one account's plan: what is left of it and when it resets. */
export function RailUsageCard(props: { readonly line: AccountUsageLine }) {
  const line = props.line;
  return (
    <div className="rail-usage-card">
      <div>
        <p className="rail-usage-card__title">{line.instance.displayName}</p>
        {line.age === undefined ? null : <span className="oct-meta">{line.age}</span>}
      </div>
      {line.windows.map((window) => (
        <div className="rail-usage-card__window" data-level={window.level} key={window.window}>
          <div className="rail-usage-card__head">
            <span className="oct-row-label">{window.name}</span>
            <span className="rail-usage-card__left">{window.standing}</span>
          </div>
          <span aria-hidden="true" className="rail-usage-card__bar">
            <span style={{ width: window.level === "spent" ? 0 : `${String(window.percent)}%` }} />
          </span>
          {window.reset === undefined ? null : <span className="oct-meta">{window.reset}</span>}
        </div>
      ))}
    </div>
  );
}
