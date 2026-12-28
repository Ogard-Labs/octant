import { THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import { useEffect, useState, type ReactNode } from "react";
import type { DiagnosticsExportClient } from "@octant/client-runtime/diagnostics-export-client";
import type { JournalGrowth } from "@octant/contracts";
import { THREAD_SCOPE_LABEL } from "@octant/domain/thread-scope-labels";
import { OctantAlert } from "../ui/base/OctantAlert";
import { SettingsFold } from "../settings/primitives";

/**
 * Journal events per aggregate kind over the last 14 days, with the journal's
 * row count and database size. It reads once when Settings opens and never on a
 * timer. It shows kind names and counts only; the host sends nothing else.
 * It is the shared fold row of its group: closed, its title and one line of
 * totals; the table opens under it. Its own 28px chevron line under a row
 * that named it read as a second fold look.
 */

type GrowthState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly growth: JournalGrowth }
  | { readonly kind: "error" };

export function JournalGrowthTable({
  client,
  focused = false,
}: {
  readonly client: DiagnosticsExportClient;
  /** A Settings search or deep link landed on it. */
  readonly focused?: boolean;
}) {
  const [state, setState] = useState<GrowthState>({ kind: "loading" });

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const growth = await client.readJournalGrowth();
        if (current) setState({ kind: "ready", growth });
      } catch {
        if (current) setState({ kind: "error" });
      }
    })();
    return () => {
      current = false;
    };
  }, [client]);

  if (state.kind === "loading") {
    return (
      <JournalGrowthFold focused={focused} state="Reading…">
        <p className="journal-growth__note">Reading journal growth…</p>
      </JournalGrowthFold>
    );
  }
  if (state.kind === "error") {
    return (
      <JournalGrowthFold focused={focused} state="Could not be read">
        <OctantAlert layout="row" tone="warning">
          Journal growth could not be read.
        </OctantAlert>
      </JournalGrowthFold>
    );
  }
  const { growth } = state;
  const firstDay = growth.days[0];
  const lastDay = growth.days[growth.days.length - 1];
  const recent = growth.kinds.reduce((sum, entry) => sum + entry.total, 0);
  // A column of lines that mostly draw the same shape (every event on the
  // last day, on a new data folder) says nothing a total does not, so it is
  // left out; the counts per day stay in each row's text.
  const shapes = new Map<string, number>();
  for (const entry of growth.kinds) {
    const shape = sparklineShape(entry.counts);
    shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
  }
  const showShape = Math.max(...shapes.values()) * 2 <= growth.kinds.length;
  const totals = `Journal head ${formatCount(growth.journalHead)} · ${formatBytes(growth.databaseBytes)} database`;
  if (growth.kinds.length === 0) {
    return (
      <JournalGrowthFold focused={focused} state={totals}>
        <p className="journal-growth__note">No journal events in the last 14 days.</p>
      </JournalGrowthFold>
    );
  }
  return (
    <JournalGrowthFold
      focused={focused}
      state={`${formatCount(recent)} ${recent === 1 ? "event" : "events"} in ${String(growth.kinds.length)} ${growth.kinds.length === 1 ? "kind" : "kinds"} · ${totals}`}
    >
      <table className="journal-growth__table">
        <caption className="journal-growth__caption">
          Events per kind, {firstDay} to {lastDay}
        </caption>
        <thead>
          <tr>
            <th scope="col">Kind</th>
            {showShape ? <th scope="col">14 days</th> : null}
            <th scope="col">Events</th>
          </tr>
        </thead>
        <tbody>
          {growth.kinds.map((entry) => {
            const days = entry.counts
              .map((count, index) => `${growth.days[index]}: ${count}`)
              .join(", ");
            return (
              <tr key={entry.kind}>
                <th scope="row">
                  {kindName(entry.kind)}
                  {showShape ? null : <span className="sr-only">{days}</span>}
                </th>
                {showShape ? (
                  <td>
                    <Sparkline counts={entry.counts} />
                    <span className="sr-only">{days}</span>
                  </td>
                ) : null}
                <td>{formatCount(entry.total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </JournalGrowthFold>
  );
}

function JournalGrowthFold(props: {
  readonly state: string;
  readonly focused: boolean;
  readonly children: ReactNode;
}) {
  return (
    <SettingsFold
      focused={props.focused}
      settingId="journal-growth"
      state={props.state}
      title="Journal growth"
    >
      {props.children}
    </SettingsFold>
  );
}

/** The host counts all threads together. Earlier hosts can still report the individual scopes. */
function kindName(kind: string): string {
  let name = kind;
  for (const mode of THREAD_ROUTES) {
    if (!kind.startsWith(mode + "-")) continue;
    name = kind.slice(mode.length + 1);
    if (name === "thread") return THREAD_SCOPE_LABEL[mode];
    if (name === "settings") return THREAD_SCOPE_LABEL[mode] + " settings";
    break;
  }
  const words = name.replace(/[-_.]+/g, " ").trim();
  return words.length === 0 ? kind : words.charAt(0).toUpperCase() + words.slice(1);
}

/** Two rows draw the same line when their counts are the same up to scale. */
function sparklineShape(counts: ReadonlyArray<number>): string {
  const max = Math.max(1, ...counts);
  return counts.map((count) => (count / max).toFixed(2)).join(",");
}

/** A glance at the shape; the row's screen-reader text lists each day's count. */
function Sparkline({ counts }: { readonly counts: ReadonlyArray<number> }) {
  const width = 100;
  const height = 20;
  const pad = 2;
  const max = Math.max(1, ...counts);
  const points = counts
    .map((count, index) => {
      const x = counts.length <= 1 ? width / 2 : (index / (counts.length - 1)) * width;
      const y = height - pad - (count / max) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      aria-hidden="true"
      className="sparkline"
      preserveAspectRatio="none"
      viewBox={`0 0 ${String(width)} ${String(height)}`}
    >
      <polyline className="chart-line" points={points} />
    </svg>
  );
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function formatBytes(bytes: number): string {
  if (bytes < 1_024 * 1_024) return `${Math.max(1, Math.round(bytes / 1_024))} KB`;
  if (bytes < 1_024 * 1_024 * 1_024) return `${(bytes / (1_024 * 1_024)).toFixed(1)} MB`;
  return `${(bytes / (1_024 * 1_024 * 1_024)).toFixed(2)} GB`;
}
