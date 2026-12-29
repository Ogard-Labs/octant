import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { arch, cpus, hostname, release, tmpdir, totalmem } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  documentIsVisible,
  scheduleVisibleInterval,
} from "../apps/web/src/polling/documentVisibility";

export interface DurationSummary {
  readonly status: "measured";
  readonly count: number;
  readonly minMs: number;
  readonly medianMs: number;
  readonly p90Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
}

export interface MissingSample {
  readonly status: "missing";
  readonly reason: string;
}

export interface UnavailableSample {
  readonly status: "unavailable";
  readonly reason: string;
}

export type SampleMetric = DurationSummary | MissingSample;

export type CaptureSize = "small" | "large" | "both";

export type ArtifactSizeBand = "empty" | "small" | "large" | "both";

export interface CaptureArtifactStamp {
  readonly runId: string;
  readonly size: ArtifactSizeBand;
}

const SCALE_THREAD_COUNT_BANDS = {
  small: { min: 1, max: 1_000 },
  large: { min: 1_001, max: Number.POSITIVE_INFINITY },
} as const;

export interface MachineMetadata {
  readonly arch: string;
  readonly logicalCpus: number;
  readonly memoryMiB: number;
  readonly osRelease: string;
}

export interface CaptureProvenance {
  readonly runId: string;
  readonly capturedAt: string;
  readonly gitCommit: string;
  readonly runtime: string;
  readonly host: string;
  readonly machine: MachineMetadata;
  readonly size: CaptureSize;
  readonly runs: number;
  readonly includePrimed: boolean;
  readonly artifacts: {
    readonly emptyStart?: string;
    readonly smallFirstStart?: string;
    readonly smallPrimedStart?: string;
    readonly largeFirstStart?: string;
    readonly largePrimedStart?: string;
    readonly smallScale?: string;
    readonly largeScale?: string;
    readonly renderedSwitches?: string;
    readonly pairedTraffic?: string;
  };
}

export interface VisibleThreadSwitchAttempt {
  readonly requestedThreadId: string;
  readonly requestedAtMs: number;
  readonly selectedAtMs?: number;
  readonly responseThreadId?: string;
  readonly renderedThreadId?: string;
  readonly transcriptReadyAtMs?: number;
  readonly composerUsableAtMs?: number;
  readonly hostReadMs?: number;
  readonly disconnected?: boolean;
  readonly superseded?: boolean;
}

export type VisibleThreadSwitchOutcome =
  | {
      readonly status: "completed";
      readonly threadId: string;
      readonly selectionMs?: number;
      readonly transcriptMs: number;
      readonly composerMs: number;
      readonly totalRenderedMs: number;
      readonly hostReadMs?: number;
    }
  | {
      readonly status: "stale";
      readonly threadId: string;
      readonly reason: string;
    }
  | {
      readonly status: "incomplete";
      readonly threadId: string;
      readonly reason: string;
    }
  | {
      readonly status: "disconnected";
      readonly threadId: string;
      readonly reason: string;
    };

export interface StartupPhaseSample {
  readonly samples: number;
  readonly warmupRuns: number;
  readonly readyMs: { readonly p50: number; readonly p95: number };
  readonly rssMiB: { readonly p50: number; readonly p95: number };
}

export interface ProcessIdleSample {
  readonly pid?: number;
  readonly processRole: string;
  readonly elapsedMs: number;
  readonly cpuMs: number;
  readonly percentOfCore: number;
  readonly startMiB: number;
  readonly peakMiB: number;
  readonly endMiB: number;
  readonly rssSamples?: number;
}

export interface HostRouteSwitchSummary {
  readonly medianMs: number;
  readonly p90Ms: number;
  readonly runs: number;
  readonly meanBytes?: number;
}

export interface ScaleBenchmarkData {
  readonly captureArtifact?: CaptureArtifactStamp;
  readonly warmupRuns?: number;
  readonly measuredRuns?: number;
  readonly transport?: {
    readonly local: string;
    readonly paired: string;
  };
  readonly threads: Readonly<Record<string, number>>;
  readonly reads: Readonly<Record<string, HostRouteSwitchSummary>>;
  readonly pairedCodeSwitch: HostRouteSwitchSummary;
  readonly localCodeSwitch: HostRouteSwitchSummary;
  readonly pairedCodeSwitchDuringStreaming?: HostRouteSwitchSummary;
  readonly localCodeSwitchDuringStreaming?: HostRouteSwitchSummary;
  readonly streamingTurns?: { readonly code: number; readonly work: number };
  readonly longestEventLoopStallMs: number;
}

export interface PairedClientTrafficSummary {
  readonly transport:
    | "loopback-paired-visibility-harness"
    | "simulated-paired-transport"
    | "local-loopback-paired-simulation";
  readonly computerCount: number;
  readonly windowDurationMs: number;
  readonly visibleIdleRequests: number;
  readonly visibleIdleBytes: number;
  readonly optionalReadsDuringIdle: number;
  readonly coveredIdleRequests: number;
  readonly coveredIdleBytes: number;
  readonly coveredOptionalReadsDuringIdle?: number;
  readonly coveredFocusState?: "unfocused-visible";
  readonly hiddenIdleRequests: number;
  readonly hiddenIdleBytes: number;
  readonly restoredAndReconnectRequests: number;
  readonly restoredAndReconnectBytes: number;
}

export interface PairedTrafficCapture {
  readonly captureArtifact?: CaptureArtifactStamp;
  readonly profiles: ReadonlyArray<PairedClientTrafficSummary>;
}

export interface RenderedSwitchCapture {
  readonly captureArtifact?: CaptureArtifactStamp;
  readonly transport: string;
  readonly attempts: ReadonlyArray<VisibleThreadSwitchAttempt>;
}

export interface WorkspaceEvidenceInput {
  readonly revision: string;
  readonly runtime: string;
  readonly host?: string;
  readonly machine: MachineMetadata;
  readonly capturedAt?: string;
  readonly generatedAt: string;
  readonly requestedSize?: CaptureSize;
  readonly startup?: {
    readonly emptyCold?: StartupPhaseSample | UnavailableSample;
    readonly emptyCached?: StartupPhaseSample | UnavailableSample;
    readonly smallFirst?: StartupPhaseSample | UnavailableSample;
    readonly smallPrimed?: StartupPhaseSample | UnavailableSample;
    readonly largeFirst?: StartupPhaseSample | UnavailableSample;
    readonly largePrimed?: StartupPhaseSample | UnavailableSample;
  };
  readonly hostIdle?: {
    readonly emptyEarly?: ProcessIdleSample | UnavailableSample;
    readonly smallEarly?: ProcessIdleSample | UnavailableSample;
    readonly smallSustained?: ProcessIdleSample | UnavailableSample;
    readonly largeEarly?: ProcessIdleSample | UnavailableSample;
    readonly largeSustained?: ProcessIdleSample | UnavailableSample;
  };
  readonly hostSwitches?: {
    readonly small?: ScaleBenchmarkData;
    readonly large?: ScaleBenchmarkData;
  };
  readonly renderedSwitches?: RenderedSwitchCapture;
  readonly pairedTraffic?: ReadonlyArray<PairedClientTrafficSummary>;
  readonly limitations?: ReadonlyArray<string>;
}

export interface RenderedSwitchAggregation {
  readonly status: "measured" | "missing";
  readonly transport?: string;
  readonly completedCount: number;
  readonly rejectedCount: number;
  readonly rejectedReasons: ReadonlyArray<{ readonly status: string; readonly reason: string }>;
  readonly renderedLatency: SampleMetric;
  readonly hostReadLatency: SampleMetric;
  readonly reason?: string;
}

export interface HostScaleSummary {
  readonly status: "measured";
  readonly totalThreads: number;
  readonly warmupRuns: number;
  readonly measuredRuns: number;
  readonly localTransport: string;
  readonly pairedTransport: string;
  readonly local: HostRouteSwitchSummary;
  readonly paired: HostRouteSwitchSummary;
  readonly localDuringStreaming?: HostRouteSwitchSummary;
  readonly pairedDuringStreaming?: HostRouteSwitchSummary;
  readonly longestEventLoopStallMs: number;
}

export interface WorkspaceEvidenceReport {
  readonly metadata: {
    readonly revision: string;
    readonly runtime: string;
    readonly host?: string;
    readonly machine: MachineMetadata;
    readonly capturedAt: string;
    readonly generatedAt: string;
    readonly requestedSize?: CaptureSize;
    readonly limitations: ReadonlyArray<string>;
  };
  readonly complete: boolean;
  readonly missingEvidence: ReadonlyArray<string>;
  readonly startup: {
    readonly emptyCold: StartupPhaseSample | MissingSample | UnavailableSample;
    readonly emptyCached: StartupPhaseSample | MissingSample | UnavailableSample;
    readonly smallFirst: StartupPhaseSample | MissingSample | UnavailableSample;
    readonly smallPrimed: StartupPhaseSample | MissingSample | UnavailableSample;
    readonly largeFirst: StartupPhaseSample | MissingSample | UnavailableSample;
    readonly largePrimed: StartupPhaseSample | MissingSample | UnavailableSample;
  };
  readonly hostThreadSwitches: {
    readonly small: HostScaleSummary | MissingSample;
    readonly large: HostScaleSummary | MissingSample;
  };
  readonly renderedThreadSwitches: RenderedSwitchAggregation;
  readonly idleAndBackground: {
    readonly noClientHostIdle: {
      readonly emptyEarly: ProcessIdleSample | MissingSample | UnavailableSample;
      readonly smallEarly: ProcessIdleSample | MissingSample | UnavailableSample;
      readonly smallSustained: ProcessIdleSample | MissingSample | UnavailableSample;
      readonly largeEarly: ProcessIdleSample | MissingSample | UnavailableSample;
      readonly largeSustained: ProcessIdleSample | MissingSample | UnavailableSample;
    };
    readonly pairedClientTraffic:
      | {
          readonly status: "measured";
          readonly profiles: ReadonlyArray<PairedClientTrafficSummary>;
        }
      | MissingSample;
  };
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function percentileFromSorted(sorted: ReadonlyArray<number>, fraction: number): number {
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1));
  return sorted[index] ?? 0;
}

export function summarizeDurations(
  samples: ReadonlyArray<number>,
  missingReason = "No valid duration samples recorded.",
): SampleMetric {
  const valid = samples.filter((value) => Number.isFinite(value) && value >= 0);
  if (valid.length === 0) {
    return { status: "missing", reason: missingReason };
  }
  const sorted = [...valid].sort((left, right) => left - right);
  const first = sorted[0] ?? 0;
  const last = sorted[sorted.length - 1] ?? 0;
  return {
    status: "measured",
    count: sorted.length,
    minMs: first,
    medianMs: percentileFromSorted(sorted, 0.5),
    p90Ms: percentileFromSorted(sorted, 0.9),
    p95Ms: percentileFromSorted(sorted, 0.95),
    maxMs: last,
  };
}

export function evaluateVisibleThreadSwitch(
  attempt: VisibleThreadSwitchAttempt,
): VisibleThreadSwitchOutcome {
  if (attempt.disconnected === true) {
    return {
      status: "disconnected",
      threadId: attempt.requestedThreadId,
      reason: "Host disconnected before the requested thread became usable.",
    };
  }
  if (attempt.superseded === true) {
    return {
      status: "stale",
      threadId: attempt.requestedThreadId,
      reason: "Switch was superseded by a newer thread selection.",
    };
  }
  if (
    attempt.responseThreadId !== undefined &&
    attempt.responseThreadId !== attempt.requestedThreadId
  ) {
    return {
      status: "stale",
      threadId: attempt.requestedThreadId,
      reason: `Delayed response belonged to ${attempt.responseThreadId}, not ${attempt.requestedThreadId}.`,
    };
  }
  if (
    attempt.renderedThreadId !== undefined &&
    attempt.renderedThreadId !== attempt.requestedThreadId
  ) {
    return {
      status: "stale",
      threadId: attempt.requestedThreadId,
      reason: `Visible pane rendered ${attempt.renderedThreadId}, not ${attempt.requestedThreadId}.`,
    };
  }
  if (
    attempt.renderedThreadId === undefined ||
    attempt.transcriptReadyAtMs === undefined ||
    attempt.composerUsableAtMs === undefined
  ) {
    return {
      status: "incomplete",
      threadId: attempt.requestedThreadId,
      reason:
        "Thread was only selected; visible identity, rendered transcript, and usable composer are all required.",
    };
  }
  const transcriptMs = attempt.transcriptReadyAtMs - attempt.requestedAtMs;
  const composerMs = attempt.composerUsableAtMs - attempt.requestedAtMs;
  const totalRenderedMs = Math.max(transcriptMs, composerMs);
  if (transcriptMs < 0 || composerMs < 0 || !Number.isFinite(totalRenderedMs)) {
    return {
      status: "incomplete",
      threadId: attempt.requestedThreadId,
      reason: "Invalid or non-monotonic switch timestamps.",
    };
  }
  const selectionMs =
    attempt.selectedAtMs === undefined ? undefined : attempt.selectedAtMs - attempt.requestedAtMs;
  return {
    status: "completed",
    threadId: attempt.requestedThreadId,
    ...(selectionMs === undefined ? {} : { selectionMs }),
    transcriptMs,
    composerMs,
    totalRenderedMs,
    ...(attempt.hostReadMs === undefined ? {} : { hostReadMs: attempt.hostReadMs }),
  };
}

function isArtifactSizeBand(value: unknown): value is ArtifactSizeBand {
  return value === "empty" || value === "small" || value === "large" || value === "both";
}

export function validateCaptureArtifactStamp(raw: unknown, label: string): CaptureArtifactStamp {
  if (typeof raw !== "object" || raw === null) {
    throw new Error(`${label} is missing captureArtifact metadata (runId/size).`);
  }
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.runId !== "string" || candidate.runId.trim().length === 0) {
    throw new Error(`${label} has an invalid or missing captureArtifact.runId.`);
  }
  if (!isArtifactSizeBand(candidate.size)) {
    throw new Error(`${label} has an invalid captureArtifact.size.`);
  }
  return { runId: candidate.runId, size: candidate.size };
}

function assertArtifactMatchesManifest(
  stamp: CaptureArtifactStamp | undefined,
  expected: CaptureArtifactStamp,
  label: string,
): void {
  if (stamp === undefined) {
    throw new Error(
      `Artifact "${label}" is missing captureArtifact metadata (runId/size); refusing to aggregate unstamped files.`,
    );
  }
  if (stamp.runId !== expected.runId) {
    throw new Error(
      `Artifact "${label}" runId "${stamp.runId}" does not match manifest runId "${expected.runId}"; refusing to mix cross-run captures.`,
    );
  }
  if (stamp.size !== expected.size) {
    throw new Error(
      `Artifact "${label}" size "${stamp.size}" does not match expected "${expected.size}"; refusing to mix mismatched captures.`,
    );
  }
}

export function stampServerStartJsonl(jsonl: string, stamp: CaptureArtifactStamp): string {
  return `${JSON.stringify({ captureArtifact: stamp })}\n${jsonl}`;
}

export function stampJsonArtifact<T extends object>(
  payload: T,
  stamp: CaptureArtifactStamp,
): T & { readonly captureArtifact: CaptureArtifactStamp } {
  return { ...payload, captureArtifact: stamp };
}

export function validateScaleSizeBand(
  data: ScaleBenchmarkData,
  band: "small" | "large",
  label: string,
): number {
  const counts = Object.values(data.threads);
  if (counts.length === 0 || counts.some((count) => !isFiniteNonNegative(count))) {
    throw new Error(`${label} has invalid thread counts.`);
  }
  const totalThreads = counts.reduce((sum, count) => sum + count, 0);
  const limits = SCALE_THREAD_COUNT_BANDS[band];
  if (totalThreads < limits.min || totalThreads > limits.max) {
    throw new Error(
      `${label} reports ${String(totalThreads)} threads, which does not match the "${band}" size band; refusing mismatched scale artifact.`,
    );
  }
  if (data.captureArtifact !== undefined && data.captureArtifact.size !== band) {
    throw new Error(
      `${label} captureArtifact.size is "${data.captureArtifact.size}", not "${band}"; refusing mismatched scale artifact.`,
    );
  }
  return totalThreads;
}

function summarizeHostScale(
  data: ScaleBenchmarkData | undefined,
  band: "small" | "large",
  label: string,
  missing: string[],
): HostScaleSummary | MissingSample {
  if (data === undefined) {
    missing.push(label);
    return { status: "missing", reason: `Missing ${label} capture.` };
  }
  const totalThreads = validateScaleSizeBand(data, band, label);
  return {
    status: "measured",
    totalThreads,
    warmupRuns: data.warmupRuns ?? 1,
    measuredRuns: data.measuredRuns ?? data.localCodeSwitch.runs,
    localTransport: data.transport?.local ?? "in-process-local-http",
    pairedTransport: data.transport?.paired ?? "in-process-simulated-paired-session",
    local: data.localCodeSwitch,
    paired: data.pairedCodeSwitch,
    ...(data.localCodeSwitchDuringStreaming === undefined
      ? {}
      : { localDuringStreaming: data.localCodeSwitchDuringStreaming }),
    ...(data.pairedCodeSwitchDuringStreaming === undefined
      ? {}
      : { pairedDuringStreaming: data.pairedCodeSwitchDuringStreaming }),
    longestEventLoopStallMs: data.longestEventLoopStallMs,
  };
}

function takeOrMissing<T extends object>(
  value: T | UnavailableSample | undefined,
  name: string,
  missing: string[],
): T | MissingSample | UnavailableSample {
  if (value === undefined) {
    missing.push(name);
    return { status: "missing", reason: `Missing ${name} evidence.` };
  }
  if ("status" in value && value.status === "unavailable") {
    missing.push(name);
    return value;
  }
  return value;
}

export function buildWorkspaceEvidenceReport(
  input: WorkspaceEvidenceInput,
): WorkspaceEvidenceReport {
  if (input.requestedSize === "small" && input.hostSwitches?.large !== undefined) {
    throw new Error(
      'Refusing to aggregate "large" host switch data under a "small" capture report.',
    );
  }
  if (input.requestedSize === "large" && input.hostSwitches?.small !== undefined) {
    throw new Error(
      'Refusing to aggregate "small" host switch data under a "large" capture report.',
    );
  }
  const missingEvidence: string[] = [];

  const startup = {
    emptyCold: takeOrMissing(input.startup?.emptyCold, "startup.emptyCold", missingEvidence),
    emptyCached: takeOrMissing(input.startup?.emptyCached, "startup.emptyCached", missingEvidence),
    smallFirst: takeOrMissing(input.startup?.smallFirst, "startup.smallFirst", missingEvidence),
    smallPrimed: takeOrMissing(input.startup?.smallPrimed, "startup.smallPrimed", missingEvidence),
    largeFirst: takeOrMissing(input.startup?.largeFirst, "startup.largeFirst", missingEvidence),
    largePrimed: takeOrMissing(input.startup?.largePrimed, "startup.largePrimed", missingEvidence),
  };

  const hostThreadSwitches = {
    small: summarizeHostScale(
      input.hostSwitches?.small,
      "small",
      "hostThreadSwitches.small",
      missingEvidence,
    ),
    large: summarizeHostScale(
      input.hostSwitches?.large,
      "large",
      "hostThreadSwitches.large",
      missingEvidence,
    ),
  };

  let renderedThreadSwitches: RenderedSwitchAggregation;
  if (input.renderedSwitches === undefined || input.renderedSwitches.attempts.length === 0) {
    missingEvidence.push("renderedThreadSwitches");
    renderedThreadSwitches = {
      status: "missing",
      completedCount: 0,
      rejectedCount: 0,
      rejectedReasons: [],
      renderedLatency: {
        status: "missing",
        reason: "No rendered thread switch attempts recorded.",
      },
      hostReadLatency: {
        status: "missing",
        reason: "No host read timings paired with rendered switches.",
      },
      reason: "Missing rendered thread switch capture.",
    };
  } else {
    const outcomes = input.renderedSwitches.attempts.map(evaluateVisibleThreadSwitch);
    const completed = outcomes.filter((item) => item.status === "completed");
    const rejected = outcomes.filter((item) => item.status !== "completed");
    const renderedLatency = summarizeDurations(
      completed.map((item) => item.totalRenderedMs),
      "No valid completed rendered thread switches.",
    );
    const hostReadLatency = summarizeDurations(
      completed
        .map((item) => item.hostReadMs)
        .filter((value): value is number => value !== undefined),
      "No separate host read timings recorded alongside rendered switches.",
    );
    if (completed.length === 0) {
      missingEvidence.push("renderedThreadSwitches.completed");
    }
    renderedThreadSwitches = {
      status: completed.length > 0 ? "measured" : "missing",
      transport: input.renderedSwitches.transport,
      completedCount: completed.length,
      rejectedCount: rejected.length,
      rejectedReasons: rejected.map((item) => ({ status: item.status, reason: item.reason })),
      renderedLatency,
      hostReadLatency,
      ...(completed.length > 0 ? {} : { reason: "All rendered switch attempts were rejected." }),
    };
  }

  const noClientHostIdle = {
    emptyEarly: takeOrMissing(
      input.hostIdle?.emptyEarly,
      "idleAndBackground.noClientHostIdle.emptyEarly",
      missingEvidence,
    ),
    smallEarly: takeOrMissing(
      input.hostIdle?.smallEarly,
      "idleAndBackground.noClientHostIdle.smallEarly",
      missingEvidence,
    ),
    smallSustained: takeOrMissing(
      input.hostIdle?.smallSustained,
      "idleAndBackground.noClientHostIdle.smallSustained",
      missingEvidence,
    ),
    largeEarly: takeOrMissing(
      input.hostIdle?.largeEarly,
      "idleAndBackground.noClientHostIdle.largeEarly",
      missingEvidence,
    ),
    largeSustained: takeOrMissing(
      input.hostIdle?.largeSustained,
      "idleAndBackground.noClientHostIdle.largeSustained",
      missingEvidence,
    ),
  };

  const pairedClientTraffic =
    input.pairedTraffic !== undefined && input.pairedTraffic.length > 0
      ? { status: "measured" as const, profiles: input.pairedTraffic }
      : (missingEvidence.push("idleAndBackground.pairedClientTraffic"),
        {
          status: "missing" as const,
          reason: "Missing paired client traffic comparison.",
        });

  return {
    metadata: {
      revision: input.revision,
      runtime: input.runtime,
      ...(input.host === undefined ? {} : { host: input.host }),
      machine: input.machine,
      capturedAt: input.capturedAt ?? input.generatedAt,
      generatedAt: input.generatedAt,
      ...(input.requestedSize === undefined ? {} : { requestedSize: input.requestedSize }),
      limitations: input.limitations ?? [
        "Real host measurements (server startup, host idle CPU/RSS, and in-process scale route benchmarks) use disposable local SQLite stores without live provider turns or real network RTT.",
        "Rendered thread switches and paired traffic are harness probes (a Chromium pane harness running production interactionTrace readiness logic, and a loopback HTTP paired-traffic harness running production documentVisibility scheduling); packaged desktop shell startup, full rendered desktop app switches, and connected-desktop live smokes remain separate.",
      ],
    },
    complete: missingEvidence.length === 0,
    missingEvidence,
    startup,
    hostThreadSwitches,
    renderedThreadSwitches,
    idleAndBackground: {
      noClientHostIdle,
      pairedClientTraffic,
    },
  };
}

export function validateProcessIdleSample(
  raw: unknown,
  label: string,
): ProcessIdleSample | UnavailableSample {
  if (typeof raw !== "object" || raw === null) {
    return { status: "unavailable", reason: `${label} payload is not an object.` };
  }
  const candidate = raw as Record<string, unknown>;
  const invalid: string[] = [];
  if (!isFinitePositive(candidate.elapsedMs)) invalid.push("elapsedMs");
  if (!isFiniteNonNegative(candidate.cpuMs)) invalid.push("cpuMs");
  if (!isFiniteNonNegative(candidate.percentOfCore)) invalid.push("percentOfCore");
  if (!isFinitePositive(candidate.startMiB)) invalid.push("startMiB");
  if (!isFinitePositive(candidate.peakMiB)) invalid.push("peakMiB");
  if (!isFinitePositive(candidate.endMiB)) invalid.push("endMiB");
  if (
    isFinitePositive(candidate.startMiB) &&
    isFinitePositive(candidate.peakMiB) &&
    isFinitePositive(candidate.endMiB) &&
    candidate.peakMiB < Math.max(candidate.startMiB, candidate.endMiB)
  ) {
    invalid.push("peakMiB<max(startMiB,endMiB)");
  }
  if (invalid.length > 0) {
    return {
      status: "unavailable",
      reason: `Incomplete or invalid ${label} measurement (${invalid.join(", ")}); refusing to fabricate values.`,
    };
  }
  const pid =
    typeof candidate.pid === "number" && Number.isInteger(candidate.pid) && candidate.pid > 0
      ? candidate.pid
      : undefined;
  const rssSamples =
    typeof candidate.rssSamples === "number" &&
    Number.isInteger(candidate.rssSamples) &&
    candidate.rssSamples > 0
      ? candidate.rssSamples
      : undefined;
  const processRole =
    typeof candidate.processRole === "string" && candidate.processRole.trim().length > 0
      ? candidate.processRole
      : "octant-host";
  return {
    ...(pid === undefined ? {} : { pid }),
    processRole,
    elapsedMs: candidate.elapsedMs as number,
    cpuMs: candidate.cpuMs as number,
    percentOfCore: candidate.percentOfCore as number,
    startMiB: candidate.startMiB as number,
    peakMiB: candidate.peakMiB as number,
    endMiB: candidate.endMiB as number,
    ...(rssSamples === undefined ? {} : { rssSamples }),
  };
}

interface ParsedStartupEntry {
  readonly samples: number;
  readonly readyMs: { readonly p50: number; readonly p95: number };
  readonly rssMiB: { readonly p50: number; readonly p95: number };
}

function validateStartupEntry(raw: unknown, label: string): ParsedStartupEntry | UnavailableSample {
  if (typeof raw !== "object" || raw === null) {
    return { status: "unavailable", reason: `${label} startup summary is not an object.` };
  }
  const entry = raw as Record<string, unknown>;
  const ready =
    typeof entry.readyMs === "object" && entry.readyMs !== null
      ? (entry.readyMs as Record<string, unknown>)
      : undefined;
  const rss =
    typeof entry.rssMiB === "object" && entry.rssMiB !== null
      ? (entry.rssMiB as Record<string, unknown>)
      : undefined;
  const invalid: string[] = [];
  if (typeof entry.samples !== "number" || !Number.isInteger(entry.samples) || entry.samples <= 0) {
    invalid.push("samples");
  }
  if (!isFiniteNonNegative(ready?.p50)) invalid.push("readyMs.p50");
  if (!isFiniteNonNegative(ready?.p95)) invalid.push("readyMs.p95");
  if (!isFinitePositive(rss?.p50)) invalid.push("rssMiB.p50");
  if (!isFinitePositive(rss?.p95)) invalid.push("rssMiB.p95");
  if (invalid.length > 0) {
    return {
      status: "unavailable",
      reason: `Incomplete or invalid ${label} startup summary (${invalid.join(", ")}).`,
    };
  }
  return {
    samples: entry.samples as number,
    readyMs: { p50: ready!.p50 as number, p95: ready!.p95 as number },
    rssMiB: { p50: rss!.p50 as number, p95: rss!.p95 as number },
  };
}

export function parseServerStartJsonl(jsonl: string): {
  readonly captureArtifact?: CaptureArtifactStamp;
  readonly summary?: Record<string, ParsedStartupEntry | UnavailableSample>;
  readonly idleHost?: ProcessIdleSample | UnavailableSample;
  readonly sustainedIdleHost?: ProcessIdleSample | UnavailableSample;
} {
  let captureArtifact: CaptureArtifactStamp | undefined;
  let summary: Record<string, ParsedStartupEntry | UnavailableSample> | undefined;
  let idleHost: ProcessIdleSample | UnavailableSample | undefined;
  let sustainedIdleHost: ProcessIdleSample | UnavailableSample | undefined;
  for (const raw of jsonl.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("{")) continue;
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== "object" || parsed === null) continue;
    if ("captureArtifact" in parsed && parsed.captureArtifact !== undefined) {
      const nextStamp = validateCaptureArtifactStamp(parsed.captureArtifact, "server-start JSONL");
      if (
        captureArtifact !== undefined &&
        (captureArtifact.runId !== nextStamp.runId || captureArtifact.size !== nextStamp.size)
      ) {
        throw new Error("Conflicting captureArtifact stamps found in server-start JSONL.");
      }
      captureArtifact = nextStamp;
    }
    if ("summary" in parsed && typeof parsed.summary === "object" && parsed.summary !== null) {
      const validated: Record<string, ParsedStartupEntry | UnavailableSample> = {};
      for (const [key, value] of Object.entries(parsed.summary as Record<string, unknown>)) {
        validated[key] = validateStartupEntry(value, key);
      }
      summary = validated;
    }
    if ("idleHost" in parsed && parsed.idleHost !== undefined) {
      idleHost = validateProcessIdleSample(parsed.idleHost, "idleHost");
    }
    if ("sustainedIdleHost" in parsed && parsed.sustainedIdleHost !== undefined) {
      sustainedIdleHost = validateProcessIdleSample(parsed.sustainedIdleHost, "sustainedIdleHost");
    }
  }
  return {
    ...(captureArtifact === undefined ? {} : { captureArtifact }),
    ...(summary === undefined ? {} : { summary }),
    ...(idleHost === undefined ? {} : { idleHost }),
    ...(sustainedIdleHost === undefined ? {} : { sustainedIdleHost }),
  };
}

function formatDurationSummary(metric: SampleMetric): string {
  if (metric.status === "missing") return `missing (${metric.reason})`;
  return `min ${metric.minMs.toFixed(1)} ms, p50 ${metric.medianMs.toFixed(1)} ms, p90 ${metric.p90Ms.toFixed(1)} ms, p95 ${metric.p95Ms.toFixed(1)} ms, max ${metric.maxMs.toFixed(1)} ms (${metric.count} samples)`;
}

export function renderWorkspaceEvidenceMarkdown(report: WorkspaceEvidenceReport): string {
  const lines: string[] = [
    "# Local Workspace Performance Evidence",
    "",
    `- Revision: \`${report.metadata.revision}\``,
    `- Runtime: \`${report.metadata.runtime}\``,
    ...(report.metadata.host === undefined ? [] : [`- Host: \`${report.metadata.host}\``]),
    `- Machine: \`${report.metadata.machine.arch}\`, ${report.metadata.machine.logicalCpus} logical CPUs, ${Math.round(report.metadata.machine.memoryMiB)} MiB RAM`,
    `- Captured at: \`${report.metadata.capturedAt}\``,
    ...(report.metadata.generatedAt === report.metadata.capturedAt
      ? []
      : [`- Report generated at: \`${report.metadata.generatedAt}\``]),
    ...(report.metadata.requestedSize === undefined
      ? []
      : [`- Capture size: \`${report.metadata.requestedSize}\``]),
    `- Complete run: ${report.complete ? "yes" : `partial (missing: ${report.missingEvidence.join(", ")})`}`,
    "",
    "## Startup Readiness",
  ];
  const formatStart = (
    label: string,
    sample: StartupPhaseSample | MissingSample | UnavailableSample,
  ) => {
    if ("status" in sample) {
      return `- ${label}: ${sample.status} (${sample.reason})`;
    }
    return `- ${label}: p50 ${sample.readyMs.p50.toFixed(1)} ms, p95 ${sample.readyMs.p95.toFixed(1)} ms, RSS p50 ${sample.rssMiB.p50.toFixed(1)} MiB (${sample.samples} samples, ${sample.warmupRuns} warmup)`;
  };
  lines.push(
    formatStart("Empty cold", report.startup.emptyCold),
    formatStart("Empty cached", report.startup.emptyCached),
    formatStart("120-thread first", report.startup.smallFirst),
    formatStart("120-thread primed", report.startup.smallPrimed),
    formatStart("6,000-thread first", report.startup.largeFirst),
    formatStart("6,000-thread primed", report.startup.largePrimed),
    "",
    "## Host Thread Switches (In-Process Routes, Distinct From Rendered Latency)",
  );
  for (const [label, bucket] of [
    ["120-thread store", report.hostThreadSwitches.small],
    ["6,000-thread store", report.hostThreadSwitches.large],
  ] as const) {
    if (bucket.status === "missing") {
      lines.push(`- ${label}: missing (${bucket.reason})`);
    } else {
      lines.push(
        `- ${label} (${bucket.totalThreads} threads, ${bucket.warmupRuns} warmup round${bucket.warmupRuns === 1 ? "" : "s"}, ${bucket.measuredRuns} measured round${bucket.measuredRuns === 1 ? "" : "s"}, ${bucket.local.runs} local / ${bucket.paired.runs} paired switch samples):`,
        `  - Local (${bucket.localTransport}): p50 ${bucket.local.medianMs.toFixed(2)} ms, p90 ${bucket.local.p90Ms.toFixed(2)} ms (${bucket.local.runs} switch samples)`,
        `  - Paired (${bucket.pairedTransport}): p50 ${bucket.paired.medianMs.toFixed(2)} ms, p90 ${bucket.paired.p90Ms.toFixed(2)} ms (${bucket.paired.runs} switch samples)`,
        ...(bucket.localDuringStreaming === undefined
          ? []
          : [
              `  - Local during streaming: p50 ${bucket.localDuringStreaming.medianMs.toFixed(2)} ms, p90 ${bucket.localDuringStreaming.p90Ms.toFixed(2)} ms (${bucket.localDuringStreaming.runs} switch samples)`,
            ]),
        ...(bucket.pairedDuringStreaming === undefined
          ? []
          : [
              `  - Paired during streaming: p50 ${bucket.pairedDuringStreaming.medianMs.toFixed(2)} ms, p90 ${bucket.pairedDuringStreaming.p90Ms.toFixed(2)} ms (${bucket.pairedDuringStreaming.runs} switch samples)`,
            ]),
        `  - Longest event-loop stall: ${bucket.longestEventLoopStallMs.toFixed(2)} ms`,
      );
    }
  }
  lines.push(
    "",
    "## Rendered Thread Switches (Chromium Harness With Production Readiness Trace)",
    "- Scope: Chromium harness page running production `traceThreadSwitchReady` (`apps/web/src/polling/interactionTrace.ts`) over a synthetic pane DOM; distinct from a full desktop app switch measurement.",
  );
  const rendered = report.renderedThreadSwitches;
  if (rendered.status === "missing") {
    lines.push(`- Status: missing (${rendered.reason ?? "No rendered thread switches captured."})`);
  } else {
    lines.push(
      `- Transport: \`${rendered.transport ?? "unknown"}\``,
      `- Switches: ${rendered.completedCount} completed, ${rendered.rejectedCount} rejected`,
      `- Rendered usable latency: ${formatDurationSummary(rendered.renderedLatency)}`,
      `- Separate host read latency: ${formatDurationSummary(rendered.hostReadLatency)}`,
      ...rendered.rejectedReasons.map(
        (rejected) => `  - Rejected (${rejected.status}): ${rejected.reason}`,
      ),
    );
  }
  lines.push("", "## Host Idle CPU & Memory (No-Client Baseline)");
  const formatIdle = (
    label: string,
    sample: ProcessIdleSample | MissingSample | UnavailableSample,
  ) => {
    if ("status" in sample) {
      return `- ${label}: ${sample.status} (${sample.reason})`;
    }
    return `- ${label} (${sample.processRole}): ${sample.percentOfCore.toFixed(2)}% of 1 core over ${(sample.elapsedMs / 1000).toFixed(1)} s, RSS start ${sample.startMiB.toFixed(1)} MiB / peak ${sample.peakMiB.toFixed(1)} MiB / end ${sample.endMiB.toFixed(1)} MiB`;
  };
  lines.push(
    formatIdle("Empty early", report.idleAndBackground.noClientHostIdle.emptyEarly),
    formatIdle("120-thread early", report.idleAndBackground.noClientHostIdle.smallEarly),
    formatIdle("120-thread sustained", report.idleAndBackground.noClientHostIdle.smallSustained),
    formatIdle("6,000-thread early", report.idleAndBackground.noClientHostIdle.largeEarly),
    formatIdle("6,000-thread sustained", report.idleAndBackground.noClientHostIdle.largeSustained),
    "",
    "## Loopback Paired-Traffic Harness (Visible, Covered, Hidden, Restored)",
    "- Scope: Loopback HTTP harness running production `scheduleVisibleInterval` visibility gating (`apps/web/src/polling/documentVisibility.ts`); distinct from a full connected-desktop live smoke.",
  );
  const paired = report.idleAndBackground.pairedClientTraffic;
  if (paired.status === "missing") {
    lines.push(`- Status: missing (${paired.reason})`);
  } else {
    for (const profile of paired.profiles) {
      const coveredOptionalSuffix =
        profile.coveredOptionalReadsDuringIdle === undefined
          ? ""
          : ` (${profile.coveredOptionalReadsDuringIdle} optional reads)`;
      const coveredStateLabel =
        profile.coveredFocusState === "unfocused-visible" ? " [unfocused-visible]" : "";
      lines.push(
        `- ${profile.computerCount} computer${profile.computerCount === 1 ? "" : "s"} (${profile.transport}, ${(profile.windowDurationMs / 1000).toFixed(1)} s windows):`,
        `  - Visible idle: ${profile.visibleIdleRequests} requests, ${profile.visibleIdleBytes} bytes (${profile.optionalReadsDuringIdle} optional reads)`,
        `  - Covered idle${coveredStateLabel}: ${profile.coveredIdleRequests} requests, ${profile.coveredIdleBytes} bytes${coveredOptionalSuffix}`,
        `  - Hidden idle: ${profile.hiddenIdleRequests} requests, ${profile.hiddenIdleBytes} bytes`,
        `  - Restored & reconnect: ${profile.restoredAndReconnectRequests} requests, ${profile.restoredAndReconnectBytes} bytes`,
      );
    }
  }
  lines.push("", "## Limitations", ...report.metadata.limitations.map((item) => `- ${item}`));
  return `${lines.join("\n")}\n`;
}

function readJsonIfExists<T>(path: string): T | undefined {
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function validateCaptureProvenance(raw: unknown): CaptureProvenance {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Capture provenance file is not an object.");
  }
  const value = raw as Record<string, unknown>;
  const machine = value.machine as Record<string, unknown> | undefined;
  if (
    typeof value.runId !== "string" ||
    value.runId.trim().length === 0 ||
    typeof value.capturedAt !== "string" ||
    typeof value.gitCommit !== "string" ||
    typeof value.runtime !== "string" ||
    typeof value.host !== "string" ||
    (value.size !== "small" && value.size !== "large" && value.size !== "both") ||
    typeof value.runs !== "number" ||
    typeof value.includePrimed !== "boolean" ||
    typeof machine !== "object" ||
    machine === null ||
    typeof machine.arch !== "string" ||
    typeof machine.logicalCpus !== "number" ||
    typeof machine.memoryMiB !== "number" ||
    typeof machine.osRelease !== "string" ||
    typeof value.artifacts !== "object" ||
    value.artifacts === null
  ) {
    throw new Error("Capture provenance file is incomplete or malformed.");
  }
  return value as unknown as CaptureProvenance;
}

function withWarmup(
  entry: ParsedStartupEntry | UnavailableSample | undefined,
  warmupRuns: number,
): StartupPhaseSample | UnavailableSample | undefined {
  if (entry === undefined) return undefined;
  if ("status" in entry) return entry;
  return { ...entry, warmupRuns };
}

function resolveDeclaredArtifactPath(outDir: string, relativeFile: string): string {
  if (isAbsolute(relativeFile)) {
    throw new Error(`Artifact path "${relativeFile}" must be relative to the capture directory.`);
  }
  const root = resolve(outDir);
  const fullPath = resolve(root, relativeFile);
  const rel = relative(root, fullPath);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Artifact path "${relativeFile}" escapes the capture directory.`);
  }
  return fullPath;
}

export function assembleReportFromDirectory(options: {
  readonly outDir: string;
  readonly expectedSize?: CaptureSize;
  readonly generatedAt?: string;
  readonly limitations?: ReadonlyArray<string>;
}): WorkspaceEvidenceReport {
  const provenancePath = join(options.outDir, "capture-metadata.json");
  if (!existsSync(provenancePath)) {
    throw new Error(
      `Missing capture provenance (${provenancePath}); refusing to attribute existing files to the current checkout or machine.`,
    );
  }
  const provenance = validateCaptureProvenance(JSON.parse(readFileSync(provenancePath, "utf8")));
  if (options.expectedSize !== undefined && provenance.size !== options.expectedSize) {
    throw new Error(
      `Capture provenance size is "${provenance.size}", not requested "${options.expectedSize}"; refusing to mix captures.`,
    );
  }
  if (
    provenance.size === "small" &&
    (provenance.artifacts.largeFirstStart !== undefined ||
      provenance.artifacts.largePrimedStart !== undefined ||
      provenance.artifacts.largeScale !== undefined)
  ) {
    throw new Error(
      'Capture provenance with size "small" declares large artifacts; refusing to mix captures.',
    );
  }
  if (
    provenance.size === "large" &&
    (provenance.artifacts.smallFirstStart !== undefined ||
      provenance.artifacts.smallPrimedStart !== undefined ||
      provenance.artifacts.smallScale !== undefined)
  ) {
    throw new Error(
      'Capture provenance with size "large" declares small artifacts; refusing to mix captures.',
    );
  }

  const readDeclaredStart = (
    relativeFile: string | undefined,
    expectedArtifactSize: ArtifactSizeBand,
  ) => {
    if (relativeFile === undefined) return undefined;
    const filePath = resolveDeclaredArtifactPath(options.outDir, relativeFile);
    if (!existsSync(filePath)) return undefined;
    const parsed = parseServerStartJsonl(readFileSync(filePath, "utf8"));
    assertArtifactMatchesManifest(
      parsed.captureArtifact,
      { runId: provenance.runId, size: expectedArtifactSize },
      relativeFile,
    );
    return parsed;
  };

  const readDeclaredScale = (
    relativeFile: string | undefined,
    band: "small" | "large",
  ): ScaleBenchmarkData | undefined => {
    if (relativeFile === undefined) return undefined;
    const filePath = resolveDeclaredArtifactPath(options.outDir, relativeFile);
    const data = readJsonIfExists<ScaleBenchmarkData>(filePath);
    if (data === undefined) return undefined;
    const stamp =
      data.captureArtifact === undefined
        ? undefined
        : validateCaptureArtifactStamp(data.captureArtifact, relativeFile);
    assertArtifactMatchesManifest(stamp, { runId: provenance.runId, size: band }, relativeFile);
    validateScaleSizeBand(data, band, relativeFile);
    return data;
  };

  const readDeclaredRenderedSwitches = (
    relativeFile: string | undefined,
  ): RenderedSwitchCapture | undefined => {
    if (relativeFile === undefined) return undefined;
    const filePath = resolveDeclaredArtifactPath(options.outDir, relativeFile);
    const data = readJsonIfExists<RenderedSwitchCapture>(filePath);
    if (data === undefined) return undefined;
    const stamp =
      data.captureArtifact === undefined
        ? undefined
        : validateCaptureArtifactStamp(data.captureArtifact, relativeFile);
    assertArtifactMatchesManifest(
      stamp,
      { runId: provenance.runId, size: provenance.size },
      relativeFile,
    );
    return data;
  };

  const readDeclaredPairedTraffic = (
    relativeFile: string | undefined,
  ): ReadonlyArray<PairedClientTrafficSummary> | undefined => {
    if (relativeFile === undefined) return undefined;
    const filePath = resolveDeclaredArtifactPath(options.outDir, relativeFile);
    const raw = readJsonIfExists<unknown>(filePath);
    if (raw === undefined) return undefined;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error(
        `Artifact "${relativeFile}" must be an object containing captureArtifact metadata and profiles.`,
      );
    }
    const candidate = raw as PairedTrafficCapture;
    const stamp =
      candidate.captureArtifact === undefined
        ? undefined
        : validateCaptureArtifactStamp(candidate.captureArtifact, relativeFile);
    assertArtifactMatchesManifest(
      stamp,
      { runId: provenance.runId, size: provenance.size },
      relativeFile,
    );
    if (!Array.isArray(candidate.profiles)) {
      throw new Error(`Artifact "${relativeFile}" is missing a valid profiles array.`);
    }
    return candidate.profiles;
  };

  const emptyStart = readDeclaredStart(provenance.artifacts.emptyStart, "empty");
  const smallFirst = readDeclaredStart(provenance.artifacts.smallFirstStart, "small");
  const smallPrimed = readDeclaredStart(provenance.artifacts.smallPrimedStart, "small");
  const largeFirst = readDeclaredStart(provenance.artifacts.largeFirstStart, "large");
  const largePrimed = readDeclaredStart(provenance.artifacts.largePrimedStart, "large");
  const smallScale = readDeclaredScale(provenance.artifacts.smallScale, "small");
  const largeScale = readDeclaredScale(provenance.artifacts.largeScale, "large");
  const renderedSwitches = readDeclaredRenderedSwitches(provenance.artifacts.renderedSwitches);
  const pairedTraffic = readDeclaredPairedTraffic(provenance.artifacts.pairedTraffic);

  const emptyCold = withWarmup(emptyStart?.summary?.cold, 0);
  const emptyCached = withWarmup(emptyStart?.summary?.cached, 2);
  const smallFirstSample = withWarmup(smallFirst?.summary?.seededFirstStart, 0);
  const smallPrimedSample = withWarmup(smallPrimed?.summary?.seededLaterStart, 2);
  const largeFirstSample = withWarmup(largeFirst?.summary?.seededFirstStart, 0);
  const largePrimedSample = withWarmup(largePrimed?.summary?.seededLaterStart, 2);

  return buildWorkspaceEvidenceReport({
    revision: provenance.gitCommit,
    runtime: provenance.runtime,
    host: provenance.host,
    machine: provenance.machine,
    capturedAt: provenance.capturedAt,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    requestedSize: provenance.size,
    startup: {
      ...(emptyCold === undefined ? {} : { emptyCold }),
      ...(emptyCached === undefined ? {} : { emptyCached }),
      ...(smallFirstSample === undefined ? {} : { smallFirst: smallFirstSample }),
      ...(smallPrimedSample === undefined ? {} : { smallPrimed: smallPrimedSample }),
      ...(largeFirstSample === undefined ? {} : { largeFirst: largeFirstSample }),
      ...(largePrimedSample === undefined ? {} : { largePrimed: largePrimedSample }),
    },
    hostIdle: {
      ...(emptyStart?.idleHost === undefined ? {} : { emptyEarly: emptyStart.idleHost }),
      ...(smallFirst?.idleHost === undefined ? {} : { smallEarly: smallFirst.idleHost }),
      ...(smallPrimed?.sustainedIdleHost === undefined
        ? {}
        : { smallSustained: smallPrimed.sustainedIdleHost }),
      ...(largeFirst?.idleHost === undefined ? {} : { largeEarly: largeFirst.idleHost }),
      ...(largePrimed?.sustainedIdleHost === undefined
        ? {}
        : { largeSustained: largePrimed.sustainedIdleHost }),
    },
    hostSwitches: {
      ...(smallScale === undefined ? {} : { small: smallScale }),
      ...(largeScale === undefined ? {} : { large: largeScale }),
    },
    ...(renderedSwitches === undefined ? {} : { renderedSwitches }),
    ...(pairedTraffic === undefined ? {} : { pairedTraffic }),
    ...(options.limitations === undefined ? {} : { limitations: options.limitations }),
  });
}

/**
 * Prepare a clean target directory for a fresh capture without ever deleting
 * existing files, unrelated sibling directories, or unrequested size folders.
 * When `--out` is already populated, isolates the new capture inside a fresh
 * `run-<runId>` subdirectory.
 */
export function prepareCaptureOutputDirectory(options: {
  readonly outDir: string;
  readonly runId: string;
}): { readonly captureDir: string; readonly isolatedRunSubdir: boolean } {
  mkdirSync(options.outDir, { recursive: true });
  const existing = readdirSync(options.outDir);
  if (existing.length === 0) {
    return { captureDir: options.outDir, isolatedRunSubdir: false };
  }
  const captureDir = join(options.outDir, `run-${options.runId}`);
  if (existsSync(captureDir)) {
    throw new Error(
      `Run output directory already exists (${captureDir}); refusing to overwrite existing run.`,
    );
  }
  mkdirSync(captureDir, { recursive: true });
  return { captureDir, isolatedRunSubdir: true };
}

function bundleProductionInteractionTrace(repoRoot: string): string {
  const sourcePath = join(repoRoot, "apps/web/src/polling/interactionTrace.ts");
  return execFileSync("bun", ["build", "--target=browser", "--format=esm", sourcePath], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
}

export async function captureRenderedSwitchesWithChromium(options?: {
  readonly rounds?: number;
}): Promise<RenderedSwitchCapture> {
  const rounds = options?.rounds ?? 4;
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const interactionTraceBundle = bundleProductionInteractionTrace(repoRoot);
  const { chromium } = await import("playwright-core");
  const executablePath = process.env.OCTANT_BROWSER_EXECUTABLE;
  const scratch = mkdtempSync(join(tmpdir(), "octant-rendered-switch-bench-"));
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(executablePath === undefined ? {} : { executablePath }),
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const origin = "https://workspace-bench.example.test";
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin && url.pathname === "/interactionTrace.js") {
        return route.fulfill({
          contentType: "application/javascript; charset=utf-8",
          body: interactionTraceBundle,
        });
      }
      if (url.origin === origin && url.pathname === "/") {
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html>
<html>
<head>
<style>
  body { margin: 0; font-family: sans-serif; }
  .workspace-pane { position: relative; width: 900px; height: 600px; padding: 16px; }
  .composer-input { width: 600px; height: 48px; display: block; }
  .cover-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); display: none; }
  .cover-overlay[data-open="true"] { display: block; }
</style>
</head>
<body>
  <section class="workspace-pane" data-active="true" data-pane-thread-id="thread-a">
    <div data-transcript-window=""><div data-transcript-row="">Initial A</div></div>
    <textarea class="composer-input" aria-label="Message"></textarea>
  </section>
  <div class="cover-overlay" id="cover" data-open="false"></div>
  <script type="module">
    import {
      clearInteractionMarks,
      markInteraction,
      readInteractionMarks,
      traceThreadSwitchReady,
    } from "/interactionTrace.js";

    window.__OCTANT_PERF_TRACE = true;

    window.__switchTo = async function(threadId, delayMs, coverDuringRender) {
      clearInteractionMarks();
      const requestedAtMs = performance.now();
      markInteraction("renderer", "thread-switch-requested", threadId);
      const stopTrace = traceThreadSwitchReady(threadId, { timeoutMs: 10_000 });

      const pane = document.querySelector(".workspace-pane");
      const win = pane.querySelector("[data-transcript-window]");
      const composer = pane.querySelector(".composer-input");
      const cover = document.getElementById("cover");
      pane.setAttribute("data-pane-thread-id", threadId);
      const selectedAtMs = performance.now();
      win.setAttribute("aria-busy", "true");
      win.innerHTML = "";
      composer.disabled = true;
      if (coverDuringRender) cover.setAttribute("data-open", "true");

      const hostReadStart = performance.now();
      const res = await fetch("/api/threads/" + threadId + "?delay=" + delayMs);
      const payload = await res.json();
      const hostReadMs = performance.now() - hostReadStart;

      win.removeAttribute("aria-busy");
      const row = document.createElement("div");
      row.setAttribute("data-transcript-row", "");
      row.textContent = payload.body;
      win.appendChild(row);
      const transcriptReadyAtMs = performance.now();
      composer.disabled = false;
      if (coverDuringRender) {
        await new Promise((r) => requestAnimationFrame(() => r()));
        cover.setAttribute("data-open", "false");
      }

      const readyMark = await new Promise((resolveReady, rejectReady) => {
        const deadline = performance.now() + 10_000;
        function waitForMark() {
          const mark = readInteractionMarks().find(
            (entry) =>
              entry.layer === "renderer" &&
              entry.name === "thread-switch-ready" &&
              entry.threadId === threadId,
          );
          if (mark !== undefined) {
            resolveReady(mark);
            return;
          }
          if (performance.now() >= deadline) {
            rejectReady(new Error("Timed out waiting for production thread-switch-ready mark."));
            return;
          }
          requestAnimationFrame(waitForMark);
        }
        requestAnimationFrame(waitForMark);
      });
      stopTrace();

      return {
        requestedThreadId: threadId,
        requestedAtMs,
        selectedAtMs,
        responseThreadId: payload.threadId,
        renderedThreadId: pane.getAttribute("data-pane-thread-id"),
        transcriptReadyAtMs,
        composerUsableAtMs: readyMark.at,
        hostReadMs,
      };
    };
  </script>
</body>
</html>`,
        });
      }
      if (url.origin === origin && url.pathname.startsWith("/api/threads/")) {
        const threadId = url.pathname.split("/").at(-1) ?? "thread-a";
        const delayMs = Number(url.searchParams.get("delay") ?? "4");
        if (delayMs > 0) {
          await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
        }
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            threadId,
            body: `Rendered transcript reply for ${threadId}`,
          }),
        });
      }
      return route.abort();
    });

    await page.goto(`${origin}/`);
    await page.waitForFunction(
      () => typeof (window as unknown as { __switchTo?: unknown }).__switchTo === "function",
    );
    const attempts: VisibleThreadSwitchAttempt[] = [];
    // Include one superseded attempt so rejection accounting is verified alongside completed switches.
    attempts.push({
      requestedThreadId: "thread-superseded",
      requestedAtMs: 0,
      superseded: true,
    });
    const targets = ["thread-b", "thread-a"] as const;
    for (let round = 0; round < rounds; round += 1) {
      for (const target of targets) {
        const attempt = (await page.evaluate(
          ({ id, cover }) =>
            (
              window as unknown as {
                __switchTo: (
                  threadId: string,
                  delayMs: number,
                  coverDuringRender: boolean,
                ) => Promise<VisibleThreadSwitchAttempt>;
              }
            ).__switchTo(id, 4, cover),
          { id: target, cover: round === 0 && target === "thread-b" },
        )) as VisibleThreadSwitchAttempt;
        attempts.push(attempt);
      }
    }
    return {
      transport: "chromium-harness-with-production-interaction-trace",
      attempts,
    };
  } finally {
    try {
      if (browser !== undefined) await browser.close();
    } catch {
      // Preserve cleanup of scratch directory even if browser close fails.
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
}

class HarnessVisibilityDocument {
  #visibilityState: "visible" | "hidden" = "visible";
  #focused = true;
  readonly #listeners = new Map<string, Set<() => void>>();

  get visibilityState(): "visible" | "hidden" {
    return this.#visibilityState;
  }

  hasFocus(): boolean {
    return this.#visibilityState === "visible" && this.#focused;
  }

  addEventListener(type: string, listener: () => void): void {
    const bucket = this.#listeners.get(type) ?? new Set<() => void>();
    bucket.add(listener);
    this.#listeners.set(type, bucket);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.#listeners.get(type)?.delete(listener);
  }

  setState(state: "visible" | "hidden", focused: boolean): void {
    const visibilityChanged = this.#visibilityState !== state;
    const focusChanged = this.#focused !== focused;
    this.#visibilityState = state;
    this.#focused = focused;
    if (visibilityChanged) {
      const listeners = this.#listeners.get("visibilitychange");
      if (listeners !== undefined) {
        for (const listener of Array.from(listeners)) {
          listener();
        }
      }
    }
    if (focusChanged) {
      const eventType = focused ? "focus" : "blur";
      const listeners = this.#listeners.get(eventType);
      if (listeners !== undefined) {
        for (const listener of Array.from(listeners)) {
          listener();
        }
      }
    }
  }
}

function waitMs(durationMs: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, durationMs));
}

export async function capturePairedClientTraffic(options?: {
  readonly windowDurationMs?: number;
  readonly pollIntervalMs?: number;
}): Promise<ReadonlyArray<PairedClientTrafficSummary>> {
  const windowDurationMs = options?.windowDurationMs ?? 400;
  const pollIntervalMs = options?.pollIntervalMs ?? 100;

  async function measureFleet(computerCount: 1 | 3): Promise<PairedClientTrafficSummary> {
    interface TrafficWindowCounter {
      requests: number;
      bytes: number;
      optionalReads: number;
    }
    let activeCounter: TrafficWindowCounter = { requests: 0, bytes: 0, optionalReads: 0 };
    const snapCounter = (): TrafficWindowCounter => {
      const snapshot = { ...activeCounter };
      activeCounter = { requests: 0, bytes: 0, optionalReads: 0 };
      return snapshot;
    };

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/api/code/navigation") {
        const isDelta = url.searchParams.has("changes");
        const body = isDelta
          ? JSON.stringify({
              kind: "delta",
              base: "cursor-1",
              cursor: "cursor-1",
              value: { threads: [], runtime: [] },
              order: {},
              removed: {},
            })
          : JSON.stringify({
              threads: Array.from({ length: 4 }, (_, index) => ({
                id: `thread-${index + 1}`,
                title: `Paired thread ${index + 1}`,
              })),
              runtime: [],
            });
        activeCounter.requests += 1;
        activeCounter.bytes += Buffer.byteLength(body, "utf8");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(body);
        return;
      }
      if (url.pathname === "/api/pending-requests") {
        const body = JSON.stringify({ requests: [], truncated: false });
        activeCounter.requests += 1;
        activeCounter.bytes += Buffer.byteLength(body, "utf8");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(body);
        return;
      }
      const body = JSON.stringify({});
      activeCounter.requests += 1;
      activeCounter.bytes += Buffer.byteLength(body, "utf8");
      activeCounter.optionalReads += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(body);
    });

    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));

    const globalScope = globalThis as Record<string, unknown>;
    const hadDocument = Object.prototype.hasOwnProperty.call(globalScope, "document");
    const previousDocument = globalScope.document;
    const visibilityDoc = new HarnessVisibilityDocument();
    globalScope.document = visibilityDoc;

    let stopScheduler: (() => void) | undefined;
    try {
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("Paired visibility harness server did not bind a loopback port.");
      }
      const baseUrl = `http://127.0.0.1:${String(address.port)}`;

      const cursors: Array<string | undefined> = Array.from(
        { length: computerCount },
        () => undefined,
      );
      const inFlight = new Set<Promise<void>>();
      let polling = false;

      const drainInFlight = async (): Promise<void> => {
        while (inFlight.size > 0) {
          await Promise.all(inFlight);
        }
      };

      const pollFleet = async (): Promise<void> => {
        if (!documentIsVisible() || polling) return;
        polling = true;
        const job = (async () => {
          try {
            await Promise.all(
              cursors.map(async (cursor, index) => {
                const navPath =
                  cursor === undefined
                    ? "/api/code/navigation"
                    : `/api/code/navigation?changes=${encodeURIComponent(cursor)}`;
                const [navRes, pendingRes] = await Promise.all([
                  fetch(`${baseUrl}${navPath}`),
                  fetch(`${baseUrl}/api/pending-requests`),
                ]);
                await navRes.arrayBuffer();
                await pendingRes.arrayBuffer();
                cursors[index] = "cursor-1";
              }),
            );
          } finally {
            polling = false;
          }
        })();
        inFlight.add(job);
        try {
          await job;
        } finally {
          inFlight.delete(job);
        }
      };

      // Drive the production visibility-aware interval scheduler directly.
      stopScheduler = scheduleVisibleInterval(
        () => {
          void pollFleet();
        },
        pollIntervalMs,
        { runImmediately: true },
      );

      // Wait for the immediate initial mount sync, then clear mount counters.
      await drainInFlight();
      snapCounter();

      // 1. Visible & focused idle window: production scheduleVisibleInterval ticks normally.
      await waitMs(windowDurationMs);
      visibilityDoc.setState("visible", false);
      await drainInFlight();
      const visible = snapCounter();

      // 2. Covered (unfocused-visible) idle window: document remains visible while unfocused.
      if (visibilityDoc.hasFocus()) {
        throw new Error("Covered window must be unfocused while remaining visible.");
      }
      await waitMs(windowDurationMs);
      // Transition to hidden first so production scheduleVisibleInterval synchronously cancels
      // its interval before draining any in-flight covered request.
      visibilityDoc.setState("hidden", false);
      await drainInFlight();
      const covered = snapCounter();

      // 3. Hidden idle window: production scheduleVisibleInterval cleared the interval on
      // visibilitychange; server counter verifies zero requests without hardcoding.
      await waitMs(windowDurationMs);
      await drainInFlight();
      const hidden = snapCounter();

      // 4. Restored & reconnect: restoring visibility triggers scheduleVisibleInterval's
      // immediate catch-up tick, followed by cursor invalidation + full reconnect sync.
      visibilityDoc.setState("visible", true);
      await Promise.resolve();
      await drainInFlight();
      stopScheduler();
      stopScheduler = undefined;
      cursors.fill(undefined);
      await pollFleet();
      await drainInFlight();
      const restoredAndReconnect = snapCounter();

      return {
        transport: "loopback-paired-visibility-harness",
        computerCount,
        windowDurationMs,
        visibleIdleRequests: visible.requests,
        visibleIdleBytes: visible.bytes,
        optionalReadsDuringIdle: visible.optionalReads,
        coveredIdleRequests: covered.requests,
        coveredIdleBytes: covered.bytes,
        coveredOptionalReadsDuringIdle: covered.optionalReads,
        coveredFocusState: "unfocused-visible",
        hiddenIdleRequests: hidden.requests,
        hiddenIdleBytes: hidden.bytes,
        restoredAndReconnectRequests: restoredAndReconnect.requests,
        restoredAndReconnectBytes: restoredAndReconnect.bytes,
      };
    } finally {
      stopScheduler?.();
      if (hadDocument) {
        globalScope.document = previousDocument;
      } else {
        delete globalScope.document;
      }
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  }

  const single = await measureFleet(1);
  const triple = await measureFleet(3);
  return [single, triple];
}

function runCommand(command: string, args: ReadonlyArray<string>, env: NodeJS.ProcessEnv): string {
  const result = spawnSync(command, [...args], {
    env,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed (${String(result.status)}):\n${result.stderr || result.stdout}`,
    );
  }
  return result.stdout;
}

function parseCliArgs(argv: ReadonlyArray<string>) {
  let outDir: string | undefined;
  let size: CaptureSize = "small";
  let sizeExplicit = false;
  let runs = 3;
  let includePrimed = false;
  let reportOnly = false;
  let skipBrowser = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out" || arg === "--output-dir") {
      outDir = argv[++index];
    } else if (arg === "--size") {
      const value = argv[++index];
      if (value !== "small" && value !== "large" && value !== "both") {
        throw new Error("--size must be small, large, or both");
      }
      size = value;
      sizeExplicit = true;
    } else if (arg === "--runs") {
      runs = Number(argv[++index]);
    } else if (arg === "--primed") {
      includePrimed = true;
    } else if (arg === "--report-only") {
      reportOnly = true;
    } else if (arg === "--skip-browser") {
      skipBrowser = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!outDir || !isAbsolute(outDir)) {
    throw new Error(
      "Usage: bun scripts/benchmark-workspace-evidence.ts --out /absolute/disposable/dir [--size small|large|both] [--runs 1-30] [--primed] [--report-only] [--skip-browser]",
    );
  }
  if (!Number.isInteger(runs) || runs < 1 || runs > 30) {
    throw new Error("--runs must be an integer between 1 and 30");
  }
  return { outDir, size, sizeExplicit, runs, includePrimed, reportOnly, skipBrowser };
}

async function main(): Promise<void> {
  const { outDir, size, sizeExplicit, runs, includePrimed, reportOnly, skipBrowser } = parseCliArgs(
    process.argv.slice(2),
  );
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  if (resolve(outDir).startsWith(repoRoot)) {
    throw new Error("--out must point to a disposable directory outside the repository.");
  }

  let targetDir = outDir;

  if (!reportOnly) {
    const runId = randomUUID();
    const prepared = prepareCaptureOutputDirectory({ outDir, runId });
    targetDir = prepared.captureDir;
    if (prepared.isolatedRunSubdir) {
      process.stderr.write(
        `Output directory already contains files; isolating fresh capture in ${targetDir}\n`,
      );
    }

    const smallDir = join(targetDir, "small");
    const largeDir = join(targetDir, "large");
    const artifacts: {
      emptyStart?: string;
      smallFirstStart?: string;
      smallPrimedStart?: string;
      largeFirstStart?: string;
      largePrimedStart?: string;
      smallScale?: string;
      largeScale?: string;
      renderedSwitches?: string;
      pairedTraffic?: string;
    } = {};

    const env = { ...process.env, OCTANT_SCALE_BENCHMARK: "1" };
    if (size === "small" || size === "both") {
      mkdirSync(smallDir, { recursive: true });
      runCommand(
        "bun",
        ["run", "--cwd", "apps/server", "test:evidence", "src/scale/threadLists.benchmark.test.ts"],
        { ...env, OCTANT_SCALE_SMALL: "1", OCTANT_SCALE_BENCHMARK_OUT: smallDir },
      );
      const scaleFile = join(smallDir, "scale-benchmark.json");
      const rawScale = JSON.parse(readFileSync(scaleFile, "utf8")) as ScaleBenchmarkData;
      writeFileSync(
        scaleFile,
        `${JSON.stringify(stampJsonArtifact(rawScale, { runId, size: "small" }), null, 2)}\n`,
      );
      artifacts.smallScale = join("small", "scale-benchmark.json");
    }
    if (size === "large" || size === "both") {
      mkdirSync(largeDir, { recursive: true });
      runCommand(
        "bun",
        ["run", "--cwd", "apps/server", "test:evidence", "src/scale/threadLists.benchmark.test.ts"],
        { ...env, OCTANT_SCALE_SMALL: "0", OCTANT_SCALE_BENCHMARK_OUT: largeDir },
      );
      const scaleFile = join(largeDir, "scale-benchmark.json");
      const rawScale = JSON.parse(readFileSync(scaleFile, "utf8")) as ScaleBenchmarkData;
      writeFileSync(
        scaleFile,
        `${JSON.stringify(stampJsonArtifact(rawScale, { runId, size: "large" }), null, 2)}\n`,
      );
      artifacts.largeScale = join("large", "scale-benchmark.json");
    }
    runCommand("bun", ["run", "--cwd", "apps/server", "build"], process.env);
    const emptyOut = runCommand(
      "bun",
      ["scripts/benchmark-server-start.ts", String(runs), "--idle"],
      process.env,
    );
    writeFileSync(
      join(targetDir, "empty-start.jsonl"),
      stampServerStartJsonl(emptyOut, { runId, size: "empty" }),
    );
    artifacts.emptyStart = "empty-start.jsonl";

    const selectedTargets: ReadonlyArray<readonly ["small" | "large", string]> = [
      ...(size === "small" || size === "both" ? ([["small", smallDir]] as const) : []),
      ...(size === "large" || size === "both" ? ([["large", largeDir]] as const) : []),
    ];
    for (const [label, dir] of selectedTargets) {
      const dataDir = join(dir, "data");
      if (!existsSync(join(dataDir, "octant.sqlite3")) || !statSync(dataDir).isDirectory()) {
        continue;
      }
      const firstOut = runCommand(
        "bun",
        ["scripts/benchmark-server-start.ts", String(runs), "--idle", "--data-folder", dataDir],
        process.env,
      );
      const firstFile = `${label}-first-start.jsonl`;
      writeFileSync(
        join(targetDir, firstFile),
        stampServerStartJsonl(firstOut, { runId, size: label }),
      );
      if (label === "small") artifacts.smallFirstStart = firstFile;
      else artifacts.largeFirstStart = firstFile;
      if (includePrimed) {
        const primedOut = runCommand(
          "bun",
          [
            "scripts/benchmark-server-start.ts",
            String(runs),
            "--primed",
            "--idle",
            "--data-folder",
            dataDir,
          ],
          process.env,
        );
        const primedFile = `${label}-primed-start.jsonl`;
        writeFileSync(
          join(targetDir, primedFile),
          stampServerStartJsonl(primedOut, { runId, size: label }),
        );
        if (label === "small") artifacts.smallPrimedStart = primedFile;
        else artifacts.largePrimedStart = primedFile;
      }
    }

    if (!skipBrowser) {
      const rendered = await captureRenderedSwitchesWithChromium();
      writeFileSync(
        join(targetDir, "rendered-switches.json"),
        `${JSON.stringify(stampJsonArtifact(rendered, { runId, size }), null, 2)}\n`,
      );
      artifacts.renderedSwitches = "rendered-switches.json";
    }

    const pairedTraffic = await capturePairedClientTraffic();
    const pairedCapture: PairedTrafficCapture = {
      captureArtifact: { runId, size },
      profiles: pairedTraffic,
    };
    writeFileSync(
      join(targetDir, "paired-traffic.json"),
      `${JSON.stringify(pairedCapture, null, 2)}\n`,
    );
    artifacts.pairedTraffic = "paired-traffic.json";

    const gitCommit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
    const provenance: CaptureProvenance = {
      runId,
      capturedAt: new Date().toISOString(),
      gitCommit,
      runtime: `bun ${process.versions.bun ?? "unknown"} / node ${process.version}`,
      host: hostname(),
      machine: {
        arch: arch(),
        logicalCpus: cpus().length,
        memoryMiB: totalmem() / 1024 ** 2,
        osRelease: release(),
      },
      size,
      runs,
      includePrimed,
      artifacts,
    };
    writeFileSync(
      join(targetDir, "capture-metadata.json"),
      `${JSON.stringify(provenance, null, 2)}\n`,
    );
  }

  const report = assembleReportFromDirectory({
    outDir: targetDir,
    ...(reportOnly && sizeExplicit ? { expectedSize: size } : {}),
  });

  writeFileSync(
    join(targetDir, "workspace-evidence-report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  const markdown = renderWorkspaceEvidenceMarkdown(report);
  writeFileSync(join(targetDir, "workspace-evidence-report.md"), markdown);
  process.stdout.write(markdown);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  await main();
}
