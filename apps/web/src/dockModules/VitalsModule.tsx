import "../styles/vitals.css";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createHostResourceClient,
  type HostResourceRead,
} from "@octant/client-runtime/host-resource-client";
import type { HostResourceSnapshot } from "@octant/contracts/host-resources";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { appendVitalsSample, formatBytes, formatRate, sparklinePoints } from "../shell/vitalsModel";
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

export interface VitalsPanelProps {
  /** Reads one load snapshot for the target machine. */
  readonly read: (signal: AbortSignal) => Promise<HostResourceRead>;
  /** Identifies the target machine: changing it drops prior samples so histories never mix. */
  readonly targetKey: string;
  /** False when the enclosing panel already provides a Vitals landmark heading. */
  readonly labelled?: boolean;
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
  const [state, setState] = useState<VitalsState>({ status: "waiting", history: [] });

  useEffect(() => {
    // A new target starts a new history: samples of one machine never join another's.
    setState({ status: "waiting", history: [] });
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
      setState((current) => {
        const history = "history" in current ? current.history : [];
        if (result.status === "refused") return { status: "refused" };
        if (result.status === "unsupported") return { status: "unsupported" };
        // A failed read drops the figures rather than showing old ones as current.
        if (result.status === "unavailable") return { status: "unavailable", history: [] };
        return { status: "live", history: appendVitalsSample(history, result.snapshot) };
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
      waitingTitle={props.waitingTitle ?? "Reading this computer"}
    />
  );
}

export default function VitalsModule(props: Props) {
  const { serverUrl, windowCapability } = props;
  // A thread in a server Project works on that server, so its load is read
  // over the Project's SSH connection; any other thread reads this host.
  const serverProjects = useServerCodeProjects();
  const serverProjectId = [...serverProjects.projects, ...serverProjects.workProjects].find(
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
  return <VitalsPanel read={(signal) => client.read(signal)} targetKey={targetKey} />;
}

function VitalsView(props: {
  readonly history: ReadonlyArray<HostResourceSnapshot>;
  readonly labelled: boolean;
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
  const peak = (values: ReadonlyArray<number>) => Math.max(1, ...values);
  const rows = (
    <>
      <VitalsMeter
        label={`CPU · ${latest.cores} cores`}
        max={100}
        meterLabel="CPU in use"
        used={latest.cpuPercent}
        value={`${latest.cpuPercent}%`}
      />
      <VitalsMeter
        label="Memory"
        max={latest.memory.totalBytes}
        meterLabel="Memory in use"
        used={latest.memory.usedBytes}
        value={`${formatBytes(latest.memory.usedBytes)} / ${formatBytes(latest.memory.totalBytes)}`}
      />
      {/* A rate needs two samples, so the host reports none on the first.
          The rows stand from the first draw with a dash: arriving five
          seconds in, they pushed Disk space and GPU 90px down. */}
      <VitalsTile
        label="Network"
        max={peak([...series.netIn, ...series.netOut])}
        series={[series.netIn, series.netOut]}
        value={
          latest.network === undefined
            ? undefined
            : `↓${formatRate(latest.network.inBytesPerSecond)} ↑${formatRate(latest.network.outBytesPerSecond)}`
        }
      />
      <VitalsTile
        label="Disk I/O"
        max={peak([...series.diskIn, ...series.diskOut])}
        series={[series.diskIn, series.diskOut]}
        value={
          latest.diskIo === undefined
            ? undefined
            : `R ${formatRate(latest.diskIo.inBytesPerSecond)} W ${formatRate(latest.diskIo.outBytesPerSecond)}`
        }
      />
      {latest.disk === undefined ? null : (
        <VitalsMeter
          label="Disk space"
          max={latest.disk.usedBytes + latest.disk.freeBytes}
          meterLabel="Disk space used"
          used={latest.disk.usedBytes}
          value={`${formatBytes(latest.disk.usedBytes)} used · ${formatBytes(latest.disk.freeBytes)} free`}
        />
      )}
      {latest.gpu === undefined ? null : (
        <VitalsMeter
          label="GPU"
          max={100}
          meterLabel="GPU in use"
          used={latest.gpu.percent}
          value={`${latest.gpu.percent}%`}
        />
      )}
      {latest.energy === undefined ? null : (
        <VitalsMeter
          label="Energy"
          max={100}
          meterLabel="Battery charge"
          fullIsGood
          used={latest.energy.batteryPercent}
          value={`${latest.energy.batteryPercent}%${latest.energy.charging ? " · charging" : ""}`}
        />
      )}
      {/* How fresh the figures are, in the app's one freshness wording. */}
      <p className="vitals__updated">{`Updated ${relativeTimeLabel(latest.sampledAt)}`}</p>
    </>
  );
  return props.labelled ? (
    <section aria-label="Vitals" className="vitals">
      {rows}
    </section>
  ) : (
    <div className="vitals">{rows}</div>
  );
}

/**
 * A measure with a maximum: its label and figure, and a bar on the one scale
 * every bounded measure shares. Only disk space had a bar; CPU, memory and the
 * GPU were a figure over a thin line of history (2026-12-17). Rates have no
 * maximum and keep their history line.
 */
function VitalsMeter(props: {
  readonly label: string;
  readonly meterLabel: string;
  readonly value: string;
  readonly used: number;
  readonly max: number;
  /** A full battery is the good end; a full disk or memory is a warning. */
  readonly fullIsGood?: boolean;
}) {
  // At 90% a bar says so in words and in the danger ink: memory at 95% looked
  // like every other bar in the panel.
  const nearFull = props.fullIsGood !== true && props.used >= 0.9 * Math.max(1, props.max);
  return (
    <div className="vitals__row" data-near-full={nearFull ? "true" : undefined}>
      <div className="vitals__head">
        <span>{props.label}</span>
        <span>{nearFull ? `${props.value} · nearly full` : props.value}</span>
      </div>
      <meter
        aria-label={props.meterLabel}
        aria-valuetext={props.value}
        className="vitals__meter"
        max={Math.max(1, props.max)}
        min={0}
        value={Math.min(Math.max(0, props.used), Math.max(1, props.max))}
      />
    </div>
  );
}

function VitalsTile(props: {
  readonly label: string;
  /** Absent until the host has two samples to measure a rate between. */
  readonly value: string | undefined;
  readonly max: number;
  readonly series: ReadonlyArray<ReadonlyArray<number>>;
}) {
  const width = 240;
  const height = 12;
  // A line needs two samples. Until then the row keeps the line's place over
  // its baseline, so the row never grows when the line arrives.
  const drawn = props.series.some((values) => values.length > 1);
  return (
    <div className="vitals__row" data-rate="true">
      <div className="vitals__head">
        <span>{props.label}</span>
        <span>{props.value ?? "—"}</span>
      </div>
      <div className="vitals__history">
        {drawn ? (
          <svg
            aria-hidden="true"
            className="vitals__chart"
            preserveAspectRatio="none"
            viewBox={`0 0 ${width} ${height}`}
          >
            {props.series.map((values, index) => (
              <polyline
                className="vitals__line"
                data-series={index}
                fill="none"
                key={index}
                points={sparklinePoints(values, props.max, width, height)}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
        ) : null}
      </div>
    </div>
  );
}
