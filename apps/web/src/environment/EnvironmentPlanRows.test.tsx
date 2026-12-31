import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import { decodeProviderInstanceId, decodeProviderUsageLimitsSnapshot } from "@octant/contracts";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "../context/composerContextMeterScope";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { EnvironmentPlanRows } from "./EnvironmentPlanRows";

const NOW = "2026-10-20T12:00:00.000Z";
const ACCOUNT = decodeProviderInstanceId("10000000-0000-4000-8000-000000000001");
const OTHER_ACCOUNT = decodeProviderInstanceId("10000000-0000-4000-8000-000000000002");

interface ReportedWindow {
  readonly window: string;
  readonly used: number;
  readonly resetsAt?: string;
}

/** The snapshot the window holds for every account, with one account's own windows in it. */
function planClient(windows: ReadonlyArray<ReportedWindow>, observedAt = NOW) {
  const list = vi.fn(async () =>
    decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: NOW,
      entries: [
        {
          providerInstanceId: ACCOUNT,
          status: "available",
          source: "provider-runtime",
          observedAt,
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
            updatedAt: observedAt,
            rateLimitWindows: windows.map((window) => ({
              window: window.window,
              status: window.used >= 1 ? "exhausted" : "allowed",
              utilization: window.used,
              ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
              observedAt,
            })),
          },
        },
      ],
    }),
  );
  return { list } as unknown as ProviderUsageLimitsClient & { readonly list: typeof list };
}

async function renderRows(
  client: ProviderUsageLimitsClient,
  options: {
    readonly account?: typeof ACCOUNT;
    readonly onOpenUsage?: () => void;
  } = { account: ACCOUNT },
) {
  const result = render(
    <PlanUsageProvider client={client}>
      <ComposerContextMeterProvider
        status="ready"
        {...(options.onOpenUsage === undefined ? {} : { onOpenUsage: options.onOpenUsage })}
      >
        <ComposerContextMeterGate enabled>
          <EnvironmentPlanRows providerInstanceId={options.account} />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>
    </PlanUsageProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return result;
}

const rowOf = (name: string) => screen.getByText(name).closest(".environment-row") as HTMLElement;

describe("the plan rows in Environment", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows what is left of the shortest and the longest limit, and says the whole of it aloud", async () => {
    const resetsAt = "2026-10-20T14:52:00.000Z";
    await renderRows(
      planClient([
        { window: "five_hour", used: 0.38, resetsAt },
        { window: "one_day", used: 0.5 },
        { window: "seven_day", used: 0.61 },
      ]),
    );
    expect(rowOf("5 hours")).toHaveTextContent("62% left");
    expect(rowOf("Week")).toHaveTextContent("39% left");
    // Never more than two: the day between them is on the Usage page.
    expect(document.querySelectorAll(".environment-row")).toHaveLength(2);
    const spoken = "5-hour limit, 62 percent left, resets in 2h 52m";
    expect(within(rowOf("5 hours")).getByText(spoken)).toHaveClass("sr-only");
    expect(within(rowOf("Week")).getByText("7-day limit, 39 percent left")).toHaveClass("sr-only");
    // The meter shows the figure beside it and is not read out a second time.
    const meters = [...document.querySelectorAll<HTMLElement>(".dot-meter")];
    expect(meters.map((meter) => meter.style.getPropertyValue("--dot-meter-share"))).toEqual([
      "0.62",
      "0.39",
    ]);
    expect(screen.queryByRole("meter")).toBeNull();
  });

  it("opens Usage settings from a row where the window can", async () => {
    const onOpenUsage = vi.fn();
    await renderRows(planClient([{ window: "seven_day", used: 0.61 }]), {
      account: ACCOUNT,
      onOpenUsage,
    });
    await userEvent.click(
      screen.getByRole("button", { name: "7-day limit, 39 percent left. Open Usage settings" }),
    );
    expect(onOpenUsage).toHaveBeenCalledOnce();
  });

  it("says Limit reached in words when nothing is left", async () => {
    await renderRows(planClient([{ window: "five_hour", used: 1 }]));
    expect(rowOf("5 hours")).toHaveTextContent("Limit reached");
    expect(rowOf("5 hours")).not.toHaveTextContent("0%");
  });

  it("keeps an old reading's figure and says how old it is", async () => {
    await renderRows(planClient([{ window: "seven_day", used: 0.61 }], "2026-10-20T07:00:00.000Z"));
    expect(rowOf("Week")).toHaveTextContent("39% left, 5h ago");
    expect(
      within(rowOf("Week")).getByText("7-day limit, 39 percent left, last read 5h ago"),
    ).toHaveClass("sr-only");
  });

  it("draws nothing for an account with no plan reading, and never another account's", async () => {
    const none = await renderRows(planClient([]));
    expect(none.container).toBeEmptyDOMElement();
    none.unmount();
    const other = await renderRows(planClient([{ window: "seven_day", used: 0.61 }]), {
      account: OTHER_ACCOUNT,
    });
    expect(other.container).toBeEmptyDOMElement();
    other.unmount();
    const unknown = await renderRows(planClient([{ window: "seven_day", used: 0.61 }]), {});
    expect(unknown.container).toBeEmptyDOMElement();
  });

  it("asks the host for nothing of its own", async () => {
    const client = planClient([{ window: "seven_day", used: 0.61 }]);
    const { rerender } = await renderRows(client);
    // The one read is the window's, which the rail's ring shares.
    expect(client.list).toHaveBeenCalledTimes(1);
    rerender(
      <PlanUsageProvider client={client}>
        <EnvironmentPlanRows providerInstanceId={ACCOUNT} />
        <EnvironmentPlanRows providerInstanceId={ACCOUNT} />
      </PlanUsageProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(client.list).toHaveBeenCalledTimes(1);
  });
});
