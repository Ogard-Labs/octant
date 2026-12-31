import {
  fireEvent,
  render as renderElement,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps, ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { UsageDashboardRequest, UsageDashboardResponse } from "@octant/contracts";
import {
  UsageDashboardClientFailure,
  type SpendCeilingClient,
  type UsageDashboardClient,
} from "@octant/client-runtime";
import { ThreadSpendCeiling, ThreadUsagePanel, useThreadSpendCeiling } from "./ThreadUsagePanel";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";

/** The usage row and the spend ceiling's row under it, with one ceiling reading for the thread. */
function ThreadUsageRows(
  props: ComponentProps<typeof ThreadUsagePanel> & {
    readonly spendCeilingClient: SpendCeilingClient;
    readonly spendCeilingShown?: boolean;
  },
) {
  const { spendCeilingClient, spendCeilingShown, ...usage } = props;
  const ceiling = useThreadSpendCeiling({
    client: spendCeilingClient,
    subjectId: usage.subjectId,
    subjectType: usage.subjectType,
  });
  return (
    <>
      <ThreadUsagePanel {...usage} />
      {ceiling === undefined ? null : (
        <ThreadSpendCeiling
          ceiling={ceiling}
          key={usage.subjectId}
          shown={spendCeilingShown === true}
        />
      )}
    </>
  );
}

function dashboard(
  totalRequests: number,
  requestsWithUnavailableUsage = 1,
): UsageDashboardResponse {
  return {
    summary: {
      totals: {
        totalInputTokens: 800,
        totalOutputTokens: 200,
        totalRequests,
        exactCount: totalRequests,
        estimatedCount: 0,
        reconciledCount: 0,
        staleCount: 0,
        unavailableCount: 0,
      },
      requestsWithUnavailableUsage,
      coverage: [],
      excludedRecordCount: 0,
    },
    activity: [],
    activityTruncated: false,
    breakdown: [],
    detail: [],
    detailTruncated: false,
    hosts: [],
    dimensionSources: [],
    timeZone: "UTC",
    queryAt: "2026-07-24T12:00:00.000Z",
  } as unknown as UsageDashboardResponse;
}

describe("ThreadUsagePanel", () => {
  it("reads the host with the thread pre-filtered", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    await renderOpen(
      <ThreadUsagePanel
        client={{ load } as UsageDashboardClient}
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );

    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    const request = load.mock.calls[0]![0] as UsageDashboardRequest;
    expect(request.filter).toEqual({
      subjectAggregateType: "thread.text",
      subjectAggregateId: "thread-1",
    });
  });

  it("shows the request count on one line and no split while a request left no usage", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    await renderOpen(
      <ThreadUsagePanel
        client={{ load } as UsageDashboardClient}
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );

    expect(await screen.findByText("4 requests · 1 without usage")).toBeInTheDocument();
    expect(screen.queryByText("Input tokens")).not.toBeInTheDocument();
    expect(screen.queryByText("Output tokens")).not.toBeInTheDocument();
  });

  it("names the without-usage count only when some requests left none", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4, 0));
    await renderOpen(
      <ThreadUsagePanel
        client={{ load } as UsageDashboardClient}
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );

    // The split takes the form the composer's popover gives it.
    expect(await screen.findByText("800 in · 200 out · 4 requests")).toBeInTheDocument();
  });

  it("hides the spend ceiling row when the setting is off and no ceiling is set", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const snapshot = vi.fn().mockResolvedValue({});
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );

    await waitFor(() => expect(snapshot).toHaveBeenCalled());
    expect(await screen.findByText("4 requests · 1 without usage")).toBeInTheDocument();
    expect(screen.queryByText("Spend ceiling")).not.toBeInTheDocument();
  });

  it("shows a ceiling that is set even when the setting is off", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const snapshot = vi.fn().mockResolvedValue({
      thread: { version: 2, policy: { tokenBudget: 2_000_000 } },
      threadRemaining: {
        ceilingTokens: 2_000_000,
        remainingTokens: 1_500_000,
        window: { kind: "lifetime" },
        version: 2,
      },
    });
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Spend ceiling, 2M tokens" }),
    ).toBeInTheDocument();
  });

  it("totals the thread's tokens on the folded section only when every request reported usage", async () => {
    const complete = vi.fn().mockResolvedValue(dashboard(4, 0));
    const { unmount } = renderElement(
      <ThreadUsagePanel
        client={{ load: complete } as UsageDashboardClient}
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );
    expect(
      await screen.findByRole("button", { name: /^Used by this thread, .* tokens$/ }),
    ).toBeVisible();
    unmount();

    const partial = vi.fn().mockResolvedValue(dashboard(4, 1));
    renderElement(
      <ThreadUsagePanel
        client={{ load: partial } as UsageDashboardClient}
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );
    await waitFor(() => expect(partial).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText(/Loading thread usage/)).toBeNull());
    expect(screen.getByRole("button", { name: "Used by this thread, Not reported" })).toBeVisible();
  });

  it("does not present a capped ledger scan as the thread total", async () => {
    const load = vi.fn().mockResolvedValue({ ...dashboard(5000, 0), scanTruncated: true });
    renderElement(
      <ThreadUsagePanel
        client={{ load } as UsageDashboardClient}
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );
    const button = await screen.findByRole("button", {
      name: "Used by this thread, Incomplete",
    });
    await userEvent.click(button);
    expect(screen.getByText(/Only part of this thread/)).toBeVisible();
  });

  it("hands the same filter to the full dashboard", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const onOpenUsageDashboard = vi.fn();
    await renderOpen(
      <ThreadUsagePanel
        client={{ load } as UsageDashboardClient}
        onOpenUsageDashboard={onOpenUsageDashboard}
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("4 requests · 1 without usage")).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByRole("button", { name: "Open Usage dashboard" }));
    expect(onOpenUsageDashboard).toHaveBeenCalledWith({
      subjectAggregateType: "thread.text",
      subjectAggregateId: "thread-1",
    });
  });

  it("says a thread has no recorded usage yet", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(0));
    await renderOpen(
      <ThreadUsagePanel
        client={{ load } as UsageDashboardClient}
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );

    await waitFor(() =>
      expect(document.querySelector(".environment-group__summary")).toHaveTextContent(
        "No usage yet",
      ),
    );
    expect(screen.queryByText(/No usage has been recorded/)).not.toBeInTheDocument();
  });

  it("shows the spend ceiling as one row that opens the form in a popover and closes it on Escape", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const snapshot = vi.fn().mockResolvedValue({});
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        spendCeilingShown
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );
    const row = await screen.findByRole("button", { name: "Spend ceiling, None" });
    expect(screen.queryByLabelText("Token spend ceiling")).not.toBeInTheDocument();
    expect(screen.queryByText("Spend ceiling", { selector: "h4" })).not.toBeInTheDocument();
    await userEvent.click(row);
    await userEvent.type(await screen.findByLabelText("Token spend ceiling"), "500");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByLabelText("Token spend ceiling")).toBeNull());
    expect(row).toHaveFocus();
    await userEvent.click(row);
    expect(await screen.findByLabelText("Token spend ceiling")).toHaveValue("");
  });

  it("reads a ceiling that is set in one short line on the row", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const snapshot = vi.fn().mockResolvedValue({
      thread: { version: 2, policy: { tokenBudget: 2_000_000, costBudgetUsdCents: 500 } },
      threadRemaining: {
        ceilingTokens: 2_000_000,
        remainingTokens: 1_500_000,
        ceilingUsdCents: 500,
        remainingUsdCents: 400,
        window: { kind: "lifetime" },
        version: 2,
      },
    });
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        spendCeilingShown
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );
    expect(
      await screen.findByRole("button", { name: "Spend ceiling, 2M tokens · $5" }),
    ).toBeInTheDocument();
  });

  it("masks the ceiling row, refusal and open sheet without sending or losing a money draft", async () => {
    const user = userEvent.setup();
    const client = { load: vi.fn().mockResolvedValue(dashboard(4, 0)) };
    const snapshot = vi.fn().mockResolvedValue({
      thread: { version: 2, policy: { costBudgetUsdCents: 25_40 } },
      threadRemaining: { ceilingUsdCents: 25_40, remainingUsdCents: 14_60 },
      projectRemaining: {
        ceilingTokens: 900,
        remainingTokens: 700,
        ceilingTurns: 18,
        remainingTurns: 12,
        ceilingRunTimeSeconds: 7200,
        remainingRunTimeSeconds: 3600,
      },
      refusal: {
        dimension: "monetary",
        message:
          "This thread's money ceiling has $14.60 remaining of $25.40. This request needs $19.35. Open Usage.",
      },
    });
    const execute = vi.fn().mockResolvedValue({ kind: "raised" });
    const spendCeilingClient = { snapshot, execute };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ThreadUsageRows
          client={client}
          spendCeilingClient={spendCeilingClient}
          subjectId="73000000-0000-4000-8000-000000000001"
          subjectType="thread.text"
        />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = renderElement(pane(true));
    const name = "Spend ceiling, 900 tokens · 18 turns · 2h · ••••";
    const trigger = await screen.findByRole("button", { name });
    expect(trigger).toHaveAttribute("title", name);
    expect(screen.getByRole("alert")).toHaveTextContent("This request needs ••••. Open Usage.");
    expect(document.body.innerHTML).not.toMatch(/14\.60|25\.40|19\.35/);
    await user.click(trigger);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "700 of 900 tokens remaining · 12 of 18 turns remaining · 1h of 2h agent run time remaining · •••• of •••• remaining",
    );

    rerender(pane(false));
    expect(trigger).toHaveAccessibleName("Spend ceiling, 900 tokens · 18 turns · 2h · $25.40");
    expect(screen.getByRole("status")).toHaveTextContent("$14.60 of $25.40 remaining");
    expect(screen.getByRole("alert")).toHaveTextContent("This request needs $19.35.");
    const money = screen.getByLabelText("Money ceiling in US dollars");
    await user.type(money, "83.71");
    rerender(pane(true));
    expect(money).toHaveValue("••••");
    expect(money).toHaveAttribute("readonly");
    expect(document.body.innerHTML).not.toMatch(/14\.60|25\.40|19\.35|83\.71/);
    const raise = screen.getByRole("button", { name: "Raise spend ceiling" });
    expect(raise).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear ceiling" })).toBeDisabled();
    fireEvent.submit(raise.closest("form")!);
    expect(execute).not.toHaveBeenCalled();
    expect(snapshot).toHaveBeenCalledOnce();
    expect(client.load).toHaveBeenCalledOnce();

    rerender(pane(false));
    expect(money).toHaveValue("83.71");
    expect(money).not.toHaveAttribute("readonly");
    await user.click(raise);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "raise-spend-ceiling", costBudgetUsdCents: 83_71 }),
    );
  });

  it("lets a thread set a token budget under a masked Project ceiling and masks host errors in both places", async () => {
    const snapshot = vi.fn().mockResolvedValue({
      project: { version: 2, policy: { costBudgetUsdCents: 66_80 } },
      projectRemaining: { ceilingUsdCents: 66_80 },
    });
    const execute = vi.fn().mockRejectedValue(new Error("Budget changed to $67.90."));
    renderElement(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <ThreadUsageRows
          client={undefined}
          spendCeilingClient={{ snapshot, execute }}
          subjectId="73000000-0000-4000-8000-000000000001"
          subjectType="thread.text"
        />
      </SettingsDisplayMaskContext>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Spend ceiling, ••••" }));
    expect(await screen.findByRole("status")).toHaveTextContent("money cannot be measured");
    await userEvent.type(screen.getByLabelText("Token spend ceiling"), "750");
    await userEvent.click(screen.getByRole("button", { name: "Set spend ceiling" }));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "set-spend-ceiling", policy: { tokenBudget: 750 } }),
    );
    expect(await screen.findAllByText("Budget changed to ••••.")).toHaveLength(2);
    expect(document.body.innerHTML).not.toMatch(/66\.80|67\.90/);
  });

  it("keeps a ceiling error under its row, once, whether the popover is open or closed", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const snapshot = vi.fn().mockRejectedValue(new Error("Ceiling service is down."));
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        onOpenUsageDashboard={vi.fn()}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        spendCeilingShown
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );
    const group = document.querySelector(".thread-usage__ceiling") as HTMLElement;
    expect(await within(group).findByRole("alert")).toHaveTextContent("Ceiling service is down.");
    await openSpendCeiling();
    await screen.findByLabelText("Token spend ceiling");
    expect(within(group).getByRole("alert")).toHaveTextContent("Ceiling service is down.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    // The open sheet repeats the words as a plain line, so a refusal is seen
    // where the person is typing.
    expect(screen.getAllByText("Ceiling service is down.")).toHaveLength(2);
  });

  it("names the same ceiling on the row and in the popover when the thread and the Project differ", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const snapshot = vi.fn().mockResolvedValue({
      thread: { version: 1 },
      project: { version: 2 },
      threadRemaining: {
        ceilingTokens: 1_000_000,
        remainingTokens: 900_000,
        window: { kind: "lifetime" },
        version: 1,
      },
      projectRemaining: {
        ceilingTokens: 2_000_000,
        remainingTokens: 100_000,
        window: { kind: "lifetime" },
        version: 2,
      },
    });
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        spendCeilingShown
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );
    const row = await screen.findByRole("button", { name: "Spend ceiling, 2M tokens" });
    await userEvent.click(row);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "100,000 of 2,000,000 tokens remaining",
    );
  });

  it("closes the popover and clears the fields when the thread changes", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const snapshot = vi.fn().mockResolvedValue({});
    const element = (subjectId: string) => (
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        spendCeilingShown
        subjectId={subjectId}
        subjectType="thread.text"
      />
    );
    const { rerender } = renderElement(element("73000000-0000-4000-8000-000000000001"));
    await userEvent.click(screen.getByRole("button", { name: /^Used by this thread/ }));
    await userEvent.click(await screen.findByRole("button", { name: /^Spend ceiling/ }));
    await userEvent.type(await screen.findByLabelText("Token spend ceiling"), "123");
    rerender(element("73000000-0000-4000-8000-000000000002"));
    await waitFor(() => expect(screen.queryByLabelText("Token spend ceiling")).toBeNull());
    await userEvent.click(await screen.findByRole("button", { name: /^Spend ceiling/ }));
    expect(await screen.findByLabelText("Token spend ceiling")).toHaveValue("");
  });

  it("names a token ceiling refusal and a recovery on Environment", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const snapshot = vi.fn().mockResolvedValue({
      refusal: {
        kind: "exhausted",
        scopeKind: "thread",
        scopeId: "73000000-0000-4000-8000-000000000001",
        dimension: "tokens",
        remainingTokens: 0,
        ceilingTokens: 1_000,
        recovery: ["raise-ceiling", "clear-ceiling", "open-usage", "pause-work"],
        message:
          "This thread's token spend ceiling has 0 tokens remaining of 1,000. Raise or clear the ceiling, open Usage for this thread, or pause work.",
      },
    });
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        spendCeilingShown
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Raise or clear the ceiling"),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("open Usage");
  });

  it("shows the tighter remaining capacity when thread and Project ceilings both exist", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const execute = vi.fn().mockResolvedValue({ kind: "raised" });
    const snapshot = vi.fn().mockResolvedValue({
      thread: { version: 3 },
      project: { version: 9 },
      threadRemaining: {
        remainingTokens: 800,
        ceilingTokens: 1_000,
        committedTokens: 200,
        reservedTokens: 0,
        window: { kind: "lifetime" },
        version: 3,
      },
      projectRemaining: {
        remainingTokens: 150,
        ceilingTokens: 500,
        committedTokens: 350,
        reservedTokens: 0,
        window: { kind: "calendar", period: "day", timeZone: "UTC" },
        version: 9,
      },
    });
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute } as never}
        spendCeilingShown
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );
    await openSpendCeiling();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("150 of 500 tokens remaining"),
    );
    expect(document.querySelector("form")).toHaveAttribute("novalidate");
    expect(screen.getByRole("button", { name: "Raise spend ceiling" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear ceiling" })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Token spend ceiling"), "2000");
    await userEvent.click(screen.getByRole("button", { name: "Raise spend ceiling" }));
    await waitFor(() => expect(execute).toHaveBeenCalled());
    expect(execute.mock.calls[0]![0]).toMatchObject({
      kind: "raise-spend-ceiling",
      expectedVersion: 3,
      tokenBudget: 2000,
    });
  });

  it("sets a thread ceiling without using the Project version when only a Project cap exists", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const execute = vi.fn().mockResolvedValue({ kind: "set" });
    const snapshot = vi.fn().mockResolvedValue({
      project: { version: 9 },
      projectRemaining: {
        remainingTokens: 150,
        ceilingTokens: 500,
        committedTokens: 350,
        reservedTokens: 0,
        window: { kind: "calendar", period: "day", timeZone: "UTC" },
        version: 9,
      },
    });
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute } as never}
        spendCeilingShown
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );
    await openSpendCeiling();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("150 of 500 tokens remaining"),
    );
    expect(document.querySelector("form")).toHaveAttribute("novalidate");
    expect(screen.getByRole("button", { name: "Set spend ceiling" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear ceiling" })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Token spend ceiling"), "400");
    await userEvent.click(screen.getByRole("button", { name: "Set spend ceiling" }));
    await waitFor(() => expect(execute).toHaveBeenCalled());
    expect(execute.mock.calls[0]![0]).toMatchObject({
      kind: "set-spend-ceiling",
      expectedVersion: 0,
      policy: { tokenBudget: 400 },
    });
  });

  it("raises a money ceiling in whole cents and reads what is left in dollars", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const execute = vi.fn().mockResolvedValue({ kind: "raised" });
    const snapshot = vi.fn().mockResolvedValue({
      thread: { version: 2, policy: { costBudgetUsdCents: 25_00 } },
      threadRemaining: {
        ceilingUsdCents: 25_00,
        usedUsdCents: 10_40,
        remainingUsdCents: 14_60,
        window: { kind: "lifetime" },
        version: 2,
      },
    });
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute } as never}
        spendCeilingShown
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );
    await openSpendCeiling();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("$14.60 of $25 remaining"),
    );
    expect(screen.getByText(/checked between turns/i)).toBeVisible();
    await userEvent.type(screen.getByLabelText("Money ceiling in US dollars"), "40.5");
    await userEvent.click(screen.getByRole("button", { name: "Raise spend ceiling" }));
    await waitFor(() => expect(execute).toHaveBeenCalled());
    expect(execute.mock.calls[0]![0]).toEqual({
      kind: "raise-spend-ceiling",
      scope: {
        kind: "thread",
        threadType: "thread.text",
        threadId: "73000000-0000-4000-8000-000000000001",
      },
      expectedVersion: 2,
      costBudgetUsdCents: 40_50,
    });
  });

  it("says a money ceiling cannot be measured when usage has no price, in the refusal's words", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const message =
      "This thread's money ceiling cannot be checked because some of its usage in this window has no price: the provider reported no cost and Octant has no rate for the model, or the provider reported no usage. Raise or clear the ceiling, open Usage for this thread, or pause work.";
    const snapshot = vi.fn().mockResolvedValue({
      thread: { version: 1, policy: { costBudgetUsdCents: 25_00, turnBudget: 40 } },
      threadRemaining: {
        ceilingUsdCents: 25_00,
        ceilingTurns: 40,
        usedTurns: 3,
        remainingTurns: 37,
        window: { kind: "lifetime" },
        version: 1,
      },
      refusal: {
        kind: "unknown-spend",
        scopeKind: "thread",
        scopeId: "73000000-0000-4000-8000-000000000001",
        dimension: "monetary",
        ceilingUsdCents: 25_00,
        recovery: ["raise-ceiling", "clear-ceiling", "open-usage", "pause-work"],
        message,
      },
    });
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        spendCeilingShown
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );
    await openSpendCeiling();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("has no price"));
    // The turns it can measure and the money it cannot, side by side.
    expect(screen.getByRole("status")).toHaveTextContent(
      "37 of 40 turns remaining · money cannot be measured",
    );
    expect(screen.queryByText("None")).not.toBeInTheDocument();
    expect(screen.getByText(/API-rate equivalents, not your bill/)).toBeVisible();
  });

  it("names a provider that reports no usage as not measured instead of refusing over it", async () => {
    const load = vi.fn().mockResolvedValue(dashboard(4));
    const snapshot = vi.fn().mockResolvedValue({
      thread: { version: 1, policy: { tokenBudget: 1_000 } },
      threadRemaining: {
        ceilingTokens: 1_000,
        committedTokens: 0,
        reservedTokens: 0,
        remainingTokens: 1_000,
        notMeasuredProviders: [
          {
            providerInstanceId: "73000000-0000-4000-8000-000000000005",
            displayName: "Agent CLI",
          },
        ],
        window: { kind: "lifetime" },
        version: 1,
      },
    });
    await renderOpen(
      <ThreadUsageRows
        client={{ load } as UsageDashboardClient}
        spendCeilingClient={{ snapshot, execute: vi.fn() } as never}
        spendCeilingShown
        subjectId="73000000-0000-4000-8000-000000000001"
        subjectType="thread.text"
      />,
    );
    await openSpendCeiling();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("1,000 of 1,000 tokens remaining"),
    );
    expect(
      screen.getByText(
        "Not measured: Agent CLI reports no usage, so its turns do not count toward the token or money budget. Turns and run time still count.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a host failure instead of an empty total", async () => {
    const load = vi.fn().mockRejectedValue(new UsageDashboardClientFailure("Host is down.", 0));
    await renderOpen(
      <ThreadUsagePanel
        client={{ load } as UsageDashboardClient}
        subjectId="thread-1"
        subjectType="thread.text"
      />,
    );

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Host is down."));
    expect(screen.queryByText("800")).not.toBeInTheDocument();
  });
});

/** The spend ceiling is one row; its form is in a popover. */
async function openSpendCeiling(): Promise<void> {
  await userEvent.click(await screen.findByRole("button", { name: /^Spend ceiling/ }));
}

/** Usage is a closed Environment row until the reader opens it. */
async function renderOpen(element: ReactElement): Promise<void> {
  renderElement(element);
  await userEvent.click(screen.getByRole("button", { name: /^Used by this thread/ }));
}
