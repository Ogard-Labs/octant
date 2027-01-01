import { UsageNamesProvider } from "./UsageName";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  UsageDashboardRequest,
  UsageDashboardResponse,
  UsageQueryFilter,
} from "@octant/contracts";
import { UsageDashboardClientFailure, type UsageDashboardClient } from "@octant/client-runtime";
import { UsageWorkspace } from "./UsageWorkspace";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { decodeProviderUsageLimitsSnapshot } from "@octant/contracts";

const provider = "66000000-0000-4000-8000-000000000001";
const queryAt = "2026-07-24T12:00:00.000Z";

function dashboard(overrides: Partial<UsageDashboardResponse> = {}): UsageDashboardResponse {
  return {
    summary: {
      totals: {
        totalInputTokens: 1_000,
        totalOutputTokens: 500,
        totalReasoningTokens: 40,
        totalRequests: 3,
        exactCount: 2,
        estimatedCount: 0,
        reconciledCount: 0,
        staleCount: 0,
        unavailableCount: 1,
      },
      requestsWithUnavailableUsage: 1,
      coverage: [
        { quality: "exact", requestCount: 2 },
        { quality: "estimated", requestCount: 0 },
        { quality: "reconciled", requestCount: 0 },
        { quality: "stale", requestCount: 0 },
        { quality: "unavailable", requestCount: 1 },
      ],
      peakDay: { date: "2026-07-24", totalTokens: 1_500, requestCount: 3 },
      peakModel: {
        providerInstanceId: provider,
        modelId: "gpt-4o",
        totalTokens: 1_500,
        requestCount: 3,
      },
      excludedRecordCount: 2,
    },
    activity: [
      {
        date: "2026-07-24",
        inputTokens: 1_000,
        outputTokens: 500,
        requestCount: 3,
        unavailableRequestCount: 1,
        state: "partially-unavailable",
      },
    ],
    activityTruncated: false,
    breakdown: [
      {
        dimension: "provider",
        rows: [
          {
            key: provider,
            label: provider,
            availability: "recorded",
            inputTokens: 1_000,
            outputTokens: 500,
            requestCount: 3,
            unavailableRequestCount: 1,
          },
        ],
        truncated: false,
      },
      {
        dimension: "mode",
        rows: [
          {
            key: "chat",
            label: "Chat",
            availability: "recorded",
            inputTokens: 1_000,
            outputTokens: 500,
            requestCount: 3,
            unavailableRequestCount: 1,
          },
        ],
        truncated: false,
      },
      {
        dimension: "project",
        rows: [
          {
            key: "",
            label: "Unavailable",
            availability: "unavailable",
            inputTokens: 1_000,
            outputTokens: 500,
            requestCount: 3,
            unavailableRequestCount: 1,
          },
        ],
        truncated: false,
      },
    ],
    detail: [
      {
        reconciliationId: "66000000-0000-4000-8000-000000000003",
        hostId: "local",
        providerInstanceId: provider,
        modelId: "gpt-4o",
        requestShape: "chat-turn",
        subjectType: "thread.text",
        subjectId: "thread-1",
        mode: "chat",
        quality: "exact",
        inputTokens: 1_000,
        outputTokens: 500,
        plannedInputTokens: 950,
        varianceTokens: 50,
        attribution: [{ category: "conversation", plannedTokens: 950, quality: "exact" }],
        observedAt: queryAt,
      },
    ],
    detailTruncated: false,
    hosts: [
      { hostId: "local", requestCount: 3, lastObservedAt: queryAt, status: "contributing" },
      { hostId: "laptop", requestCount: 1, lastObservedAt: queryAt, status: "stale" },
    ],
    dimensionSources: [
      { dimension: "provider", status: "recorded", detail: "Recorded per reconciliation." },
      {
        dimension: "project",
        status: "partial",
        detail: "Work threads are not projected into the usage store.",
      },
      {
        dimension: "cost",
        status: "unavailable",
        detail: "No reviewed or user-supplied pricing metadata exists on this host.",
      },
    ],
    timeZone: "UTC",
    queryAt,
    cacheStats: {
      caches: [
        {
          key: "pull-request-list",
          label: "Project pull requests",
          hitCount: 8,
          missCount: 2,
          hitRatio: 0.8,
          lastRefreshAt: queryAt,
          stalenessMs: 60_000,
          failureStreak: 0,
        },
      ],
      providerTokenCaches: [
        {
          providerInstanceId: provider,
          requestCount: 3,
          cacheReadInputTokens: 300,
          cacheWriteInputTokens: 100,
          hitRatio: 0.75,
        },
      ],
      tokenCacheHitRatio: 0.75,
    },
    latencyStats: { measurements: [] },
    ...overrides,
  } as unknown as UsageDashboardResponse;
}

function clientReturning(response: UsageDashboardResponse) {
  const load = vi.fn().mockResolvedValue(response);
  return { client: { load } as UsageDashboardClient, load };
}

function emptyDashboard(): UsageDashboardResponse {
  return dashboard({
    summary: {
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
      requestsWithUnavailableUsage: 0,
      coverage: [],
      excludedRecordCount: 0,
    },
    activity: [],
    breakdown: [],
    detail: [],
    hosts: [],
  } as unknown as Partial<UsageDashboardResponse>);
}

describe("UsageWorkspace", () => {
  it("keeps provider capacity available when local usage history is unavailable", async () => {
    const list = vi.fn(async () =>
      decodeProviderUsageLimitsSnapshot({ version: 1, refreshedAt: queryAt, entries: [] }),
    );
    render(
      <UsageWorkspace
        client={undefined}
        providerLimitsClient={{ list, refresh: list }}
        providers={[]}
      />,
    );
    expect(await screen.findByText("No configured providers have reported limits.")).toBeVisible();
    expect(list).toHaveBeenCalledOnce();
  });
  it("offers a labeled way back to the app when mounted as the standalone surface", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} onBack={onBack} />);

    await user.click(screen.getByRole("button", { name: "Back to workspace" }));

    expect(onBack).toHaveBeenCalledOnce();
  });

  it("shows no back control when a host embeds it without a way back", () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    expect(screen.queryByRole("button", { name: "Back to workspace" })).toBeNull();
  });

  it("renders host latency measurements and the renderer round trip", async () => {
    const { client } = clientReturning(
      dashboard({
        latencyStats: {
          measurements: [
            {
              key: "rpc",
              label: "Request handling",
              observationCount: 3,
              p50Ms: 12,
              p95Ms: 18,
              maxMs: 22,
              slowThresholdMs: 15_000,
              slowCount: 1,
            },
          ],
        },
      }),
    );
    render(<UsageWorkspace client={client} />);

    const latency = await screen.findByRole("region", { name: "Latency" });
    expect(within(latency).getByText("Request handling")).toBeInTheDocument();
    expect(
      within(latency).getByText(/3 times · typical 12 ms · slow 18 ms · longest 22 ms/),
    ).toBeInTheDocument();
    expect(within(latency).getByText(/1 past 15s/)).toBeInTheDocument();
    expect(within(latency).getByText(/Connection round trip \(this window\):/)).toBeInTheDocument();
  });

  it("reports an honest empty state when the host has no latency observations", async () => {
    const { client } = clientReturning(dashboard({ latencyStats: { measurements: [] } }));
    render(<UsageWorkspace client={client} />);

    const latency = await screen.findByRole("region", { name: "Latency" });
    expect(
      within(latency).getByText("Nothing has been timed on this computer yet."),
    ).toBeInTheDocument();
  });

  it("says the totals are a floor when the ledger scan was capped", async () => {
    const { client } = clientReturning(dashboard({ scanTruncated: true } as never));
    render(<UsageWorkspace client={client} />);

    expect(
      await screen.findByText(/Every total below is a minimum, not a complete figure/),
    ).toBeVisible();
  });

  it("does not claim an empty range when a capped scan surfaced nothing readable", async () => {
    const capped = { ...emptyDashboard(), scanTruncated: true } as UsageDashboardResponse;
    const { client } = clientReturning(capped);
    render(<UsageWorkspace client={client} />);

    expect(await screen.findByText(/this is not a report that the range is empty/)).toBeVisible();
    expect(screen.queryByRole("region", { name: "No usage" })).toBeNull();
    expect(screen.queryByText("No usage in this range")).toBeNull();
  });

  it("renders host totals without recomputing them", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Summary" })).toBeInTheDocument(),
    );
    const summary = screen.getByRole("region", { name: "Summary" });
    expect(within(summary).getByText("1,000")).toBeInTheDocument();
    expect(within(summary).getByText("500")).toBeInTheDocument();
    expect(within(summary).getByText("40")).toBeInTheDocument();
  });

  it("shows a dimension the provider never reported as unavailable, not zero", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Summary" })).toBeInTheDocument(),
    );
    const summary = screen.getByRole("region", { name: "Summary" });
    const cacheRead = within(summary).getByText("Cache read tokens").closest("div");
    expect(cacheRead?.textContent).toContain("Unavailable");
  });

  it("breaks measurement coverage out so a mixed total is never read as exact", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Summary" })).toBeInTheDocument(),
    );
    const summary = screen.getByRole("region", { name: "Summary" });
    expect(within(summary).getByText("2 exact · 1 not counted")).toBeVisible();
    expect(within(summary).getByText(/never counted as zero/)).toBeInTheDocument();
  });

  it("names the highest-usage day and model and states that cost is unavailable", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Summary" })).toBeInTheDocument(),
    );
    expect(screen.getByText(/Highest-usage day: 2026-07-24/)).toBeInTheDocument();
    expect(screen.getByText(/Highest-usage model:/)).toHaveTextContent(
      /Highest-usage model: GPT 4o on/,
    );
    expect(screen.getByText(/Cost: unavailable/)).toBeInTheDocument();
  });

  it("keeps non-price breakdowns and hides the cost dimension throughout a masked report", async () => {
    const base = dashboard();
    const { client, load } = clientReturning(
      dashboard({
        breakdown: [...base.breakdown, { dimension: "cost", rows: [], truncated: false }],
        dimensionSources: [
          { dimension: "model", status: "recorded", detail: "Recorded per request." },
          { dimension: "cost", status: "recorded", detail: "Balance 9876" },
        ],
      }),
    );
    const initialFilter = { modelId: "Model $84.63" } as UsageQueryFilter;
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <UsageWorkspace client={client} initialFilter={initialFilter} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(true));
    expect(await screen.findByText("Recorded per request.")).toBeVisible();
    expect(screen.getByRole("table", { name: "Usage by provider instance" })).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/monetary cost|cost: unavailable|9876/i);
    const model = screen.getByLabelText("Filter usage by model id");
    expect(model).toHaveValue("Model ••••");
    expect(model).toHaveAttribute("readonly");
    expect(load.mock.calls[0]?.[0]).toMatchObject({ filter: initialFilter });
    rerender(pane(false));
    expect(model).toHaveValue(initialFilter.modelId);
    expect(screen.getByText("Balance 9876")).toBeVisible();
    expect(screen.getByRole("table", { name: "Usage by monetary cost" })).toBeVisible();
    expect(load).toHaveBeenCalledOnce();
  });

  it("reports records the host refused to aggregate", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(screen.getByText(/2 durable records were excluded/)).toBeInTheDocument(),
    );
  });

  it("attributes usage by provider and labels an unattributable Project", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(screen.getByRole("table", { name: "Usage by provider instance" })).toBeInTheDocument(),
    );
    const threads = screen.getByRole("table", { name: "Usage by thread scope" });
    expect(within(threads).getByRole("rowheader", { name: "Text conversations" })).toBeVisible();
    const projectTable = screen.getByRole("table", { name: "Usage by project" });
    expect(
      within(projectTable).getByRole("rowheader", { name: "Unavailable" }),
    ).toBeInTheDocument();
  });

  it("shows unavailable planning figures for provider-managed turns", async () => {
    const fixture = dashboard();
    const detail = fixture.detail.map(
      ({ plannedInputTokens: _planned, varianceTokens: _variance, ...row }) => ({
        ...row,
        requestShape: "code-provider-turn",
      }),
    );
    const { client } = clientReturning(dashboard({ detail }));
    render(<UsageWorkspace client={client} />);
    const table = await screen.findByRole("table", { name: "Usage request detail" });
    const cells = within(table).getAllByRole("row")[1]?.children;
    if (cells === undefined) throw new Error("Usage detail row is missing");
    expect(cells[9]).toHaveTextContent("Unavailable");
    expect(cells[12]).toHaveTextContent("Unavailable");
    expect(cells[10]).toHaveTextContent("1,000");
  });

  it("shows a detail row with its attribution and measurement", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(screen.getByRole("table", { name: "Usage request detail" })).toBeInTheDocument(),
    );
    const detail = screen.getByRole("table", { name: "Usage request detail" });
    expect(within(detail).getByText("Text conversation")).toBeInTheDocument();
    expect(within(detail).getByText("conversation")).toBeInTheDocument();
    expect(within(detail).getByText("Exact")).toBeInTheDocument();
  });

  it("opens the attributed subject without embedding its text", async () => {
    const { client } = clientReturning(dashboard());
    const onOpenSubject = vi.fn();
    render(
      <UsageNamesProvider names={new Map([["thread.text/thread-1", "Holiday plans"]])}>
        <UsageWorkspace client={client} onOpenSubject={onOpenSubject} />
      </UsageNamesProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole("table", { name: "Usage request detail" })).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByRole("button", { name: "Holiday plans" }));
    expect(onOpenSubject).toHaveBeenCalledWith("thread.text", "thread-1");
  });

  it("names the Project of spend no thread made, without a button that opens nothing", async () => {
    const response = dashboard();
    const { client } = clientReturning({
      ...response,
      detail: response.detail.map((row) => ({
        ...row,
        subjectType: "code-project",
        subjectId: "project-1",
      })),
    });
    render(
      <UsageNamesProvider names={new Map([["project/project-1", "Octant app"]])}>
        <UsageWorkspace client={client} onOpenSubject={vi.fn()} />
      </UsageNamesProvider>,
    );
    const detail = await screen.findByRole("table", { name: "Usage request detail" });
    expect(within(detail).getByText("Octant app")).toBeVisible();
    expect(within(detail).queryByRole("button", { name: "Octant app" })).toBeNull();
  });

  it("lists contributing and stale hosts and says other hosts are excluded", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Contributing computers" })).toBeInTheDocument(),
    );
    const hosts = screen.getByRole("region", { name: "Contributing computers" });
    expect(within(hosts).getByText("local")).toBeInTheDocument();
    expect(within(hosts).getByText(/Stale · last synchronized/)).toBeInTheDocument();
    expect(within(hosts).getByText(/not a computer with zero usage/)).toBeInTheDocument();
  });

  it("states which attribution dimensions the host cannot source", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "What this computer can attribute" }),
      ).toBeInTheDocument(),
    );
    const sources = screen.getByRole("region", { name: "What this computer can attribute" });
    expect(within(sources).getByText("Not recorded")).toBeInTheDocument();
    expect(within(sources).getByText("Partly recorded")).toBeInTheDocument();
    expect(
      within(sources).getByText(/No reviewed or user-supplied pricing metadata/),
    ).toBeInTheDocument();
  });

  it("re-queries the host when the range changes", async () => {
    const { client, load } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole("combobox", { name: "Usage range" }));
    await userEvent.click(await screen.findByRole("option", { name: "All recorded usage" }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    const lastRequest = load.mock.calls[load.mock.calls.length - 1]![0] as UsageDashboardRequest;
    expect(lastRequest.filter).toEqual({});
  });

  it("applies an initial filter so a thread can open pre-filtered", async () => {
    const { client, load } = clientReturning(dashboard());
    render(
      <UsageWorkspace
        client={client}
        initialFilter={
          {
            subjectAggregateType: "thread.text",
            subjectAggregateId: "thread-1",
          } as UsageQueryFilter
        }
      />,
    );

    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    const request = load.mock.calls[0]![0] as UsageDashboardRequest;
    expect(request.filter?.subjectAggregateId).toBe("thread-1");
  });

  it("explains the empty state instead of showing zeroes as a measurement", async () => {
    const { client } = clientReturning(emptyDashboard());
    render(<UsageWorkspace client={client} />);

    await waitFor(() =>
      expect(screen.getByRole("region", { name: "No usage" })).toBeInTheDocument(),
    );
    expect(screen.getByText("No usage in this range")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Summary" })).not.toBeInTheDocument();
  });

  it("surfaces an unauthorized host without rendering stale numbers", async () => {
    const client: UsageDashboardClient = {
      load: vi
        .fn()
        .mockRejectedValue(new UsageDashboardClientFailure("Usage is not authorized.", 401)),
    };
    render(<UsageWorkspace client={client} />);

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("not authorized"));
    expect(screen.queryByRole("region", { name: "Summary" })).not.toBeInTheDocument();
  });

  it("keeps technical filters out of narrow readings and shows how many are applied", async () => {
    const { client } = clientReturning(dashboard());
    const user = userEvent.setup();
    render(<UsageWorkspace client={client} isNarrow />);
    const field = await screen.findByLabelText("Filter usage by model id");
    expect(field).not.toBeVisible();
    await user.click(screen.getByText("More filters"));
    await user.type(field, "alpha");
    await user.click(screen.getByText("More filters (1)"));
    expect(field).not.toBeVisible();
    expect(field).toHaveValue("alpha");
    expect(screen.getByText("More filters (1)")).toBeVisible();
  });

  it("clears the previous rows when the newly filtered request is refused", async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce(dashboard())
      .mockRejectedValue(new UsageDashboardClientFailure("Project is out of scope.", 403));
    render(<UsageWorkspace client={{ load } as UsageDashboardClient} />);
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Summary" })).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole("combobox", { name: "Filter usage by thread scope" }));
    await userEvent.click(await screen.findByRole("option", { name: "Folder threads" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("out of scope"));
    // The refused filter must not be sitting above the previous filter's rows.
    expect(screen.queryByRole("region", { name: "Summary" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("table", { name: "Usage by provider instance" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "No usage" })).not.toBeInTheDocument();
  });

  it("marks the shown figures stale when the same query fails to refresh", async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce(dashboard())
      .mockRejectedValue(new UsageDashboardClientFailure("Host is down.", 0));
    render(<UsageWorkspace client={{ load } as UsageDashboardClient} />);
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Summary" })).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole("button", { name: "Refresh usage" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Host is down."));
    expect(screen.getByRole("region", { name: "Summary" })).toBeInTheDocument();
    expect(screen.getByRole("note", { name: "Stale usage" })).toHaveTextContent(
      /last successful read/i,
    );
  });

  it("retries on request", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new UsageDashboardClientFailure("Host is down.", 0))
      .mockResolvedValue(dashboard());
    render(<UsageWorkspace client={{ load } as UsageDashboardClient} />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Summary" })).toBeInTheDocument(),
    );
  });

  it("uses the same surface at narrow width", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} isNarrow />);

    await waitFor(() =>
      expect(screen.getByRole("table", { name: "Usage by provider instance" })).toBeInTheDocument(),
    );
    expect(screen.getByRole("table", { name: "Usage by provider instance" })).toHaveClass(
      "usage-table--narrow",
    );
  });

  it("shows cache hit and miss rates for the host's own caches", async () => {
    const { client } = clientReturning(dashboard());
    render(<UsageWorkspace client={client} />);

    const section = await screen.findByRole("region", { name: "Cache efficiency" });
    expect(
      within(section).getByRole("meter", { name: "Project pull requests hit rate" }),
    ).toHaveValue(80);
    expect(
      within(section).getByRole("meter", { name: "Project pull requests miss rate" }),
    ).toHaveValue(20);
    expect(within(section).getByText("20%")).toBeVisible();
    expect(within(section).getByRole("meter", { name: "Cache traffic read share" })).toHaveValue(
      75,
    );
  });

  it("keeps a partial read share below 100% even when almost all cache traffic was reads", async () => {
    const reading = dashboard();
    const { client } = clientReturning(
      dashboard({
        cacheStats: {
          caches: [],
          providerTokenCaches: reading.cacheStats.providerTokenCaches.map((provider) => ({
            ...provider,
            cacheReadInputTokens: 995,
            cacheWriteInputTokens: 5,
            hitRatio: 0.995,
          })),
          tokenCacheHitRatio: 0.995,
        },
      }),
    );
    render(<UsageWorkspace client={client} />);
    const section = await screen.findByRole("region", { name: "Cache efficiency" });
    expect(within(section).getAllByText("99.5%")).toHaveLength(2);
  });

  it("shows an unreported cache counter as unknown rather than zero", async () => {
    const reading = dashboard();
    const { client } = clientReturning({
      ...reading,
      cacheStats: {
        caches: [],
        providerTokenCaches: reading.cacheStats.providerTokenCaches.map((provider) => ({
          providerInstanceId: provider.providerInstanceId,
          requestCount: provider.requestCount,
          ...(provider.cacheReadInputTokens === undefined
            ? {}
            : { cacheReadInputTokens: provider.cacheReadInputTokens }),
        })),
      },
    });
    render(<UsageWorkspace client={client} />);
    const table = await screen.findByRole("table", { name: "Provider prompt cache reuse" });
    expect(within(table).getByText("Unknown")).toBeVisible();
    expect(within(table).queryByRole("meter")).not.toBeInTheDocument();
    expect(screen.getByText(/reads plus writes.*input cache hit rate.*all input/i)).toBeVisible();
  });

  it("does not promise an automatic retry for a cache that never holds unattended refreshes", async () => {
    const paced = dashboard({
      cacheStats: {
        caches: [
          {
            key: "pull-request-list",
            label: "Project pull requests",
            hitCount: 8,
            missCount: 2,
            hitRatio: 0.8,
            lastRefreshAt: queryAt,
            stalenessMs: 60_000,
            failureStreak: 2,
          },
        ],
        providerTokenCaches: [],
      },
    } as unknown as Partial<UsageDashboardResponse>);
    const { client } = clientReturning(paced);
    render(<UsageWorkspace client={client} />);

    const section = await screen.findByRole("region", { name: "Cache efficiency" });
    expect(within(section).getByText(/2 failures in a row/)).toBeVisible();
    expect(within(section).getByText(/next read may retry/)).toBeVisible();
    expect(within(section).queryByText(/automatic retry/)).toBeNull();
  });

  it("says a cache being paced after failures can still be refreshed by hand", async () => {
    const paced = dashboard({
      cacheStats: {
        caches: [
          {
            key: "github-catalogue",
            label: "GitHub catalogue",
            hitCount: 1,
            missCount: 4,
            hitRatio: 0.2,
            failureStreak: 3,
            retryAt: new Date(Date.now() + 900_000).toISOString(),
          },
        ],
        providerTokenCaches: [],
      },
    } as unknown as Partial<UsageDashboardResponse>);
    const { client } = clientReturning(paced);
    render(<UsageWorkspace client={client} />);

    const section = await screen.findByRole("region", { name: "Cache efficiency" });
    expect(within(section).getByText(/3 failures in a row/)).toBeVisible();
    expect(within(section).getByText(/refresh still works/)).toBeVisible();
    expect(within(section).getByText("Never refreshed")).toBeVisible();
  });

  it("does not claim prompt-cache reuse is zero when no provider reported it", async () => {
    const noReuse = dashboard({
      cacheStats: { caches: [], providerTokenCaches: [] },
    } as unknown as Partial<UsageDashboardResponse>);
    const { client } = clientReturning(noReuse);
    render(<UsageWorkspace client={client} />);

    await screen.findByRole("region", { name: "Summary" });
    expect(screen.queryByRole("region", { name: "Cache efficiency" })).toBeNull();
  });
});
