import "../styles/vitals.css";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  createHostResourceClient,
  type HostResourceRead,
} from "@octant/client-runtime/host-resource-client";
import type { HostResourceSnapshot } from "@octant/contracts/host-resources";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import {
  appendVitalsSample,
  formatBytes,
  formatRate,
  historySpanLabel,
  rateCeiling,
  sparklinePoints,
  VITALS_HISTORY_MS,
} from "../shell/vitalsModel";
import { ToolHead } from "../surface/ToolParts";
import { useServerCodeProjects } from "../projects/serverProjectEntries";
import { loading, unavailable } from "./moduleState";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { relativeTimeLabel } from "../lib/relativeTime";

type Props = Pick<ThreadUtilityDockContentProps, "serverUrl" | "subject" | "windowCapability">;

/** The host caches one snapshot for five seconds; asking faster only repeats it. */
const POLL_MS = 5_000;
const READ_TIMEOUT_MS = 5_000;
const HOST_RESOURCES_DETAIL_PATH = "/api/host/resources?detail=vitals";
const SERVER_RESOURCES_PATH = "/api/server-projects/resources";

type VitalsState =
  | { readonly status: "waiting"; readonly history: ReadonlyArray<HostResourceSnapshot> }
  | { readonly status: "live"; readonly history: ReadonlyArray<HostResourceSnapshot> }
  | { readonly status: "refused" }
  | { readonly status: "unsupported" }
  | { readonly status: "unavailable"; readonly history: ReadonlyArray<HostResourceSnapshot> };

/**
 * What was read of each machine, held for as long as the window is open, so
 * going to another tool and back does not start the charts again.
 */
const recentReadings = new Map<
  string,
  { readonly at: number; readonly history: ReadonlyArray<HostResourceSnapshot> }
>();

export function forgetVitalsReadings(): void {
  recentReadings.clear();
}

function startingState(targetKey: string): VitalsState {
  const kept = recentReadings.get(targetKey);
  return kept === undefined || Date.now() - kept.at > VITALS_HISTORY_MS
    ? { status: "waiting", history: [] }
    : { status: "live", history: kept.history };
}

export interface VitalsPanelProps {
  /** Reads one load snapshot for the target machine. */
  readonly read: (signal: AbortSignal) => Promise<HostResourceRead>;
  /** Identifies the target machine: changing it drops prior samples so histories never mix. */
  readonly targetKey: string;
  /** False when the enclosing panel already provides a Vitals landmark heading. */
  readonly labelled?: boolean;
  /** Which machine the figures are about, in the words that head the panel. */
  readonly machine?: string;
  readonly waitingTitle?: string;
  readonly refusedMessage?: string;
  readonly unavailableMessage?: string;
}

/**
 * Shared live Vitals surface used by both the desktop utility dock and the
 * paired browser's server Project vitals view. Polls only while mounted and
 * visible, never overlaps reads, drops figures on failure, and stops polling
 * when the host says the target platform does not report load.
 */
export function VitalsPanel(props: VitalsPanelProps) {
  const { targetKey } = props;
  const readRef = useRef(props.read);
  readRef.current = props.read;
  const [state, setState] = useState<VitalsState>(() => startingState(targetKey));

  useEffect(() => {
    // Each machine has its own history: samples of one never join another's.
    setState(startingState(targetKey));
    let stopped = false;
    let inflight: AbortController | undefined;
    const read = async () => {
      // Reads run only while the window is visible, one at a time, and a slow
      // one is abandoned so a stalled host cannot queue requests behind it.
      if (document.visibilityState === "hidden" || inflight !== undefined) return;
      const controller = new AbortController();
      inflight = controller;
      const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
      let result: HostResourceRead;
      try {
        result = await readRef.current(controller.signal);
      } catch {
        result = { status: "unavailable" };
      }
      clearTimeout(timer);
      inflight = undefined;
      if (stopped) return;
      // A platform the host cannot read will not change by asking again.
      if (result.status === "unsupported") stopRefresh();
      // Old figures are never brought back after a read that gave none.
      if (result.status !== "ready") recentReadings.delete(targetKey);
      setState((current) => {
        const history = "history" in current ? current.history : [];
        if (result.status === "refused") return { status: "refused" };
        if (result.status === "unsupported") return { status: "unsupported" };
        // A failed read drops the figures rather than showing old ones as current.
        if (result.status === "unavailable") return { status: "unavailable", history: [] };
        const next = appendVitalsSample(history, result.snapshot);
        recentReadings.set(targetKey, { at: Date.now(), history: next });
        return { status: "live", history: next };
      });
    };
    const stopRefresh = scheduleVisibleInterval(() => void read(), POLL_MS);
    void read();
    return () => {
      stopped = true;
      stopRefresh();
      inflight?.abort();
    };
  }, [targetKey]);

  if (state.status === "unsupported") {
    return unavailable(
      "vitals",
      "This server does not report its load. Vitals needs a Linux server.",
    );
  }
  if (state.status === "refused") {
    return unavailable(
      "vitals",
      props.refusedMessage ?? "This window may not read this computer's load.",
    );
  }
  if (state.status === "unavailable") {
    return unavailable(
      "vitals",
      props.unavailableMessage ?? "This computer did not answer. Octant is trying again.",
      "No load to show",
    );
  }
  return (
    <VitalsView
      history={state.history}
      labelled={props.labelled !== false}
      machine={props.machine ?? "This computer"}
      waitingTitle={props.waitingTitle ?? "Reading this computer"}
    />
  );
}

export default function VitalsModule(props: Props) {
  const { serverUrl, windowCapability } = props;
  // A thread in a server Project works on that server, so its load is read
  // over the Project's SSH connection; any other thread reads this host.
  const serverProjects = useServerCodeProjects();
  const serverProjectId = [...serverProjects.projects, ...serverProjects.folderProjects].find(
    (project) =>
      props.subject.projectId !== undefined &&
      String(project.projectId) === String(props.subject.projectId),
  )?.projectId;
  // While the catalog is not an answer, a thread's Project may be on a server
  // that is not yet known to be one; reading this host then would show the
  // wrong machine, so nothing is read until the catalog says.
  const catalogUnknown =
    serverProjectId === undefined &&
    props.subject.projectId !== undefined &&
    (serverProjects.catalog ?? "ready") !== "ready";
  const client = useMemo(() => {
    if (serverUrl === undefined || catalogUnknown) return undefined;
    return serverProjectId === undefined
      ? createHostResourceClient({
          baseUrl: serverUrl,
          fetch: globalThis.fetch,
          path: HOST_RESOURCES_DETAIL_PATH,
          ...(windowCapability === undefined ? {} : { windowCapability }),
        })
      : createHostResourceClient({
          baseUrl: serverUrl,
          fetch: globalThis.fetch,
          path: `${SERVER_RESOURCES_PATH}?projectId=${encodeURIComponent(String(serverProjectId))}`,
          ...(windowCapability === undefined ? {} : { windowCapability }),
        });
  }, [catalogUnknown, serverProjectId, serverUrl, windowCapability]);

  if (serverUrl === undefined) return unavailable("vitals", "No computer is connected.");
  if (catalogUnknown || client === undefined) {
    return serverProjects.catalog === "failed"
      ? unavailable(
          "vitals",
          "Could not read server Projects, so where this thread runs is unknown.",
        )
      : loading("Vitals");
  }
  const targetKey =
    serverProjectId === undefined
      ? `host:${serverUrl}:${windowCapability ?? ""}`
      : `server:${serverUrl}:${windowCapability ?? ""}:${String(serverProjectId)}`;
  return (
    <VitalsPanel
      machine={serverProjectId === undefined ? "This computer" : "This server"}
      read={(signal) => client.read(signal)}
      targetKey={targetKey}
    />
  );
}

/** The figures of one machine, from the samples read so far. */
export function VitalsView(props: {
  readonly history: ReadonlyArray<HostResourceSnapshot>;
  readonly labelled: boolean;
  readonly machine: string;
  readonly waitingTitle: string;
}) {
  const latest = props.history[props.history.length - 1];
  const series = useMemo(() => {
    // A sample without the reading adds no point, so a missing reading is never
    // drawn as zero; the line starts at the first sample that has it.
    const pick = (value: (snapshot: HostResourceSnapshot) => number | undefined) =>
      props.history.flatMap((snapshot) => {
        const reading = value(snapshot);
        return reading === undefined ? [] : [reading];
      });
    return {
      cpu: pick((s) => s.cpuPercent),
      gpu: pick((s) => s.gpu?.percent),
      netIn: pick((s) => s.network?.inBytesPerSecond),
      netOut: pick((s) => s.network?.outBytesPerSecond),
      diskIn: pick((s) => s.diskIo?.inBytesPerSecond),
      diskOut: pick((s) => s.diskIo?.outBytesPerSecond),
    };
  }, [props.history]);
  if (latest === undefined) {
    return props.labelled ? (
      <section aria-label="Vitals" className="vitals" data-state="waiting">
        <OctantEmpty state="loading" title={props.waitingTitle} />
      </section>
    ) : (
      <div className="vitals" data-state="waiting">
        <OctantEmpty state="loading" title={props.waitingTitle} />
      </div>
    );
  }
  const since = historySpanLabel(props.history[0]?.sampledAt ?? latest.sampledAt, latest.sampledAt);
  // A rate is measured from the second sample on, so a line may need three.
  const collecting = props.history.length < 3;
  const { energy, gpu, disk } = latest;
  // Like stands beside like: two shares over time, two amounts of room, two
  // rates. What this machine has no reading for is left out, and the reading
  // beside it takes the whole row.
  const rows = (
    <>
      <ToolHead
        actions={
          // How fresh the figures are, in the app's one freshness wording.
          <span className="tool-head__note">{`Updated ${relativeTimeLabel(latest.sampledAt)}`}</span>
        }
        title={props.machine}
      />
      <div className="vitals__grid">
        <div className="vitals__pair">
          <VitalsShare
            collecting={collecting}
            label="CPU"
            meterLabel="CPU in use"
            note={`${latest.cores} ${latest.cores === 1 ? "core" : "cores"}`}
            percent={latest.cpuPercent}
            series={series.cpu}
            since={since}
          />
          {gpu === undefined ? null : (
            <VitalsShare
              collecting={collecting}
              label="GPU"
              meterLabel="GPU in use"
              percent={gpu.percent}
              series={series.gpu}
              since={since}
            />
          )}
        </div>
        <div className="vitals__pair">
          <VitalsRoom
            freeBytes={Math.max(0, latest.memory.totalBytes - latest.memory.usedBytes)}
            label="Memory"
            meterLabel="Memory in use"
            note={`of ${formatBytes(latest.memory.totalBytes)}`}
            usedBytes={latest.memory.usedBytes}
          />
          {disk === undefined ? null : (
            <VitalsRoom
              freeBytes={disk.freeBytes}
              label="Disk space"
              meterLabel="Disk space used"
              note={`of ${formatBytes(disk.usedBytes + disk.freeBytes)}`}
              usedBytes={disk.usedBytes}
            />
          )}
        </div>
        {/* A rate needs two samples, so the host reports none on the first.
            Both stand from the first draw with a dash: arriving five seconds
            in, they moved everything under them. */}
        <div className="vitals__pair">
          <VitalsRates
            collecting={collecting}
            label="Network"
            rates={[
              { name: "Down", now: latest.network?.inBytesPerSecond, series: series.netIn },
              { name: "Up", now: latest.network?.outBytesPerSecond, series: series.netOut },
            ]}
            since={since}
          />
          <VitalsRates
            collecting={collecting}
            label="Disk activity"
            rates={[
              { name: "Read", now: latest.diskIo?.inBytesPerSecond, series: series.diskIn },
              { name: "Write", now: latest.diskIo?.outBytesPerSecond, series: series.diskOut },
            ]}
            since={since}
          />
        </div>
        {energy === undefined ? null : (
          <div className="vitals__pair">
            <VitalsCell label="Battery">
              <VitalsFigure
                note={energy.charging ? "charging" : undefined}
                value={`${energy.batteryPercent}%`}
              />
              <VitalsBar
                label="Battery charge"
                max={100}
                used={energy.batteryPercent}
                value={`${energy.batteryPercent}%`}
              />
            </VitalsCell>
          </div>
        )}
      </div>
    </>
  );
  return props.labelled ? (
    <section aria-label="Vitals" className="vitals tool-pane">
      {rows}
    </section>
  ) : (
    <div className="vitals tool-pane">{rows}</div>
  );
}

function VitalsCell(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="vitals__cell">
      <h3 className="vitals__label">{props.label}</h3>
      {props.children}
    </div>
  );
}

function VitalsFigure(props: { readonly value: string; readonly note?: string | undefined }) {
  return (
    <p className="vitals__figure">
      <span className="vitals__value">{props.value}</span>
      {props.note === undefined ? null : <span className="vitals__note">{props.note}</span>}
    </p>
  );
}

/** A share of a whole that moves by the second: its figure now, and the last minutes. */
function VitalsShare(props: {
  readonly label: string;
  readonly meterLabel: string;
  readonly percent: number;
  readonly note?: string;
  readonly series: ReadonlyArray<number>;
  readonly since: string | undefined;
  readonly collecting: boolean;
}) {
  return (
    <VitalsCell label={props.label}>
      <VitalsFigure note={props.note} value={`${props.percent}%`} />
      <VitalsChart
        collecting={props.collecting}
        label={`${props.meterLabel}, ${props.percent}%`}
        max={100}
        series={[props.series]}
        since={props.since}
        top="100%"
      />
    </VitalsCell>
  );
}

/** Room that fills: how much is used, a bar, and how much is left. */
function VitalsRoom(props: {
  readonly label: string;
  readonly meterLabel: string;
  readonly note: string;
  readonly usedBytes: number;
  readonly freeBytes: number;
}) {
  const total = Math.max(1, props.usedBytes + props.freeBytes);
  // At 90% the line under the bar says so in words and in the danger ink:
  // memory at 95% looked like every other bar in the panel.
  const nearFull = props.usedBytes >= 0.9 * total;
  const free = `${formatBytes(props.freeBytes)} free`;
  return (
    <VitalsCell label={props.label}>
      <VitalsFigure note={props.note} value={formatBytes(props.usedBytes)} />
      <VitalsBar
        label={props.meterLabel}
        max={total}
        nearFull={nearFull}
        used={props.usedBytes}
        value={`${formatBytes(props.usedBytes)} of ${formatBytes(total)}`}
      />
      <p className="vitals__free" data-near-full={nearFull ? "true" : undefined}>
        {nearFull ? `${free} · nearly full` : free}
      </p>
    </VitalsCell>
  );
}

function VitalsBar(props: {
  readonly label: string;
  readonly value: string;
  readonly used: number;
  readonly max: number;
  readonly nearFull?: boolean;
}) {
  return (
    <meter
      aria-label={props.label}
      aria-valuetext={props.value}
      className="vitals__meter"
      data-near-full={props.nearFull === true ? "true" : undefined}
      max={props.max}
      min={0}
      value={Math.min(Math.max(0, props.used), props.max)}
    />
  );
}

interface VitalsRate {
  readonly name: string;
  /** Absent until the host has two samples to measure a rate between. */
  readonly now: number | undefined;
  readonly series: ReadonlyArray<number>;
}

/** Two rates on one scale; the legend carries the figures. */
function VitalsRates(props: {
  readonly label: string;
  readonly rates: readonly [VitalsRate, VitalsRate];
  readonly since: string | undefined;
  readonly collecting: boolean;
}) {
  const ceiling = rateCeiling(props.rates.flatMap((rate) => rate.series));
  const words = props.rates.map(
    (rate) => `${rate.name} ${rate.now === undefined ? "—" : formatRate(rate.now)}`,
  );
  return (
    <VitalsCell label={props.label}>
      <p className="vitals__legend">
        {props.rates.map((rate, index) => (
          <span className="vitals__rate" data-series={index} key={rate.name}>
            {rate.name} <strong>{rate.now === undefined ? "—" : formatRate(rate.now)}</strong>
          </span>
        ))}
      </p>
      <VitalsChart
        collecting={props.collecting}
        label={`${props.label}: ${words.join(", ")}`}
        max={ceiling}
        series={props.rates.map((rate) => rate.series)}
        since={props.since}
        top={formatRate(ceiling)}
      />
    </VitalsCell>
  );
}

const CHART_WIDTH = 300;
const CHART_HEIGHT = 68;

/**
 * The last minutes of one reading, on a named scale. The figures beside it say
 * the values, so the picture has a name and no table. Its place stands before
 * there are two samples, so nothing moves when the line arrives, and the line
 * under it says why it is empty.
 */
function VitalsChart(props: {
  readonly label: string;
  readonly series: ReadonlyArray<ReadonlyArray<number>>;
  readonly max: number;
  readonly top: string;
  readonly since: string | undefined;
  readonly collecting: boolean;
}) {
  const drawn = props.series.some((values) => values.length > 1);
  // One reading is still not a line; no reading by now is one this machine does not give.
  const waiting = props.collecting || props.series.some((values) => values.length > 0);
  const points = props.series.map((values) =>
    sparklinePoints(values, props.max, CHART_WIDTH, CHART_HEIGHT),
  );
  const alone = points.length === 1 ? points[0] : undefined;
  return (
    <div className="vitals__history" data-waiting={drawn ? undefined : "true"}>
      <span className="vitals__top">{drawn ? props.top : null}</span>
      <div className="vitals__plot">
        {drawn ? (
          <svg
            aria-label={props.label}
            className="vitals__chart"
            preserveAspectRatio="none"
            role="img"
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          >
            {alone === undefined ? null : (
              <polygon
                className="vitals__area"
                points={`0,${CHART_HEIGHT} ${alone} ${CHART_WIDTH},${CHART_HEIGHT}`}
              />
            )}
            {points.map((line, index) => (
              <polyline
                className="vitals__line"
                data-series={index}
                fill="none"
                key={index}
                points={line}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
        ) : null}
      </div>
      <span className="vitals__axis">
        {drawn ? (
          <>
            <span>{props.since}</span>
            <span>Now</span>
          </>
        ) : (
          <span>{waiting ? "Collecting readings…" : "Not reported"}</span>
        )}
      </span>
    </div>
  );
}
