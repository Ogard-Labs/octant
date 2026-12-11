import type { CodeProjectPullRequestDetailObserved } from "@octant/contracts";

type CheckState = CodeProjectPullRequestDetailObserved["checks"][number]["state"];

interface DonutSegment {
  readonly key: string;
  readonly count: number;
  readonly stroke: string;
}

const RING_RADIUS = 6;
const CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Proportional segmented stroke-circle donut showing passing, failing,
 * pending, and neutral pull-request check counts at a glance starting at 12
 * o'clock with crisp gaps between states.
 */
export function PullRequestChecksDonut(props: {
  readonly checks: ReadonlyArray<{ readonly state: CheckState }>;
  readonly size?: number;
}) {
  const size = props.size ?? 16;
  const total = props.checks.length;
  if (total === 0) {
    return (
      <svg
        aria-hidden="true"
        className="pr-checks-donut"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <circle
          cx="8"
          cy="8"
          fill="none"
          r={RING_RADIUS}
          stroke="var(--oct-border-strong)"
          strokeWidth="2"
        />
      </svg>
    );
  }

  let passing = 0;
  let failing = 0;
  let pending = 0;
  let quiet = 0;
  for (const check of props.checks) {
    if (check.state === "success") passing += 1;
    else if (check.state === "failure") failing += 1;
    else if (check.state === "pending") pending += 1;
    else quiet += 1;
  }

  const segments: ReadonlyArray<DonutSegment> = [
    { key: "passing", count: passing, stroke: "var(--oct-pr-open)" },
    { key: "failing", count: failing, stroke: "var(--oct-pr-closed)" },
    { key: "pending", count: pending, stroke: "var(--oct-in-progress)" },
    { key: "quiet", count: quiet, stroke: "var(--oct-meta)" },
  ].filter((segment) => segment.count > 0);

  const gap = segments.length > 1 ? 2.2 : 0;
  const usable = Math.max(0, CIRCUMFERENCE - gap * segments.length);

  let offset = 0;
  return (
    <svg
      aria-hidden="true"
      className="pr-checks-donut"
      height={size}
      viewBox="0 0 16 16"
      width={size}
    >
      <circle
        cx="8"
        cy="8"
        fill="none"
        r={RING_RADIUS}
        stroke="var(--oct-hairline)"
        strokeWidth="2"
      />
      {segments.map((segment) => {
        const arcLength = Math.max(1.5, (segment.count / total) * usable);
        const dashOffset = -offset;
        offset += arcLength + gap;
        return (
          <circle
            cx="8"
            cy="8"
            fill="none"
            key={segment.key}
            r={RING_RADIUS}
            stroke={segment.stroke}
            strokeDasharray={`${arcLength.toFixed(2)} ${(CIRCUMFERENCE - arcLength).toFixed(2)}`}
            strokeDashoffset={dashOffset.toFixed(2)}
            strokeLinecap="butt"
            strokeWidth="2"
            transform="rotate(-90 8 8)"
          />
        );
      })}
    </svg>
  );
}
