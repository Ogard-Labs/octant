import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { decodeLocalUsageHistoryResponse, type LocalUsageHistoryResponse } from "@octant/contracts";
import { contrastRatio, getDefaultToken, mixHex, providerHistoryColorForKind } from "@octant/theme";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { DOT_GRID } from "../ui/dotBar";
import { ProviderUsageHistoryWorkspace } from "./ProviderUsageHistoryWorkspace";
import { USAGE_PLOT_HEIGHT } from "./usageChartPlot";
import { HISTORY_SERIES_ORDER } from "./usageHistoryPresentation";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";

/** The view opens on cost, so a token assertion asks for tokens first. */
async function showTokens(): Promise<void> {
  await chooseMeasure("Tokens");
}

async function chooseMeasure(name: string): Promise<void> {
  await chooseSelectFieldOption(
    userEvent.setup(),
    await screen.findByRole("combobox", { name: "Usage measure" }),
    name,
  );
}

async function choosePeriod(name: string): Promise<void> {
  await chooseSelectFieldOption(
    userEvent.setup(),
    await screen.findByRole("combobox", { name: "Usage period" }),
    name,
  );
}

function history(): LocalUsageHistoryResponse {
  const totals = {
    inputTokens: 1000,
    outputTokens: 200,
    totalTokens: 1200,
    requestCount: 2,
    sessionCount: 1,
    cacheReadInputTokens: 600,
    uncachedInputTokens: 400,
    componentCoverage: {
      uncachedInput: { measured: 2, total: 2 },
      cacheRead: { measured: 2, total: 2 },
      cacheWrite: { measured: 0, total: 2 },
      reasoning: { measured: 0, total: 2 },
    },
  };
  const cost = { apiEstimateUsd: 1.25, pricedRecordCount: 1, unpricedRecordCount: 1 };
  return decodeLocalUsageHistoryResponse({
    source: "local-provider-history",
    from: "2026-08-10T12:00:00.000Z",
    to: "2026-09-09T12:00:00.000Z",
    timeZone: "UTC",
    queryAt: "2026-09-09T12:00:00.000Z",
    totals,
    cost,
    providers: [{ key: "codex", label: "Codex", providerKey: "codex", totals, cost }],
    models: [
      { key: "codex/gpt-5.6-luna", label: "gpt-5.6-luna", providerKey: "codex", totals, cost },
    ],
    days: [{ day: "2026-09-09", providerKey: "codex", totals, cost }],
    dailyTotals: [{ day: "2026-09-09", providerKey: "all", totals, cost }],
    coverage: [
      {
        sourceKind: "codex",
        sourceInstallationId: "local-1",
        status: "ready",
        scannedFileCount: 1,
        acceptedRecordCount: 2,
        omittedRecordCount: 0,
        truncated: false,
        hasMore: false,
        detail: "Local Codex sessions on this Mac.",
      },
    ],
  });
}

/** A cost where every request had a price from Octant's own estimate. */
function estimated(apiEstimateUsd: number): LocalUsageHistoryResponse["cost"] {
  return { apiEstimateUsd, pricedRecordCount: 2, unpricedRecordCount: 0 };
}
/** A cost where no request had a price from anybody. */
const UNPRICED: LocalUsageHistoryResponse["cost"] = {
  pricedRecordCount: 0,
  unpricedRecordCount: 2,
};

function billingHistory(): LocalUsageHistoryResponse {
  const base = history();
  const cost = {
    ...base.cost,
    providerRecordedUsd: 87.65,
    providerRecordedRecordCount: 1,
    cacheSavingsUsd: -6.78,
    cacheSavingsRecordCount: 1,
    pricingReferences: [{ source: "https://rates.example/private-plan", revision: "contract-47" }],
  };
  return decodeLocalUsageHistoryResponse({
    ...base,
    cost,
    providers: base.providers.map((row) => ({ ...row, cost })),
    models: base.models.flatMap((row) => [
      {
        ...row,
        key: "first",
        label: "first",
        totals: { ...row.totals, totalTokens: 900 },
        cost: { ...cost, providerRecordedUsd: 12.34 },
      },
      {
        ...row,
        key: "second",
        label: "second",
        totals: { ...row.totals, totalTokens: 300 },
        cost: { ...cost, providerRecordedUsd: 75.31 },
      },
    ]),
    days: base.days.map((row) => ({ ...row, cost })),
    dailyTotals: base.dailyTotals.map((row) => ({ ...row, cost })),
    coverage: base.coverage.map((source) => ({ ...source, detail: "Plan balance 4567" })),
  });
}

function expectBillingHidden() {
  // Include collapsed disclosures, SVG attributes and any open popover in a portal.
  expect(document.body.innerHTML).not.toMatch(
    /\$|USD|87\.65|75\.31|85\.9%|rates\.example|private-plan|contract-47|4567|requests priced|without pricing|costs unknown|cost only|Estimate only|Cache savings|Cost source|About these costs|API-equivalent estimate|Provider-recorded cost|of cost|cost unavailable/i,
  );
  expect(screen.queryByRole("columnheader", { name: /Cost/ })).toBeNull();
}

describe("Local provider usage history", () => {
  it("removes cost geometry, rankings, pricing details and an open explanation without changing the reading", async () => {
    const data = billingHistory();
    const original = JSON.stringify(data);
    const client = { load: vi.fn(async () => data) };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ProviderUsageHistoryWorkspace client={client} />
      </SettingsDisplayMaskContext>
    );
    const { container, rerender } = render(pane(false));
    await screen.findByRole("heading", { name: "$1.25" });
    await choosePeriod("Last 7 days");
    await userEvent.click(await screen.findByRole("button", { name: "Recorded cost" }));
    expect(screen.getByRole("heading", { name: "$87.65" })).toBeVisible();
    expect(screen.getByText("-$6.78")).toBeVisible();
    const models = () => within(screen.getByRole("table", { name: "Usage by model" }));
    expect(models().getAllByRole("row")[1]).toHaveTextContent(/Second.*85.9%/);
    const day = screen.getByRole("img", { name: /Sep 9.*Codex \$87.65/ });
    act(() => day.focus());
    expect(container.querySelector(".provider-history__readout")).toHaveTextContent("$87.65");
    await userEvent.click(screen.getByRole("button", { name: "About these costs" }));
    expect(await screen.findByText(/1 of 2 requests priced/)).toBeVisible();

    rerender(pane(true));
    expectBillingHidden();
    expect(screen.getByText("Costs hidden")).toBeVisible();
    expect(container.querySelector(".provider-history__chart > svg")).toBeNull();
    expect(screen.queryByText("View chart data")).toBeNull();
    expect(models().queryByRole("columnheader", { name: "Share" })).toBeNull();
    expect(models().getAllByRole("row")[1]).toHaveTextContent(/First.*900/);
    expect(screen.getByRole("combobox", { name: "Usage period" })).toHaveTextContent("Last 7 days");
    expect(screen.getByRole("combobox", { name: "Usage measure" })).toHaveTextContent("Cost");
    await userEvent.click(screen.getByRole("button", { name: "Day" }));
    expect(screen.getByRole("table", { name: "Usage by day" })).toHaveTextContent("1.2K");
    await userEvent.click(screen.getByText("Source coverage"));
    expect(screen.getByText("ready")).toBeVisible();
    expectBillingHidden();

    rerender(pane(false));
    expect(screen.getByRole("heading", { name: "$87.65" })).toBeVisible();
    expect(screen.getByRole("table", { name: "Usage by day" })).toHaveTextContent("$87.65");
    expect(screen.getByRole("link", { name: /contract-47/ })).toBeVisible();
    expect(screen.getByText(/Plan balance 4567/)).toBeVisible();
    expect(client.load).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(data)).toBe(original);
  });

  it("retains token readings and shares while masking secondary costs, including the open chart table", async () => {
    const data = billingHistory();
    const client = { load: vi.fn(async () => data) };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ProviderUsageHistoryWorkspace client={client} embedded />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(true));
    await screen.findByText("First");
    expectBillingHidden();
    await showTokens();
    const day = screen.getByRole("img", { name: /Sep 9.*Codex 1,200 tokens/ });
    act(() => day.focus());
    expect(screen.getByRole("heading", { name: "1.2K" })).toBeVisible();
    expect(screen.getByRole("list", { name: "Usage by provider" })).toHaveTextContent(
      "100% of tokens",
    );
    expect(screen.getByRole("table", { name: "Usage by model" })).toHaveTextContent("75.0%");
    expectBillingHidden();
    await userEvent.click(screen.getByText("View chart data"));
    const readings = () => screen.getByRole("table", { name: "Daily provider usage" });
    expect(readings()).toHaveTextContent("1,200");
    await userEvent.click(screen.getByRole("button", { name: "Day" }));
    expectBillingHidden();
    rerender(pane(false));
    expect(readings()).toHaveTextContent("$1.25");
    expect(screen.getByRole("table", { name: "Usage by day" })).toHaveTextContent("$1.25");
    expect(screen.getByRole("list", { name: "Usage by provider" })).toHaveTextContent(
      "100% of tokens · $1.25",
    );
    rerender(pane(true));
    expect(readings()).toHaveTextContent("1,200");
    expectBillingHidden();
    expect(client.load).toHaveBeenCalledOnce();
  });

  it("projects provider and model text before drawing token labels, glyphs and tooltips", async () => {
    const base = history();
    const providerKey = "custom-$56.78";
    const data = {
      ...base,
      providers: base.providers.map((row) => ({
        ...row,
        key: providerKey,
        providerKey,
        label: "Custom USD\n12.34",
      })),
      models: base.models.map((row) => ({ ...row, providerKey, label: "USD\n45.67/first" })),
      days: base.days.map((row) => ({ ...row, providerKey })),
      coverage: base.coverage.map((source) => ({ ...source, sourceKind: providerKey })),
    };
    render(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <ProviderUsageHistoryWorkspace client={{ load: async () => data }} />
      </SettingsDisplayMaskContext>,
    );
    await screen.findByText("First");
    await showTokens();
    const day = screen.getByRole("img", { name: /Sep 9.*Custom •••• 1,200 tokens/ });
    act(() => day.focus());
    expectBillingHidden();
    expect(document.body.innerHTML).not.toMatch(/12\.34|45\.67|56\.78/);
  });

  it("reports cached input as a share of total input rather than all processed tokens", async () => {
    render(
      <ProviderUsageHistoryWorkspace client={{ load: vi.fn().mockResolvedValue(history()) }} />,
    );
    expect(await screen.findByText("Input cache hit rate")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByText("Input cache hit rate").parentElement).toHaveTextContent("60%"),
    );
  });

  it("keeps the cache savings label on one line and marks its value as an estimate", async () => {
    render(
      <ProviderUsageHistoryWorkspace client={{ load: vi.fn().mockResolvedValue(history()) }} />,
    );
    await waitFor(() =>
      expect(screen.getByText("Cache savings").parentElement).toHaveTextContent("Estimate"),
    );
  });

  it("weights the cache hit rate by input tokens rather than averaging model percentages", async () => {
    const data = history();
    const model = data.models[0];
    if (model === undefined) throw new Error("Expected a fixture model");
    const models = [
      {
        ...model,
        key: "small",
        label: "Small",
        totals: {
          ...model.totals,
          inputTokens: 100,
          outputTokens: 0,
          totalTokens: 100,
          cacheReadInputTokens: 90,
          uncachedInputTokens: 10,
        },
      },
      {
        ...model,
        key: "large",
        label: "Large",
        totals: {
          ...model.totals,
          inputTokens: 900,
          outputTokens: 200,
          totalTokens: 1100,
          cacheReadInputTokens: 510,
          uncachedInputTokens: 390,
        },
      },
    ];
    render(
      <ProviderUsageHistoryWorkspace
        client={{ load: vi.fn().mockResolvedValue({ ...data, models }) }}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("Input cache hit rate").parentElement).toHaveTextContent("60%"),
    );
  });

  it("shows a measured zero cache hit rate when all input was uncached", async () => {
    const data = history();
    render(
      <ProviderUsageHistoryWorkspace
        client={{
          load: vi
            .fn()
            .mockResolvedValue({ ...data, totals: { ...data.totals, cacheReadInputTokens: 0 } }),
        }}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("Input cache hit rate").parentElement).toHaveTextContent("0%"),
    );
  });

  it.each([
    { cacheReadInputTokens: undefined },
    {
      componentCoverage: {
        ...history().totals.componentCoverage,
        cacheRead: { measured: 1, total: 2 },
      },
    },
    { inputTokens: 0, cacheReadInputTokens: 0 },
    { inputTokens: 100, cacheReadInputTokens: 200 },
  ])("leaves the cache hit rate out without a complete valid denominator: %j", async (totals) => {
    const data = history();
    render(
      <ProviderUsageHistoryWorkspace
        client={{
          load: vi.fn().mockResolvedValue({ ...data, totals: { ...data.totals, ...totals } }),
        }}
      />,
    );
    // The other figures are there; the one that cannot be given is not.
    expect(await screen.findByText("Processed tokens")).toBeVisible();
    expect(screen.queryByText("Input cache hit rate")).not.toBeInTheDocument();
  });

  it("inside Settings puts each reading in a kit section and adds no title of its own", async () => {
    render(
      <ProviderUsageHistoryWorkspace
        client={{ load: vi.fn().mockResolvedValue(history()) }}
        embedded
      />,
    );
    await screen.findByRole("heading", { name: /\$|K|—/ });

    for (const name of ["Usage overview", "Token totals", "Usage breakdown"]) {
      expect(screen.getByRole("region", { name })).toHaveClass("settings-card-section--open");
    }
    expect(screen.queryByRole("heading", { name: "Usage" })).toBeNull();
    // The breakdown is labelled once, by its section, with the switch on that line.
    expect(screen.getAllByRole("heading", { name: "Breakdown" })).toHaveLength(1);
    expect(screen.getByRole("group", { name: "Breakdown by" })).toBeVisible();
  });

  it("continues a partial import and replaces its subtotal with the completed reading", async () => {
    const partial = history();
    const complete = { ...history(), totals: { ...history().totals, totalTokens: 2400 } };
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        ...partial,
        coverage: partial.coverage.map((source) => ({
          ...source,
          status: "partial",
          hasMore: true,
        })),
      })
      .mockResolvedValue(complete);
    render(<ProviderUsageHistoryWorkspace client={{ load }} />);
    await showTokens();
    expect(await screen.findByRole("heading", { name: "2.4K" })).toBeVisible();
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("counts the sessions read so far while the import is still adding them", async () => {
    const partial = history();
    const continuation = new Promise<LocalUsageHistoryResponse>(() => undefined);
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        ...partial,
        coverage: partial.coverage.map((source) => ({
          ...source,
          status: "partial",
          hasMore: true,
        })),
      })
      .mockImplementationOnce(() => continuation);
    render(<ProviderUsageHistoryWorkspace client={{ load }} />);

    expect(await screen.findByText(/sessions so far/)).toBeVisible();
  });

  /** The scale's figures from the foot up. The baseline is zero and has none. */
  const scale = (container: HTMLElement) =>
    [...container.querySelectorAll(".usage-scale__figure")].map((figure) => figure.textContent);

  it("plots only reported days and distinguishes a missing report from a measured zero on focus", async () => {
    const base = history();
    const days = base.days.flatMap((row) => [
      { ...row, day: "2026-09-07", cost: estimated(0) },
      { ...row, day: "2026-09-09" },
    ]);
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => ({ ...base, days }) }} />,
    );

    expect(await screen.findByText("2 days reported · Sep 7 – Sep 9")).toBeVisible();
    // The zero is a line of its own, the missing day only the dotted baseline.
    expect(container.querySelectorAll(".provider-history__bar")).toHaveLength(2);
    expect(container.querySelectorAll(".provider-history__segment")).toHaveLength(1);
    expect(container.querySelectorAll(".provider-history__zero")).toHaveLength(1);
    const latest = screen.getByRole("img", { name: /Sep 9.*Codex \$1\.25/ });
    act(() => latest.focus());
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("img", { name: /Sep 8.*No report/ })).toHaveFocus();
    expect(container.querySelector(".provider-history__readout")).toHaveTextContent("No report");
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("img", { name: /Sep 7.*Codex \$0\.00/ })).toHaveFocus();
    expect(scale(container)).toEqual(["$0.50", "$1", "$1.50"]);
  });

  /** The history with a row a day for each provider named, at the cost given. */
  const stacked = (day: string, costs: Readonly<Record<string, number>>) => {
    const base = history();
    const row = base.days[0];
    const provider = base.providers[0];
    if (row === undefined || provider === undefined) throw new Error("Expected a fixture day");
    return decodeLocalUsageHistoryResponse({
      ...base,
      providers: Object.keys(costs).map((key) => ({
        ...provider,
        key,
        label: key,
        providerKey: key,
      })),
      days: Object.entries(costs).map(([providerKey, apiEstimateUsd]) => ({
        ...row,
        day,
        providerKey,
        cost: { ...row.cost, apiEstimateUsd },
      })),
    });
  };
  /** Each part of the bars, with the rows of dots under it and its own. */
  const segments = (container: HTMLElement) =>
    [...container.querySelectorAll(".provider-history__segment")].map((segment) => {
      const [foot, rows] = (segment.getAttribute("data-rows") ?? "").split("+").map(Number);
      return { series: segment.getAttribute("data-series"), foot, rows };
    });
  type DayCosts = Readonly<Record<string, LocalUsageHistoryResponse["cost"]>>;
  /** The history with each day's cost for every provider that reported it. */
  const pricedDays = (
    providers: ReadonlyArray<string>,
    costs: Readonly<Record<string, DayCosts>>,
    total: LocalUsageHistoryResponse["cost"] = estimated(1.25),
  ) => {
    const base = history();
    const row = base.days[0];
    const provider = base.providers[0];
    if (row === undefined || provider === undefined) throw new Error("Expected a fixture day");
    return decodeLocalUsageHistoryResponse({
      ...base,
      cost: total,
      providers: providers.map((key) => ({ ...provider, key, label: key, providerKey: key })),
      days: Object.entries(costs).flatMap(([day, reports]) =>
        Object.entries(reports).map(([providerKey, cost]) => ({ ...row, day, providerKey, cost })),
      ),
    });
  };
  /** A day of September as its mark names it. */
  const reading = (day: number) =>
    screen
      .getByRole("img", { name: new RegExp(`^Sep ${String(day)}:`) })
      .getAttribute("aria-label");
  /** What stands on the baseline for each day that somebody reported. */
  const marks = (container: HTMLElement) =>
    [...container.querySelectorAll(".provider-history__bar")].map((bar) => ({
      zero: bar.querySelectorAll(".provider-history__zero").length,
      parts: bar.querySelectorAll(".provider-history__segment").length,
      open: bar.querySelectorAll(".provider-history__open-end").length,
    }));

  it("stacks a day's providers in one fixed order from the baseline, in whole rows of dots", async () => {
    // Listed the other way round, they stack the same.
    const data = stacked("2026-09-09", { opencode: 1, "claude-code": 2, codex: 3 });
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => data }} />,
    );
    await screen.findByText("1 day reported · Sep 9");
    const drawn = segments(container);
    expect(drawn.map(({ series }) => series)).toEqual(["codex", "claude-code", "opencode"]);
    const [codex, claude, opencode] = drawn;
    if (codex === undefined || claude === undefined || opencode === undefined) {
      throw new Error("Expected three parts");
    }
    expect(codex.foot).toBe(0);
    expect(claude.foot).toBe(codex.rows);
    expect(opencode.foot).toBe((claude.foot ?? 0) + (claude.rows ?? 0));
    // The scale covers the day's total, not its largest provider, and the three
    // parts are as tall together as the total is.
    expect(scale(container).at(-1)).toBe("$6");
    expect((opencode.foot ?? 0) + (opencode.rows ?? 0)).toBe(USAGE_PLOT_HEIGHT / DOT_GRID.pitch);
  });

  it("keeps a provider's colour when another leaves the period, and folds the rest into Other", async () => {
    const seriesOf = (container: HTMLElement) =>
      [...container.querySelectorAll(".provider-history__providers li")].map((row) => [
        row.querySelector(".provider-history__provider-name")?.textContent,
        row.querySelector(".provider-history__swatch")?.getAttribute("data-series"),
      ]);
    const alone = render(
      <ProviderUsageHistoryWorkspace
        client={{ load: async () => stacked("2026-09-09", { "claude-code": 2 }) }}
      />,
    );
    await screen.findByText("1 day reported · Sep 9");
    expect(seriesOf(alone.container)).toEqual([["Claude Code", "claude-code"]]);
    expect(screen.queryByText(/^Other:/)).toBeNull();
    alone.unmount();

    const { container } = render(
      <ProviderUsageHistoryWorkspace
        client={{
          load: async () =>
            stacked("2026-09-09", { zeta: 1, codex: 1, "claude-code": 2, alpha: 1 }),
        }}
      />,
    );
    await screen.findByText("1 day reported · Sep 9");
    expect(seriesOf(container)).toEqual([
      ["zeta", "other"],
      ["Codex", "codex"],
      ["Claude Code", "claude-code"],
      ["alpha", "other"],
    ]);
    expect(segments(container).map(({ series }) => series)).toEqual([
      "codex",
      "claude-code",
      "other",
    ]);
    expect(screen.getByText(/Other: zeta, alpha/)).toBeVisible();
    // A reading still names every provider.
    expect(screen.getByRole("img", { name: /zeta \$1\.00.*alpha \$1\.00/ })).toBeVisible();
  });

  it("draws a provider's part and its dot in the provider's own hue, and none for the rest", async () => {
    const costs = { codex: 1, "claude-code": 1, opencode: 1, "oh-my-pi": 1, pi: 1, zeta: 1 };
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => stacked("2026-09-09", costs) }} />,
    );
    await screen.findByText("1 day reported · Sep 9");
    const hues = (selector: string) =>
      [...container.querySelectorAll<HTMLElement>(selector)].map((mark) => [
        mark.dataset.series,
        mark.style.getPropertyValue("--usage-series-hue"),
      ]);
    const own = ["codex", "claude", "opencode", "oh-my-pi", "pi"].map(providerHistoryColorForKind);
    expect(own).not.toContain(undefined);
    expect(hues(".provider-history__segment")).toEqual(
      HISTORY_SERIES_ORDER.map((series, index) => [series, own[index] ?? ""]),
    );
    expect(hues(".provider-history__swatch")).toEqual(hues(".provider-history__segment"));
    // Every part has a check of its own to be drawn with, in the same hue.
    expect(hues("pattern")).toEqual(hues(".provider-history__segment"));
    for (const segment of container.querySelectorAll<HTMLElement>(".provider-history__segment")) {
      const id = /^url\(#(.+)\)$/.exec(segment.style.getPropertyValue("--usage-series-check"))?.[1];
      expect(container.querySelector(`pattern[id="${id}"]`)).toHaveAttribute(
        "data-series",
        segment.dataset.series,
      );
    }
  });

  it("marks the day being read and sets the others back", async () => {
    const base = history();
    const days = base.days.flatMap((row) => [
      { ...row, day: "2026-09-08" },
      { ...row, day: "2026-09-09" },
    ]);
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => ({ ...base, days }) }} />,
    );
    const latest = await screen.findByRole("img", { name: /Sep 9.*Codex/ });
    const quiet = () =>
      [...container.querySelectorAll(".provider-history__bar")].map((bar) =>
        bar.getAttribute("data-quiet"),
      );
    expect(quiet()).toEqual([null, null]);
    act(() => latest.focus());
    expect(quiet()).toEqual(["true", null]);
    expect(container.querySelector(".provider-history__reading")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(quiet()).toEqual([null, null]);
  });

  it("marks the edges of the requested range in the reporting time zone", async () => {
    const data = decodeLocalUsageHistoryResponse({
      ...history(),
      timeZone: "America/Los_Angeles",
      from: "2026-09-09T06:00:00.000Z",
      to: "2026-09-11T06:00:00.000Z",
    });
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => data }} />,
    );
    expect(await screen.findByText("1 day reported · Sep 9")).toBeVisible();
    // Each run of days with no report is a stretch of the baseline, not a block.
    const gaps = [...container.querySelectorAll("line.provider-history__gap")];
    expect(gaps).toHaveLength(2);
    for (const gap of gaps) expect(gap.getAttribute("y1")).toBe(gap.getAttribute("y2"));
    expect(screen.getByRole("img", { name: /Sep 8.*No report/ })).toBeVisible();
    expect(screen.getByRole("img", { name: /Sep 10.*No report/ })).toBeVisible();
    expect(screen.queryByRole("img", { name: /Sep 11/ })).toBeNull();
    expect(screen.getByRole("img", { name: /Sep 9.*Codex/ })).toHaveAttribute("tabindex", "0");
  });

  it("distinguishes an unpriced report from a missing provider on the same date", async () => {
    const base = history();
    const row = base.days[0];
    const provider = base.providers[0];
    if (row === undefined || provider === undefined) throw new Error("Expected a fixture day");
    const providers = [
      provider,
      { ...provider, key: "claude-code", label: "Claude Code", providerKey: "claude-code" },
    ];
    const days = [
      { ...row, day: "2026-09-08", cost: { pricedRecordCount: 0, unpricedRecordCount: 1 } },
      { ...row, day: "2026-09-09" },
      { ...row, day: "2026-09-09", providerKey: "claude-code" },
    ];
    render(
      <ProviderUsageHistoryWorkspace
        client={{ load: async () => ({ ...base, days, providers }) }}
      />,
    );
    expect(
      await screen.findByRole("img", { name: /Sep 8.*Codex Unavailable.*Claude Code No report/ }),
    ).toBeVisible();
    expect(screen.getByRole("img", { name: /Sep 9.*Codex \$1\.25/ })).toBeVisible();
    await showTokens();
    expect(
      screen.getByRole("img", { name: /Sep 8.*Codex 1,200.*Claude Code No report/ }),
    ).toBeVisible();
  });

  it("marks a day whose cost is only partly known, and draws a zero only where everybody gave one", async () => {
    const data = pricedDays(["codex", "claude-code"], {
      "2026-09-05": { codex: estimated(0), "claude-code": estimated(0) },
      "2026-09-06": { codex: estimated(0), "claude-code": UNPRICED },
      "2026-09-07": { codex: UNPRICED, "claude-code": UNPRICED },
      "2026-09-08": { codex: estimated(1.25), "claude-code": UNPRICED },
      "2026-09-09": { codex: estimated(1.25) },
    });
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => data }} />,
    );
    await screen.findByText("5 days reported · Sep 5 – Sep 9");
    expect(reading(5)).toBe("Sep 5: Codex $0.00 · Claude Code $0.00");
    expect(reading(6)).toBe("Sep 6: Codex $0.00 · Claude Code Unavailable · Some costs unknown");
    expect(reading(7)).toBe(
      "Sep 7: Codex Unavailable · Claude Code Unavailable · Some costs unknown",
    );
    expect(reading(8)).toBe("Sep 8: Codex $1.25 · Claude Code Unavailable · Some costs unknown");
    // A provider that did nothing that day leaves nothing out of the sum.
    expect(reading(9)).toBe("Sep 9: Codex $1.25 · Claude Code No report");
    expect(marks(container)).toEqual([
      { zero: 1, parts: 0, open: 0 },
      { zero: 0, parts: 0, open: 1 },
      { zero: 0, parts: 0, open: 1 },
      { zero: 0, parts: 1, open: 1 },
      { zero: 0, parts: 1, open: 0 },
    ]);
    // It goes on from the top of what is known, and dissolves instead of ending.
    const partly = container.querySelectorAll(".provider-history__bar")[3];
    const [known] = segments(container);
    const openAt = /translate\(\S+ (\d+)\)/.exec(
      partly?.querySelector(".provider-history__open-end")?.getAttribute("transform") ?? "",
    )?.[1];
    const base = /translate\(\S+ (\d+)\)/.exec(
      partly?.querySelector(".provider-history__segment")?.getAttribute("transform") ?? "",
    )?.[1];
    expect(Number(base) - Number(openAt)).toBe((known?.rows ?? 0) * DOT_GRID.pitch);
    // The legend names the mark as the chart draws it.
    expect(screen.getByText("Some costs unknown").querySelector("path")).toHaveClass(
      "provider-history__open-end",
    );

    await showTokens();
    expect(
      marks(container).every(({ zero, parts, open }) => zero === 0 && parts > 0 && open === 0),
    ).toBe(true);
    expect(screen.queryByText("Some costs unknown")).toBeNull();
  });

  it("marks a day with a request nobody has a price for, though its provider has one for the rest", async () => {
    const oneInTen = (usd: number) => ({
      ...estimated(usd),
      pricedRecordCount: 1,
      unpricedRecordCount: 9,
    });
    const data = pricedDays(["codex"], {
      "2026-09-07": { codex: oneInTen(0) },
      "2026-09-08": { codex: oneInTen(1.25) },
      "2026-09-09": { codex: estimated(2.5) },
    });
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => data }} />,
    );
    await screen.findByText("3 days reported · Sep 7 – Sep 9");
    expect(reading(7)).toBe("Sep 7: Codex $0.00 · Some costs unknown");
    expect(reading(8)).toBe("Sep 8: Codex $1.25 · Some costs unknown");
    expect(reading(9)).toBe("Sep 9: Codex $2.50");
    expect(marks(container)).toEqual([
      { zero: 0, parts: 0, open: 1 },
      { zero: 0, parts: 1, open: 1 },
      { zero: 0, parts: 1, open: 0 },
    ]);
    expect(container.querySelector(".provider-history__open")).toHaveTextContent(
      "Some costs unknown",
    );
    await userEvent.click(screen.getByText("View chart data"));
    const costs = within(screen.getByRole("table", { name: "Daily provider usage" }))
      .getAllByRole("row")
      .map((row) => row.lastElementChild?.textContent);
    expect(costs).toEqual([
      "Cost (USD)",
      "$0.00Some costs unknown",
      "$1.25Some costs unknown",
      "$2.50",
    ]);
  });

  it("names the other kind of cost where that is the one a provider has, and calls nothing unknown", async () => {
    const recorded = (providerRecordedUsd: number) => ({
      providerRecordedUsd,
      pricedRecordCount: 2,
      unpricedRecordCount: 0,
    });
    const data = pricedDays(
      ["codex", "opencode"],
      {
        "2026-09-06": { codex: estimated(0), opencode: recorded(2) },
        "2026-09-07": { opencode: recorded(0) },
        "2026-09-08": { codex: estimated(1.25) },
        "2026-09-09": { codex: estimated(1.25), opencode: recorded(3.5) },
      },
      { ...estimated(2.5), ...recorded(5.5), pricedRecordCount: 12 },
    );
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => data }} />,
    );
    await screen.findByText("4 days reported · Sep 6 – Sep 9");
    const costs = () =>
      within(screen.getByRole("table", { name: "Daily provider usage" }))
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.lastElementChild?.textContent);
    expect(reading(6)).toBe("Sep 6: Codex $0.00 · OpenCode Recorded cost only");
    expect(reading(7)).toBe("Sep 7: Codex No report · OpenCode Recorded cost only");
    expect(reading(8)).toBe("Sep 8: Codex $1.25 · OpenCode No report");
    expect(reading(9)).toBe("Sep 9: Codex $1.25 · OpenCode Recorded cost only");
    // A day whose cost is in the other view is empty here: neither unknown nor free.
    expect(marks(container)).toEqual([
      { zero: 0, parts: 0, open: 0 },
      { zero: 0, parts: 0, open: 0 },
      { zero: 0, parts: 1, open: 0 },
      { zero: 0, parts: 1, open: 0 },
    ]);
    await userEvent.click(screen.getByText("View chart data"));
    const other = "Recorded cost only";
    expect(costs()).toEqual(["$0.00", other, other, "$1.25", "$1.25", other]);
    expect(screen.queryByText("Some costs unknown")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Recorded cost" }));
    expect(reading(6)).toBe("Sep 6: Codex Estimate only · OpenCode $2.00");
    expect(reading(7)).toBe("Sep 7: Codex No report · OpenCode $0.00");
    expect(reading(8)).toBe("Sep 8: Codex Estimate only · OpenCode No report");
    expect(reading(9)).toBe("Sep 9: Codex Estimate only · OpenCode $3.50");
    expect(marks(container)).toEqual([
      { zero: 0, parts: 1, open: 0 },
      { zero: 1, parts: 0, open: 0 },
      { zero: 0, parts: 0, open: 0 },
      { zero: 0, parts: 1, open: 0 },
    ]);
    const estimate = "Estimate only";
    expect(costs()).toEqual([estimate, "$2.00", "$0.00", estimate, estimate, "$3.50"]);
    expect(screen.queryByText("Some costs unknown")).toBeNull();
  });

  it("keeps the title to its days and says what the marks mean on a line under the plot", async () => {
    const data = pricedDays(["codex", "zeta", "alpha"], {
      "2026-09-07": { codex: estimated(1.25), zeta: UNPRICED, alpha: estimated(1) },
      "2026-09-09": { codex: estimated(1.25) },
    });
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => data }} />,
    );
    await screen.findByText("2 days reported · Sep 7 – Sep 9");
    expect(container.querySelector(".provider-history__chart figcaption")?.textContent).toBe(
      "Daily cost2 days reported · Sep 7 – Sep 9",
    );
    const legend = container.querySelector(".provider-history__legend");
    expect([...(legend?.children ?? [])].map((mark) => mark.textContent?.trim())).toEqual([
      "No report",
      "Some costs unknown",
      "Other: zeta, alpha",
    ]);
    expect(legend?.previousElementSibling).toBe(
      container.querySelector(".provider-history__chart > svg"),
    );
    // Nothing is read yet, so the line above the plot is empty and keeps its place.
    const readout = container.querySelector(".provider-history__readout");
    expect(readout).toBeEmptyDOMElement();
    act(() => screen.getByRole("img", { name: /Sep 9/ }).focus());
    expect(readout).toHaveTextContent("Sep 9");
    await userEvent.keyboard("{Escape}");
    expect(readout).toBeEmptyDOMElement();
  });

  it("draws no legend where every day is reported and priced", async () => {
    const data = decodeLocalUsageHistoryResponse({
      ...pricedDays(["codex"], {
        "2026-09-08": { codex: estimated(1.25) },
        "2026-09-09": { codex: estimated(2.5) },
      }),
      from: "2026-09-08T12:00:00.000Z",
    });
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => data }} />,
    );
    await screen.findByText("2 days reported · Sep 8 – Sep 9");
    expect(container.querySelector(".provider-history__legend")).toBeNull();
  });

  it("the chart's per-day readout is reachable by keyboard", async () => {
    const base = history();
    const days = base.days.flatMap((row) => [
      { ...row, day: "2026-09-08" },
      { ...row, day: "2026-09-09" },
    ]);
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => ({ ...base, days }) }} />,
    );
    const latest = await screen.findByRole("img", { name: /Sep 9.*Codex \$1\.25/ });
    const earlier = screen.getByRole("img", { name: /Sep 8.*Codex \$1\.25/ });
    // One tab stop for the whole plot; the arrow keys walk the days.
    expect(latest).toHaveAttribute("tabindex", "0");
    expect(earlier).toHaveAttribute("tabindex", "-1");

    act(() => latest.focus());
    const readout = () => container.querySelector(".provider-history__readout");
    expect(readout()).toHaveTextContent("Sep 9");
    await userEvent.keyboard("{ArrowLeft}");
    expect(earlier).toHaveFocus();
    expect(readout()).toHaveTextContent("Sep 8");
    expect(readout()).toHaveTextContent("Codex $1.25");
    await userEvent.keyboard("{End}");
    expect(latest).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(readout()).not.toHaveTextContent("Sep 9");
  });

  it("a provider row reads its share of cost and its tokens", async () => {
    const base = history();
    const provider = base.providers[0];
    if (provider === undefined) throw new Error("Expected a fixture provider");
    const providers = [
      { ...provider, cost: { ...provider.cost, apiEstimateUsd: 0.7875 } },
      {
        ...provider,
        key: "claude-code",
        label: "claude-code",
        providerKey: "claude-code",
        cost: { pricedRecordCount: 0, unpricedRecordCount: 2 },
      },
    ];
    render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => ({ ...base, providers }) }} />,
    );
    const list = await screen.findByRole("list", { name: "Usage by provider" });
    const rows = within(list).getAllByRole("listitem");
    await waitFor(() => expect(rows[0]).toHaveTextContent("63% of cost · 1.2K tokens"));
    expect(rows[1]).toHaveTextContent("Share unavailable · 1.2K tokens");
    await chooseMeasure("Tokens");
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("100% of tokens · $0.79");
  });

  for (const [providerKey, name] of [
    ["pi", "Pi"],
    ["oh-my-pi", "Oh My Pi"],
    ["opencode", "OpenCode"],
  ] as const) {
    it(`names ${name} in Spending`, async () => {
      const base = history();
      const provider = base.providers[0];
      if (provider === undefined) throw new Error("Expected a fixture provider");
      const providers = [{ ...provider, key: providerKey, label: providerKey, providerKey }];
      render(
        <ProviderUsageHistoryWorkspace client={{ load: async () => ({ ...base, providers }) }} />,
      );
      const list = await screen.findByRole("list", { name: "Usage by provider" });
      await waitFor(() => expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent(name));
    });
  }

  it("splits tokens into one bar and names what no source broke down", async () => {
    render(<ProviderUsageHistoryWorkspace client={{ load: async () => history() }} />);
    const bar = await screen.findByRole("img", {
      name: "Tokens by type: Input 400, Cache read 600, Output 200",
    });
    expect(bar.querySelectorAll(".dot-meter__part")).toHaveLength(3);
    // The fixture measures no cache write, which is unknown and never zero.
    expect(screen.getByRole("list", { name: "Token types" })).toHaveTextContent(
      "Cache writeNot reported",
    );
  });

  it("counts input a source did not break down as its own part of the bar", async () => {
    const base = history();
    const totals = {
      ...base.totals,
      componentCoverage: {
        ...base.totals.componentCoverage,
        cacheRead: { measured: 1, total: 2 },
      },
      cacheReadInputTokens: 200,
    };
    render(<ProviderUsageHistoryWorkspace client={{ load: async () => ({ ...base, totals }) }} />);
    expect(
      await screen.findByRole("img", {
        name: "Tokens by type: Input 400, Cache read 200, Input not broken down 400, Output 200",
      }),
    ).toBeVisible();
    expect(screen.getByRole("list", { name: "Token types" })).toHaveTextContent(
      "1 of 2 requests measured",
    );
  });

  it("says how many requests measured a token type whose total is withheld", async () => {
    const base = history();
    // The host publishes a type's total only when every request measured it.
    const { cacheReadInputTokens: _withheld, ...partial } = base.totals;
    const totals = {
      ...partial,
      componentCoverage: { ...partial.componentCoverage, cacheRead: { measured: 1, total: 2 } },
    };
    render(<ProviderUsageHistoryWorkspace client={{ load: async () => ({ ...base, totals }) }} />);
    const types = await screen.findByRole("list", { name: "Token types" });
    expect(types).toHaveTextContent("Cache read1 of 2 requests measured");
    expect(types).not.toHaveTextContent("Unavailable");
    // A type no request measured has no count to report.
    expect(types).not.toHaveTextContent("0 of 2 requests measured");
  });

  it("keeps sub-cent costs apart on the chart's ticks and readout", async () => {
    const base = history();
    const cost = { ...base.cost, apiEstimateUsd: 0.0011475 };
    const days = base.days.map((row) => ({ ...row, cost }));
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => ({ ...base, days }) }} />,
    );
    expect(await screen.findByRole("img", { name: /Sep 9.*Codex \$0\.0011/ })).toBeVisible();
    expect(scale(container)).toEqual(["$0.0005", "$0.001", "$0.0015"]);
  });

  it("orders models by the selected measure, each with its share and no rank or bar", async () => {
    const base = history();
    const model = base.models[0];
    if (model === undefined) throw new Error("Expected a fixture model");
    const models = [
      { ...model, key: "small", label: "small", cost: { ...model.cost, apiEstimateUsd: 0.25 } },
      { ...model, key: "large", label: "large", cost: { ...model.cost, apiEstimateUsd: 1 } },
    ];
    const { container } = render(
      <ProviderUsageHistoryWorkspace client={{ load: async () => ({ ...base, models }) }} />,
    );
    const table = await screen.findByRole("table", { name: "Usage by model" });
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(3));
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent(/Large.*80\.0%/);
    expect(rows[2]).toHaveTextContent(/Small.*20\.0%/);
    expect(rows[1]?.textContent).not.toMatch(/^\d/);
    expect(container.querySelector(".provider-history__share-fill")).toBeNull();
  });

  it("names each model in words, with its id in the tooltip", async () => {
    render(<ProviderUsageHistoryWorkspace client={{ load: async () => history() }} />);
    const table = await screen.findByRole("table", { name: "Usage by model" });
    const name = await within(table).findByText("GPT 5.6 Luna");
    expect(name.closest("[title]")).toHaveAttribute("title", "gpt-5.6-luna");
    expect(within(table).queryByText("gpt-5.6-luna")).toBeNull();
  });

  it("keeps the explanatory sentences behind an info mark", async () => {
    render(<ProviderUsageHistoryWorkspace client={{ load: async () => history() }} />);
    await screen.findByRole("heading", { name: "$1.25" });
    expect(screen.queryByText(/not a subscription invoice/)).toBeNull();
    expect(screen.queryByText(/Local provider history · this computer/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "About these costs" }));
    expect(await screen.findByText(/not a subscription invoice/)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "About this history" }));
    expect(await screen.findByText(/Local provider history · this computer/)).toBeVisible();
  });

  it("opens at the host's last reading and keeps it until the fresh read completes", async () => {
    const lastRead = { ...history(), fromLastRead: true };
    const scanning = {
      ...history(),
      totals: { ...history().totals, totalTokens: 300 },
      coverage: history().coverage.map((source) => ({
        ...source,
        status: "partial" as const,
        hasMore: true,
      })),
    };
    const complete = { ...history(), totals: { ...history().totals, totalTokens: 2400 } };
    let finishScan: (value: LocalUsageHistoryResponse) => void = () => undefined;
    const scanningRead = new Promise<LocalUsageHistoryResponse>((resolve) => {
      finishScan = resolve;
    });
    let finishComplete: (value: LocalUsageHistoryResponse) => void = () => undefined;
    const completeRead = new Promise<LocalUsageHistoryResponse>((resolve) => {
      finishComplete = resolve;
    });
    const load = vi
      .fn()
      .mockResolvedValueOnce(lastRead)
      .mockImplementationOnce(() => scanningRead)
      .mockImplementationOnce(() => completeRead);
    render(<ProviderUsageHistoryWorkspace client={{ load }} />);
    await showTokens();
    expect(load.mock.calls[0]?.[0]).toMatchObject({ preferLastRead: true });
    expect(await screen.findByRole("heading", { name: "1.2K" })).toBeVisible();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(load.mock.calls[1]?.[0]).not.toHaveProperty("preferLastRead");
    await act(async () => {
      finishScan(scanning);
    });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(3));
    // The unfinished scan's subtotal never replaces the last completed reading.
    expect(screen.getByRole("heading", { name: "1.2K" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "300" })).toBeNull();
    await act(async () => {
      finishComplete(complete);
    });
    expect(await screen.findByRole("heading", { name: "2.4K" })).toBeVisible();
  });

  it("labels a failed continuation as incomplete rather than a successful reading", async () => {
    const partial = history();
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        ...partial,
        coverage: partial.coverage.map((source) => ({
          ...source,
          status: "partial",
          hasMore: true,
        })),
      })
      .mockRejectedValue(new Error("offline"));
    render(<ProviderUsageHistoryWorkspace client={{ load }} />);
    expect(
      await screen.findByText("Import failed. Partial readings are shown; see source coverage."),
    ).toBeVisible();
    await showTokens();
    expect(screen.getByRole("heading", { name: "1.2K" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh provider history" })).toBeEnabled();
  });
  it("retains the selected range and tokens through a failed refresh and recovers on retry", async () => {
    const load = vi.fn().mockResolvedValue(history());
    render(<ProviderUsageHistoryWorkspace client={{ load }} />);
    await showTokens();
    await choosePeriod("Last 7 days");
    expect(await screen.findByRole("heading", { name: "1.2K" })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh provider history" })).toBeEnabled(),
    );
    load.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh provider history" }));
    expect(
      await screen.findByText("Refresh failed. Last successful readings are shown."),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "1.2K" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Usage measure" })).toHaveTextContent("Tokens");
    expect(screen.getByRole("combobox", { name: "Usage period" })).toHaveTextContent("Last 7 days");
    fireEvent.click(screen.getByRole("button", { name: "Refresh provider history" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Refresh failed. Last successful readings are shown."),
      ).not.toBeInTheDocument(),
    );
    expect(await screen.findByRole("heading", { name: "1.2K" })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh provider history" })).toBeEnabled(),
    );
  });

  it("explains when no supported history reader is enabled", async () => {
    const empty = history();
    const onOpenProviders = vi.fn();
    render(
      <ProviderUsageHistoryWorkspace
        embedded
        onOpenProviders={onOpenProviders}
        client={{
          load: async () => ({
            ...empty,
            coverage: [],
            providers: [],
            models: [],
            days: [],
            dailyTotals: [],
            totals: { ...empty.totals, requestCount: 0, sessionCount: 0, totalTokens: 0 },
          }),
        }}
      />,
    );
    // The empty line holds what would change it.
    const line = await screen.findByText(/^No usage in this period\./);
    expect(line).toBeVisible();
    await userEvent.setup().click(screen.getByRole("button", { name: "Open Providers & Models" }));
    expect(onOpenProviders).toHaveBeenCalledOnce();
  });
  it("says once that nothing was used in the period, rather than an Unavailable figure over empty tables", async () => {
    const empty = history();
    render(
      <ProviderUsageHistoryWorkspace
        client={{
          load: async () => ({
            ...empty,
            providers: [],
            models: [],
            days: [],
            dailyTotals: [],
            cost: { pricedRecordCount: 0, unpricedRecordCount: 0 },
            totals: { ...empty.totals, requestCount: 0, sessionCount: 0, totalTokens: 0 },
          }),
        }}
      />,
    );
    expect(await screen.findByText("No usage in this period")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Unavailable" })).not.toBeInTheDocument();
    expect(screen.queryByText("Processed tokens")).not.toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Usage by model" })).not.toBeInTheDocument();
    expect(screen.getByText("Source coverage")).toBeVisible();
  });
  it("says once that the history could not be read, with no empty totals or table", async () => {
    render(
      <ProviderUsageHistoryWorkspace
        client={{
          load: async () => {
            throw new Error("offline");
          },
        }}
      />,
    );
    expect(await screen.findByText("History could not be read.")).toBeVisible();
    // The notice carries its own way back.
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.queryByText("Loading activity…")).not.toBeInTheDocument();
    expect(screen.queryByText("Unavailable")).not.toBeInTheDocument();
    expect(screen.queryByText("Processed tokens")).not.toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Usage by model" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh provider history" })).toBeEnabled();
  });
  it("shows processed tokens and separates API estimates from unpriced activity", async () => {
    render(<ProviderUsageHistoryWorkspace client={{ load: async () => history() }} />);
    await showTokens();
    expect(await screen.findByRole("heading", { name: "1.2K" })).toBeVisible();
    expect(screen.getByRole("table", { name: "Usage by model" })).toBeVisible();
    await chooseMeasure("Cost");
    expect(screen.getByRole("heading", { name: "$1.25" })).toBeVisible();
    expect(screen.getByText(/1 request without pricing/)).toBeVisible();
    expect(screen.getByText(/API-equivalent estimate/)).toBeVisible();
    await userEvent.click(screen.getByText("View chart data"));
    expect(screen.getByRole("table", { name: "Daily provider usage" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Day" }));
    expect(screen.getByRole("table", { name: "Usage by day" })).toBeVisible();
  });

  it("does not replace a new range with a late result from the previous range", async () => {
    let resolveFirst: ((value: LocalUsageHistoryResponse) => void) | undefined;
    const first = new Promise<LocalUsageHistoryResponse>((resolve) => {
      resolveFirst = resolve;
    });
    const load = vi.fn().mockReturnValueOnce(first).mockResolvedValue(history());
    render(<ProviderUsageHistoryWorkspace client={{ load }} />);
    await choosePeriod("Last 7 days");
    await showTokens();
    expect(await screen.findByRole("heading", { name: "1.2K" })).toBeVisible();
    const obsolete = history();
    resolveFirst?.({ ...obsolete, totals: { ...obsolete.totals, totalTokens: 999999 } });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("heading", { name: "1M" })).not.toBeInTheDocument();
  });

  it("clears the previous host reading when the newly selected host fails", async () => {
    const original = { load: vi.fn().mockResolvedValue(history()) };
    const { rerender } = render(<ProviderUsageHistoryWorkspace client={original} />);
    await showTokens();
    expect(await screen.findByRole("heading", { name: "1.2K" })).toBeVisible();
    let rejectNext: ((reason: Error) => void) | undefined;
    const next = new Promise<LocalUsageHistoryResponse>((_resolve, reject) => {
      rejectNext = reject;
    });
    const replacement = { load: vi.fn().mockReturnValue(next) };
    rerender(<ProviderUsageHistoryWorkspace client={replacement} />);
    expect(screen.queryByRole("heading", { name: "1.2K" })).not.toBeInTheDocument();
    await act(async () => {
      rejectNext?.(new Error("Host unavailable"));
    });
    expect(screen.queryByRole("heading", { name: "1.2K" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Refresh/ })).toBeEnabled();
  });

  it("leaves an unknown cost out instead of presenting free usage", async () => {
    const data = history();
    render(
      <ProviderUsageHistoryWorkspace
        client={{
          load: async () => ({ ...data, cost: { pricedRecordCount: 0, unpricedRecordCount: 2 } }),
        }}
      />,
    );
    // With no price anywhere the page opens on what was counted.
    await screen.findByRole("heading", { name: "1.2K" });
    expect(screen.getByRole("combobox", { name: "Usage measure" })).toHaveTextContent("Tokens");
    await chooseMeasure("Cost");
    expect(screen.queryByText("Share unavailable", { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Unavailable" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "$0.00" })).not.toBeInTheDocument();
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });

  it("leads from a period without prices to what is left of the plan", async () => {
    const data = history();
    render(
      <ProviderUsageHistoryWorkspace
        client={{
          load: async () => ({ ...data, cost: { pricedRecordCount: 0, unpricedRecordCount: 2 } }),
        }}
        embedded
        limits={<section aria-label="Provider limits">Live limits body</section>}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "See plan limits" }));
    expect(screen.getByText("Live limits body")).toBeVisible();
  });

  it("splits the processed tokens by type once, under one set of names", async () => {
    render(
      <ProviderUsageHistoryWorkspace client={{ load: vi.fn().mockResolvedValue(history()) }} />,
    );
    await screen.findByRole("heading", { name: "$1.25" });
    expect(
      screen.getByRole("img", { name: "Tokens by type: Input 400, Cache read 600, Output 200" }),
    ).toBeVisible();
    expect(screen.queryByText("Cached input")).toBeNull();
    expect(screen.queryByText("Uncached input")).toBeNull();
  });

  it("switches to a dedicated Limits view and hides the history period controls while Limits is active", async () => {
    const user = userEvent.setup();
    render(
      <ProviderUsageHistoryWorkspace
        client={{ load: vi.fn().mockResolvedValue(history()) }}
        limits={<section aria-label="Provider limits">Live limits body</section>}
      />,
    );
    await screen.findByRole("heading", { name: "$1.25" });
    expect(screen.getByRole("combobox", { name: "Usage period" })).toBeVisible();
    expect(screen.queryByText("Live limits body")).toBeNull();

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Usage measure" }),
      "Limits",
    );
    expect(screen.getByText("Live limits body")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Usage period" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "$1.25" })).toBeNull();

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Usage measure" }),
      "Cost",
    );
    expect(await screen.findByRole("heading", { name: "$1.25" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Usage period" })).toBeVisible();
  });
});

describe("Provider usage history chart layout", () => {
  it("sizes only the plot svg, so the chart-data chevron keeps its own icon size", () => {
    const css = readFileSync(resolve(import.meta.dirname, "providerUsageHistory.css"), "utf8");
    // A bare `.provider-history__chart svg` also matched the disclosure's
    // chevron, stretching it to 100% by 240px and pushing the Overview card open.
    expect(css).not.toMatch(/\.provider-history__chart svg\b/);
    expect(css).toMatch(/\.provider-history__chart > svg \{\s*width: 100%;\s*height: 240px;/);
  });

  it("draws a zero, a gap and what is unknown of a day in forced colours too", () => {
    const css = readFileSync(resolve(import.meta.dirname, "providerUsageHistory.css"), "utf8");
    const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
    expect(forced).toMatch(
      /\.provider-history__zero,\s*\.provider-history__open-end \{\s*fill: CanvasText;/,
    );
    expect(forced).toMatch(/\.provider-history__gap \{\s*stroke: CanvasText;/);
  });

  it("keeps the plot still while a day is read, however long the reading is", () => {
    const css = readFileSync(resolve(import.meta.dirname, "providerUsageHistory.css"), "utf8");
    expect(css).toMatch(/\.provider-history__readout \{\s*height: 1lh;/);
  });

  it("checks the grey the rest share, in the chart and in their marks", () => {
    const css = readFileSync(resolve(import.meta.dirname, "providerUsageHistory.css"), "utf8");
    expect(css).toMatch(/--usage-series-color: var\(--usage-series-hue, var\(--oct-meta\)\);/);
    for (const mark of ["swatch", "segment"]) {
      expect(css).toMatch(
        new RegExp(`^\\.provider-history__${mark}\\[data-series="other"\\],`, "m"),
      );
    }
  });

  it("tells any two parts apart without hue, by the step of the ink or by the check", () => {
    const css = readFileSync(resolve(import.meta.dirname, "providerUsageHistory.css"), "utf8");
    const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
    const stepOf = (series: string) =>
      Number(
        new RegExp(`\\[data-series="${series}"\\][^{}]*\\{\\s*--usage-series-step: (\\d+)%;`).exec(
          css,
        )?.[1],
      );
    /** The parts a style checks beside Other, which is checked in every style. */
    const checkedIn = (source: string, mark: "swatch" | "segment") =>
      [
        ...(
          new RegExp(`\\.provider-history__${mark}:is\\(([^)]*)\\)`).exec(source)?.[1] ?? ""
        ).matchAll(/data-series="([^"]+)"/g),
      ].map((match) => match[1]);
    const checked = checkedIn(css, "segment");
    expect(checked).toHaveLength(2);
    // Mono and forced colours check the same parts, and so does each part's mark.
    for (const source of [css, forced]) {
      expect(checkedIn(source, "segment")).toEqual(checked);
      expect(checkedIn(source, "swatch")).toEqual(checked);
    }
    const looks = HISTORY_SERIES_ORDER.map((series) => ({
      series,
      step: stepOf(series),
      checked: series === "other" || checked.includes(series),
    }));
    for (const [index, one] of looks.entries()) {
      for (const mode of ["light", "dark"] as const) {
        const page = getDefaultToken("workspace", mode);
        const drawn = mixHex(page, getDefaultToken("text-strong", mode), one.step / 100);
        expect(contrastRatio(drawn, page), `${one.series} in ${mode}`).toBeGreaterThanOrEqual(3);
      }
      for (const two of looks.slice(index + 1)) {
        expect(
          one.checked !== two.checked || Math.abs(one.step - two.step) >= 24,
          `${one.series} and ${two.series}`,
        ).toBe(true);
      }
    }
  });
});
