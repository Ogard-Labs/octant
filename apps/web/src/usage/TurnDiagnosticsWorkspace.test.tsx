import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  TurnDiagnosticsReport,
  TurnMetricsRecord,
  UsageDiagnosticsRequest,
} from "@octant/contracts";
import { buildTurnDiagnosticsReport } from "@octant/domain";
import { TurnDiagnosticsWorkspace } from "./TurnDiagnosticsWorkspace";
import { UsageNamesProvider } from "./UsageName";
import { UsageWorkspace } from "./UsageWorkspace";

const provider = "66000000-0000-4000-8000-000000000001";
const codeThread = "66000000-0000-4000-8000-0000000000c1";
const chatThread = "66000000-0000-4000-8000-0000000000c2";
const now = Date.parse("2026-11-07T12:00:00.000Z");

function turn(overrides: Partial<Record<keyof TurnMetricsRecord, unknown>>): TurnMetricsRecord {
  return {
    threadId: codeThread,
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
    threadId: chatThread,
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
          [`chat-thread/${chatThread}`, "Quarterly report"],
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
  it("shows how turns ended, why they failed, which tools broke, and each model's speed", async () => {
    mount(async () => troubledReport);

    const headline = await screen.findByRole("region", { name: "Headline figures" });
    expect(within(headline).getByText("Failed turns")).toBeInTheDocument();
    expect(within(headline).getByText("Finished")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "How turns ended" })).toBeInTheDocument();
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

    const models = screen.getByRole("table", { name: "Benchmarks by model" });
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
    const models = await screen.findByRole("table", { name: "Benchmarks by model" });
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

    expect(onOpenSubject).toHaveBeenCalledWith("chat-thread", chatThread);
  });

  it("says a speed no turn measured is unavailable rather than zero", async () => {
    mount(async () =>
      report([turn({ metrics: { precision: "unavailable", wallMs: 1_000 }, usage: undefined })]),
    );

    const headline = await screen.findByRole("region", { name: "Headline figures" });
    expect(within(headline).queryByText("Speed, typical")).toBeNull();
    expect(screen.queryByRole("region", { name: "Speed over time" })).toBeNull();
  });

  it("asks again for one mode when the mode filter changes", async () => {
    const { client } = mount(async () => troubledReport);
    await screen.findByRole("region", { name: "Headline figures" });

    await userEvent.click(
      screen.getByRole("combobox", { name: "Filter diagnostics by thread type" }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Older folder threads" }));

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

describe("the Same prompt section", () => {
  const promptDigest = "ab".repeat(32);
  const sharedPrompt = report([
    turn({ promptDigest }),
    turn({
      promptDigest,
      modelId: "model-slow",
      threadId: chatThread,
      mode: "chat",
      usage: { inputTokens: 900, outputTokens: 300, costUsd: 0.0123 },
      metrics: {
        precision: "exact",
        wallMs: 20_000,
        timeToFirstTokenMs: 2_400,
        decodeOutputTokens: 300,
        decodeMs: 10_000,
        toolMs: 0,
        modelCalls: 1,
      },
      startedAt: "2026-11-07T11:00:00.000Z",
      endedAt: "2026-11-07T11:00:20.000Z",
    }),
  ]);

  it("compares each model that was sent the same prompt and opens the newest thread", async () => {
    const { onOpenSubject } = mount(async () => sharedPrompt);

    const section = await screen.findByRole("region", { name: "Same prompt" });
    const table = within(section).getByRole("table");
    const slow = within(table).getByRole("row", { name: /Model Slow/ });
    expect(within(slow).getByText("2.4 s")).toBeInTheDocument();
    expect(within(slow).getByText("30 tok/s")).toBeInTheDocument();
    expect(within(slow).getByText("900 / 300")).toBeInTheDocument();
    expect(within(slow).getByText("$0.0123")).toBeInTheDocument();
    expect(within(table).getByRole("row", { name: /Model Fast/ })).toBeInTheDocument();

    await userEvent.click(within(section).getByRole("button", { name: /last sent the prompt/ }));
    expect(onOpenSubject).toHaveBeenCalledWith("chat-thread", chatThread);
  });

  it("says so when no prompt was sent to more than one model", async () => {
    mount(async () => troubledReport);

    const section = await screen.findByRole("region", { name: "Same prompt" });
    expect(
      within(section).getByText(/No prompt in this range was sent to more than one model/),
    ).toBeInTheDocument();
    expect(within(section).queryByRole("table")).toBeNull();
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
    await screen.findByRole("region", { name: "Headline figures" });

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
    await screen.findByRole("region", { name: "Headline figures" });
    const copy = screen.getByRole("button", { name: "Copy diagnostics report as JSON" });
    expect(copy).toBeEnabled();
    hold = true;

    await userEvent.click(
      screen.getByRole("combobox", { name: "Filter diagnostics by thread type" }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Older folder threads" }));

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
            { toolName: "Read", calls: 30, failed: 0, unfinished: 0, totalMs: 900, maxMs: 200 },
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

    const models = await screen.findByRole("table", { name: "Benchmarks by model" });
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
    expect(await screen.findByRole("region", { name: "Headline figures" })).toBeInTheDocument();
  });
});
