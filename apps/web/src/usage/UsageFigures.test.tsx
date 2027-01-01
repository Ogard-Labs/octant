import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import {
  decodeProviderInstanceId,
  decodeProviderUsageLimitsSnapshot,
  type ProviderInstance,
} from "@octant/contracts";
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanUsageProvider } from "./PlanUsageContext";
import { UsageColumnChart } from "./UsageColumnChart";
import { UsageFigure, UsageFigures, UsagePlanFigure } from "./UsageFigures";

const NOW = "2026-10-20T12:00:00.000Z";
const ACCOUNT = decodeProviderInstanceId("10000000-0000-4000-8000-000000000001");
const INSTANCES = [{ id: ACCOUNT, displayName: "Codex" } as unknown as ProviderInstance];
const DAY = 86_400_000;

function planClient(windows: ReadonlyArray<{ readonly window: string; readonly used: number }>) {
  const list = vi.fn(async () =>
    decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: NOW,
      entries: [
        {
          providerInstanceId: ACCOUNT,
          status: "available",
          source: "provider-runtime",
          observedAt: NOW,
          limits: {
            providerInstanceId: ACCOUNT,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "available",
            source: "observed-evidence",
            confidence: "high",
            updatedAt: NOW,
            rateLimitWindows: windows.map(({ window, used }) => ({
              window,
              status: used >= 1 ? "exhausted" : "allowed",
              utilization: used,
              observedAt: NOW,
            })),
          },
        },
      ],
    }),
  );
  return { list } as unknown as ProviderUsageLimitsClient & { readonly list: typeof list };
}

async function renderPlan(client: ProviderUsageLimitsClient | undefined) {
  const figures = (
    <UsageFigures label="Summary totals">
      <UsageFigure label="Requests" value="12" />
      <UsagePlanFigure />
    </UsageFigures>
  );
  render(
    client === undefined ? (
      figures
    ) : (
      <PlanUsageProvider client={client} instances={INSTANCES}>
        {figures}
      </PlanUsageProvider>
    ),
  );
  await act(async () => vi.advanceTimersByTimeAsync(0));
}

describe("the figures a Usage tab opens on", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => vi.useRealTimers());

  it("gives what is left of each plan window in words, from the reading the window holds", async () => {
    const client = planClient([
      { window: "five_hour", used: 0.25 },
      { window: "seven_day", used: 1 },
    ]);
    await renderPlan(client);
    const plan = screen.getByRole("group", { name: "Plan limits, Codex" });
    expect(within(plan).getByText("75% left")).toBeVisible();
    expect(plan.querySelectorAll(".usage-plan-figure__window")).toHaveLength(2);
    expect(plan.querySelector('.usage-plan-figure__left[data-level="spent"]')).not.toBeNull();
    // The figure draws what is already read and asks for nothing itself.
    expect(client.list).toHaveBeenCalledTimes(1);
  });

  it("leaves the plan out where no provider has reported one", async () => {
    await renderPlan(undefined);
    expect(screen.getByText("Requests")).toBeVisible();
    expect(screen.queryByRole("group", { name: /Plan limits/ })).toBeNull();
  });
});

describe("the chart of columns over time", () => {
  it("keeps the place of a day nobody reported and names it", () => {
    const { container } = render(
      <UsageColumnChart
        columns={[
          { at: 0, parts: [{ key: "a", value: 4 }] },
          { at: 2 * DAY, parts: [{ key: "a", value: 2 }] },
        ]}
        date={(at) => `Day ${String(at / DAY)}`}
        interval={DAY}
        missing="No report"
        onRead={() => undefined}
        read={undefined}
      />,
    );
    const words = [...container.querySelectorAll("text")].map((text) => text.textContent);
    expect(words).toEqual(expect.arrayContaining(["Day 0", "Day 1", "Day 2", "No report"]));
    expect(container.querySelectorAll(".usage-activity-chart__bar")).toHaveLength(2);
  });
});
