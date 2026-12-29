import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { arch, cpus, release, totalmem } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

export type SampleMetric = DurationSummary | MissingSample;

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
  readonly transport: "simulated-paired-transport";
  readonly computerCount: number;
  readonly visibleIdleRequests: number;
  readonly visibleIdleBytes: number;
  readonly optionalReadsDuringIdle: number;
  readonly hiddenIdleRequests: number;
  readonly restoreAndReconnectRequests: number;
}

export interface WorkspaceEvidenceInput {
  readonly revision: string;
  readonly runtime: string;
  readonly machine: {
    readonly arch: string;
    readonly logicalCpus: number;
    readonly memoryMiB: number;
    readonly osRelease: string;
  };
  readonly generatedAt: string;
  readonly startup?: {
    readonly emptyCold?: StartupPhaseSample;
    readonly emptyCached?: StartupPhaseSample;
    readonly smallFirst?: StartupPhaseSample;
    readonly smallPrimed?: StartupPhaseSample;
    readonly largeFirst?: StartupPhaseSample;
    readonly largePrimed?: StartupPhaseSample;
  };
  readonly hostIdle?: {
    readonly emptyEarly?: ProcessIdleSample;
    readonly smallEarly?: ProcessIdleSample;
    readonly smallSustained?: ProcessIdleSample;
    readonly largeEarly?: ProcessIdleSample;
    readonly largeSustained?: ProcessIdleSample;
  };
  readonly hostSwitches?: {
    readonly small?: ScaleBenchmarkData;
    readonly large?: ScaleBenchmarkData;
  };
  readonly renderedSwitches?: {
    readonly transport: string;
    readonly attempts: ReadonlyArray<VisibleThreadSwitchAttempt>;
  };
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

export interface WorkspaceEvidenceReport {
  readonly metadata: {
    readonly revision: string;
    readonly runtime: string;
    readonly machine: WorkspaceEvidenceInput["machine"];
    readonly generatedAt: string;
    readonly limitations: ReadonlyArray<string>;
  };
  readonly complete: boolean;
  readonly missingEvidence: ReadonlyArray<string>;
  readonly startup: {
    readonly emptyCold: StartupPhaseSample | MissingSample;
    readonly emptyCached: StartupPhaseSample | MissingSample;
    readonly smallFirst: StartupPhaseSample | MissingSample;
    readonly smallPrimed: StartupPhaseSample | MissingSample;
    readonly largeFirst: StartupPhaseSample | MissingSample;
    readonly largePrimed: StartupPhaseSample | MissingSample;
  };
  readonly hostThreadSwitches: {
    readonly small:
      | {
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
      | MissingSample;
    readonly large:
      | {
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
      | MissingSample;
  };
  readonly renderedThreadSwitches: RenderedSwitchAggregation;
  readonly idleAndBackground: {
    readonly noClientHostIdle: {
      readonly emptyEarly: ProcessIdleSample | MissingSample;
      readonly smallEarly: ProcessIdleSample | MissingSample;
      readonly smallSustained: ProcessIdleSample | MissingSample;
      readonly largeEarly: ProcessIdleSample | MissingSample;
      readonly largeSustained: ProcessIdleSample | MissingSample;
    };
    readonly pairedClientTraffic:
      | {
          readonly status: "measured";
          readonly profiles: ReadonlyArray<PairedClientTrafficSummary>;
        }
      | MissingSample;
  };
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

function summarizeHostScale(
  data: ScaleBenchmarkData | undefined,
  label: string,
  missing: string[],
) {
  if (data === undefined) {
    missing.push(label);
    return { status: "missing" as const, reason: `Missing ${label} capture.` };
  }
  const totalThreads = Object.values(data.threads).reduce((sum, count) => sum + count, 0);
  return {
    status: "measured" as const,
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

function takeOrMissing<T>(
  value: T | undefined,
  name: string,
  missing: string[],
): T | MissingSample {
  if (value !== undefined) return value;
  missing.push(name);
  return { status: "missing", reason: `Missing ${name} evidence.` };
}

export function buildWorkspaceEvidenceReport(
  input: WorkspaceEvidenceInput,
): WorkspaceEvidenceReport {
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
      "hostThreadSwitches.small",
      missingEvidence,
    ),
    large: summarizeHostScale(
      input.hostSwitches?.large,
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
          reason: "Missing simulated paired client traffic comparison.",
        });

  return {
    metadata: {
      revision: input.revision,
      runtime: input.runtime,
      machine: input.machine,
      generatedAt: input.generatedAt,
      limitations: input.limitations ?? [
        "Uses disposable local fixtures and simulated paired transports; excludes real network latency, packaged desktop shell startup, and live provider turns.",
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

export function parseServerStartJsonl(jsonl: string): {
  readonly summary?: Record<
    string,
    {
      readonly samples: number;
      readonly readyMs: { readonly p50: number; readonly p95: number };
      readonly rssMiB: { readonly p50: number; readonly p95: number };
    }
  >;
  readonly idleHost?: ProcessIdleSample;
  readonly sustainedIdleHost?: ProcessIdleSample;
} {
  let summary:
    | Record<
        string,
        {
          readonly samples: number;
          readonly readyMs: { readonly p50: number; readonly p95: number };
          readonly rssMiB: { readonly p50: number; readonly p95: number };
        }
      >
    | undefined;
  let idleHost: ProcessIdleSample | undefined;
  let sustainedIdleHost: ProcessIdleSample | undefined;
  for (const raw of jsonl.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("{")) continue;
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== "object" || parsed === null) continue;
    if ("summary" in parsed && typeof parsed.summary === "object" && parsed.summary !== null) {
      summary = parsed.summary as typeof summary;
    }
    if ("idleHost" in parsed && typeof parsed.idleHost === "object" && parsed.idleHost !== null) {
      const candidate = parsed.idleHost as Partial<ProcessIdleSample>;
      if (typeof candidate.elapsedMs === "number" && typeof candidate.startMiB === "number") {
        idleHost = {
          ...(candidate.pid === undefined ? {} : { pid: candidate.pid }),
          processRole: candidate.processRole ?? "octant-host",
          elapsedMs: candidate.elapsedMs,
          cpuMs: candidate.cpuMs ?? 0,
          percentOfCore: candidate.percentOfCore ?? 0,
          startMiB: candidate.startMiB,
          peakMiB:
            candidate.peakMiB ??
            Math.max(candidate.startMiB, candidate.endMiB ?? candidate.startMiB),
          endMiB: candidate.endMiB ?? candidate.startMiB,
          ...(candidate.rssSamples === undefined ? {} : { rssSamples: candidate.rssSamples }),
        };
      }
    }
    if (
      "sustainedIdleHost" in parsed &&
      typeof parsed.sustainedIdleHost === "object" &&
      parsed.sustainedIdleHost !== null
    ) {
      const candidate = parsed.sustainedIdleHost as Partial<ProcessIdleSample>;
      if (typeof candidate.elapsedMs === "number" && typeof candidate.startMiB === "number") {
        sustainedIdleHost = {
          ...(candidate.pid === undefined ? {} : { pid: candidate.pid }),
          processRole: candidate.processRole ?? "octant-host",
          elapsedMs: candidate.elapsedMs,
          cpuMs: candidate.cpuMs ?? 0,
          percentOfCore: candidate.percentOfCore ?? 0,
          startMiB: candidate.startMiB,
          peakMiB:
            candidate.peakMiB ??
            Math.max(candidate.startMiB, candidate.endMiB ?? candidate.startMiB),
          endMiB: candidate.endMiB ?? candidate.startMiB,
          ...(candidate.rssSamples === undefined ? {} : { rssSamples: candidate.rssSamples }),
        };
      }
    }
  }
  return {
    ...(summary === undefined ? {} : { summary }),
    ...(idleHost === undefined ? {} : { idleHost }),
    ...(sustainedIdleHost === undefined ? {} : { sustainedIdleHost }),
  };
}

export function renderWorkspaceEvidenceMarkdown(report: WorkspaceEvidenceReport): string {
  const lines: string[] = [
    "# Local Workspace Performance Evidence",
    "",
    `- Revision: \`${report.metadata.revision}\``,
    `- Runtime: \`${report.metadata.runtime}\``,
    `- Machine: \`${report.metadata.machine.arch}\`, ${report.metadata.machine.logicalCpus} logical CPUs, ${Math.round(report.metadata.machine.memoryMiB)} MiB RAM`,
    `- Complete run: ${report.complete ? "yes" : `partial (missing: ${report.missingEvidence.join(", ")})`}`,
    "",
    "## Startup Readiness",
  ];
  const formatStart = (label: string, sample: StartupPhaseSample | MissingSample) =>
    sample.status === "missing"
      ? `- ${label}: missing (${sample.reason})`
      : `- ${label}: p50 ${sample.readyMs.p50.toFixed(1)} ms, p95 ${sample.readyMs.p95.toFixed(1)} ms, RSS p50 ${sample.rssMiB.p50.toFixed(1)} MiB (${sample.samples} samples, ${sample.warmupRuns} warmup)`;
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
        `- ${label} (${bucket.totalThreads} threads, ${bucket.warmupRuns} warmup, ${bucket.measuredRuns} measured):`,
        `  - Local (${bucket.localTransport}): p50 ${bucket.local.medianMs.toFixed(2)} ms, p90 ${bucket.local.p90Ms.toFixed(2)} ms`,
        `  - Paired (${bucket.pairedTransport}): p50 ${bucket.paired.medianMs.toFixed(2)} ms, p90 ${bucket.paired.p90Ms.toFixed(2)} ms`,
        ...(bucket.localDuringStreaming === undefined
          ? []
          : [
              `  - Local during streaming: p50 ${bucket.localDuringStreaming.medianMs.toFixed(2)} ms, p90 ${bucket.localDuringStreaming.p90Ms.toFixed(2)} ms`,
            ]),
        ...(bucket.pairedDuringStreaming === undefined
          ? []
          : [
              `  - Paired during streaming: p50 ${bucket.pairedDuringStreaming.medianMs.toFixed(2)} ms, p90 ${bucket.pairedDuringStreaming.p90Ms.toFixed(2)} ms`,
            ]),
        `  - Longest event-loop stall: ${bucket.longestEventLoopStallMs.toFixed(2)} ms`,
      );
    }
  }
  lines.push("", "## Host Idle CPU & Memory (No-Client Baseline)");
  const formatIdle = (label: string, sample: ProcessIdleSample | MissingSample) =>
    "status" in sample
      ? `- ${label}: missing (${sample.reason})`
      : `- ${label} (${sample.processRole}): ${sample.percentOfCore.toFixed(2)}% of 1 core over ${(sample.elapsedMs / 1000).toFixed(1)} s, RSS start ${sample.startMiB.toFixed(1)} MiB / peak ${sample.peakMiB.toFixed(1)} MiB / end ${sample.endMiB.toFixed(1)} MiB`;
  lines.push(
    formatIdle("Empty early", report.idleAndBackground.noClientHostIdle.emptyEarly),
    formatIdle("120-thread early", report.idleAndBackground.noClientHostIdle.smallEarly),
    formatIdle("120-thread sustained", report.idleAndBackground.noClientHostIdle.smallSustained),
    formatIdle("6,000-thread early", report.idleAndBackground.noClientHostIdle.largeEarly),
    formatIdle("6,000-thread sustained", report.idleAndBackground.noClientHostIdle.largeSustained),
    "",
    "## Limitations",
    ...report.metadata.limitations.map((item) => `- ${item}`),
  );
  return `${lines.join("\n")}\n`;
}

function readJsonIfExists<T>(path: string): T | undefined {
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, "utf8")) as T;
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
  let size: "small" | "large" | "both" = "small";
  let runs = 3;
  let includePrimed = false;
  let reportOnly = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") {
      outDir = argv[++index];
    } else if (arg === "--size") {
      const value = argv[++index];
      if (value !== "small" && value !== "large" && value !== "both") {
        throw new Error("--size must be small, large, or both");
      }
      size = value;
    } else if (arg === "--runs") {
      runs = Number(argv[++index]);
    } else if (arg === "--primed") {
      includePrimed = true;
    } else if (arg === "--report-only") {
      reportOnly = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!outDir || !isAbsolute(outDir)) {
    throw new Error(
      "Usage: bun scripts/benchmark-workspace-evidence.ts --out /absolute/disposable/dir [--size small|large|both] [--runs 1-30] [--primed] [--report-only]",
    );
  }
  if (!Number.isInteger(runs) || runs < 1 || runs > 30) {
    throw new Error("--runs must be an integer between 1 and 30");
  }
  return { outDir, size, runs, includePrimed, reportOnly };
}

function main(): void {
  const { outDir, size, runs, includePrimed, reportOnly } = parseCliArgs(process.argv.slice(2));
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  if (resolve(outDir).startsWith(repoRoot)) {
    throw new Error("--out must point to a disposable directory outside the repository.");
  }
  mkdirSync(outDir, { recursive: true });
  const smallDir = join(outDir, "small");
  const largeDir = join(outDir, "large");

  if (!reportOnly) {
    const env = { ...process.env, OCTANT_SCALE_BENCHMARK: "1" };
    if (size === "small" || size === "both") {
      mkdirSync(smallDir, { recursive: true });
      runCommand(
        "bun",
        ["run", "--cwd", "apps/server", "test:evidence", "src/scale/threadLists.benchmark.test.ts"],
        { ...env, OCTANT_SCALE_SMALL: "1", OCTANT_SCALE_BENCHMARK_OUT: smallDir },
      );
    }
    if (size === "large" || size === "both") {
      mkdirSync(largeDir, { recursive: true });
      runCommand(
        "bun",
        ["run", "--cwd", "apps/server", "test:evidence", "src/scale/threadLists.benchmark.test.ts"],
        { ...env, OCTANT_SCALE_SMALL: "0", OCTANT_SCALE_BENCHMARK_OUT: largeDir },
      );
    }
    runCommand("bun", ["run", "--cwd", "apps/server", "build"], process.env);
    const emptyOut = runCommand(
      "bun",
      ["scripts/benchmark-server-start.ts", String(runs), "--idle"],
      process.env,
    );
    writeFileSync(join(outDir, "empty-start.jsonl"), emptyOut);
    for (const [label, dir] of [
      ["small", smallDir],
      ["large", largeDir],
    ] as const) {
      const dataDir = join(dir, "data");
      if (!existsSync(join(dataDir, "octant.sqlite3")) || !statSync(dataDir).isDirectory()) {
        continue;
      }
      const firstOut = runCommand(
        "bun",
        ["scripts/benchmark-server-start.ts", String(runs), "--idle", "--data-folder", dataDir],
        process.env,
      );
      writeFileSync(join(outDir, `${label}-first-start.jsonl`), firstOut);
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
        writeFileSync(join(outDir, `${label}-primed-start.jsonl`), primedOut);
      }
    }
  }

  const readStart = (filename: string) => {
    const filePath = join(outDir, filename);
    return existsSync(filePath) ? parseServerStartJsonl(readFileSync(filePath, "utf8")) : undefined;
  };
  const emptyStart = readStart("empty-start.jsonl");
  const smallFirst = readStart("small-first-start.jsonl");
  const smallPrimed = readStart("small-primed-start.jsonl");
  const largeFirst = readStart("large-first-start.jsonl");
  const largePrimed = readStart("large-primed-start.jsonl");

  const revision = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  const report = buildWorkspaceEvidenceReport({
    revision,
    runtime: `bun ${process.versions.bun ?? "unknown"} / node ${process.version}`,
    machine: {
      arch: arch(),
      logicalCpus: cpus().length,
      memoryMiB: totalmem() / 1024 ** 2,
      osRelease: release(),
    },
    generatedAt: new Date().toISOString(),
    startup: {
      ...(emptyStart?.summary?.cold === undefined
        ? {}
        : { emptyCold: { ...emptyStart.summary.cold, warmupRuns: 0 } }),
      ...(emptyStart?.summary?.cached === undefined
        ? {}
        : { emptyCached: { ...emptyStart.summary.cached, warmupRuns: 2 } }),
      ...(smallFirst?.summary?.seededFirstStart === undefined
        ? {}
        : { smallFirst: { ...smallFirst.summary.seededFirstStart, warmupRuns: 0 } }),
      ...(smallPrimed?.summary?.seededLaterStart === undefined
        ? {}
        : { smallPrimed: { ...smallPrimed.summary.seededLaterStart, warmupRuns: 2 } }),
      ...(largeFirst?.summary?.seededFirstStart === undefined
        ? {}
        : { largeFirst: { ...largeFirst.summary.seededFirstStart, warmupRuns: 0 } }),
      ...(largePrimed?.summary?.seededLaterStart === undefined
        ? {}
        : { largePrimed: { ...largePrimed.summary.seededLaterStart, warmupRuns: 2 } }),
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
      small: readJsonIfExists<ScaleBenchmarkData>(join(smallDir, "scale-benchmark.json")),
      large: readJsonIfExists<ScaleBenchmarkData>(join(largeDir, "scale-benchmark.json")),
    },
  });

  writeFileSync(
    join(outDir, "workspace-evidence-report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  const markdown = renderWorkspaceEvidenceMarkdown(report);
  writeFileSync(join(outDir, "workspace-evidence-report.md"), markdown);
  process.stdout.write(markdown);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main();
}
