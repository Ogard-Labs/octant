import { Fragment, useEffect, useState } from "react";
import type { HostHealthHistory, HostHealthSample } from "@octant/contracts";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import { SurfaceSection } from "../surface/SurfaceHeader";
import { SettingsFold } from "../settings/primitives";
import { UsageTrendStrip } from "./UsageTrendStrip";

interface Metric {
  readonly id: string;
  readonly label: string;
  readonly value: (sample: HostHealthSample) => number | undefined;
  readonly words: (value: number) => string;
  readonly note: string;
}

const METRICS: ReadonlyArray<Metric> = [
  {
    id: "memory",
    label: "Memory in use",
    value: (sample) => sample.rssBytes,
    words: megabytes,
    note: "Octant's memory use. Highest value in each point.",
  },
  {
    id: "stalls",
    label: "Event-loop stalls",
    value: (sample) => sample.eventLoopLagCount,
    words: (value) => `${value.toLocaleString("en")}`,
    note: "Times Octant was too busy to answer for too long.",
  },
  {
    id: "stall-worst",
    label: "Longest stall",
    value: (sample) => sample.eventLoopLagWorstMs,
    words: (value) => `${value.toLocaleString("en")} ms`,
    note: "The longest Octant went without answering in each point.",
  },
  {
    id: "slow-sql",
    label: "Slow database statements",
    value: (sample) => sample.slowStatementCount,
    words: (value) => `${value.toLocaleString("en")}`,
    note: "Statements slower than the slow-statement threshold.",
  },
  {
    id: "request-p95",
    label: "Request handling, slow",
    value: (sample) => sample.latency.find((entry) => entry.key === "rpc")?.p95Ms,
    words: (value) => `${value.toLocaleString("en")} ms`,
    note: "How long the slowest 5% of requests took.",
  },
  {
    id: "database",
    label: "Database size",
    value: (sample) => sample.databaseBytes,
    words: megabytes,
    note: "The size of the journal database file.",
  },
];

/** What comes before the item at `index` of a list of `count` in running text: "a and b", "a, b, and c". */
function listJoin(index: number, count: number): string {
  if (index === 0) return "";
  if (index < count - 1) return ", ";
  return count === 2 ? " and " : ", and ";
}

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly history: HostHealthHistory }
  | { readonly status: "failure" };

/**
 * How the host process itself did over the range, beside how turns went: a
 * stall, a memory climb, or a slow database outlives the restart that usually
 * follows it. One small chart per measure, each on its own scale, with the
 * same readings in a disclosed table.
 */
export function HostHealthSection(props: {
  readonly client: Pick<UsageClient, "hostHealth">;
  readonly from: string | undefined;
  /** Changes when the page refreshes, so this section reads again with it. */
  readonly readKey: unknown;
  readonly when: (timestamp: string) => string;
  /** A sample's time on one line for the table's first column; `when` without it. */
  readonly shortWhen?: (timestamp: string) => string;
}) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const { client, from, readKey } = props;

  useEffect(() => {
    let current = true;
    client.hostHealth(from === undefined ? {} : { from: from as never }).then(
      (history) => {
        if (current) setState({ status: "ready", history });
      },
      () => {
        if (current) setState({ status: "failure" });
      },
    );
    return () => {
      current = false;
    };
  }, [client, from, readKey]);

  if (state.status === "loading") return null;
  if (state.status === "failure") {
    return (
      <SurfaceSection label="Octant health">
        <p className="usage-workspace__note">This computer did not answer its health history.</p>
      </SurfaceSection>
    );
  }
  const { history } = state;
  const samples = history.samples;
  // The host counts restarts from minutes, against the process in effect when
  // the range began, so restarts inside one hour and one just after the range
  // start are all here.
  const restarts = history.restarts;
  return (
    <SurfaceSection label="Octant health">
      {samples.length === 0 ? (
        <p className="usage-workspace__note">
          No samples yet. Octant records one a minute and keeps {history.retentionDays} days.
        </p>
      ) : (
        <>
          <p className="usage-workspace__note">
            One point per {history.resolution}; an hour keeps its worst minute. Kept for{" "}
            {history.retentionDays} days.{" "}
            {restarts.length === 0 ? (
              "No restart in this range."
            ) : (
              <>
                Restarted {restarts.length} time{restarts.length === 1 ? "" : "s"}:{" "}
                {/* The table's short date, each one unbroken, joined as a list
                    in words: the full style's own commas read as more dates. */}
                {restarts.map((restart, index) => (
                  <Fragment key={`${restart}-${String(index)}`}>
                    {listJoin(index, restarts.length)}
                    <time
                      className="host-health__when"
                      dateTime={restart}
                      title={props.when(restart)}
                    >
                      {(props.shortWhen ?? props.when)(restart)}
                    </time>
                  </Fragment>
                ))}
                .
              </>
            )}
          </p>
          {/* Six charts are the page's longest part and a reading for when
              something went wrong, so they wait in a fold like the table. */}
          <SettingsFold className="turn-diagnostics__fold" title="Show as charts">
            <div className="usage-strips">
              {METRICS.map((metric) => (
                <UsageTrendStrip
                  key={metric.id}
                  label={metric.label}
                  note={metric.note}
                  readings={samples.flatMap((sample) => {
                    const value = metric.value(sample);
                    return value === undefined
                      ? []
                      : [{ when: (props.shortWhen ?? props.when)(sample.sampledAt), value }];
                  })}
                  words={metric.words}
                />
              ))}
            </div>
          </SettingsFold>
          <SettingsFold className="turn-diagnostics__fold" title="Show as a table">
            <div className="usage-table-scroll">
              <table
                aria-label="Octant health"
                className="usage-table usage-table--figures host-health__table"
              >
                <thead>
                  <tr>
                    <th scope="col">{history.resolution === "hour" ? "Hour" : "Minute"}</th>
                    {METRICS.map((metric) => (
                      <th key={metric.id} scope="col">
                        {metric.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...samples].reverse().map((sample) => (
                    <tr key={sample.sampledAt}>
                      <th scope="row">
                        <time dateTime={sample.sampledAt} title={props.when(sample.sampledAt)}>
                          {(props.shortWhen ?? props.when)(sample.sampledAt)}
                        </time>
                      </th>
                      {METRICS.map((metric) => {
                        const value = metric.value(sample);
                        return (
                          <td key={metric.id}>
                            {value === undefined ? "Unavailable" : metric.words(value)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SettingsFold>
        </>
      )}
    </SurfaceSection>
  );
}

function megabytes(bytes: number): string {
  return `${(bytes / 1_048_576).toLocaleString("en", { maximumFractionDigits: 1 })} MB`;
}
