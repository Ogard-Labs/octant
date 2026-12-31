import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  UsageExportRequest,
  UsageQueryRequest,
  UsageQueryResponse,
  UsageResetRequest,
  UsageRetentionRequest,
  UsagePurgeResult,
} from "@octant/contracts/usage-rpc";
import type { UsageClient, UsageExportResult } from "@octant/client-runtime/usage-client";
import type { UtcTimestamp, AggregateType, AggregateId } from "@octant/contracts/events";
import type { UsageReconciliationId } from "@octant/contracts/context";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import { UsageDashboard } from "./UsageDashboard";
import { UsageNamesProvider } from "./UsageName";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { absoluteTimeFormatter } from "../lib/relativeTime";

const queryAt = "2026-07-24T12:00:00.000Z" as UtcTimestamp;

function emptyResponse(): UsageQueryResponse {
  return {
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
    queryAt,
    latencyStats: { measurements: [] },
  };
}

function seededResponse(): UsageQueryResponse {
  return {
    records: [
      {
        reconciliationId: "rec-1" as UsageReconciliationId,
        subject: {
          aggregateType: "thread.text" as AggregateType,
          aggregateId: "thread-1" as AggregateId,
        },
        providerInstanceId: "provider-1" as ProviderInstanceId,
        modelId: "gpt-4o" as ProviderModelId,
        requestShape: "chat-turn",
        quality: "exact",
        inputTokens: 100,
        outputTokens: 50,
        plannedInputTokens: 95,
        varianceTokens: 5,
        attribution: [{ category: "conversation", plannedTokens: 95, quality: "exact" }],
        observedAt: queryAt,
      },
    ],
    totals: {
      totalInputTokens: 100,
      totalOutputTokens: 50,
      totalRequests: 1,
      exactCount: 1,
      estimatedCount: 0,
      reconciledCount: 0,
      staleCount: 0,
      unavailableCount: 0,
    },
    byProvider: [
      {
        providerInstanceId: "provider-1" as ProviderInstanceId,
        modelId: "gpt-4o" as ProviderModelId,
        totalInputTokens: 100,
        totalOutputTokens: 50,
        requestCount: 1,
      },
    ],
    byCategory: [{ category: "conversation", plannedTokens: 95, entryCount: 1 }],
    byDay: [
      {
        bucketStart: queryAt,
        inputTokens: 100,
        outputTokens: 50,
        requestCount: 1,
        exactCount: 1,
        estimatedCount: 0,
        reconciledCount: 0,
        staleCount: 0,
        unavailableCount: 0,
      },
    ],
    byWeek: [
      {
        bucketStart: queryAt,
        inputTokens: 100,
        outputTokens: 50,
        requestCount: 1,
        exactCount: 1,
        estimatedCount: 0,
        reconciledCount: 0,
        staleCount: 0,
        unavailableCount: 0,
      },
    ],
    cumulative: [
      {
        bucketStart: queryAt,
        cumulativeInputTokens: 100,
        cumulativeOutputTokens: 50,
        cumulativeRequests: 1,
      },
    ],
    topConsumers: [
      {
        subjectType: "thread.text" as AggregateType,
        subjectId: "thread-1" as AggregateId,
        inputTokens: 100,
        outputTokens: 50,
        requestCount: 1,
      },
    ],
    hasMore: false,
    queryAt,
    latencyStats: { measurements: [] },
  };
}

function unavailableResponse(): UsageQueryResponse {
  const base = seededResponse();
  return {
    ...base,
    records: [
      {
        ...base.records[0]!,
        quality: "unavailable",
        inputTokens: 0,
        outputTokens: 0,
      },
    ],
    totals: {
      ...base.totals,
      exactCount: 0,
      unavailableCount: 1,
      totalInputTokens: 0,
      totalOutputTokens: 0,
    },
  };
}

function createMockClient(response: UsageQueryResponse): UsageClient {
  return {
    query: vi.fn(async (_request: UsageQueryRequest) => response),
    export: vi.fn(async (request: UsageExportRequest): Promise<UsageExportResult> => ({
      format: request.format,
      body: "reconciliationId\nrec-1",
    })),
    reset: vi.fn(async (_request: UsageResetRequest): Promise<UsagePurgeResult> => ({
      purgedCount: 1,
      occurredAt: queryAt,
    })),
    diagnostics: vi.fn(),
    hostHealth: vi.fn(),
    retain: vi.fn(async (_request: UsageRetentionRequest): Promise<UsagePurgeResult> => ({
      purgedCount: 1,
      occurredAt: queryAt,
    })),
  };
}

/** Types a whole ID and leaves the field, which is when it is asked for. */
function commitText(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

describe("UsageDashboard", () => {
  it("keeps measurement coverage while masking prices in the Settings report and model tooltip", async () => {
    const base = unavailableResponse();
    const client = createMockClient({
      ...base,
      byProvider: base.byProvider.map((row) => ({
        ...row,
        modelId: "Model $54.32" as ProviderModelId,
      })),
    });
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <UsageDashboard client={client} showHeading={false} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(true));
    expect(await screen.findByText("Model ••••")).toHaveAttribute("title", "Model ••••");
    expect(screen.getByText(/1 not counted/)).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/54\.32|zero cost/);
    rerender(pane(false));
    expect(screen.getByText("Model $54.32")).toHaveAttribute("title", "Model $54.32");
    expect(client.query).toHaveBeenCalledOnce();
    const field = screen.getByLabelText("Filter by model id");
    fireEvent.change(field, { target: { value: "Model $54.32" } });
    await waitFor(() => expect(client.query).toHaveBeenCalledTimes(2));
    rerender(pane(true));
    expect(field).toHaveValue("Model ••••");
    expect(field).toHaveAttribute("readonly");
    rerender(pane(false));
    expect(field).toHaveValue("Model $54.32");
    expect(client.query).toHaveBeenCalledTimes(2);
  });

  it("shows a loading state then renders totals, and says nothing of figures that are all exact", async () => {
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    expect(await screen.findByRole("group", { name: "Summary totals" })).toBeInTheDocument();
    // Only what is not exact is said.
    expect(screen.queryByText(/measured exactly|not counted|estimated/)).toBeNull();
    expect(screen.getByLabelText("Usage by provider")).toBeInTheDocument();
  });

  it("keeps filters collapsed in the toolbar above the summary", async () => {
    const user = userEvent.setup();
    render(<UsageDashboard client={createMockClient(seededResponse())} />);

    const summary = await screen.findByRole("group", { name: "Summary totals" });
    const filters = screen.getByRole("button", { name: "Filters" });
    expect(filters).toHaveAttribute("aria-expanded", "false");
    expect(filters.closest(".usage-toolbar__end")).not.toBeNull();
    expect(
      filters.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByLabelText("Filter by provider instance id")).not.toBeVisible();
    await user.click(filters);
    expect(screen.getByLabelText("Filter by provider instance id")).toBeVisible();
  });

  it("states in the toolbar when the figures were read, with the full date as its tooltip", async () => {
    render(<UsageDashboard client={createMockClient(seededResponse())} />);

    await screen.findByRole("group", { name: "Summary totals" });
    const updated = screen.getByText(/^Updated /);
    expect(updated).toHaveClass("oct-meta");
    expect(updated).toHaveAttribute("title", absoluteTimeFormatter.format(new Date(queryAt)));
    expect(updated.closest(".usage-toolbar__end")).not.toBeNull();
  });

  it("keeps latency behind Operational details after the primary totals", async () => {
    const user = userEvent.setup();
    const response = {
      ...seededResponse(),
      latencyStats: {
        measurements: [
          {
            key: "provider-runtime-acquire",
            label: "Provider runtime start",
            observationCount: 2,
            p50Ms: 8,
            p95Ms: 14,
            maxMs: 14,
          },
        ],
      },
    };
    const client = createMockClient(response);
    render(<UsageDashboard client={client} />);

    await screen.findByRole("group", { name: "Summary totals" });
    const latency = screen.getByRole("region", { name: "Latency" });
    expect(latency).not.toBeVisible();
    await user.click(screen.getByText("Operational details"));
    expect(latency).toBeVisible();
    expect(within(latency).getByText("Provider runtime start")).toBeInTheDocument();
    expect(
      within(latency).getByText(/2 times · typical 8 ms · slow 14 ms · longest 14 ms/),
    ).toBeInTheDocument();
  });

  it("leaves a calendar slot for a missing day and draws a zero only for a reported zero", async () => {
    const base = seededResponse();
    const byDay = base.byDay.flatMap((row) => [
      { ...row, bucketStart: "2026-07-21T00:00:00.000Z" as UtcTimestamp },
      {
        ...row,
        bucketStart: "2026-07-22T00:00:00.000Z" as UtcTimestamp,
        inputTokens: 0,
        outputTokens: 0,
      },
      row,
    ]);
    const { container } = render(<UsageDashboard client={createMockClient({ ...base, byDay })} />);
    await screen.findByLabelText("daily activity");
    const chart = container.querySelector(".usage-activity-chart");
    const texts = (selector: string) => Array.from(chart?.querySelectorAll(selector) ?? []);
    // Every day has its place, a quarter of the plot each, and the unreported
    // one says so where the others have their figure.
    const dates = texts("text").filter((text) => /^Jul \d+$/.test(text.textContent ?? ""));
    expect(dates.map((date) => date.textContent)).toEqual(["Jul 21", "Jul 22", "Jul 23", "Jul 24"]);
    const places = dates.map((date) => Number(date.getAttribute("x")));
    expect(new Set(places.slice(1).map((place, index) => place - places[index]!)).size).toBe(1);
    const values = texts(".usage-activity-chart__value");
    expect(values.map((value) => value.getAttribute("data-missing"))).toEqual([
      null,
      null,
      "true",
      null,
    ]);
    expect([values[1]?.textContent, values[2]?.textContent]).toEqual(["0", "No report"]);
    const bars = texts(".usage-activity-chart__bar");
    expect(bars.map((bar) => bar.querySelector(".usage-activity-chart__zero") !== null)).toEqual([
      false,
      true,
      false,
    ]);
  });

  it("renders daily, weekly, and cumulative activity views with an activity bar chart", async () => {
    const user = userEvent.setup();
    const client = createMockClient(seededResponse());
    const { container } = render(<UsageDashboard client={client} />);
    expect(await screen.findByLabelText("daily activity")).toBeInTheDocument();
    const chart = container.querySelector(".usage-activity-chart");
    expect(screen.getByRole("heading", { name: "Tokens a day" })).toBeInTheDocument();
    expect(chart?.querySelectorAll(".usage-activity-chart__bar")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Weekly" }));
    expect(screen.getByLabelText("weekly activity")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tokens a week" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cumulative" }));
    expect(screen.getByLabelText("cumulative activity")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tokens so far" })).toBeInTheDocument();
  });

  it("names each top consumer's kind in words rather than its internal type", async () => {
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    const table = await screen.findByLabelText("Top usage consumers");
    expect(within(table).getByText("thread-1")).toBeInTheDocument();
    expect(within(table).getByText("Text conversation")).toBeInTheDocument();
    expect(within(table).queryByText("thread.text")).not.toBeInTheDocument();
  });

  it("names the Projects it covers instead of saying that nothing was recorded", async () => {
    const scope = "Requests are not counted here, because this window has no Project open.";
    render(
      <UsageDashboard
        client={createMockClient(emptyResponse())}
        scope={scope}
        showHeading={false}
      />,
    );
    expect(
      await screen.findByText("No usage from the Projects open in this window."),
    ).toBeVisible();
    expect(screen.getByText(scope)).toBeVisible();
    expect(screen.queryByText(/No usage recorded yet/)).toBeNull();
  });

  it("shows an empty state when no records match", async () => {
    const client = createMockClient(emptyResponse());
    render(<UsageDashboard client={client} />);
    const title = await screen.findByText("No usage recorded yet");
    expect(title.closest("[role='status']")).toHaveClass("surface-empty");
    expect(
      screen.getByText("Usage appears after an agent completes a provider request."),
    ).toBeVisible();
    expect(screen.queryByText("Unavailable: 0")).not.toBeInTheDocument();
  });

  it("shows an error state with a retry button when the query fails", async () => {
    const client: UsageClient = {
      query: vi.fn(async () => {
        throw new Error("Cannot load usage data.");
      }),
      export: vi.fn(async () => ({ format: "csv" as const, body: "" })),
      reset: vi.fn(async () => ({ purgedCount: 0, occurredAt: queryAt })),
      diagnostics: vi.fn(),
      hostHealth: vi.fn(),
      retain: vi.fn(async () => ({ purgedCount: 0, occurredAt: queryAt })),
    };
    render(<UsageDashboard client={client} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Retry")).toBeInTheDocument();
  });

  it("always says how many readings are unavailable and never hides them as zero", async () => {
    const client = createMockClient(unavailableResponse());
    render(<UsageDashboard client={client} />);
    expect(await screen.findByText(/\b1 not counted\b/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /Some usage is unavailable or estimated. It is labelled as such, never shown as zero cost./,
      ),
    ).toBeInTheDocument();
  });

  it("renders measured advanced dimensions and explicit unavailable values", async () => {
    const client = createMockClient({
      ...seededResponse(),
      totals: {
        ...seededResponse().totals,
        totalReasoningTokens: 12,
        totalCacheReadInputTokens: 8,
        totalCacheWriteInputTokens: 3,
        totalProviderExecutionDurationMs: 450,
      },
    });
    render(<UsageDashboard client={client} />);
    const summary = await screen.findByRole("group", { name: "Summary totals" });
    expect(summary.querySelectorAll(".usage-figure")).toHaveLength(3);
    expect(screen.getByRole("group", { name: "Operational metrics" })).not.toBeVisible();
    fireEvent.click(screen.getByText("Operational details"));
    expect(screen.getByRole("group", { name: "Operational metrics" })).toBeVisible();
    expect(screen.getByText("Reasoning tokens")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getByText("Cache read tokens")).toBeInTheDocument();
    expect(screen.getByText("Cache write tokens")).toBeInTheDocument();
    expect(screen.getByText("Provider execution time")).toBeInTheDocument();
  });

  it("keeps previous data visible while a filter query refreshes", async () => {
    let resolveNext: ((value: UsageQueryResponse) => void) | undefined;
    const client = createMockClient(seededResponse());
    client.query = vi
      .fn()
      .mockResolvedValueOnce(seededResponse())
      .mockImplementationOnce(
        () => new Promise<UsageQueryResponse>((resolve) => (resolveNext = resolve)),
      );
    render(<UsageDashboard client={client} />);
    expect(await screen.findByText("thread-1")).toBeInTheDocument();
    commitText(await screen.findByLabelText("Filter by provider instance id"), "provider-2");
    expect(screen.getByText("thread-1")).toBeInTheDocument();
    expect(screen.getByText("Refreshing usage data…")).toBeInTheDocument();
    resolveNext?.(emptyResponse());
    await waitFor(() => expect(screen.getByText("No usage matches.")));
    // The line is the one every no-match in Settings draws, and the one way
    // back is the link inside it, which clears every filter.
    const line = screen.getByText("No usage matches.");
    expect(line).toHaveClass("setempty");
    expect(within(line).getByRole("button", { name: "Clear filters" })).toHaveAttribute(
      "data-variant",
      "link",
    );
  });

  it("does not let an older filter response overwrite the newest result", async () => {
    const resolvers: Array<(value: UsageQueryResponse) => void> = [];
    const client = createMockClient(seededResponse());
    client.query = vi.fn(
      () => new Promise<UsageQueryResponse>((resolve) => resolvers.push(resolve)),
    );
    render(<UsageDashboard client={client} />);
    resolvers.shift()?.(seededResponse());
    expect(await screen.findByText("thread-1")).toBeInTheDocument();

    const provider = screen.getByLabelText("Filter by provider instance id");
    commitText(provider, "provider-1");
    commitText(provider, "provider-2");
    expect(resolvers).toHaveLength(2);
    resolvers[1]!(emptyResponse());
    await waitFor(() => expect(screen.getByText("No usage matches.")));
    resolvers[0]!(seededResponse());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByText("No usage matches.")).toBeInTheDocument();
  });

  it("renders keyboard-usable custom date range controls", async () => {
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    expect(await screen.findByLabelText("Usage from date")).toBeInTheDocument();
    expect(screen.getByLabelText("Usage to date")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Usage from date"), { target: { value: "2026-07-20" } });
    await waitFor(() =>
      expect(client.query).toHaveBeenLastCalledWith(
        expect.objectContaining({
          timeZone: expect.any(String),
        }),
      ),
    );
  });

  it("requires confirmation before exporting CSV", async () => {
    const user = userEvent.setup();
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    await screen.findByRole("group", { name: "Summary totals" });
    await user.click(screen.getByRole("button", { name: "Export usage" }));
    await user.click(await screen.findByRole("menuitem", { name: "Export CSV" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Export usage as CSV?");
    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(client.export).toHaveBeenCalled();
  });

  it.each(["Delete all usage data", "Delete older than 30 days"])(
    "cancels %s safely by keyboard and restores its opener",
    async (action) => {
      const user = userEvent.setup();
      const client = createMockClient(seededResponse());
      render(<UsageDashboard client={client} />);
      const opener = await screen.findByRole("button", { name: action });
      await user.click(opener);
      const cancel = screen.getByRole("button", { name: "Cancel" });
      await waitFor(() => expect(cancel).toHaveFocus());
      await user.keyboard("{Escape}");
      await waitFor(() => expect(opener).toHaveFocus());
      expect(client.reset).not.toHaveBeenCalled();
      expect(client.retain).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      await user.click(opener);
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(opener).toHaveFocus());
      expect(client.reset).not.toHaveBeenCalled();
      expect(client.retain).not.toHaveBeenCalled();
    },
  );

  it("requires confirmation before deleting all usage data", async () => {
    const user = userEvent.setup();
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    await screen.findByRole("group", { name: "Summary totals" });
    await user.click(screen.getByRole("button", { name: /Delete all usage data/ }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Delete all usage data?");
    await user.click(screen.getByRole("button", { name: "Delete all usage data" }));
    expect(client.reset).toHaveBeenCalled();
    expect(await screen.findByText("Deleted all usage data: 1 record.")).toBeVisible();
  });

  it("requires confirmation before deleting old records", async () => {
    const user = userEvent.setup();
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    await screen.findByRole("group", { name: "Summary totals" });
    await user.click(screen.getByRole("button", { name: /Delete older than 30 days/ }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Delete usage data older than 30 days?",
    );
    await user.click(screen.getByRole("button", { name: "Delete older than 30 days" }));
    expect(client.retain).toHaveBeenCalled();
    expect(await screen.findByText("Deleted 1 record older than 30 days.")).toBeVisible();
  });

  it("keeps export a quiet toolbar menu and erasure off the old danger class", async () => {
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    await screen.findByRole("group", { name: "Summary totals" });

    const exportMenu = screen.getByRole("button", { name: "Export usage" });
    expect(exportMenu.closest(".usage-toolbar__end")).not.toBeNull();
    expect(screen.queryByRole("region", { name: "Export" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Delete older than 30 days/ })).not.toHaveClass(
      "usage-dashboard__danger",
    );
    expect(screen.getByRole("button", { name: /Delete all usage data/ })).not.toHaveClass(
      "usage-dashboard__danger",
    );
  });

  it("exposes filter controls for provider, model, mode, project, thread, request shape, category, and quality", async () => {
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    expect(await screen.findByLabelText("Filter by provider instance id")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by model id")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by thread scope")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by project id")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by thread id")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by request shape")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by context category")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by measurement quality")).toBeInTheDocument();
  });

  it("filters by the name of a Project, a thread and a provider, and only by what it may read", async () => {
    const user = userEvent.setup();
    const client = createMockClient(seededResponse());
    const readable = new Map([
      ["provider/claude-1", "Claude"],
      ["project/project-1", "Board papers"],
      ["thread.checkout/thread-7", "Describe the tag filter"],
    ]);
    render(
      <UsageNamesProvider
        filterable={readable}
        names={new Map([...readable, ["project/project-2", "harbor"]])}
      >
        <UsageDashboard client={client} />
      </UsageNamesProvider>,
    );
    await user.click(await screen.findByRole("button", { name: /^Filter/ }));
    const project = screen.getByLabelText("Filter by project id");
    const offered = (field: HTMLElement) =>
      [...(document.getElementById(field.getAttribute("list") ?? "")?.children ?? [])].map(
        (option) => option.getAttribute("value"),
      );
    expect(offered(project)).toEqual(["Board papers"]);
    expect(offered(screen.getByLabelText("Filter by thread id"))).toEqual([
      "Describe the tag filter",
    ]);
    const before = vi.mocked(client.query).mock.calls.length;
    await user.type(project, "Board papers");
    expect(project).toHaveValue("Board papers");
    await waitFor(() =>
      expect(client.query).toHaveBeenLastCalledWith({ filter: { projectId: "project-1" } }),
    );
    // A half-typed name is not asked for.
    expect(vi.mocked(client.query).mock.calls.length).toBe(before + 1);
    await user.type(screen.getByLabelText("Filter by thread id"), "describe the tag filter{Enter}");
    await waitFor(() =>
      expect(client.query).toHaveBeenLastCalledWith({
        filter: { projectId: "project-1", subjectAggregateId: "thread-7" },
      }),
    );
    // The host refuses a Project this window is not in, so it is never asked for.
    await user.clear(project);
    await user.type(project, "harbor{Enter}");
    expect(project).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("No Project here has that name.");
    expect(client.query).toHaveBeenLastCalledWith({ filter: { subjectAggregateId: "thread-7" } });
  });

  it("removes a text filter when its input is cleared", async () => {
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    const providerInput = await screen.findByLabelText("Filter by provider instance id");

    commitText(providerInput, "provider-1");
    await waitFor(() =>
      expect(client.query).toHaveBeenLastCalledWith({
        filter: { providerInstanceId: "provider-1" },
      }),
    );

    const updatedProviderInput = await screen.findByLabelText("Filter by provider instance id");
    fireEvent.input(updatedProviderInput, { target: { value: "" } });
    await waitFor(() => expect(client.query).toHaveBeenLastCalledWith({ filter: {} }));
  });

  it("lets the page's width, not the window's, decide when the activity table stacks", async () => {
    const client = createMockClient(seededResponse());
    render(<UsageDashboard client={client} />);
    expect(await screen.findByRole("table", { name: "daily activity" })).toBeVisible();
    const styles = readFileSync(resolve(process.cwd(), "src/styles/usage.css"), "utf8");
    expect(styles).toMatch(
      /@container settings-content \(max-width: 680px\) \{(?:[^{}]|\{[^{}]*\})*\.usage-dashboard__table/,
    );
    expect(styles).not.toContain("usage-dashboard__table--narrow");
  });
});
