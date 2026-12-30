import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assembleReportFromDirectory,
  buildWorkspaceEvidenceReport,
  capturePairedClientTraffic,
  evaluateVisibleThreadSwitch,
  parseServerStartJsonl,
  prepareCaptureOutputDirectory,
  renderWorkspaceEvidenceMarkdown,
  stampJsonArtifact,
  stampServerStartJsonl,
  summarizeDurations,
  type CaptureProvenance,
  type PairedClientTrafficSummary,
  type PairedTrafficCapture,
  type ScaleBenchmarkData,
} from "./benchmark-workspace-evidence";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function sampleScaleData(threadsPerMode: number): ScaleBenchmarkData {
  return {
    warmupRuns: 1,
    measuredRuns: 9,
    transport: {
      local: "in-process-local-http",
      paired: "in-process-simulated-paired-session",
    },
    threads: { chat: threadsPerMode, work: threadsPerMode, code: threadsPerMode },
    reads: {},
    localCodeSwitch: { medianMs: 12.5, p90Ms: 18.2, runs: 18 },
    pairedCodeSwitch: { medianMs: 6.4, p90Ms: 9.1, runs: 18 },
    localCodeSwitchDuringStreaming: { medianMs: 16.0, p90Ms: 24.5, runs: 18 },
    pairedCodeSwitchDuringStreaming: { medianMs: 8.5, p90Ms: 12.0, runs: 18 },
    longestEventLoopStallMs: 14.3,
  };
}

function samplePairedProfiles(): ReadonlyArray<PairedClientTrafficSummary> {
  return [
    {
      transport: "loopback-paired-visibility-harness",
      computerCount: 1,
      windowDurationMs: 60_000,
      visibleIdleRequests: 8,
      visibleIdleBytes: 1_240,
      optionalReadsDuringIdle: 0,
      coveredIdleRequests: 8,
      coveredIdleBytes: 1_240,
      coveredOptionalReadsDuringIdle: 0,
      coveredFocusState: "unfocused-visible",
      hiddenIdleRequests: 0,
      hiddenIdleBytes: 0,
      restoredAndReconnectRequests: 4,
      restoredAndReconnectBytes: 2_480,
    },
    {
      transport: "loopback-paired-visibility-harness",
      computerCount: 3,
      windowDurationMs: 60_000,
      visibleIdleRequests: 24,
      visibleIdleBytes: 3_720,
      optionalReadsDuringIdle: 0,
      coveredIdleRequests: 24,
      coveredIdleBytes: 3_720,
      coveredOptionalReadsDuringIdle: 0,
      coveredFocusState: "unfocused-visible",
      hiddenIdleRequests: 0,
      hiddenIdleBytes: 0,
      restoredAndReconnectRequests: 12,
      restoredAndReconnectBytes: 7_440,
    },
  ];
}

describe("workspace performance evidence aggregation", () => {
  it("computes exact percentiles from known timestamps and rejects missing or non-finite samples", () => {
    const summary = summarizeDurations([100, 10, 50, 30, 80, 20, 90, 40, 60, 70]);
    expect(summary).toEqual({
      status: "measured",
      count: 10,
      minMs: 10,
      medianMs: 50,
      p90Ms: 90,
      p95Ms: 100,
      maxMs: 100,
    });

    expect(summarizeDurations([], "No runs executed.")).toEqual({
      status: "missing",
      reason: "No runs executed.",
    });
    expect(summarizeDurations([Number.NaN, -5, Number.POSITIVE_INFINITY])).toMatchObject({
      status: "missing",
    });
  });

  it("never counts a stale pane, merely selected thread, or disconnected host as a completed switch", () => {
    expect(
      evaluateVisibleThreadSwitch({
        requestedThreadId: "thread-b",
        requestedAtMs: 1_000,
        selectedAtMs: 1_005,
        responseThreadId: "thread-a",
        renderedThreadId: "thread-a",
        transcriptReadyAtMs: 1_040,
        composerUsableAtMs: 1_045,
      }),
    ).toMatchObject({ status: "stale", threadId: "thread-b" });

    expect(
      evaluateVisibleThreadSwitch({
        requestedThreadId: "thread-a",
        requestedAtMs: 900,
        superseded: true,
        renderedThreadId: "thread-a",
        transcriptReadyAtMs: 980,
        composerUsableAtMs: 985,
      }),
    ).toMatchObject({ status: "stale", threadId: "thread-a" });

    expect(
      evaluateVisibleThreadSwitch({
        requestedThreadId: "thread-b",
        requestedAtMs: 1_000,
        selectedAtMs: 1_004,
        renderedThreadId: "thread-b",
        transcriptReadyAtMs: 1_030,
      }),
    ).toMatchObject({ status: "incomplete", threadId: "thread-b" });

    expect(
      evaluateVisibleThreadSwitch({
        requestedThreadId: "thread-b",
        requestedAtMs: 1_000,
        disconnected: true,
      }),
    ).toMatchObject({ status: "disconnected", threadId: "thread-b" });

    expect(
      evaluateVisibleThreadSwitch({
        requestedThreadId: "thread-b",
        requestedAtMs: 1_000,
        selectedAtMs: 1_006,
        responseThreadId: "thread-b",
        renderedThreadId: "thread-b",
        transcriptReadyAtMs: 1_042,
        composerUsableAtMs: 1_055,
        hostReadMs: 18,
      }),
    ).toEqual({
      status: "completed",
      threadId: "thread-b",
      selectionMs: 6,
      transcriptMs: 42,
      composerMs: 55,
      totalRenderedMs: 55,
      hostReadMs: 18,
    });
  });

  it("counts streaming switches only when a burst starts before the pane is ready", () => {
    const attempt = {
      phase: "streaming",
      requestedThreadId: "a",
      renderedThreadId: "a",
      requestedAtMs: 10,
      transcriptReadyAtMs: 18,
      composerUsableAtMs: 22,
    } as const;
    expect(evaluateVisibleThreadSwitch(attempt).status).toBe("incomplete");
    for (const burstStartedAtMs of [9, 22, 25, Number.NaN]) {
      expect(evaluateVisibleThreadSwitch({ ...attempt, burstStartedAtMs }).status).toBe(
        "incomplete",
      );
    }
    for (const burstStartedAtMs of [10, 20]) {
      expect(evaluateVisibleThreadSwitch({ ...attempt, burstStartedAtMs }).status).toBe(
        "completed",
      );
    }
  });

  it("keeps seeded renderer phases separate and flags a stale or missing phase", () => {
    const attempt = {
      requestedThreadId: "a",
      renderedThreadId: "a",
      requestedAtMs: 10,
      transcriptReadyAtMs: 18,
      composerUsableAtMs: 22,
    };
    const report = buildWorkspaceEvidenceReport({
      revision: "abc1234",
      runtime: "bun",
      generatedAt: "2026-12-29T10:00:00.000Z",
      machine: { arch: "arm64", logicalCpus: 10, memoryMiB: 32_768, osRelease: "24.0.0" },
      requestedSize: "both",
      hostSwitches: {
        small: {
          ...sampleScaleData(40),
          renderedSwitches: [
            { ...attempt, phase: "idle" },
            { ...attempt, phase: "streaming", renderedThreadId: "b" },
          ],
        },
        large: {
          ...sampleScaleData(2000),
          renderedSwitches: [
            { ...attempt, phase: "streaming", burstStartedAtMs: 12, composerUsableAtMs: 200 },
          ],
          renderedChangeStream: {
            opened: true,
            streamingNotices: 4,
            streamingNavigationRefreshes: 2,
          },
        },
      },
    });
    expect(report.renderedThreadSwitches).toMatchObject({
      completedCount: 2,
      rejectedCount: 1,
      byWorkload: [
        { threads: 120, phase: "idle", latency: { medianMs: 12 } },
        { threads: 120, phase: "streaming", latency: { status: "missing" } },
        { threads: 6000, phase: "idle", latency: { status: "missing" } },
        {
          threads: 6000,
          phase: "streaming",
          latency: { medianMs: 190 },
          changeStream: { opened: true, streamingNotices: 4, streamingNavigationRefreshes: 2 },
        },
      ],
    });
    expect(report.missingEvidence).toContain("renderedThreadSwitches.small.idle");
    expect(report.missingEvidence).toContain("renderedThreadSwitches.small.streaming");
    expect(report.missingEvidence).toContain("renderedThreadSwitches.large.idle");
    expect(report.missingEvidence).not.toContain("renderedThreadSwitches.large.changeStream");
    const text = renderWorkspaceEvidenceMarkdown(report);
    expect(text).toContain("6000 threads, streaming");
    expect(text).toContain("live feed: 4 notices, 2 navigation refreshes");
    expect(text).not.toContain("synthetic pane DOM");

    const withoutLiveFeed = buildWorkspaceEvidenceReport({
      revision: "abc1234",
      runtime: "bun",
      generatedAt: "2026-12-29T10:00:00.000Z",
      machine: { arch: "arm64", logicalCpus: 10, memoryMiB: 32_768, osRelease: "24.0.0" },
      requestedSize: "large",
      hostSwitches: {
        large: {
          ...sampleScaleData(2000),
          renderedSwitches: [
            { ...attempt, phase: "streaming", burstStartedAtMs: 12, composerUsableAtMs: 200 },
          ],
          renderedChangeStream: {
            opened: true,
            streamingNotices: 0,
            streamingNavigationRefreshes: 0,
          },
        },
      },
    });
    expect(withoutLiveFeed.missingEvidence).toContain("renderedThreadSwitches.large.changeStream");
  });

  it("retains rejected counts and reasons in Markdown when every rendered switch is rejected", () => {
    const report = buildWorkspaceEvidenceReport({
      revision: "abc1234",
      runtime: "bun",
      generatedAt: "2026-12-29T10:00:00.000Z",
      machine: { arch: "arm64", logicalCpus: 10, memoryMiB: 32_768, osRelease: "24.0.0" },
      renderedSwitches: {
        transport: "chromium-built-app-in-process-host",
        attempts: [
          {
            phase: "streaming",
            requestedThreadId: "thread-b",
            renderedThreadId: "thread-a",
            requestedAtMs: 100,
            transcriptReadyAtMs: 120,
            composerUsableAtMs: 125,
          },
        ],
      },
    });
    expect(report.renderedThreadSwitches.status).toBe("missing");
    expect(report.renderedThreadSwitches.rejectedCount).toBe(1);
    const markdown = renderWorkspaceEvidenceMarkdown(report);
    expect(markdown).toContain("Switches: 0 completed, 1 rejected");
    expect(markdown).toContain("Rejected (stale): Visible pane rendered thread-a, not thread-b.");
  });

  it("renders all sections including rounds vs switch samples, rendered switches, and paired traffic", () => {
    const report = buildWorkspaceEvidenceReport({
      revision: "abc1234",
      runtime: "bun 1.4.4",
      host: "bench-host",
      machine: { arch: "arm64", logicalCpus: 10, memoryMiB: 32_768, osRelease: "24.0.0" },
      capturedAt: "2026-12-29T09:30:00.000Z",
      generatedAt: "2026-12-29T10:00:00.000Z",
      requestedSize: "small",
      startup: {
        emptyCold: {
          samples: 3,
          warmupRuns: 0,
          readyMs: { p50: 210, p95: 250 },
          rssMiB: { p50: 85, p95: 92 },
        },
      },
      hostSwitches: {
        small: sampleScaleData(40),
      },
      renderedSwitches: {
        transport: "chromium-harness-with-production-interaction-trace",
        attempts: [
          {
            requestedThreadId: "thread-a",
            requestedAtMs: 100,
            renderedThreadId: "thread-old",
            transcriptReadyAtMs: 120,
            composerUsableAtMs: 122,
          },
          {
            requestedThreadId: "thread-b",
            requestedAtMs: 200,
            selectedAtMs: 205,
            responseThreadId: "thread-b",
            renderedThreadId: "thread-b",
            transcriptReadyAtMs: 260,
            composerUsableAtMs: 275,
            hostReadMs: 15,
          },
        ],
      },
      pairedTraffic: samplePairedProfiles(),
    });

    expect(report.complete).toBe(false);
    expect(report.missingEvidence).toContain("startup.largeFirst");
    expect(report.missingEvidence).toContain("hostThreadSwitches.large");
    expect(report.missingEvidence).not.toContain("idleAndBackground.pairedClientTraffic");
    // Older standalone captures still render, but cannot prove the seeded
    // workloads or the shared scheduler's per-client phases.
    expect(report.missingEvidence).toContain("renderedThreadSwitches.seeded");
    expect(report.missingEvidence).toContain("idleAndBackground.pairedClientTraffic.3.phases");
    expect(report.renderedThreadSwitches).toMatchObject({
      status: "measured",
      completedCount: 1,
      rejectedCount: 1,
      renderedLatency: { status: "measured", medianMs: 75 },
      hostReadLatency: { status: "measured", medianMs: 15 },
    });

    const markdown = renderWorkspaceEvidenceMarkdown(report);
    expect(markdown).toContain("partial (missing:");
    expect(markdown).toContain("Host: `bench-host`");
    expect(markdown).toContain("Captured at: `2026-12-29T09:30:00.000Z`");
    expect(markdown).toContain(
      "120-thread store (120 threads, 1 warmup round, 9 measured rounds, 18 local / 18 paired switch samples)",
    );
    expect(markdown).toContain(
      "Local (in-process-local-http): p50 12.50 ms, p90 18.20 ms (18 switch samples)",
    );
    expect(markdown).toContain(
      "## Rendered Thread Switches (Chromium Harness With Production Readiness Trace)",
    );
    expect(markdown).toContain("distinct from a full desktop app switch measurement");
    expect(markdown).toContain("Switches: 1 completed, 1 rejected");
    expect(markdown).toContain("Rendered usable latency: min 75.0 ms");
    expect(markdown).toContain("Separate host read latency: min 15.0 ms");
    expect(markdown).toContain(
      "## Loopback Paired-Traffic Harness (Visible, Covered, Hidden, Restored)",
    );
    expect(markdown).toContain("distinct from a full connected-desktop live smoke");
    expect(markdown).toContain("Visible idle: 8 requests, 1240 bytes (0 optional reads)");
    expect(markdown).toContain(
      "Covered idle [unfocused-visible]: 8 requests, 1240 bytes (0 optional reads)",
    );
    expect(markdown).toContain("Hidden idle: 0 requests, 0 bytes");
    expect(markdown).toContain("Restored & reconnect: 4 requests, 2480 bytes");
    expect(markdown).toContain("3 computers (loopback-paired-visibility-harness");
  });

  it("marks missing CPU or RSS fields as unavailable instead of coercing to zeros or inferred RSS", () => {
    const parsed = parseServerStartJsonl(
      [
        JSON.stringify({
          idleHost: {
            pid: 4242,
            processRole: "octant-host",
            elapsedMs: 30_010,
            startMiB: 98.2,
            // cpuMs, percentOfCore, peakMiB, endMiB intentionally omitted
          },
          sustainedIdleHost: {
            pid: 4242,
            processRole: "octant-host",
            elapsedMs: 120_020,
            cpuMs: 60,
            percentOfCore: 0.05,
            startMiB: 101.4,
            peakMiB: 100.0, // invalid: peakMiB < startMiB
            endMiB: 101.8,
          },
        }),
        JSON.stringify({
          summary: {
            seededLaterStart: {
              samples: 5,
              readyMs: { p50: 145.2, p95: 170.8 },
              rssMiB: { p50: 99.1, p95: 102.5 },
            },
          },
        }),
      ].join("\n"),
    );

    expect(parsed.idleHost).toMatchObject({
      status: "unavailable",
    });
    if (parsed.idleHost !== undefined && "status" in parsed.idleHost) {
      expect(parsed.idleHost.reason).toContain("cpuMs");
      expect(parsed.idleHost.reason).toContain("percentOfCore");
      expect(parsed.idleHost.reason).toContain("peakMiB");
      expect(parsed.idleHost.reason).toContain("endMiB");
    }
    expect(parsed.sustainedIdleHost).toMatchObject({
      status: "unavailable",
    });

    const report = buildWorkspaceEvidenceReport({
      revision: "abc1234",
      runtime: "bun 1.4.4",
      machine: { arch: "arm64", logicalCpus: 10, memoryMiB: 32_768, osRelease: "24.0.0" },
      generatedAt: "2026-12-29T10:00:00.000Z",
      hostIdle: {
        ...(parsed.idleHost === undefined ? {} : { smallEarly: parsed.idleHost }),
        ...(parsed.sustainedIdleHost === undefined
          ? {}
          : { smallSustained: parsed.sustainedIdleHost }),
      },
    });
    expect(report.complete).toBe(false);
    expect(report.missingEvidence).toContain("idleAndBackground.noClientHostIdle.smallEarly");
    expect(report.missingEvidence).toContain("idleAndBackground.noClientHostIdle.smallSustained");
    const markdown = renderWorkspaceEvidenceMarkdown(report);
    expect(markdown).toContain("120-thread early: unavailable (");
    expect(markdown).toContain("120-thread sustained: unavailable (");
  });

  it("never deletes unrelated sibling files/directories or unrequested size directories when preparing output", () => {
    const emptyOut = mkdtempSync(join(tmpdir(), "octant-evidence-empty-out-"));
    tempDirs.push(emptyOut);
    const direct = prepareCaptureOutputDirectory({ outDir: emptyOut, runId: "run-empty-1" });
    expect(direct).toEqual({ captureDir: emptyOut, isolatedRunSubdir: false });

    const populatedOut = mkdtempSync(join(tmpdir(), "octant-evidence-populated-out-"));
    tempDirs.push(populatedOut);
    const siblingFile = join(populatedOut, "notes.txt");
    const siblingDir = join(populatedOut, "keep-me");
    const siblingNested = join(siblingDir, "important.txt");
    const largeDir = join(populatedOut, "large");
    const largeScale = join(largeDir, "scale-benchmark.json");
    mkdirSync(siblingDir, { recursive: true });
    mkdirSync(largeDir, { recursive: true });
    writeFileSync(siblingFile, "do not delete");
    writeFileSync(siblingNested, "preserve sibling directory");
    writeFileSync(largeScale, JSON.stringify(sampleScaleData(2_000)));

    const prepared = prepareCaptureOutputDirectory({
      outDir: populatedOut,
      runId: "run-small-2",
    });
    expect(prepared).toEqual({
      captureDir: join(populatedOut, "run-run-small-2"),
      isolatedRunSubdir: true,
    });
    expect(existsSync(prepared.captureDir)).toBe(true);
    expect(readFileSync(siblingFile, "utf8")).toBe("do not delete");
    expect(readFileSync(siblingNested, "utf8")).toBe("preserve sibling directory");
    expect(existsSync(largeScale)).toBe(true);
    expect((JSON.parse(readFileSync(largeScale, "utf8")) as ScaleBenchmarkData).threads.code).toBe(
      2_000,
    );
  });

  it("preserves capture-time provenance on report-only assembly and isolates unrequested stale files", () => {
    const outDir = mkdtempSync(join(tmpdir(), "octant-evidence-provenance-"));
    tempDirs.push(outDir);
    mkdirSync(join(outDir, "small"), { recursive: true });
    mkdirSync(join(outDir, "large"), { recursive: true });

    const runId = "run-old-1";

    // Simulate a stale large capture left over in the same directory from an earlier run.
    writeFileSync(
      join(outDir, "large", "scale-benchmark.json"),
      JSON.stringify(
        stampJsonArtifact(sampleScaleData(2_000), { runId: "run-older", size: "large" }),
      ),
    );
    writeFileSync(
      join(outDir, "small", "scale-benchmark.json"),
      JSON.stringify(stampJsonArtifact(sampleScaleData(40), { runId, size: "small" })),
    );
    writeFileSync(
      join(outDir, "empty-start.jsonl"),
      stampServerStartJsonl(
        [
          JSON.stringify({
            idleHost: {
              pid: 1001,
              processRole: "octant-host",
              elapsedMs: 30_000,
              cpuMs: 30,
              percentOfCore: 0.1,
              startMiB: 80,
              peakMiB: 84,
              endMiB: 82,
              rssSamples: 16,
            },
          }),
          JSON.stringify({
            summary: {
              cold: { samples: 3, readyMs: { p50: 190, p95: 220 }, rssMiB: { p50: 82, p95: 85 } },
              cached: { samples: 3, readyMs: { p50: 140, p95: 160 }, rssMiB: { p50: 80, p95: 83 } },
            },
          }),
        ].join("\n"),
        { runId, size: "empty" },
      ),
    );
    const pairedCapture: PairedTrafficCapture = {
      captureArtifact: { runId, size: "small" },
      profiles: samplePairedProfiles(),
    };
    writeFileSync(join(outDir, "paired-traffic.json"), JSON.stringify(pairedCapture, null, 2));

    // Missing capture-metadata.json must fail closed instead of attributing to current checkout.
    expect(() => assembleReportFromDirectory({ outDir })).toThrow(/Missing capture provenance/);

    const provenance: CaptureProvenance = {
      runId,
      capturedAt: "2026-12-01T08:15:00.000Z",
      gitCommit: "deadbee",
      runtime: "bun 1.3.0 / node v22.10.0",
      host: "origin-capture-box",
      machine: { arch: "x64", logicalCpus: 16, memoryMiB: 65_536, osRelease: "6.8.0" },
      size: "small",
      runs: 3,
      includePrimed: false,
      artifacts: {
        emptyStart: "empty-start.jsonl",
        smallScale: join("small", "scale-benchmark.json"),
        pairedTraffic: "paired-traffic.json",
      },
    };
    writeFileSync(join(outDir, "capture-metadata.json"), JSON.stringify(provenance, null, 2));

    // Requesting a mismatched size refuses to mix captures.
    expect(() => assembleReportFromDirectory({ outDir, expectedSize: "large" })).toThrow(
      /refusing to mix captures/,
    );

    const report = assembleReportFromDirectory({
      outDir,
      expectedSize: "small",
      generatedAt: "2026-12-29T12:00:00.000Z",
    });

    // Preserves capture-time provenance, never current checkout/host.
    expect(report.metadata.revision).toBe("deadbee");
    expect(report.metadata.host).toBe("origin-capture-box");
    expect(report.metadata.capturedAt).toBe("2026-12-01T08:15:00.000Z");
    expect(report.metadata.generatedAt).toBe("2026-12-29T12:00:00.000Z");
    expect(report.metadata.machine).toEqual(provenance.machine);

    // Stale large/scale-benchmark.json is ignored because provenance only declared smallScale.
    expect(report.hostThreadSwitches.small.status).toBe("measured");
    expect(report.hostThreadSwitches.large.status).toBe("missing");
    expect(report.idleAndBackground.pairedClientTraffic.status).toBe("measured");
  });

  it("rejects cross-run artifacts, unstamped files, and 6,000-thread artifacts under a small manifest", () => {
    const outDir = mkdtempSync(join(tmpdir(), "octant-evidence-mismatch-"));
    tempDirs.push(outDir);
    mkdirSync(join(outDir, "small"), { recursive: true });

    const provenance: CaptureProvenance = {
      runId: "run-small-current",
      capturedAt: "2026-12-29T10:00:00.000Z",
      gitCommit: "abc1234",
      runtime: "bun 1.4.4 / node v22.10.0",
      host: "bench-host",
      machine: { arch: "arm64", logicalCpus: 10, memoryMiB: 32_768, osRelease: "24.0.0" },
      size: "small",
      runs: 3,
      includePrimed: false,
      artifacts: {
        smallScale: join("small", "scale-benchmark.json"),
      },
    };
    writeFileSync(join(outDir, "capture-metadata.json"), JSON.stringify(provenance, null, 2));

    // 1. Cross-run 6,000-thread artifact placed under small/scale-benchmark.json.
    writeFileSync(
      join(outDir, "small", "scale-benchmark.json"),
      JSON.stringify(
        stampJsonArtifact(sampleScaleData(2_000), { runId: "run-large-other", size: "large" }),
      ),
    );
    expect(() => assembleReportFromDirectory({ outDir, expectedSize: "small" })).toThrow(
      /does not match manifest runId/,
    );

    // 2. Even if stamped with the current runId and size="small", 6,000 threads fails the small size band.
    writeFileSync(
      join(outDir, "small", "scale-benchmark.json"),
      JSON.stringify(
        stampJsonArtifact(sampleScaleData(2_000), { runId: "run-small-current", size: "small" }),
      ),
    );
    expect(() => assembleReportFromDirectory({ outDir, expectedSize: "small" })).toThrow(
      /6000 threads, which does not match the "small" size band/,
    );

    // 3. Unstamped artifact is rejected.
    writeFileSync(
      join(outDir, "small", "scale-benchmark.json"),
      JSON.stringify(sampleScaleData(40)),
    );
    expect(() => assembleReportFromDirectory({ outDir, expectedSize: "small" })).toThrow(
      /missing captureArtifact metadata/,
    );

    // 4. Cross-run JSONL artifact is rejected even when scale artifact is valid.
    writeFileSync(
      join(outDir, "small", "scale-benchmark.json"),
      JSON.stringify(
        stampJsonArtifact(sampleScaleData(40), { runId: "run-small-current", size: "small" }),
      ),
    );
    writeFileSync(
      join(outDir, "empty-start.jsonl"),
      stampServerStartJsonl(
        JSON.stringify({
          summary: {
            cold: { samples: 3, readyMs: { p50: 190, p95: 220 }, rssMiB: { p50: 82, p95: 85 } },
          },
        }),
        { runId: "run-different", size: "empty" },
      ),
    );
    writeFileSync(
      join(outDir, "capture-metadata.json"),
      JSON.stringify(
        {
          ...provenance,
          artifacts: {
            ...provenance.artifacts,
            emptyStart: "empty-start.jsonl",
          },
        },
        null,
        2,
      ),
    );
    expect(() => assembleReportFromDirectory({ outDir, expectedSize: "small" })).toThrow(
      /does not match manifest runId/,
    );

    // 5. Small manifest declaring largeScale is rejected up front.
    writeFileSync(
      join(outDir, "capture-metadata.json"),
      JSON.stringify(
        {
          ...provenance,
          artifacts: {
            largeScale: join("large", "scale-benchmark.json"),
          },
        },
        null,
        2,
      ),
    );
    expect(() => assembleReportFromDirectory({ outDir, expectedSize: "small" })).toThrow(
      /declares large artifacts/,
    );
  });

  it("uses the shared refresh owner, accounts for each client and releases it after reconnect", async () => {
    const profiles = await capturePairedClientTraffic({
      windowDurationMs: 210,
      pollIntervalMs: 90,
    });
    expect(profiles).toHaveLength(2);
    const report = buildWorkspaceEvidenceReport({
      revision: "abc1234",
      runtime: "bun",
      generatedAt: "2026-12-29T10:00:00.000Z",
      machine: { arch: "arm64", logicalCpus: 10, memoryMiB: 32_768, osRelease: "24.0.0" },
      pairedTraffic: profiles,
    });
    const markdown = renderWorkspaceEvidenceMarkdown(report);
    expect(markdown).toContain("ms CPU over");
    expect(markdown).not.toContain("over 0.0 s");
    expect(markdown).toContain("Client 3:");
    expect(markdown).toContain("To-dos refreshes:");
    expect(markdown).toContain("Projects ");
    const [single, triple] = profiles;
    expect(single?.transport).toBe("loopback-shared-paired-refresh");
    expect(triple?.transport).toBe("loopback-shared-paired-refresh");
    expect(single?.computerCount).toBe(1);
    expect(triple?.computerCount).toBe(3);
    for (const profile of profiles) {
      expect(profile.phases?.map(({ phase }) => phase)).toEqual([
        "visible",
        "covered",
        "hidden",
        "restored",
        "switching",
        "streaming",
        "reconnect",
      ]);
      expect(profile.coveredFocusState).toBe("unfocused-visible");
      expect(profile.visibleIdleRequests).toBeGreaterThan(0);
      expect(profile.coveredIdleRequests).toBeGreaterThan(0);
      expect(profile.hiddenIdleRequests).toBe(0);
      expect(profile.hiddenIdleBytes).toBe(0);
      const visiblePhase = profile.phases?.find((entry) => entry.phase === "visible");
      const coveredPhase = profile.phases?.find((entry) => entry.phase === "covered");
      const visibleProjects =
        visiblePhase?.clients.reduce((sum, client) => sum + client.projects, 0) ?? 0;
      const coveredProjects =
        coveredPhase?.clients.reduce((sum, client) => sum + client.projects, 0) ?? 0;
      expect(visibleProjects).toBeGreaterThanOrEqual(profile.computerCount);
      expect(coveredProjects).toBeGreaterThanOrEqual(profile.computerCount);
      expect(profile.optionalReadsDuringIdle).toBe(visibleProjects);
      expect(profile.coveredOptionalReadsDuringIdle).toBe(coveredProjects);
      let restoredRequests = 0;
      for (const sample of profile.phases ?? []) {
        expect(sample.clients).toHaveLength(profile.computerCount);
        expect(sample.process.elapsedMs).toBeGreaterThan(0);
        expect(sample.process.peakMiB).toBeGreaterThanOrEqual(sample.process.endMiB);
        if (sample.phase === "hidden")
          expect(sample).toMatchObject({ sidebarRefreshes: 0, todoRefreshes: 0 });
        for (const client of sample.clients) {
          expect(client.requests).toBe(
            client.navigation +
              client.pending +
              client.projects +
              client.thread +
              client.live +
              client.optional,
          );
          expect(client.optional).toBe(0);
          // On a busy runner another poll can fall inside a short measurement.
          // The fake-clock tests in the web app cover the exact tick counts.
          expect(client.pending).toBeLessThanOrEqual(sample.sidebarRefreshes);
          if (sample.todoRefreshes === 0) {
            expect(client.projects).toBe(0);
          } else {
            expect(client.projects).toBeGreaterThan(0);
            expect(client.projects).toBeLessThanOrEqual(sample.todoRefreshes);
          }
          if (sample.phase === "hidden") expect(client.requests).toBe(0);
          if (sample.phase === "restored" || sample.phase === "reconnect") {
            expect(client.pending).toBeGreaterThan(0);
            expect(client.navigation).toBe(client.pending);
            expect(client.projects).toBe(1);
            expect(client.live).toBe(sample.phase === "reconnect" ? 1 : 0);
            restoredRequests += client.requests;
          }
          if (sample.phase === "switching") {
            expect(client.thread).toBe(6);
            expect(client.projects).toBe(0);
          }
          if (sample.phase === "streaming") expect(client.live).toBeGreaterThan(1);
        }
      }
      expect(profile.restoredAndReconnectRequests).toBe(restoredRequests);
      expect(profile.restoredAndReconnectBytes).toBeGreaterThan(0);
    }
  });
});
