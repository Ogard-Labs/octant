import { describe, expect, it } from "vitest";
import {
  buildWorkspaceEvidenceReport,
  evaluateVisibleThreadSwitch,
  parseServerStartJsonl,
  renderWorkspaceEvidenceMarkdown,
  summarizeDurations,
} from "./benchmark-workspace-evidence";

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
    // Delayed response for thread-a arriving after switching to thread-b.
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

    // Superseded first switch when the person switched twice quickly.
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

    // Merely selected thread without rendered transcript and usable composer.
    expect(
      evaluateVisibleThreadSwitch({
        requestedThreadId: "thread-b",
        requestedAtMs: 1_000,
        selectedAtMs: 1_004,
        renderedThreadId: "thread-b",
        transcriptReadyAtMs: 1_030,
      }),
    ).toMatchObject({ status: "incomplete", threadId: "thread-b" });

    // Host disconnected before thread became usable.
    expect(
      evaluateVisibleThreadSwitch({
        requestedThreadId: "thread-b",
        requestedAtMs: 1_000,
        disconnected: true,
      }),
    ).toMatchObject({ status: "disconnected", threadId: "thread-b" });

    // Completed visible switch keeps host read latency separate from rendered latency.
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

  it("explicitly names missing evidence on partial runs and keeps local, paired, host and rendered metrics distinct", () => {
    const report = buildWorkspaceEvidenceReport({
      revision: "abc1234",
      runtime: "bun 1.4.4",
      machine: { arch: "arm64", logicalCpus: 10, memoryMiB: 32_768, osRelease: "24.0.0" },
      generatedAt: "2026-12-29T10:00:00.000Z",
      startup: {
        emptyCold: {
          samples: 3,
          warmupRuns: 0,
          readyMs: { p50: 210, p95: 250 },
          rssMiB: { p50: 85, p95: 92 },
        },
      },
      hostSwitches: {
        small: {
          warmupRuns: 1,
          measuredRuns: 9,
          transport: {
            local: "in-process-local-http",
            paired: "in-process-simulated-paired-session",
          },
          threads: { chat: 40, work: 40, code: 40 },
          reads: {},
          localCodeSwitch: { medianMs: 12.5, p90Ms: 18.2, runs: 18 },
          pairedCodeSwitch: { medianMs: 6.4, p90Ms: 9.1, runs: 18 },
          localCodeSwitchDuringStreaming: { medianMs: 16.0, p90Ms: 24.5, runs: 18 },
          pairedCodeSwitchDuringStreaming: { medianMs: 8.5, p90Ms: 12.0, runs: 18 },
          longestEventLoopStallMs: 14.3,
        },
      },
      renderedSwitches: {
        transport: "chromium-local-fixture",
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
    });

    expect(report.complete).toBe(false);
    expect(report.missingEvidence).toContain("startup.largeFirst");
    expect(report.missingEvidence).toContain("hostThreadSwitches.large");
    expect(report.missingEvidence).toContain("idleAndBackground.pairedClientTraffic");
    expect(report.hostThreadSwitches.small).toMatchObject({
      status: "measured",
      totalThreads: 120,
      localTransport: "in-process-local-http",
      pairedTransport: "in-process-simulated-paired-session",
      local: { medianMs: 12.5 },
      paired: { medianMs: 6.4 },
    });
    expect(report.renderedThreadSwitches).toMatchObject({
      status: "measured",
      completedCount: 1,
      rejectedCount: 1,
      renderedLatency: { status: "measured", medianMs: 75 },
      hostReadLatency: { status: "measured", medianMs: 15 },
    });

    const markdown = renderWorkspaceEvidenceMarkdown(report);
    expect(markdown).toContain("partial (missing:");
    expect(markdown).toContain("Local (in-process-local-http)");
    expect(markdown).toContain("Paired (in-process-simulated-paired-session)");
  });

  it("parses server start JSONL including per-process peak and end idle RSS samples", () => {
    const parsed = parseServerStartJsonl(
      [
        JSON.stringify({
          idleHost: {
            pid: 4242,
            processRole: "octant-host",
            elapsedMs: 30_010,
            cpuMs: 45,
            percentOfCore: 0.15,
            startMiB: 98.2,
            peakMiB: 104.6,
            endMiB: 101.4,
            rssSamples: 16,
          },
          sustainedIdleHost: {
            pid: 4242,
            processRole: "octant-host",
            elapsedMs: 120_020,
            cpuMs: 60,
            percentOfCore: 0.05,
            startMiB: 101.4,
            peakMiB: 102.0,
            endMiB: 101.8,
            rssSamples: 61,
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

    expect(parsed.summary?.seededLaterStart?.readyMs.p50).toBe(145.2);
    expect(parsed.idleHost).toMatchObject({
      pid: 4242,
      processRole: "octant-host",
      startMiB: 98.2,
      peakMiB: 104.6,
      endMiB: 101.4,
    });
    expect(parsed.sustainedIdleHost?.peakMiB).toBe(102.0);
  });
});
