import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  TurnDiagnosticsReport,
  TurnMetricsRecord,
  UsageDiagnosticsRequest,
} from "@octant/contracts";
import { buildTurnDiagnosticsReport } from "@octant/domain";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { TurnDiagnosticsWorkspace } from "./TurnDiagnosticsWorkspace";
import { UsageNamesProvider } from "./UsageName";
import { UsageWorkspace } from "./UsageWorkspace";

const provider = "66000000-0000-4000-8000-000000000001";
const checkoutThread = "66000000-0000-4000-8000-0000000000c1";
const folderlessThread = "66000000-0000-4000-8000-0000000000c2";
const now = Date.parse("2026-11-07T12:00:00.000Z");

function turn(overrides: Partial<Record<keyof TurnMetricsRecord, unknown>>): TurnMetricsRecord {
  return {
    threadId: checkoutThread,
    mode: "code",
    providerInstanceId: provider,
    modelId: "model-fast",
    stopReason: "end-of-turn",
    usage: { inputTokens: 10_000, outputTokens: 200, cacheReadInputTokens: 8_000 },
    metrics: {
      precision: "exact",
      wallMs: 9_000,
      timeToFirstTokenMs: 1_200,
      decodeOutputTokens: 200,
      decodeMs: 4_000,
      toolMs: 0,
      modelCalls: 1,
    },
    diagnostics: {
      toolCalls: 3,
      toolFailures: 1,
      tools: [
        { toolName: "Bash", calls: 3, failed: 1, unfinished: 0, totalMs: 3_000, maxMs: 2_000 },
      ],
    },
    startedAt: "2026-11-07T10:00:00.000Z",
    endedAt: "2026-11-07T10:00:09.000Z",
    ...overrides,
  } as TurnMetricsRecord;
}

function report(records: ReadonlyArray<TurnMetricsRecord>): TurnDiagnosticsReport {
  return buildTurnDiagnosticsReport(records, {
    generatedAt: "2026-11-07T12:00:00.000Z",
    bucket: "day",
    timeZone: "UTC",
  });
}

const troubledReport = report([
  turn({}),
  turn({
    threadId: folderlessThread,
    mode: "chat",
    stopReason: "failed",
    metrics: { precision: "unavailable", wallMs: 2_000 },
    diagnostics: {
      toolCalls: 0,
      toolFailures: 0,
      failure: {
        category: "rate-limited",
        usageLimit: "temporary",
        message: "Too many requests, slow down.",
      },
    },
    startedAt: "2026-11-07T11:00:00.000Z",
    endedAt: "2026-11-07T11:00:02.000Z",
  }),
]);

function mount(
  diagnostics: (request: UsageDiagnosticsRequest) => Promise<TurnDiagnosticsReport>,
  onOpenSubject = vi.fn(),
) {
  const client = { diagnostics: vi.fn(diagnostics) };
  render(
    <UsageNamesProvider
      names={
        new Map([
          [`provider/${provider}`, "Claude Code"],
          [`thread.text/${folderlessThread}`, "Quarterly report"],
        ])
      }
    >
      <TurnDiagnosticsWorkspace
        client={client}
        now={() => now}
        onOpenSubject={onOpenSubject}
        providers={[]}
        timeZone="UTC"
      />
    </UsageNamesProvider>,
  );
  return { client, onOpenSubject };
}

describe("the Diagnostics page", () => {
  it("hides model costs, their sum and change in Settings while keeping the report and thread links", async () => {
    const current = report([
      turn({ usage: { inputTokens: 100, outputTokens: 20, costUsd: 12.34 } }),
      turn({
        modelId: "other-$76.54",
        threadId: folderlessThread,
        mode: "chat",
        stopReason: "failed",
        usage: { inputTokens: 100, outputTokens: 20, costUsd: 23.45 },
        diagnostics: {
          toolCalls: 0,
          toolFailures: 0,
          failure: { category: "rate-limited", message: "Balance USD\n87.65" },
        },
      }),
    ]);
    const previous = report([
      turn({ usage: { inputTokens: 100, outputTokens: 20, costUsd: 4.56 } }),
    ]);
    const client = {
      diagnostics: vi.fn(async (request: UsageDiagnosticsRequest) =>
        request.filter?.to === current.generatedAt ? current : previous,
      ),
    };
    const onOpenSubject = vi.fn();
    const copyText = vi.fn(async (_text: string) => undefined);
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <TurnDiagnosticsWorkspace
          client={client}
          copyText={copyText}
          embedded
          now={() => now}
          onOpenSubject={onOpenSubject}
          timeZone="UTC"
        />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    const models = await screen.findByRole("table", { name: "Turn health by model" });
    expect(models).toHaveTextContent("$12.34");
    expect(models).toHaveTextContent("$23.45");
    const cost = () => screen.getByText("Provider-reported cost").parentElement;
    expect(cost()).not.toBeVisible();
    await userEvent.click(screen.getByText("More turn metrics"));
    expect(cost()).toHaveTextContent("35.79");
    expect(cost()).toHaveTextContent("31.23");

    rerender(pane(true));
    expect(document.body.innerHTML).not.toMatch(
      /\$|USD|12\.34|23\.45|35\.79|31\.23|76\.54|87\.65|cost/i,
    );
    expect(screen.getByText("Tool failure rate")).toBeVisible();
    expect(models).toHaveTextContent("50 tok/s / 50 tok/s");
    const failed = screen.getByRole("row", { name: /Rate limited · Balance ••••/ });
    await userEvent.click(within(failed).getByRole("button", { name: /Open the thread/ }));
    expect(onOpenSubject).toHaveBeenCalledWith("thread.text", folderlessThread);
    await userEvent.click(screen.getByRole("button", { name: "Copy diagnostics report as JSON" }));
    expect(copyText).toHaveBeenCalledWith(JSON.stringify(current, null, 2));

    rerender(pane(false));
    expect(models).toHaveTextContent("$23.45");
    expect(cost()).toBeVisible();
    expect(cost()).toHaveTextContent("31.23");
    expect(client.diagnostics).toHaveBeenCalledTimes(2);
  });

  it("shows how turns ended, why they failed, which tools broke, and each model's speed", async () => {
    mount(async () => troubledReport);

    const headline = await screen.findByRole("group", { name: "Headline figures" });
    expect(within(headline).getByText("Failed turns")).toBeInTheDocument();
    expect(within(headline).getByText("Finished")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Turns a day" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Model comparison" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "What fails most" })).toBeInTheDocument();
    expect(within(headline).getByText("Speed, typical")).toBeVisible();
    expect(within(headline).getByText("First token, typical")).toBeVisible();
    expect(screen.getByText("Tool failure rate")).not.toBeVisible();
    await userEvent.click(screen.getByText("More turn metrics"));
    expect(screen.getByText("Tool failure rate")).toBeVisible();

    const causes = screen.getByRole("table", { name: "Failures by cause" });
    expect(within(causes).getByText("Rate limited")).toBeInTheDocument();
    expect(within(causes).getByText("Too many requests, slow down.")).toBeInTheDocument();

    const tools = screen.getByRole("table", { name: "Tool reliability" });
    expect(within(tools).getByRole("rowheader", { name: "Bash" })).toBeInTheDocument();
    expect(within(tools).getByText("1 · 33%")).toBeInTheDocument();

    const models = screen.getByRole("table", { name: "Turn health by model" });
    const row = within(models).getByRole("row", { name: /Model Fast/ });
    expect(within(row).getByText("Claude Code")).toBeInTheDocument();
    expect(within(row).getByText("1.2 s / 1.2 s")).toBeInTheDocument();
    expect(within(row).getByText("50 tok/s / 50 tok/s")).toBeInTheDocument();
    // The rarer figures follow on the line under the model, inside the table.
    const more = row.nextElementSibling;
    expect(more).not.toBeNull();
    expect(more).toHaveTextContent("Input cache hit80%");
  });

  it("preserves a partial input cache hit and omits an inconsistent reading", async () => {
    mount(async () =>
      report([
        turn({ usage: { inputTokens: 1000, outputTokens: 200, cacheReadInputTokens: 995 } }),
        turn({
          modelId: "other",
          usage: { inputTokens: 10, outputTokens: 200, cacheReadInputTokens: 25 },
        }),
      ]),
    );
    const models = await screen.findByRole("table", { name: "Turn health by model" });
    const hits = within(models)
      .getAllByText("Input cache hit")
      .map((term) => term.nextElementSibling?.textContent);
    expect(hits).toEqual(["99.5%", "Not reported"]);
  });

  it("opens the thread of a turn to investigate", async () => {
    const { onOpenSubject } = mount(async () => troubledReport);

    const turns = await screen.findByRole("table", { name: "Turns to investigate" });
    const failed = within(turns).getByRole("row", { name: /Quarterly report/ });
    expect(within(failed).getByText("Failed")).toBeInTheDocument();
    await userEvent.click(within(failed).getByRole("button", { name: /Open the thread/ }));

    expect(onOpenSubject).toHaveBeenCalledWith("thread.text", folderlessThread);
  });

  it("says why each turn is listed, and counts nothing that did not happen", async () => {
    mount(async () => troubledReport);

    const turns = await screen.findByRole("table", { name: "Turns to investigate" });
    const [, failed, finished] = within(turns).getAllByRole("row");
    expect(within(failed!).getByText(/Too many requests, slow down\.$/)).toBeInTheDocument();
    expect(within(finished!).getByText("1 tool failure")).toBeInTheDocument();
  });

  it("says a speed no turn measured is unavailable rather than zero", async () => {
    mount(async () =>
      report([turn({ metrics: { precision: "unavailable", wallMs: 1_000 }, usage: undefined })]),
    );

    const headline = await screen.findByRole("group", { name: "Headline figures" });
    expect(within(headline).queryByText("Speed, typical")).toBeNull();
    const days = screen.getByRole("region", { name: "Day by day" });
    expect(within(days).queryByText("Speed, typical")).toBeNull();
  });

  it("asks again for one mode when the mode filter changes", async () => {
    const { client } = mount(async () => troubledReport);
    await screen.findByRole("group", { name: "Headline figures" });

    await userEvent.click(
      screen.getByRole("combobox", { name: "Filter diagnostics by thread scope" }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Folder threads" }));

    // One read for the span and one for the span before it, for each headline's change.
    await waitFor(() => {
      const work = client.diagnostics.mock.calls
        .map(([request]) => request)
        .filter((request) => request.filter?.mode === "work");
      expect(work.map((request) => [request.filter?.from, request.filter?.to])).toEqual([
        ["2026-10-31T12:00:00.000Z", "2026-11-07T12:00:00.000Z"],
        ["2026-10-24T12:00:00.000Z", "2026-10-31T12:00:00.000Z"],
      ]);
    });
  });

  it("states an empty range and a failed read, and retries on request", async () => {
    let fail = true;
    const { client } = mount(async () => {
      if (fail) throw new Error("Usage diagnostics failed with status 503.");
      return report([]);
    });

    expect(
      await screen.findByText("Usage diagnostics failed with status 503."),
    ).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    const empty = await screen.findByText("No turns in this range");
    // On its own page the line takes the box every page's empty line takes.
    expect(empty.closest(".surface-page-empty")).not.toBeNull();
    expect(client.diagnostics.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps an empty range's line in place when Octant health follows it on the page", async () => {
    render(
      <TurnDiagnosticsWorkspace
        client={{
          diagnostics: async () => report([]),
          hostHealth: async () => ({
            generatedAt: "2026-11-07T12:00:00.000Z" as never,
            resolution: "minute",
            retentionDays: 14,
            samples: [],
            restarts: [],
          }),
        }}
        now={() => now}
        providers={[]}
        timeZone="UTC"
      />,
    );
    const empty = await screen.findByText("No turns in this range");
    // A page box would stand over the health section that follows it.
    expect(empty.closest(".surface-page-empty")).toBeNull();
    expect(await screen.findByRole("region", { name: "Octant health" })).toBeInTheDocument();
  });
});

describe("the Diagnostics report copy", () => {
  it("copies the whole report as JSON, and a newer reading replaces the note", async () => {
    const copyText = vi.fn(async (_text: string) => undefined);
    const client = { diagnostics: vi.fn(async () => troubledReport) };
    render(
      <TurnDiagnosticsWorkspace
        client={client}
        copyText={copyText}
        now={() => now}
        timeZone="UTC"
      />,
    );
    await screen.findByRole("group", { name: "Headline figures" });

    await userEvent.click(screen.getByRole("button", { name: "Copy diagnostics report as JSON" }));
    expect(JSON.parse(copyText.mock.calls[0]?.[0] ?? "{}")).toMatchObject({ turns: 2 });
    expect(screen.getByText("Report copied as JSON.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Refresh diagnostics" }));
    await waitFor(() => expect(screen.queryByText("Report copied as JSON.")).toBeNull());
  });

  it("marks the previous figures as old and refuses to copy them while a changed filter loads", async () => {
    const copyText = vi.fn(async (_text: string) => undefined);
    // The dashboard may ask for more than one span per query, so hold them all.
    let hold = false;
    const held: Array<(value: TurnDiagnosticsReport) => void> = [];
    const client = {
      diagnostics: vi.fn(() => {
        if (!hold) return Promise.resolve(troubledReport);
        return new Promise<TurnDiagnosticsReport>((resolve) => {
          held.push(resolve);
        });
      }),
    };
    render(
      <TurnDiagnosticsWorkspace
        client={client}
        copyText={copyText}
        now={() => now}
        timeZone="UTC"
      />,
    );
    await screen.findByRole("group", { name: "Headline figures" });
    const copy = screen.getByRole("button", { name: "Copy diagnostics report as JSON" });
    expect(copy).toBeEnabled();
    hold = true;

    await userEvent.click(
      screen.getByRole("combobox", { name: "Filter diagnostics by thread scope" }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Folder threads" }));

    expect(
      await screen.findByText(/Updating… figures shown are for the previous filters/),
    ).toBeInTheDocument();
    expect(copy).toBeDisabled();

    for (const release of held) release(report([]));
    expect(await screen.findByText("No turns in this range")).toBeInTheDocument();
    expect(screen.queryByText(/Updating…/)).toBeNull();
    expect(copy).toBeEnabled();
  });

  it("says the tool figures are partial when a turn's per-tool tallies were cut", async () => {
    const cut = report([
      turn({
        diagnostics: {
          toolCalls: 40,
          toolFailures: 0,
          tools: [
            {
              toolName: "mcp__octant__octant_past_threads",
              calls: 30,
              failed: 0,
              unfinished: 0,
              totalMs: 900,
              maxMs: 200,
            },
          ],
          toolsTruncated: true,
        },
      }),
    ]);
    render(
      <TurnDiagnosticsWorkspace
        client={{ diagnostics: vi.fn(async () => cut) }}
        now={() => now}
        timeZone="UTC"
      />,
    );

    expect(await screen.findByText(/Tool figures are partial: 1 turn ran/)).toBeInTheDocument();
  });

  it("says a provider that never reported its cache has no hit rate rather than 0%", async () => {
    const client = {
      diagnostics: vi.fn(async () =>
        report([turn({ usage: { inputTokens: 5_000, outputTokens: 10 } })]),
      ),
    };
    render(<TurnDiagnosticsWorkspace client={client} now={() => now} timeZone="UTC" />);

    const models = await screen.findByRole("table", { name: "Turn health by model" });
    expect(within(models).getAllByText("Not reported").length).toBeGreaterThan(0);
    expect(within(models).queryByText("0%")).toBeNull();
  });
});

describe("the Usage destination", () => {
  it("offers Turn health beside Requests when the host can report them", async () => {
    const dashboardClient = { load: vi.fn(() => new Promise<never>(() => undefined)) };
    render(
      <UsageWorkspace
        client={dashboardClient as never}
        diagnosticsClient={{ diagnostics: vi.fn(async () => troubledReport) }}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Turn health" }));

    expect(await screen.findByRole("heading", { name: "Turn health" })).toBeInTheDocument();
    expect(await screen.findByRole("group", { name: "Headline figures" })).toBeInTheDocument();
  });
});
