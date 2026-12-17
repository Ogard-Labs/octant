import { providerHasUsageColor, providerUsageColorForKind } from "@octant/theme";
import type { CSSProperties } from "react";
import type { AccountUsageLine } from "./accountUsage";
import "./rail-usage.css";

/**
 * The ring's radius in its 32px box: a 2px stroke flush with the rail's 32px
 * circular face and standing 2px clear of the 24px avatar it goes round.
 */
const RING_RADIUS = 15;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/**
 * What is left of the plan that stops work first, as one ring round the
 * person's face at the rail's foot (maintainer decision, 2026-12-07). One arc,
 * not one per window or per account: five round things at the foot read as a
 * row of states, and the account menu and the card name every window. The arc
 * takes the provider's hue, so the ring says whose plan it is as well as how
 * much is left (maintainer request, 2026-12-09). The model menu's rail draws
 * the same ring round each account's logo (`fit="logo"`), so what each account
 * has left shows before a model is chosen from it.
 */
export function RailUsageRing(props: {
  readonly line: AccountUsageLine;
  readonly fit?: "logo" | undefined;
}) {
  const { lowest } = props.line;
  const driverKind = props.line.instance.driverKind;
  // A provider with no hue of its own sets nothing, so its arc keeps the
  // neutral inks the stylesheet falls back to.
  const hue = providerHasUsageColor(driverKind)
    ? ({ "--rail-usage-hue": providerUsageColorForKind(driverKind) } as CSSProperties)
    : undefined;
  return (
    <span aria-hidden="true" className="rail-usage-ring__frame" style={hue}>
      <svg
        className="rail-usage-ring"
        data-fit={props.fit}
        data-level={lowest.level}
        viewBox="0 0 32 32"
      >
        <circle className="rail-usage-ring__track" cx="16" cy="16" r={RING_RADIUS} />
        {/* A provider can call a window exhausted with a few percent unused,
            and that sliver would read as plan still left. */}
        {lowest.level === "spent" ? null : (
          <circle
            className="rail-usage-ring__arc"
            cx="16"
            cy="16"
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
