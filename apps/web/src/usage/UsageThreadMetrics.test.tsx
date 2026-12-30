import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  decodeTurnMetricsRecord,
  decodeTurnMetricsSummary,
  decodeUsageQueryResponse,
  type TurnMetricsSummary,
} from "@octant/contracts";
import { threadStats, threadStatsInputOf, turnDetail } from "@octant/domain";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { UsageDashboard } from "./UsageDashboard";
import { UsageNamesProvider } from "./UsageName";
import { UsageThreadMetrics } from "./UsageThreadMetrics";
import { UsageWorkspace } from "./UsageWorkspace";

const THREAD = "0b6f7ac4-4d7e-4d07-8f35-2f64d7a2e3a1";
const PROVIDER = "66000000-0000-4000-8000-000000000001";

function composerFixture(): TurnMetricsSummary {
  const turn = decodeTurnMetricsRecord({
    threadId: THREAD,
    mode: "code",
    providerInstanceId: PROVIDER,
    modelId: "gpt-5.6-luna",
    stopReason: "end-of-turn",
    usage: { inputTokens: 100_000, cacheReadInputTokens: 99_500, outputTokens: 10_000 },
    metrics: {
      precision: "approximate",
      wallMs: 12_000,
      timeToFirstTokenMs: 900,
      decodeOutputTokens: 410,
      decodeMs: 10_000,
      toolMs: 1_000,
      modelCalls: 1,
    },
    startedAt: "2026-10-06T10:00:00.000Z",
    endedAt: "2026-10-06T10:00:12.000Z",
  });
  return decodeTurnMetricsSummary({
    turns: [turn],
    turnCount: 1,
    usage: turn.usage,
    metrics: {
      turns: 1,
      measuredTurns: 1,
      precision: "approximate",
      decodeOutputTokens: 410,
      decodeMs: 10_000,
      toolMs: 1_000,
      timeToFirstTokenTotalMs: 900,
    },
  });
}

function queryResponse(turnMetrics: TurnMetricsSummary) {
  return decodeUsageQueryResponse({
    records: [],
    totals: {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalRequests: 0,
      exactCount: 0,
      estimatedCount: 0,
      reconciledCount: 0,
      staleCount: 0,
      unavailableCount: 0,
    },
    byProvider: [],
    byCategory: [],
    byDay: [],
    byWeek: [],
    cumulative: [],
    topConsumers: [],
    hasMore: false,
    queryAt: "2026-10-06T12:00:00.000Z",
    turnMetrics,
  });
}

function statText(summary: TurnMetricsSummary, key: string): string {
  const text = threadStats(threadStatsInputOf(summary)).find((stat) => stat.key === key)?.text;
  if (text === undefined) throw new Error(`composer fixture has no ${key} figure`);
  return text;
}

describe("usage thread rows", () => {
  it("hides reported and estimated costs in the summary and open turns without losing the drill-in", () => {
    const base = composerFixture();
    const priced = (usage: { costUsd: number } | { estimatedCostUsd: number }) =>
      decodeTurnMetricsRecord({
        ...base.turns[0],
        modelId: "Model USD\n67.89",
        usage: { ...base.usage, ...usage },
      });
    const summary = decodeTurnMetricsSummary({
      ...base,
      turns: [priced({ costUsd: 12.34 }), priced({ estimatedCostUsd: 45.67 })],
      turnCount: 2,
    });
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <UsageNamesProvider names={new Map([[`thread.checkout/${THREAD}`, "Review $89.76"]])}>
          <UsageThreadMetrics summary={summary} />
        </UsageNamesProvider>
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    const table = screen.getByRole("table", { name: "Usage by thread" });
    expect(within(table).getByRole("cell", { name: "$58.01 estimated cost" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Show turns" }));
    expect(within(table).getByText("$12.34")).toBeVisible();
    expect(within(table).getByText("$45.67 est.")).toBeVisible();

    rerender(pane(true));
    expect(table.innerHTML).not.toMatch(
      /\$|USD|12\.34|45\.67|58\.01|67\.89|89\.76|cost|standard API rates|Reported by the provider/i,
    );
    expect(
      screen.getByRole("button", { name: "Hide turns", expanded: true }),
    ).toHaveAccessibleDescription("Review ••••");
    expect(within(table).getAllByRole("region", { name: "Turn on Model ••••" })).toHaveLength(2);
    expect(within(table).getByRole("cell", { name: "100,000 input tokens" })).toBeVisible();
    expect(within(table).getAllByText(statText(summary, "speed"))).toHaveLength(3);

    rerender(pane(false));
    expect(within(table).getByRole("cell", { name: "$58.01 estimated cost" })).toBeVisible();
    expect(within(table).getByText("$12.34")).toBeVisible();
    expect(within(table).getByText("$45.67 est.")).toBeVisible();
  });

  it("uses Thread info's readings in the Usage tables' number form without repeating column headings", async () => {
    const summary = composerFixture();
    const client: UsageClient = {
      query: vi.fn(async () => queryResponse(summary)),
      export: vi.fn(),
      reset: vi.fn(),
      diagnostics: vi.fn(),
      hostHealth: vi.fn(),
      retain: vi.fn(),
    };
    render(<UsageDashboard client={client} />);

    const table = await screen.findByRole("table", { name: "Usage by thread" });
    expect(screen.queryByText(/Turn details/)).not.toBeInTheDocument();
    expect(within(table).getByRole("cell", { name: "100,000 input tokens" })).toHaveTextContent(
      "100K",
    );
    expect(within(table).getByRole("cell", { name: "10,000 output tokens" })).toHaveTextContent(
      "10K",
    );
    expect(within(table).queryByText(/[↑↓]/)).not.toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Input cache hit" })).toBeVisible();
    expect(within(table).getByText("99.5%")).toBeVisible();
    expect(within(table).getByText(statText(summary, "speed"))).toBeInTheDocument();
    expect(within(table).getByText("0.9 s")).toBeVisible();
    expect(within(table).getByText(statText(summary, "cost"))).toBeInTheDocument();
    expect(statText(summary, "cache")).toBe("cache 99.5%");
    expect(statText(summary, "speed").startsWith("~")).toBe(true);
    expect(statText(summary, "cost")).toContain("est.");
    expect(within(table).queryByText("100%")).not.toBeInTheDocument();
  });

  it("hides cache, speed, and first token when the reading cannot state them", () => {
    const summary = decodeTurnMetricsSummary({
      turns: [
        decodeTurnMetricsRecord({
          threadId: THREAD,
          mode: "chat",
          providerInstanceId: PROVIDER,
          modelId: "gpt-5.6-luna",
          stopReason: "end-of-turn",
          usage: { inputTokens: 100, outputTokens: 20 },
          metrics: { precision: "unavailable", wallMs: 1_000 },
          startedAt: "2026-10-06T10:00:00.000Z",
          endedAt: "2026-10-06T10:00:01.000Z",
        }),
      ],
      turnCount: 1,
      usage: { inputTokens: 100, outputTokens: 20 },
      metrics: {
        turns: 1,
        measuredTurns: 0,
        precision: "unavailable",
        decodeOutputTokens: 0,
        decodeMs: 0,
        toolMs: 0,
        timeToFirstTokenTotalMs: 0,
      },
    });
    render(<UsageThreadMetrics summary={summary} />);
    const table = screen.getByRole("table", { name: "Usage by thread" });
    expect(
      within(table).queryByRole("columnheader", { name: "Input cache hit" }),
    ).not.toBeInTheDocument();
    expect(within(table).queryByRole("columnheader", { name: "Speed" })).not.toBeInTheDocument();
    expect(
      within(table).queryByRole("columnheader", { name: "First token" }),
    ).not.toBeInTheDocument();
    expect(within(table).getByText("100")).toBeInTheDocument();
  });

  it("marks a missing reading with a dash when another thread supplies that column", () => {
    const summary = composerFixture();
    const sparse = decodeTurnMetricsRecord({
      ...summary.turns[0],
      threadId: "0b6f7ac4-4d7e-4d07-8f35-2f64d7a2e3a2",
      usage: { inputTokens: 144_000, outputTokens: 0, estimatedCostUsd: null },
      metrics: { precision: "unavailable", wallMs: 1_000 },
    });
    render(
      <UsageThreadMetrics
        summary={{ ...summary, turns: [...summary.turns, sparse], turnCount: 80 }}
      />,
    );
    expect(screen.getByText(/only the turns listed/i)).toBeVisible();
    const row = screen.getByRole("row", { name: /144,000 input tokens/ });
    expect(within(row).getByText("144K")).toBeVisible();
    expect(row).not.toHaveTextContent(/Output|cache|Speed|First token|Cost|—/);
  });

  it("says a thread failed before anything was counted instead of leaving its row blank", () => {
    const counted = composerFixture();
    const [turn] = counted.turns;
    if (turn === undefined) throw new Error("fixture has no turn");
    const { usage: _usage, ...unreported } = turn;
    const failed = decodeTurnMetricsRecord({
      ...unreported,
      threadId: "0b6f7ac4-4d7e-4d07-8f35-2f64d7a2e3a2",
      stopReason: "failed",
      metrics: { precision: "unavailable", wallMs: 1_000 },
    });
    render(
      <UsageThreadMetrics
        summary={decodeTurnMetricsSummary({ ...counted, turns: [turn, failed], turnCount: 2 })}
      />,
    );

    expect(screen.getByRole("cell", { name: "Failed before anything was counted" })).toBeVisible();
  });

  it("words the turn drill-in the same way as the composer's turn detail", () => {
    const summary = composerFixture();
    const turn = summary.turns[0];
    if (turn === undefined) throw new Error("fixture has a turn");
    render(
      <UsageNamesProvider
        names={new Map([[`thread.checkout/${THREAD}`, "Check the release notes"]])}
      >
        <UsageThreadMetrics scopedToThread summary={summary} />
      </UsageNamesProvider>,
    );
    const show = screen.getByRole("button", { name: "Show turns", expanded: false });
    expect(show).toHaveAccessibleDescription("Check the release notes");
    fireEvent.click(show);
    const hide = screen.getByRole("button", { name: "Hide turns", expanded: true });
    const drill = screen.getByRole("region", { name: "Turn on GPT 5.6 Luna" });
    expect(document.getElementById(hide.getAttribute("aria-controls") ?? "")).toContainElement(
      drill,
    );
    expect(within(drill).getByRole("heading", { name: "GPT 5.6 Luna" })).toBeVisible();
    const detail = turnDetail(turn);
    const cache = detail.tokens.find((row) => row.key === "cache-hit");
    const speed = detail.timing.find((row) => row.key === "speed");
    expect(cache?.value).toBe("99.5%");
    expect(within(drill).getByText(cache?.value ?? "")).toBeInTheDocument();
    expect(within(drill).getByText(speed?.value ?? "", { exact: false })).toBeInTheDocument();
    expect(within(drill).getByText(detail.cost?.value ?? "", { exact: false })).toBeInTheDocument();
    expect(within(drill).getByText(speed?.hint ?? "")).toBeVisible();
    expect(within(drill).queryByText("100%")).not.toBeInTheDocument();
    fireEvent.click(hide);
    expect(drill).not.toBeInTheDocument();
    expect(show).toHaveAttribute("aria-expanded", "false");
  });

  it("says a note every turn shares once, under the turns, not under each", () => {
    const unmeasured = (endedAt: string) =>
      decodeTurnMetricsRecord({
        threadId: THREAD,
        mode: "code",
        providerInstanceId: PROVIDER,
        modelId: "gpt-5.6-luna",
        stopReason: "end-of-turn",
        usage: { inputTokens: 1_000, outputTokens: 100 },
        metrics: { precision: "unavailable", wallMs: 2_000 },
        startedAt: "2026-10-06T10:00:00.000Z",
        endedAt,
      });
    const turns = [unmeasured("2026-10-06T10:00:02.000Z"), unmeasured("2026-10-06T10:05:02.000Z")];
    const summary = decodeTurnMetricsSummary({
      turns,
      turnCount: 2,
      usage: { inputTokens: 2_000, outputTokens: 200 },
      metrics: {
        turns: 2,
        measuredTurns: 0,
        precision: "unavailable",
        decodeOutputTokens: 0,
        decodeMs: 0,
        toolMs: 0,
        timeToFirstTokenTotalMs: 0,
      },
    });
    const note = turnDetail(turns[0] ?? unmeasured("2026-10-06T10:00:02.000Z")).notes[0] ?? "";
    expect(note).toMatch(/not measured/);
    render(<UsageThreadMetrics scopedToThread summary={summary} />);
    fireEvent.click(screen.getByRole("button", { name: "Show turns" }));
    expect(screen.getAllByText(note)).toHaveLength(1);
  });

  it("reads thread figures from the usage query on the usage page", async () => {
    const summary = composerFixture();
    const query = vi.fn(async () => queryResponse(summary));
    render(<UsageWorkspace client={undefined} usageQuery={{ query }} />);
    const table = await screen.findByRole("table", { name: "Usage by thread" });
    await waitFor(() => expect(query).toHaveBeenCalled());
    expect(within(table).getByText("99.5%")).toBeInTheDocument();
    expect(within(table).getByText(statText(summary, "speed"))).toBeInTheDocument();
  });
});
