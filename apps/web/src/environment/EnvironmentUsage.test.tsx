import type { UsageDashboardClient } from "@octant/client-runtime";
import type { SpendCeilingClient } from "@octant/client-runtime/spend-ceiling-client";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "../context/composerContextMeterScope";
import { EnvironmentUsage, type EnvironmentUsageSource } from "./EnvironmentUsage";

const threadId = "73000000-0000-4000-8000-000000000001";

function source(
  ceiling: Record<string, unknown>,
  overrides: Partial<EnvironmentUsageSource> = {},
): EnvironmentUsageSource {
  return {
    subjectType: "thread.checkout",
    subjectId: threadId,
    usageDashboardClient: {
      load: vi.fn(() => new Promise(() => undefined)),
    } as unknown as UsageDashboardClient,
    spendCeilingClient: {
      snapshot: vi.fn(async () => ceiling),
      execute: vi.fn(),
    } as unknown as SpendCeilingClient,
    ...overrides,
  };
}

function renderUsage(usage: EnvironmentUsageSource) {
  return render(
    <ComposerContextMeterProvider
      fallback={{ limits: [], contextTokens: 68_000, contextWindow: 200_000 }}
      status="ready"
      subjectKey={`thread.checkout:${threadId}`}
    >
      <ComposerContextMeterGate enabled>
        <EnvironmentUsage source={usage} />
      </ComposerContextMeterGate>
    </ComposerContextMeterProvider>,
  );
}

describe("Environment's usage rows", () => {
  it("folds what the thread has used and its ceiling under the Context row", async () => {
    const user = userEvent.setup();
    const usage = source({}, { spendCeilingShown: true });
    renderUsage(usage);
    await waitFor(() => expect(usage.spendCeilingClient?.snapshot).toHaveBeenCalledOnce());
    expect(screen.queryByRole("button", { name: /^Used by this thread/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Spend ceiling/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Context, 34 percent used" }));
    expect(screen.getByRole("button", { name: /^Used by this thread/ })).toBeVisible();
    expect(screen.getByRole("button", { name: "Spend ceiling, None" })).toBeVisible();
  });

  it("keeps a ceiling that refused a turn in view without opening anything", async () => {
    const message =
      "This thread's token spend ceiling has 0 tokens remaining of 1,000. Raise or clear the ceiling, open Usage for this thread, or pause work.";
    const usage = source({
      thread: { version: 1, policy: { tokenBudget: 1_000 } },
      refusal: {
        kind: "exhausted",
        scopeKind: "thread",
        scopeId: threadId,
        dimension: "tokens",
        remainingTokens: 0,
        ceilingTokens: 1_000,
        recovery: ["raise-ceiling", "clear-ceiling", "open-usage", "pause-work"],
        message,
      },
    });
    renderUsage(usage);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: /^Spend ceiling/ })).toBeVisible();
    // Not twice: opening the Context row does not repeat it there.
    await userEvent.click(screen.getByRole("button", { name: "Context, 34 percent used" }));
    expect(screen.getAllByRole("button", { name: /^Spend ceiling/ })).toHaveLength(1);
  });

  it("shows no ceiling row while the setting is off and none is set", async () => {
    const usage = source({});
    renderUsage(usage);
    await waitFor(() => expect(usage.spendCeilingClient?.snapshot).toHaveBeenCalledOnce());
    await userEvent.click(screen.getByRole("button", { name: "Context, 34 percent used" }));
    expect(screen.getByRole("button", { name: /^Used by this thread/ })).toBeVisible();
    expect(screen.queryByText("Spend ceiling")).toBeNull();
  });
});
