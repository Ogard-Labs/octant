import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { UsageDashboardResponse } from "@octant/contracts";
import type { UsageDashboardClient } from "@octant/client-runtime";
import { ComposerContextMeter } from "../context/ComposerContextMeter";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "../context/composerContextMeterScope";
import { ThreadUsagePanel } from "./ThreadUsagePanel";
import { ThreadUsageClientProvider } from "./threadUsageClient";
import { ThreadUsedFact, threadUsedReading, threadUsedText } from "./threadUsageReading";

function dashboard(
  input: number,
  output: number,
  requests: number,
  withoutUsage = 0,
): UsageDashboardResponse {
  return {
    summary: {
      totals: {
        totalInputTokens: input,
        totalOutputTokens: output,
        totalRequests: requests,
      },
      requestsWithUnavailableUsage: withoutUsage,
      coverage: [],
      excludedRecordCount: 0,
    },
    scanTruncated: false,
  } as unknown as UsageDashboardResponse;
}

describe("threadUsedReading", () => {
  it("gives one figure with its split, the same text everywhere", () => {
    expect(threadUsedText(threadUsedReading("ready", dashboard(55_200, 1_900, 12)))).toBe(
      "57.1K tokens (55.2K in · 1.9K out)",
    );
    expect(threadUsedText(threadUsedReading("ready", dashboard(0, 0, 0)))).toBe("No usage yet");
    // A request whose runtime reported nothing makes any total a low one.
    expect(threadUsedText(threadUsedReading("ready", dashboard(10, 2, 3, 1)))).toBeUndefined();
    expect(threadUsedText(threadUsedReading("loading", undefined))).toBeUndefined();
  });
});

describe("one thread's usage in three places", () => {
  it("names and counts it the same in the popover, Environment and the Agents tool", async () => {
    const user = userEvent.setup();
    const load = vi.fn().mockResolvedValue(dashboard(55_200, 1_900, 12));
    const client = { load } as unknown as UsageDashboardClient;
    render(
      <ThreadUsageClientProvider value={client}>
        <ComposerContextMeterProvider
          fallback={{ inputTokens: 90_000, outputTokens: 5_100, contextTokens: 41_000, limits: [] }}
          status="not-planned"
          subjectKey="thread.checkout:thread-1"
        >
          <ComposerContextMeterGate enabled>
            <ComposerContextMeter />
          </ComposerContextMeterGate>
        </ComposerContextMeterProvider>
        <ThreadUsagePanel client={client} subjectId="thread-1" subjectType="thread.checkout" />
        <dl aria-label="Agent facts">
          <ThreadUsedFact subjectId="thread-1" subjectType="thread.checkout" />
        </dl>
      </ThreadUsageClientProvider>,
    );

    const ring = screen.getByRole("button", { name: /Show context usage/i });
    // The ring's name carries no third figure.
    expect(ring).not.toHaveAccessibleName(/90K|5\.1K/);
    await user.click(ring);
    const popover = screen.getByRole("dialog", { name: "Context and usage" });
    await waitFor(() =>
      expect(popover).toHaveTextContent("Used by this thread57.1K tokens55.2K in · 1.9K out"),
    );
    expect(popover).toHaveTextContent(/In context now41(\.0)?K/);
    // The provider's own sum of its turns is not a third figure.
    expect(popover).not.toHaveTextContent("95.1K");
    expect(popover).not.toHaveTextContent("90K");

    await user.keyboard("{Escape}");
    const environmentRow = screen.getByRole("button", { name: /^Used by this thread/ });
    expect(environmentRow).toHaveTextContent("57.1K tokens");
    await user.click(environmentRow);
    expect(
      within(screen.getByRole("region", { name: "Thread usage" })).getByText(
        "55.2K in · 1.9K out · 12 requests",
      ),
    ).toBeVisible();
    expect(
      within(screen.getByLabelText("Agent facts")).getByText("Used by this thread"),
    ).toBeVisible();
    expect(screen.getByLabelText("Agent facts")).toHaveTextContent(
      "Used by this thread57.1K tokens (55.2K in · 1.9K out)",
    );
    // A narrow panel can leave the split to the value's tooltip.
    expect(
      within(screen.getByLabelText("Agent facts")).getByTitle("55.2K in · 1.9K out").tagName,
    ).toBe("DD");
    for (const call of load.mock.calls) {
      expect(call[0]).toMatchObject({
        filter: { subjectAggregateType: "thread.checkout", subjectAggregateId: "thread-1" },
      });
    }
  });
});
