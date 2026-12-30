import "../styles/usage.css";
import type { UsageLatencyStats } from "@octant/contracts";

export interface LatencyStatsSectionProps {
  readonly latencyStats: UsageLatencyStats;
  readonly connectionLatencyMs: number | undefined;
  readonly className: string;
}

export function LatencyStatsSection({
  latencyStats,
  connectionLatencyMs,
  className,
}: LatencyStatsSectionProps) {
  return (
    <section aria-label="Latency" className={`${className} usage-latency`}>
      <h3>Latency</h3>
      {latencyStats.measurements.length === 0 ? (
        <p className="usage-latency__empty">Nothing has been timed on this computer yet.</p>
      ) : (
        <ul className="usage-latency__measurements">
          {latencyStats.measurements.map((measurement) => (
            <li key={measurement.key}>
              <strong>{measurement.label}</strong>
              <span>
                {measurement.observationCount} time
                {measurement.observationCount === 1 ? "" : "s"} · typical {measurement.p50Ms} ms ·
                slow {measurement.p95Ms} ms · longest {measurement.maxMs} ms
                {measurement.slowThresholdMs === undefined
                  ? ""
                  : ` · ${measurement.slowCount ?? 0} past ${measurement.slowThresholdMs / 1_000}s`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="usage-latency__round-trip">
        Connection round trip (this window):{" "}
        {connectionLatencyMs === undefined
          ? "Unavailable"
          : `${Math.round(connectionLatencyMs)} ms`}
      </p>
    </section>
  );
}
