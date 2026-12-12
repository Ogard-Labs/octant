import type { ComposerLimitWindow } from "../context/composerLimitWindows";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { resetCountdown, windowHours } from "./railUsageReading";
import "./plan-usage-line.css";

/** "5-hour limit" read as the window it is: "5-hour window". */
function windowName(window: ComposerLimitWindow): string {
  return window.name.replace(/ limit\b/, " window");
}

/**
 * What a part says in words, for its tooltip and accessible name. The words
 * carry the standing, so the warning ink is never the only sign.
 */
function partLabel(window: ComposerLimitWindow, countdown: string | undefined): string {
  const standing =
    window.level === "spent"
      ? "limit reached"
      : window.level === "near"
        ? `${String(window.percent)}% left, close to its limit`
        : `${String(window.percent)}% left`;
  return `${windowName(window)}: ${standing}${countdown === undefined ? "" : `, resets in ${countdown}`}`;
}

/**
 * What a pill says: window name, share remaining (or limit reached), and
 * reset countdown separated by middots so each segment scans cleanly.
 */
function partText(window: ComposerLimitWindow, countdown: string | undefined, name: string) {
  const standing = window.level === "spent" ? "limit reached" : `${String(window.percent)}% left`;
  const parts = [name, standing];
  if (countdown !== undefined) parts.push(`resets in ${countdown}`);
  return parts.join(" · ");
}

/**
 * The name a part leads with: the window's short name ("5h", "Week"), or its
 * full one when another window on the line has the same short name, as two
 * weekly windows on different models do.
 */
function partName(window: ComposerLimitWindow, all: ReadonlyArray<ComposerLimitWindow>): string {
  const shared = all.some((other) => other !== window && other.short === window.short);
  return shared ? windowName(window) : window.short;
}

/**
 * How much of the plan is left, rendered as calm centered hairline pills with
 * a micro progress bar per reported window ("Week · 66% left · resets in 2d 10h").
 * Healthy windows stay neutral monochrome; amber/danger ink appears only when
 * headroom is actually low (<= 20% left) or spent, and each pill's tooltip and
 * accessible name carry the full standing in words.
 */
export function PlanUsageLine(props: {
  readonly windows: ReadonlyArray<ComposerLimitWindow>;
  /** When each window resets, by window id, where the provider said. */
  readonly resetsAt: ReadonlyMap<string, string>;
  readonly now: number;
}) {
  if (props.windows.length === 0) return null;
  // Shortest window first, whatever order the provider listed them in.
  const windows = [...props.windows].sort((a, b) => windowHours(a.window) - windowHours(b.window));
  return (
    <span aria-label="Plan usage left" className="plan-usage-line" role="group">
      {windows.map((window) => {
        const countdown = resetCountdown(props.resetsAt.get(window.window), props.now);
        const label = partLabel(window, countdown);
        const fillPercent =
          window.level === "spent" ? 0 : Math.max(0, Math.min(100, window.percent));
        return (
          <OctantTooltip key={window.window} label={label} side="top">
            <span
              aria-label={label}
              className="plan-usage-line__part"
              data-level={window.level}
              role="img"
            >
              <span aria-hidden="true" className="plan-usage-line__meter">
                <span
                  className="plan-usage-line__meter-fill"
                  style={{ width: `${String(fillPercent)}%` }}
                />
              </span>
              <span className="plan-usage-line__text">
                {partText(window, countdown, partName(window, windows))}
              </span>
            </span>
          </OctantTooltip>
        );
      })}
    </span>
  );
}
