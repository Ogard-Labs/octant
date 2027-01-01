import { DotMeter } from "../ui/DotMeter";
import type { AccountUsageLine } from "./accountUsage";
import "./rail-usage.css";

/** The ring's radius in its 32px box, just inside the edge of the rail's circular face. */
const RING_RADIUS = 14.5;
/** The dots all the way round. */
const RING_DOTS = 28;

/**
 * What is left of the plan that stops work first, as one ring round the
 * person's face at the rail's foot (maintainer decision, 2026-12-07). One arc,
 * not one per window or per account: five round things at the foot read as a
 * row of states, and the account menu and the card name every window. It is
 * dots in the text's ink (maintainer decision, 2026-12-30). A provider's own
 * colour said whose plan it is, but an orange one read as something that waits
 * for the person, which is the one thing that colour means.
 */
export function RailUsageRing(props: { readonly line: AccountUsageLine }) {
  const { lowest } = props.line;
  // A provider can call a window exhausted with a few percent unused, and that
  // sliver would read as plan still left. Any other share has a dot at least.
  const left =
    lowest.level === "spent" ? 0 : Math.max(1, Math.round((RING_DOTS * lowest.percent) / 100));
  return (
    <span aria-hidden="true" className="rail-usage-ring__frame">
      <svg className="rail-usage-ring" data-level={lowest.level} viewBox="0 0 32 32">
        <circle
          className="rail-usage-ring__track"
          cx="16"
          cy="16"
          pathLength={RING_DOTS}
          r={RING_RADIUS}
        />
        {left === 0 ? null : (
          <circle
            className="rail-usage-ring__arc"
            cx="16"
            cy="16"
            data-dots={left}
            pathLength={RING_DOTS}
            r={RING_RADIUS}
            // A dash of no length with round ends is a dot. The last gap is the rest of the round.
            strokeDasharray={`${"0 1 ".repeat(left - 1)}0 ${String(RING_DOTS)}`}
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
          <DotMeter
            level={window.level}
            share={window.level === "spent" ? 0 : window.percent / 100}
          />
          {window.reset === undefined ? null : <span className="oct-meta">{window.reset}</span>}
        </div>
      ))}
    </div>
  );
}
