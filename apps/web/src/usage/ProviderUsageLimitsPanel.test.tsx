import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeProviderUsageLimitsSnapshot,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderUsageLimitsSnapshot,
} from "@octant/contracts";
import { ProviderUsageLimitsPanel } from "./ProviderUsageLimitsPanel";
import { decodeHostId } from "@octant/contracts/host";
import { providerLimitAccounts } from "@octant/client-runtime/paired-provider-usage-limits";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import {
  readHideAccountIdentities,
  writeHideAccountIdentities,
} from "../privacy/hideAccountIdentities";
import * as pairedLimits from "./usePairedProviderLimits";

const providerInstanceId = "11111111-1111-4111-8111-111111111111" as ProviderInstanceId;
const provider = {
  id: providerInstanceId,
  displayName: "Primary provider",
  driverKind: "codex",
  enabled: true,
  environmentPolicy: "inherit-host",
  configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
  version: 1,
  createdAt: "2026-08-23T12:00:00.000Z",
  updatedAt: "2026-08-23T12:00:00.000Z",
} as ProviderInstance;

function snapshot(
  status: "available" | "unavailable" | "failed" = "available",
): ProviderUsageLimitsSnapshot {
  return decodeProviderUsageLimitsSnapshot({
    version: 1,
    refreshedAt: "2026-08-23T12:00:00.000Z",
    entries: [
      status === "available"
        ? {
            providerInstanceId,
            status,
            source: "provider-runtime",
            observedAt: "2026-08-23T12:00:00.000Z",
            limits: {
              providerInstanceId,
              scope: "account",
              requests: {
                status: "available",
                limit: 100,
                remaining: 25,
                resetsAt: "2026-08-23T13:00:00.000Z",
              },
              tokens: { status: "unavailable" },
              concurrency: { status: "unavailable" },
              retry: { status: "inactive" },
              quota: "available",
              source: "observed-evidence",
              confidence: "high",
              updatedAt: "2026-08-23T12:00:00.000Z",
              rateLimitWindows: [
                {
                  window: "five_hour",
                  status: "warning",
                  utilization: 0.75,
                  resetsAt: "2026-08-23T13:00:00.000Z",
                  observedAt: "2026-08-23T12:00:00.000Z",
                },
              ],
            },
          }
        : status === "unavailable"
          ? {
              providerInstanceId,
              status,
              source: "provider-runtime",
              reason: "unsupported",
              observedAt: "2026-08-23T12:00:00.000Z",
            }
          : {
              providerInstanceId,
              status,
              source: "provider-runtime",
              observedAt: "2026-08-23T12:05:00.000Z",
              failure: {
                category: "rate-limited",
                message: "Provider limits could not be refreshed.",
                retryAt: "2026-08-23T12:10:00.000Z",
              },
              staleLimits: {
                providerInstanceId,
                scope: "account",
                requests: { status: "available", limit: 100, remaining: 25 },
                tokens: { status: "unavailable" },
                concurrency: { status: "unavailable" },
                retry: { status: "inactive" },
                quota: "available",
                source: "observed-evidence",
                confidence: "high",
                updatedAt: "2026-08-23T12:00:00.000Z",
              },
              lastSuccessfulAt: "2026-08-23T12:00:00.000Z",
            },
    ],
  });
}

describe("ProviderUsageLimitsPanel", () => {
  it("pools accounts from chosen computers and keeps the last reading when one disconnects", async () => {
    vi.useFakeTimers({ now: new Date("2026-08-23T12:00:00.000Z"), toFake: ["Date"] });
    const hostId = decodeHostId("mini");
    const data = snapshot();
    const remote = providerLimitAccounts(hostId, data, [provider], "Mini");
    const refresh = vi.fn(async () => {});
    const paired = vi.spyOn(pairedLimits, "usePairedProviderLimits");
    paired.mockReturnValue({
      hosts: [{ hostId, hostDisplayName: "Mini", freshness: "ready", accounts: remote }],
      refresh,
    });
    try {
      const user = userEvent.setup();
      const client = { list: vi.fn(async () => data), refresh: vi.fn(async () => data) };
      const panel = <ProviderUsageLimitsPanel client={client} instances={[provider]} />;
      const { rerender } = render(panel);
      expect(
        await screen.findByRole("meter", {
          name: "Primary provider · This computer, 5-hour window remaining",
        }),
      ).toBeVisible();
      expect(
        screen.getByRole("meter", { name: "Primary provider · Mini, 5-hour window remaining" }),
      ).toHaveValue(25);

      paired.mockReturnValue({
        hosts: [
          {
            hostId,
            hostDisplayName: "Mini",
            freshness: "stale",
            accounts: remote.map((account) => ({ ...account, stale: true })),
          },
        ],
        refresh,
      });
      rerender(<ProviderUsageLimitsPanel client={client} instances={[provider]} />);
      expect(screen.getByText("Mini · Stale")).toBeVisible();
      expect(
        screen.getByRole("meter", {
          name: "Primary provider · Mini, 5-hour window remaining, stale",
        }),
      ).toHaveValue(25);
      await user.click(screen.getByRole("button", { name: "All computers" }));
      await user.click(await screen.findByRole("menuitemcheckbox", { name: /Mini/ }));
      expect(screen.queryByText("Mini · Stale")).toBeNull();
      expect(screen.queryByRole("meter", { name: /Primary provider · Mini/ })).toBeNull();
    } finally {
      paired.mockRestore();
      vi.useRealTimers();
    }
  });

  it("expires a quota at its reset boundary instead of waiting another minute", async () => {
    vi.useFakeTimers({ now: new Date("2026-08-23T12:00:00.000Z") });
    try {
      const original = snapshot();
      const data = decodeProviderUsageLimitsSnapshot({
        ...original,
        entries: original.entries.map((entry) =>
          entry.status !== "available"
            ? entry
            : {
                ...entry,
                limits: {
                  ...entry.limits,
                  rateLimitWindows: [
                    {
                      window: "five_hour",
                      status: "allowed",
                      utilization: 0.5,
                      resetsAt: "2026-08-23T12:00:05.000Z",
                      observedAt: "2026-08-23T12:00:00.000Z",
                    },
                  ],
                },
              },
        ),
      });
      await act(async () => {
        render(
          <ProviderUsageLimitsPanel
            client={{ list: async () => data, refresh: async () => data }}
            instances={[provider]}
          />,
        );
      });
      expect(screen.getByRole("meter", { name: "5-hour window remaining" })).toBeVisible();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(
        screen.queryByRole("meter", { name: "5-hour window remaining" }),
      ).not.toBeInTheDocument();
      expect(screen.getByText("Awaiting updated limits")).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("states an exhausted window without inventing a percentage", async () => {
    const original = snapshot();
    const data = decodeProviderUsageLimitsSnapshot({
      ...original,
      entries: original.entries.map((entry) =>
        entry.status !== "available"
          ? entry
          : {
              ...entry,
              limits: {
                ...entry.limits,
                rateLimitWindows: [
                  {
                    window: "five_hour",
                    status: "exhausted",
                    observedAt: "2026-08-23T12:00:00.000Z",
                  },
                ],
              },
            },
      ),
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[provider]}
      />,
    );
    expect(await screen.findByText("Limit reached", { selector: "span" })).toBeVisible();
    expect(
      screen.queryByRole("meter", { name: "5-hour window remaining" }),
    ).not.toBeInTheDocument();
  });

  it("does not show another host's quota when a new client fails", async () => {
    const first = { list: async () => snapshot(), refresh: async () => snapshot() };
    const { rerender } = render(<ProviderUsageLimitsPanel client={first} instances={[provider]} />);
    await screen.findByRole("meter", { name: "5-hour window remaining" });
    const second = {
      list: async () => {
        throw new Error("offline");
      },
      refresh: async () => snapshot(),
    };
    rerender(<ProviderUsageLimitsPanel client={second} instances={[provider]} />);
    expect(await screen.findByText("Provider limits are unavailable.")).toBeVisible();
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh provider limits" }));
    expect(await screen.findByRole("meter", { name: "5-hour window remaining" })).toBeVisible();
    expect(screen.queryByText("Provider limits are unavailable.")).not.toBeInTheDocument();
  });
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-08-23T12:00:00.000Z"));
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows remaining quota and reset time without treating a reset as a refill", async () => {
    const client = { list: async () => snapshot(), refresh: async () => snapshot() };
    const { unmount } = render(<ProviderUsageLimitsPanel client={client} instances={[provider]} />);
    const meter = await screen.findByRole("meter", { name: "5-hour window remaining" });
    expect(meter).toHaveAttribute("value", "25");
    expect(screen.getAllByText("25% left", { selector: "span" })).toHaveLength(2);
    expect(screen.getAllByText(/Resets in 1h/)).toHaveLength(2);
    unmount();
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-08-23T13:01:00.000Z"));
    render(<ProviderUsageLimitsPanel client={client} instances={[provider]} />);
    expect(await screen.findAllByText("Awaiting updated limits")).toHaveLength(2);
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
    expect(screen.queryByText("100% left")).not.toBeInTheDocument();
  });
  it("renders remaining capacity and refreshes only on explicit action", async () => {
    const list = vi.fn(async () => snapshot());
    const refresh = vi.fn(async () => snapshot());
    render(<ProviderUsageLimitsPanel client={{ list, refresh }} instances={[provider]} />);

    expect(await screen.findByText(/25 remaining of 100 requests/)).toBeVisible();
    expect(screen.getByRole("meter", { name: "5-hour window remaining" })).toHaveAttribute(
      "value",
      "25",
    );
    expect(refresh).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Refresh provider limits" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("says limits are not reported yet rather than showing zero", async () => {
    render(
      <ProviderUsageLimitsPanel
        client={{
          list: async () => snapshot("unavailable"),
          refresh: async () => snapshot("unavailable"),
        }}
        instances={[provider]}
      />,
    );

    expect(await screen.findByText(/Not reported yet/)).toBeVisible();
    expect(screen.queryByText(/0 remaining/)).not.toBeInTheDocument();
  });

  it("labels stale values and the provider retry window", async () => {
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => snapshot("failed"), refresh: async () => snapshot("failed") }}
        instances={[provider]}
      />,
    );

    const failed = await screen.findByText("Stale · refresh failed");
    expect(failed).toBeVisible();
    // A failure is not the held tone: it is not drawn in the warning ink.
    expect(failed.closest(".provider-limits__warning")).toBeNull();
    expect(failed.closest(".provider-limits__failed")).not.toBeNull();
    expect(screen.getByText(/Retry after/)).toBeVisible();
    expect(screen.getByText(/Last successful read/)).toBeVisible();
    expect(screen.getByText(/25 remaining of 100 requests/)).toBeVisible();
  });

  it.each([
    {
      reason: "runtime-does-not-report" as const,
      driverKind: "opencode" as const,
      copy: /Not reported by OpenCode/,
    },
    {
      reason: "local-runtime" as const,
      driverKind: "ollama" as const,
      copy: /Runs locally, no account limits/,
    },
    {
      reason: "endpoint-silent" as const,
      driverKind: "openai-compatible" as const,
      copy: /No rate-limit headers on the last request/,
    },
  ])(
    "names the runtime and closes the question for $reason",
    async ({ reason, driverKind, copy }) => {
      const unavailable = decodeProviderUsageLimitsSnapshot({
        version: 1,
        refreshedAt: "2026-08-23T12:00:00.000Z",
        entries: [
          {
            providerInstanceId,
            status: "unavailable",
            source: "provider-runtime",
            reason,
            observedAt: "2026-08-23T12:00:00.000Z",
          },
        ],
      });
      render(
        <ProviderUsageLimitsPanel
          client={{ list: async () => unavailable, refresh: async () => unavailable }}
          instances={[{ ...provider, driverKind } as ProviderInstance]}
        />,
      );

      expect(await screen.findByText(copy)).toBeVisible();
      expect(screen.queryByText(/Not reported yet/)).not.toBeInTheDocument();
    },
  );

  it("collapses providers that cannot report limits into one closing row", async () => {
    const offId = "33333333-3333-4333-8333-333333333333" as ProviderInstanceId;
    const localId = "44444444-4444-4444-8444-444444444444" as ProviderInstanceId;
    const data = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-08-23T12:00:00.000Z",
      entries: [
        ...snapshot().entries,
        {
          providerInstanceId: offId,
          status: "unavailable",
          source: "provider-runtime",
          reason: "not-configured",
          observedAt: "2026-08-23T12:00:00.000Z",
        },
        {
          providerInstanceId: localId,
          status: "unavailable",
          source: "provider-runtime",
          reason: "local-runtime",
          observedAt: "2026-08-23T12:00:00.000Z",
        },
      ],
    });
    const { container } = render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[
          provider,
          { ...provider, id: offId, displayName: "Off provider" },
          {
            ...provider,
            id: localId,
            displayName: "Local model",
            driverKind: "ollama",
          } as ProviderInstance,
        ]}
      />,
    );

    await screen.findByRole("meter", { name: "5-hour window remaining" });
    const quiet = screen.getByText("Not reporting limits").closest("li");
    expect(quiet).not.toBeNull();
    expect(container.querySelectorAll(".provider-limits__row")).toHaveLength(2);
    expect(quiet).toHaveTextContent("Off provider · Provider off");
    expect(quiet).toHaveTextContent("Local model · Runs locally, no account limits");
    expect(screen.getByText("Primary provider")).toBeVisible();
    expect(screen.getByText("Account limits · includes other apps")).toBeVisible();
  });

  it("keeps the closing row and skips the empty note when nothing reports limits", async () => {
    render(
      <ProviderUsageLimitsPanel
        client={{
          list: async () => snapshot("unavailable"),
          refresh: async () => snapshot("unavailable"),
        }}
        instances={[provider]}
      />,
    );

    expect(await screen.findByText("Not reporting limits")).toBeVisible();
    expect(screen.getByText(/Primary provider · Not reported yet/)).toBeVisible();
    expect(
      screen.queryByText("No configured providers have reported limits."),
    ).not.toBeInTheDocument();
  });

  it("labels Codex account windows by their length", async () => {
    const codex = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-08-23T12:00:00.000Z",
      entries: [
        {
          providerInstanceId,
          status: "available",
          source: "provider-runtime",
          observedAt: "2026-08-23T12:00:00.000Z",
          limits: {
            providerInstanceId,
            scope: "provider-instance",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "unknown",
            source: "runtime-reported",
            confidence: "high",
            updatedAt: "2026-08-23T12:00:00.000Z",
            rateLimitWindows: [
              {
                window: "primary_5h",
                status: "allowed",
                utilization: 0.4,
                observedAt: "2026-08-23T12:00:00.000Z",
              },
              {
                window: "secondary_7d",
                status: "warning",
                utilization: 0.85,
                observedAt: "2026-08-23T12:00:00.000Z",
              },
            ],
          },
        },
      ],
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => codex, refresh: async () => codex }}
        instances={[provider]}
      />,
    );

    expect(
      await screen.findByRole("meter", { name: "5-hour window (primary) remaining" }),
    ).toHaveAttribute("value", "60");
    expect(
      screen.getByRole("meter", { name: "7-day window (secondary) remaining" }),
    ).toHaveAttribute("value", "15");
  });

  it("shows remaining monthly Vibe Code allowance, reset time, and PAYG as a label", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-25T12:00:00.000Z") });
    const vibe = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-11-25T12:00:00.000Z",
      entries: [
        {
          providerInstanceId,
          status: "available",
          source: "provider-runtime",
          observedAt: "2026-11-25T12:00:00.000Z",
          limits: {
            providerInstanceId,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "available",
            source: "runtime-reported",
            confidence: "high",
            updatedAt: "2026-11-25T12:00:00.000Z",
            rateLimitWindows: [
              {
                window: "monthly",
                status: "allowed",
                utilization: 0.12,
                resetsAt: "2026-12-01T00:00:00.000Z",
                observedAt: "2026-11-25T12:00:00.000Z",
                overage: { status: "allowed", disabledReason: "Pay as you go on" },
              },
            ],
          },
        },
      ],
    });
    try {
      await act(async () => {
        render(
          <ProviderUsageLimitsPanel
            client={{ list: async () => vibe, refresh: async () => vibe }}
            instances={[
              {
                ...provider,
                driverKind: "mistral-vibe",
                displayName: "Mistral Vibe",
              } as ProviderInstance,
            ]}
          />,
        );
      });

      expect(screen.getByRole("meter", { name: "Monthly window remaining" })).toHaveAttribute(
        "value",
        "88",
      );
      expect(screen.getByText("88% left", { selector: "span" })).toBeVisible();
      expect(screen.getByText("Pay as you go on")).toBeVisible();
      expect(screen.getByText(/Resets in /)).toBeVisible();
      expect(screen.queryByText(/0% left/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a spent Vibe included window with PAYG on as 0% left, not an account limit", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-25T12:00:00.000Z") });
    const vibe = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-11-25T12:00:00.000Z",
      entries: [
        {
          providerInstanceId,
          status: "available",
          source: "provider-runtime",
          observedAt: "2026-11-25T12:00:00.000Z",
          limits: {
            providerInstanceId,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "available",
            source: "runtime-reported",
            confidence: "high",
            updatedAt: "2026-11-25T12:00:00.000Z",
            rateLimitWindows: [
              {
                window: "monthly",
                status: "exhausted",
                utilization: 1,
                resetsAt: "2026-12-01T00:00:00.000Z",
                observedAt: "2026-11-25T12:00:00.000Z",
                overage: { status: "allowed", disabledReason: "Pay as you go on" },
              },
            ],
          },
        },
      ],
    });
    try {
      await act(async () => {
        render(
          <ProviderUsageLimitsPanel
            client={{ list: async () => vibe, refresh: async () => vibe }}
            instances={[
              {
                ...provider,
                driverKind: "mistral-vibe",
                displayName: "Mistral Vibe",
              } as ProviderInstance,
            ]}
          />,
        );
      });

      expect(screen.getByRole("meter", { name: "Monthly window remaining" })).toHaveAttribute(
        "value",
        "0",
      );
      expect(screen.getByText("0% left", { selector: "strong" })).toBeVisible();
      expect(screen.getByText("0% left", { selector: "span" })).toBeVisible();
      expect(screen.getByText("Pay as you go on")).toBeVisible();
      expect(screen.queryByText("Account limit reached")).not.toBeInTheDocument();
      expect(screen.queryByText("Limit reached")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says plan limits do not apply instead of drawing empty bars", async () => {
    const unavailable = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-08-23T12:00:00.000Z",
      entries: [
        {
          providerInstanceId,
          status: "unavailable",
          source: "provider-runtime",
          reason: "plan-limits-do-not-apply",
          observedAt: "2026-08-23T12:00:00.000Z",
        },
      ],
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => unavailable, refresh: async () => unavailable }}
        instances={[{ ...provider, driverKind: "claude" } as ProviderInstance]}
      />,
    );
    expect(await screen.findByText(/Plan limits do not apply/)).toBeVisible();
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("labels each account and shows last updated plus a local reset time", async () => {
    const secondId = "22222222-2222-4222-8222-222222222222" as ProviderInstanceId;
    const data = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-08-23T12:00:00.000Z",
      entries: [
        {
          providerInstanceId,
          status: "available",
          source: "provider-runtime",
          observedAt: "2026-08-23T12:00:00.000Z",
          limits: {
            providerInstanceId,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "available",
            source: "runtime-reported",
            confidence: "high",
            updatedAt: "2026-08-23T12:00:00.000Z",
            rateLimitWindows: [
              {
                window: "five_hour",
                status: "warning",
                utilization: 0.75,
                resetsAt: "2026-08-23T17:00:00.000Z",
                observedAt: "2026-08-23T12:00:00.000Z",
                overage: { status: "allowed", inUse: true },
              },
            ],
          },
        },
        {
          providerInstanceId: secondId,
          status: "available",
          source: "provider-runtime",
          observedAt: "2026-08-23T11:00:00.000Z",
          limits: {
            providerInstanceId: secondId,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "available",
            source: "runtime-reported",
            confidence: "high",
            updatedAt: "2026-08-23T11:00:00.000Z",
            rateLimitWindows: [
              {
                window: "seven_day",
                status: "allowed",
                utilization: 0.2,
                resetsAt: "2026-08-30T12:00:00.000Z",
                observedAt: "2026-08-23T11:00:00.000Z",
              },
            ],
          },
        },
      ],
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[
          { ...provider, displayName: "Home Claude" },
          { ...provider, id: secondId, displayName: "Work Claude" },
        ]}
      />,
    );
    // Two accounts of one provider pool into one row; each account's full
    // reading stays behind "Each account".
    await userEvent.click(await screen.findByText("Each account"));
    expect(screen.getAllByText("Home Claude").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Work Claude").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Last updated/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Overage in use/)).toBeVisible();
    expect(screen.getAllByText(/Resets in /).length).toBeGreaterThanOrEqual(2);
  });

  it("renders provider-neutral capture controls, Gemini and Claude & GPT labels, and reloads automatically after launching interactive refresh", async () => {
    vi.useFakeTimers({ now: new Date("2026-08-23T12:00:00.000Z") });
    try {
      const agyId = "33333333-3333-4333-8333-333333333333" as ProviderInstanceId;
      const agyInstance = {
        id: agyId,
        displayName: "Google Antigravity",
        driverKind: "antigravity",
        enabled: true,
        environmentPolicy: "inherit-host",
        configuration: { kind: "antigravity-acp", binaryPath: "/usr/local/bin/agy" },
        version: 1,
        createdAt: "2026-08-23T12:00:00.000Z",
        updatedAt: "2026-08-23T12:00:00.000Z",
      } as ProviderInstance;
      const makeSnapshot = (updatedAt: string, utilization: number) =>
        decodeProviderUsageLimitsSnapshot({
          version: 1,
          refreshedAt: updatedAt,
          entries: [
            {
              providerInstanceId: agyId,
              status: "available",
              source: "provider-runtime",
              observedAt: updatedAt,
              limits: {
                providerInstanceId: agyId,
                scope: "account",
                requests: { status: "unavailable" },
                tokens: { status: "unavailable" },
                concurrency: { status: "unavailable" },
                retry: { status: "inactive" },
                quota: "available",
                source: "runtime-reported",
                confidence: "high",
                updatedAt,
                rateLimitWindows: [
                  {
                    window: "gemini:five_hour",
                    status: "allowed",
                    utilization,
                    resetsAt: "2026-08-23T14:00:00.000Z",
                    observedAt: updatedAt,
                  },
                  {
                    window: "claude_gpt:seven_day",
                    status: "allowed",
                    utilization: 0,
                    observedAt: updatedAt,
                  },
                ],
              },
            },
          ],
        });
      const initial = makeSnapshot("2026-08-23T11:59:00.000Z", 0.04);
      const preLaunch = makeSnapshot("2026-08-23T11:59:30.000Z", 0.07);
      const updated = makeSnapshot("2026-08-23T12:00:03.000Z", 0.1);
      let listCalls = 0;
      const list = vi.fn(async () => {
        listCalls += 1;
        if (listCalls === 1) return initial;
        if (listCalls === 2) return preLaunch;
        return updated;
      });
      const triggerRefresh = vi.fn(async () => ({ launched: true }));
      const captureStatus = {
        connected: true,
        planTier: "Google AI Ultra",
        summary: "Antigravity CLI status line · shared Google AI quota",
        disconnectedHint: "Connect hook.",
        connectedHint: "Connected.",
        connectLabel: "Connect status line",
        refreshActionLabel: "Open agy in terminal",
      };
      const disconnect = vi.fn(async () => ({
        restored: true,
        status: { ...captureStatus, connected: false },
      }));
      await act(async () => {
        render(
          <ProviderUsageLimitsPanel
            client={{
              list,
              refresh: async () => updated,
              listLimitsCaptures: async () => ({ [String(agyId)]: captureStatus }),
              connectLimitsCapture: async () => captureStatus,
              disconnectLimitsCapture: disconnect,
              triggerLimitsCaptureRefresh: triggerRefresh,
            }}
            instances={[agyInstance]}
          />,
        );
      });
      expect(
        screen.getByText("Gemini · 5-hour window", {
          selector: ".provider-limits__window-heading > span",
        }),
      ).toBeVisible();
      expect(
        screen.getByText("Claude & GPT · 7-day window", {
          selector: ".provider-limits__window-heading > span",
        }),
      ).toBeVisible();
      expect(screen.getByText("96% left", { selector: "span" })).toBeVisible();
      expect(screen.getByText(/Google AI Ultra/)).toBeVisible();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Open agy in terminal" }));
      });
      expect(triggerRefresh).toHaveBeenCalledExactlyOnceWith(String(agyId));

      // First poll returns a pre-launch reading: keep polling until a post-launch reading arrives.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_100);
      });
      expect(screen.getByText("93% left", { selector: "span" })).toBeVisible();
      expect(screen.getByText(/Waiting for fresh limits/)).toBeVisible();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_100);
      });
      expect(screen.getByText("90% left", { selector: "span" })).toBeVisible();
      expect(screen.getByText("Updated limits received.")).toBeVisible();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
      });
      expect(disconnect).toHaveBeenCalledExactlyOnceWith(String(agyId));
    } finally {
      vi.useRealTimers();
    }
  });

  it("groups two Claude accounts into one window bar with two segments", async () => {
    const secondId = "33333333-3333-4333-8333-333333333333" as ProviderInstanceId;
    const account = (id: ProviderInstanceId, utilization: number, resetsAt: string) => ({
      providerInstanceId: id,
      status: "available" as const,
      source: "provider-runtime" as const,
      observedAt: "2026-08-23T12:00:00.000Z",
      limits: {
        providerInstanceId: id,
        scope: "account",
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
        retry: { status: "inactive" },
        quota: "available",
        source: "runtime-reported",
        confidence: "high",
        updatedAt: "2026-08-23T12:00:00.000Z",
        rateLimitWindows: [
          {
            window: "five_hour",
            status: "allowed",
            utilization,
            resetsAt,
            observedAt: "2026-08-23T12:00:00.000Z",
          },
        ],
      },
    });
    const data = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-08-23T12:00:00.000Z",
      entries: [
        account(providerInstanceId, 0.6, "2026-08-23T16:00:00.000Z"),
        account(secondId, 0.1, "2026-08-23T14:00:00.000Z"),
      ],
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[
          { ...provider, driverKind: "claude", displayName: "Home Claude" } as ProviderInstance,
          {
            ...provider,
            driverKind: "claude",
            id: secondId,
            displayName: "Work Claude",
          } as ProviderInstance,
        ]}
      />,
    );
    await screen.findByText("Each account");
    const bars = document.querySelectorAll("[data-pooled-window]");
    expect(bars).toHaveLength(1);
    const bar = bars[0] as HTMLElement;
    const segments = bar.querySelectorAll("meter");
    expect(segments).toHaveLength(2);
    // The account that refills first leads, and the bar names that reset.
    expect(segments[0]?.getAttribute("aria-label")).toBe("Work Claude, 5-hour window remaining");
    expect(segments[0]?.getAttribute("value")).toBe("90");
    expect(segments[1]?.getAttribute("value")).toBe("40");
    expect(
      bar.querySelector(".provider-limits__window-heading time")?.getAttribute("dateTime"),
    ).toBe("2026-08-23T14:00:00.000Z");
    expect(screen.getByText(/2 accounts · each account counted on its own/)).toBeVisible();
  });

  it("says a pooled reading whose reset passed is awaiting updated limits, and marks a spent account while keeping the share its window reported", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-08-23T15:00:00.000Z"));
    const secondId = "55555555-5555-4555-8555-555555555555" as ProviderInstanceId;
    const account = (id: ProviderInstanceId, window: Record<string, unknown>) => ({
      providerInstanceId: id,
      status: "available" as const,
      source: "provider-runtime" as const,
      observedAt: "2026-08-23T12:00:00.000Z",
      limits: {
        providerInstanceId: id,
        scope: "account",
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
        retry: { status: "inactive" },
        quota: "available",
        source: "runtime-reported",
        confidence: "high",
        updatedAt: "2026-08-23T12:00:00.000Z",
        rateLimitWindows: [
          { window: "five_hour", observedAt: "2026-08-23T12:00:00.000Z", ...window },
        ],
      },
    });
    const data = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-08-23T12:00:00.000Z",
      entries: [
        account(providerInstanceId, {
          status: "allowed",
          utilization: 0.4,
          resetsAt: "2026-08-23T14:00:00.000Z",
        }),
        // A provider can say the limit was reached while its utilization is below 100%.
        account(secondId, {
          status: "exhausted",
          utilization: 0.4,
          resetsAt: "2026-08-23T18:00:00.000Z",
        }),
      ],
    });
    try {
      render(
        <ProviderUsageLimitsPanel
          client={{ list: async () => data, refresh: async () => data }}
          instances={[provider, { ...provider, id: secondId, displayName: "Spent account" }]}
        />,
      );
      await screen.findByText("Each account");
      const bar = document.querySelector('[data-pooled-window="five_hour"]') as HTMLElement;
      expect(bar).toHaveTextContent("Awaiting updated limits");
      expect(bar).not.toHaveTextContent("Remaining not reported");
      expect(bar.querySelector('[data-state="awaiting"]')).not.toBeNull();
      // The account is spent, and the window keeps the share it reported:
      // Codex's flag does not say which window ran out.
      const spent = bar.querySelector('meter[data-state="exhausted"]');
      expect(spent?.getAttribute("value")).toBe("60");
      expect(spent?.getAttribute("aria-label")).toBe(
        "Spent account, 5-hour window remaining, limit reached",
      );
      const spentLegend = [...bar.querySelectorAll('[data-segment="reading"]')].find((row) =>
        row.textContent?.startsWith("Spent account"),
      );
      expect(spentLegend).toHaveTextContent("Limit reached · 60% of this window left");
      expect(bar.querySelector('[data-state="missing"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("an account without a reading is labelled, not counted as zero", async () => {
    const secondId = "44444444-4444-4444-8444-444444444444" as ProviderInstanceId;
    const data = decodeProviderUsageLimitsSnapshot({
      ...snapshot("available"),
      entries: [
        ...snapshot("available").entries,
        {
          providerInstanceId: secondId,
          status: "failed",
          source: "provider-runtime",
          observedAt: "2026-08-23T12:05:00.000Z",
          failure: { category: "timeout", message: "Provider limits could not be read." },
        },
      ],
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[provider, { ...provider, id: secondId, displayName: "Second account" }]}
      />,
    );
    await screen.findByText("Each account");
    const bar = document.querySelector('[data-pooled-window="five_hour"]') as HTMLElement;
    expect(bar.querySelectorAll("meter")).toHaveLength(1);
    expect(bar.querySelector('[data-state="missing"]')).not.toBeNull();
    const missing = bar.querySelector('[data-segment="missing"]');
    expect(missing).toHaveTextContent("Second account");
    expect(missing).toHaveTextContent("No reading");
    expect(missing).not.toHaveTextContent("0%");
  });

  it("keeps an account that has not reported yet in its provider's bar as No reading, and out of the closing row", async () => {
    const secondId = "66666666-6666-4666-8666-666666666666" as ProviderInstanceId;
    const data = decodeProviderUsageLimitsSnapshot({
      ...snapshot("available"),
      entries: [
        ...snapshot("available").entries,
        {
          providerInstanceId: secondId,
          status: "unavailable",
          source: "provider-runtime",
          observedAt: "2026-08-23T12:05:00.000Z",
          reason: "unsupported",
        },
      ],
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[provider, { ...provider, id: secondId, displayName: "Quiet account" }]}
      />,
    );
    await screen.findByText("Each account");
    const bar = document.querySelector('[data-pooled-window="five_hour"]') as HTMLElement;
    expect(bar.querySelector('[data-segment="missing"]')).toHaveTextContent("Quiet account");
    expect(screen.queryByText("Not reporting limits")).not.toBeInTheDocument();
    expect(screen.getByText(/2 accounts · each account counted on its own/)).toBeVisible();
  });

  it("keeps two compatible endpoints apart, since one protocol does not make them one service", async () => {
    const secondId = "77777777-7777-4777-8777-777777777777" as ProviderInstanceId;
    const endpoint = (id: ProviderInstanceId) => ({
      providerInstanceId: id,
      status: "available" as const,
      source: "provider-runtime" as const,
      observedAt: "2026-08-23T12:00:00.000Z",
      limits: {
        providerInstanceId: id,
        scope: "provider-instance",
        requests: {
          status: "available",
          limit: 100,
          remaining: 50,
          resetsAt: "2026-08-23T12:01:00.000Z",
        },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
        retry: { status: "inactive" },
        quota: "available",
        source: "runtime-reported",
        confidence: "high",
        updatedAt: "2026-08-23T12:00:00.000Z",
      },
    });
    const data = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-08-23T12:00:00.000Z",
      entries: [endpoint(providerInstanceId), endpoint(secondId)],
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[
          { ...provider, driverKind: "openai-compatible", displayName: "API" } as ProviderInstance,
          {
            ...provider,
            driverKind: "openai-compatible",
            id: secondId,
            displayName: "Gateway",
          } as ProviderInstance,
        ]}
      />,
    );
    expect(await screen.findByText("Gateway")).toBeVisible();
    expect(screen.getByText("API")).toBeVisible();
    expect(document.querySelector("[data-pooled-window]")).toBeNull();
    expect(screen.queryByText("Each account")).not.toBeInTheDocument();
  });

  it("leaves a provider with no window to draw unpooled, so a quota warning stays on its own row", async () => {
    const secondId = "88888888-8888-4888-8888-888888888888" as ProviderInstanceId;
    const data = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: "2026-08-23T12:00:00.000Z",
      entries: [
        {
          providerInstanceId,
          status: "available",
          source: "provider-runtime",
          observedAt: "2026-08-23T12:00:00.000Z",
          limits: {
            providerInstanceId,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "exhausted",
            source: "runtime-reported",
            confidence: "high",
            updatedAt: "2026-08-23T12:00:00.000Z",
          },
        },
        {
          providerInstanceId: secondId,
          status: "unavailable",
          source: "provider-runtime",
          observedAt: "2026-08-23T12:05:00.000Z",
          reason: "unsupported",
        },
      ],
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[provider, { ...provider, id: secondId, displayName: "Quiet account" }]}
      />,
    );
    expect(await screen.findByText("Account limit reached")).toBeVisible();
    expect(screen.queryByText("Each account")).not.toBeInTheDocument();
    expect(screen.getByText("Not reporting limits")).toBeVisible();
  });
});

describe("Provider limits display masking", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-08-23T12:00:00.000Z"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function privateReading(stale = false) {
    const data = snapshot();
    const [entry] = data.entries;
    if (entry?.status !== "available") throw new Error("Expected an available reading");
    const observedAt = entry.observedAt;
    const resetsAt = "2026-08-23T13:00:00.000Z";
    const base = { status: "allowed", observedAt, resetsAt };
    const limits = {
      ...entry.limits,
      rateLimitWindows: [
        {
          ...base,
          window: "PrivateScope:primary_5h",
          utilization: 0.83,
          overage: { status: "allowed", disabledReason: "Pay as you go · PrivateBill 4567" },
        },
        {
          ...base,
          window: "overage",
          utilization: 0.12,
          overage: { status: "allowed", inUse: true },
        },
        { ...base, window: "five_hour", utilization: 0.59 },
      ],
    };
    return decodeProviderUsageLimitsSnapshot({
      ...data,
      entries: [
        stale
          ? {
              ...snapshot("failed").entries[0],
              staleLimits: { ...limits, rateLimitWindows: [...limits.rateLimitWindows].reverse() },
            }
          : { ...entry, limits },
      ],
    });
  }

  const capture = {
    connected: true,
    planTier: "PrivateTier",
    summary: "PrivateSummary",
    connectedHint: "PrivateConnected",
    disconnectedHint: "PrivateDisconnected",
    connectLabel: "PrivateConnect",
    refreshActionLabel: "PrivateLaunch",
  };

  function expectPrivateFieldsHidden() {
    // Include the portalled menu, closed disclosure, meter names, overlays and data attributes.
    expect(document.body.innerHTML).not.toMatch(
      /Private|Primary provider|overage|Pay as you go|Plan limits do not apply|4567|remaining of|11111111-1111/i,
    );
  }

  it("keeps computer, account and window aliases in the open menu, pooled bars and stale readings", async () => {
    const user = userEvent.setup();
    const data = privateReading();
    const client = {
      list: vi.fn(async () => data),
      refresh: vi.fn(async () => privateReading(true)),
    };
    const paired = vi.spyOn(pairedLimits, "usePairedProviderLimits");
    const refresh = vi.fn(async () => {});
    const host = (name: string, stale = false) => {
      const hostId = decodeHostId(name);
      return {
        hostId,
        hostDisplayName: name,
        freshness: stale ? ("stale" as const) : ("ready" as const),
        accounts: providerLimitAccounts(hostId, data, [provider], name).map((account) => ({
          ...account,
          stale,
        })),
      };
    };
    const second = host("PrivateBeta");
    paired.mockReturnValue({ hosts: [host("PrivateAlpha"), second], refresh });
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ProviderUsageLimitsPanel client={client} instances={[provider]} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    await screen.findByRole("meter", { name: /Primary provider · This computer, PrivateScope/ });
    await user.click(screen.getByRole("button", { name: "All computers" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: /PrivateAlpha/ })).toBeVisible();
    rerender(pane(true));
    expectPrivateFieldsHidden();
    expect(screen.getByRole("menuitemcheckbox", { name: /Computer 1/ })).toBeChecked();
    await user.keyboard("{Escape}");
    await user.click(screen.getByText("Each account"));
    expect(screen.getByText("Account 1 · This computer · Window 1")).toBeVisible();
    expect(
      screen.getByRole("meter", { name: "Account 2 · Computer 1, Window 1 remaining" }),
    ).toHaveValue(17);
    expect(
      screen.getAllByRole("img", { name: /Account 2 · Computer 1: Even spending/ }),
    ).toHaveLength(2);
    expect(screen.getAllByText(/Resets in 1h/).length).toBeGreaterThan(0);

    paired.mockReturnValue({ hosts: [second, host("PrivateAlpha", true)], refresh });
    rerender(pane(true));
    expect(screen.getByText("Computer 1 · Stale")).toBeVisible();
    expect(
      screen.getByRole("meter", { name: "Account 2 · Computer 1, Window 1 remaining, stale" }),
    ).toHaveValue(17);
    expect(
      screen.getByRole("meter", { name: "Account 3 · Computer 2, 5-hour window remaining" }),
    ).toHaveValue(41);
    expectPrivateFieldsHidden();
    await user.click(screen.getByRole("button", { name: "All computers" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /Computer 1/ }));
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Computer 1 · Stale")).toBeNull();
    expect(screen.getByRole("button", { name: "Local, Computer 2" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Refresh provider limits" }));
    expect(refresh).toHaveBeenCalledOnce();
    expect(client.refresh).toHaveBeenCalledOnce();
    expect(await screen.findByText("Stale · refresh failed")).toBeVisible();
    expect(
      screen.getByRole("meter", { name: "Account 1 · This computer, Window 1 remaining" }),
    ).toHaveValue(17);
    fireEvent.click(screen.getByRole("button", { name: "About provider limits" }));
    expect(await screen.findByText(/can include usage from other apps/)).toBeVisible();
    expectPrivateFieldsHidden();
    rerender(pane(false));
    expect(screen.getByRole("button", { name: "Local, PrivateBeta" })).toBeVisible();
    expect(screen.getAllByText(/Pay as you go · PrivateBill/)[0]).toBeVisible();
    expect(client.list).toHaveBeenCalledOnce();
  });

  it("keeps quota and reset readings while hiding plan size, capture details and a returned error", async () => {
    const data = privateReading();
    const original = JSON.stringify({ data, capture });
    const client = {
      list: vi.fn(async () => data),
      refresh: vi.fn(async () => data),
      listLimitsCaptures: async () => ({ [providerInstanceId]: capture }),
      triggerLimitsCaptureRefresh: vi.fn(async () => {
        throw new Error("PrivateError");
      }),
    };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ProviderUsageLimitsPanel client={client} instances={[provider]} compact />
      </SettingsDisplayMaskContext>
    );
    writeHideAccountIdentities(true);
    try {
      const { rerender } = render(pane(false));
      expect(await screen.findByText(/PrivateTier/)).toBeVisible();
      expect(screen.getByText("25 remaining of 100 requests")).toBeVisible();
      rerender(pane(true));
      expect(screen.getByRole("meter", { name: "Window 1 remaining" })).toHaveValue(17);
      expect(screen.getByRole("meter", { name: "Requests remaining" })).toHaveValue(25);
      expect(screen.getAllByText(/Resets in 1h/)).toHaveLength(4);
      expectPrivateFieldsHidden();
      await userEvent.click(screen.getByRole("button", { name: "Open terminal to refresh" }));
      expect(client.triggerLimitsCaptureRefresh).toHaveBeenCalledExactlyOnceWith(
        providerInstanceId,
      );
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Could not launch interactive refresh.",
      );
      expectPrivateFieldsHidden();
      rerender(pane(false));
      expect(screen.getByRole("status")).toHaveTextContent("PrivateError");
      expect(screen.getByText(/PrivateTier/)).toBeVisible();
      expect(screen.getByText(/Pay as you go · PrivateBill/)).toBeVisible();
      expect(readHideAccountIdentities()).toBe(true);
      expect(JSON.stringify({ data, capture })).toBe(original);
      expect(client.list).toHaveBeenCalledOnce();
      expect(client.refresh).not.toHaveBeenCalled();
    } finally {
      writeHideAccountIdentities(false);
    }
  });

  it("reports a capture that stayed disconnected without exposing the driver's hint", async () => {
    const user = userEvent.setup();
    const status = { ...capture, connected: false };
    const client = {
      list: async () => snapshot("unavailable"),
      refresh: async () => snapshot("unavailable"),
      listLimitsCaptures: async () => ({ [providerInstanceId]: status }),
      connectLimitsCapture: async () => status,
    };
    const panel = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ProviderUsageLimitsPanel client={client} instances={[provider]} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(panel(true));
    await user.click(await screen.findByRole("button", { name: "Connect status line" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Status line disconnected.");
    expectPrivateFieldsHidden();
    rerender(panel(false));
    expect(screen.getByRole("status")).toHaveTextContent(status.disconnectedHint);
  });

  it("uses local copy for unavailable accounts, status line controls and pending notices", async () => {
    const quiet = {
      ...provider,
      id: "33333333-3333-4333-8333-333333333333" as ProviderInstanceId,
      displayName: "PrivateAccount",
    };
    const unavailable = snapshot("unavailable");
    const data = decodeProviderUsageLimitsSnapshot({
      ...unavailable,
      entries: [
        ...unavailable.entries,
        {
          ...unavailable.entries[0],
          providerInstanceId: quiet.id,
          reason: "plan-limits-do-not-apply",
        },
      ],
    });
    let status = { ...capture, connected: false };
    const client = {
      list: async () => data,
      refresh: async () => data,
      listLimitsCaptures: async () => ({ [providerInstanceId]: status }),
      connectLimitsCapture: vi.fn(async () => {
        status = capture;
        return status;
      }),
      disconnectLimitsCapture: vi.fn(async () => {
        throw new Error("PrivateDisconnectError");
      }),
      triggerLimitsCaptureRefresh: vi.fn(async () => ({
        launched: false,
        message: "PrivateReason",
      })),
    };
    render(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <ProviderUsageLimitsPanel client={client} instances={[provider, quiet]} />
      </SettingsDisplayMaskContext>,
    );
    const user = userEvent.setup();
    const connect = await screen.findByRole("button", { name: "Connect status line" });
    expect(screen.getByText(/Account 2 · No limits reported/)).toBeVisible();
    expectPrivateFieldsHidden();
    await user.click(connect);
    expect(client.connectLimitsCapture).toHaveBeenCalledExactlyOnceWith(providerInstanceId);
    expectPrivateFieldsHidden();
    await user.click(await screen.findByRole("button", { name: "Open terminal to refresh" }));
    expectPrivateFieldsHidden();
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(client.disconnectLimitsCapture).toHaveBeenCalledExactlyOnceWith(providerInstanceId);
    expectPrivateFieldsHidden();
  });
});

describe("Provider limits pace and forecast", () => {
  const NOW = "2026-08-23T12:00:00.000Z";
  function windows(
    rateLimitWindows: ReadonlyArray<Record<string, unknown>>,
    status: "available" | "failed" = "available",
  ) {
    const limits = {
      providerInstanceId,
      scope: "account",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
      concurrency: { status: "unavailable" },
      retry: { status: "inactive" },
      quota: "available",
      source: "observed-evidence",
      confidence: "high",
      updatedAt: NOW,
      rateLimitWindows: rateLimitWindows.map((window) => ({
        status: "allowed",
        observedAt: NOW,
        ...window,
      })),
    };
    const data = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: NOW,
      entries: [
        status === "available"
          ? {
              providerInstanceId,
              status,
              source: "provider-runtime",
              observedAt: NOW,
              limits,
            }
          : {
              providerInstanceId,
              status,
              source: "provider-runtime",
              observedAt: NOW,
              failure: { category: "rate-limited", message: "Refresh failed." },
              staleLimits: limits,
              lastSuccessfulAt: NOW,
            },
      ],
    });
    return { list: async () => data, refresh: async () => data };
  }
  async function renderAt(client: ReturnType<typeof windows>) {
    vi.useFakeTimers({ now: new Date(NOW), shouldAdvanceTime: true });
    const view = render(<ProviderUsageLimitsPanel client={client} instances={[provider]} />);
    await screen.findByRole("meter", { name: "5-hour window remaining" });
    return view;
  }
  afterEach(() => {
    vi.useRealTimers();
  });
  /** The line under the headline figure, which says whose window it is. */
  const headlineDetail = () => document.querySelector(".provider-limits__headline > span");

  it("the pace marker sits at the share of the window already elapsed", async () => {
    // 1h 15m of five hours has passed: a quarter of the window.
    await renderAt(
      windows([{ window: "five_hour", utilization: 0.1, resetsAt: "2026-08-23T15:45:00.000Z" }]),
    );
    const marker = screen.getByRole("img", {
      name: "Even spending would leave 75% by now: 25% of the window has passed",
    });
    // The bar is what is left, so the elapsed share is measured from its full end.
    expect(marker.style.insetInlineStart).toBe("75%");
    expect(screen.getByText("90% left", { selector: "strong" })).toBeVisible();
    expect(screen.getByText("+10% back in 3h 45m")).toBeVisible();
    expect(screen.getByText("Lasts until the reset")).toBeVisible();
    expect(screen.getByText("Spending slower than an even pace")).toBeInTheDocument();
  });

  it("says when a window spent faster than evenly runs out before its reset", async () => {
    // Half the window gone, 80% used: the last 20% lasts about 38 minutes.
    await renderAt(
      windows([{ window: "five_hour", utilization: 0.8, resetsAt: "2026-08-23T14:30:00.000Z" }]),
    );
    expect(screen.getByText("Runs out in about 38m, before the reset")).toBeVisible();
    expect(screen.getByText("Spending faster than an even pace")).toBeInTheDocument();
    expect(screen.getByText("+80% back in 2h 30m")).toBeVisible();
  });

  it("a window with no reset time shows no pace marker or forecast", async () => {
    await renderAt(windows([{ window: "five_hour", utilization: 0.4 }]));
    expect(screen.getByText("60% left", { selector: "strong" })).toBeVisible();
    expect(screen.queryByRole("img", { name: /Even spending/ })).toBeNull();
    expect(screen.queryByText(/ back in |Runs out|Lasts until|an even pace/)).toBeNull();
  });

  it("forecasts no run-out for a window whose length the provider does not name", async () => {
    vi.useFakeTimers({ now: new Date(NOW), shouldAdvanceTime: true });
    render(
      <ProviderUsageLimitsPanel
        client={windows([
          { window: "monthly", utilization: 0.9, resetsAt: "2026-09-01T00:00:00.000Z" },
        ])}
        instances={[provider]}
      />,
    );
    await screen.findByRole("meter", { name: "Monthly window remaining" });
    expect(screen.getByText(/\+90% back in /)).toBeVisible();
    expect(screen.queryByRole("img", { name: /Even spending/ })).toBeNull();
    expect(screen.queryByText(/Runs out|Lasts until/)).toBeNull();
  });

  it("forecasts nothing from a reading kept after a failed refresh", async () => {
    await renderAt(
      windows(
        [{ window: "five_hour", utilization: 0.8, resetsAt: "2026-08-23T14:30:00.000Z" }],
        "failed",
      ),
    );
    expect(screen.queryByText(/ back in |Runs out|Lasts until|an even pace/)).toBeNull();
    expect(screen.getByText("5-hour window · last reading, refresh failed")).toBeVisible();
  });

  it("still forecasts a run-out for a window with under one percent left", async () => {
    // Four of five hours gone, 99.2% used: the last 0.8% lasts about two minutes.
    await renderAt(
      windows([{ window: "five_hour", utilization: 0.992, resetsAt: "2026-08-23T13:00:00.000Z" }]),
    );
    expect(screen.getByText("0% left", { selector: "strong" })).toBeVisible();
    expect(screen.getByText("Runs out in about 2m, before the reset")).toBeVisible();
    expect(screen.queryByText(/May have run out/)).toBeNull();
    expect(screen.getByText("+100% back in 1h 0m")).toBeVisible();
  });

  it("names the full window when the provider flags every window as reached", async () => {
    await renderAt(
      windows([
        { window: "five_hour", status: "exhausted", utilization: 0.4 },
        { window: "seven_day", status: "exhausted", utilization: 1 },
      ]),
    );
    expect(screen.getByText("Limit reached", { selector: "strong" })).toBeVisible();
    expect(headlineDetail()).toHaveTextContent(/^7-day window$/);
  });

  it("blames no window for an account stop when none of them is full", async () => {
    await renderAt(
      windows([
        { window: "five_hour", status: "exhausted", utilization: 0.4 },
        { window: "seven_day", status: "exhausted", utilization: 0.9 },
      ]),
    );
    expect(screen.getByText("Limit reached", { selector: "strong" })).toBeVisible();
    expect(headlineDetail()).toHaveTextContent(/^No window reported full$/);
  });

  it("drops the forecasts when a refresh request fails and keeps the last figures", async () => {
    const client = windows([
      { window: "five_hour", utilization: 0.8, resetsAt: "2026-08-23T14:30:00.000Z" },
    ]);
    let reachable = false;
    await renderAt({
      list: client.list,
      refresh: async () => {
        if (!reachable) throw new Error("unreachable");
        return client.refresh();
      },
    });
    expect(screen.getByText("Runs out in about 38m, before the reset")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Refresh provider limits" }));
    await screen.findByText(/could not be refreshed/);
    expect(screen.queryByText(/ back in |Runs out|Lasts until|an even pace/)).toBeNull();
    expect(screen.getByText("20% left", { selector: "strong" })).toBeVisible();
    expect(screen.getByText("5-hour window · last reading, refresh failed")).toBeVisible();
    expect(screen.getByRole("img", { name: /Even spending/ })).toBeInTheDocument();

    reachable = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh provider limits" }));
    expect(await screen.findByText(/^Runs out in about 3[78]m/)).toBeVisible();
  });

  it("keeps the provider limits explanation behind an info mark", async () => {
    await renderAt(windows([{ window: "five_hour", utilization: 0.4 }]));
    expect(screen.queryByText(/can include usage from other apps/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "About provider limits" }));
    expect(await screen.findByText(/can include usage from other apps/)).toBeVisible();
  });
});

describe("Pooled provider limits headline", () => {
  const second = {
    ...provider,
    id: "22222222-2222-4222-8222-222222222222" as ProviderInstanceId,
    displayName: "Second account",
  } as ProviderInstance;
  /** Two accounts of one provider, each with one limit window. */
  function pooled(
    observedAt: string,
    windows: ReadonlyArray<Record<string, unknown>>,
  ): ProviderUsageLimitsSnapshot {
    return decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: observedAt,
      entries: [provider, second].map((account, index) => ({
        providerInstanceId: account.id,
        status: "available",
        source: "provider-runtime",
        observedAt,
        limits: {
          providerInstanceId: account.id,
          scope: "account",
          requests: { status: "unavailable" },
          tokens: { status: "unavailable" },
          concurrency: { status: "unavailable" },
          retry: { status: "inactive" },
          quota: "available",
          source: "observed-evidence",
          confidence: "high",
          updatedAt: observedAt,
          rateLimitWindows: [{ status: "allowed", observedAt, ...windows[index] }],
        },
      })),
    });
  }

  it("shows a pooled account on pay as you go as spent rather than stopped", async () => {
    const data = pooled(new Date().toISOString(), [
      { window: "monthly", utilization: 0.2 },
      {
        window: "monthly",
        status: "exhausted",
        utilization: 1,
        overage: { status: "allowed", disabledReason: "Pay as you go on" },
      },
    ]);
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[provider, second].map(
          (account) => ({ ...account, driverKind: "mistral-vibe" }) as ProviderInstance,
        )}
      />,
    );
    expect(await screen.findByText("0% left", { selector: "strong" })).toBeVisible();
    expect(
      screen.getByRole("meter", { name: "Second account, Monthly window remaining" }),
    ).toHaveAttribute("data-state", "reading");
    expect(screen.queryByText(/Limit reached/)).toBeNull();
  });

  it("drops every account's forecast when a refresh request fails", async () => {
    const resetsAt = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
    const data = pooled(new Date().toISOString(), [
      { window: "five_hour", utilization: 0.2, resetsAt },
      { window: "five_hour", utilization: 0.7, resetsAt },
    ]);
    render(
      <ProviderUsageLimitsPanel
        client={{
          list: async () => data,
          refresh: async () => {
            throw new Error("unreachable");
          },
        }}
        instances={[provider, second]}
      />,
    );
    await screen.findByText("30% left", { selector: "strong" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh provider limits" }));
    await screen.findByText(/could not be refreshed/);
    expect(screen.queryByText(/ back in |Runs out|Lasts until|an even pace/)).toBeNull();
    expect(
      screen.getByText("Second account · 5-hour window · last reading, refresh failed"),
    ).toBeVisible();
  });

  it("leads with the account closest to running out and names it, never an average", async () => {
    const resetsAt = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
    const observedAt = new Date().toISOString();
    const data = decodeProviderUsageLimitsSnapshot({
      version: 1,
      refreshedAt: observedAt,
      entries: [
        [provider, 0.2],
        [second, 0.7],
      ].map(([account, utilization]) => {
        const id = (account as ProviderInstance).id;
        return {
          providerInstanceId: id,
          status: "available",
          source: "provider-runtime",
          observedAt,
          limits: {
            providerInstanceId: id,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "available",
            source: "observed-evidence",
            confidence: "high",
            updatedAt: observedAt,
            rateLimitWindows: [
              { window: "five_hour", status: "allowed", utilization, resetsAt, observedAt },
            ],
          },
        };
      }),
    });
    render(
      <ProviderUsageLimitsPanel
        client={{ list: async () => data, refresh: async () => data }}
        instances={[provider, second]}
      />,
    );
    expect(await screen.findByText("30% left", { selector: "strong" })).toBeVisible();
    expect(screen.getByText("Second account · 5-hour window")).toBeVisible();
    // Each account keeps its own marker and forecast on its own segment.
    expect(screen.getAllByRole("img", { name: /: Even spending would leave/ })).toHaveLength(2);
    // Once on its pooled segment and once in its own reading under Each account.
    expect(screen.getAllByText(/\+70% back in /)).toHaveLength(2);
  });

  it("shows connected hub members alongside local usage with honest usage-sharing-off and unavailable states", async () => {
    vi.useFakeTimers({ now: new Date("2026-08-23T12:00:00.000Z"), toFake: ["Date"] });
    const studioId = decodeHostId("studio-spoke");
    const privateId = decodeHostId("private-spoke");
    const offlineId = decodeHostId("offline-spoke");
    const data = snapshot();
    const studioAccounts = providerLimitAccounts(studioId, data, [provider], "Studio");
    const paired = vi.spyOn(pairedLimits, "usePairedProviderLimits");
    paired.mockReturnValue({
      hosts: [
        {
          hostId: studioId,
          hostDisplayName: "Studio",
          freshness: "ready",
          through: "hub",
          accounts: studioAccounts,
        },
        {
          hostId: privateId,
          hostDisplayName: "Private Laptop",
          freshness: "unauthorized",
          through: "hub",
          accounts: [],
        },
        {
          hostId: offlineId,
          hostDisplayName: "Offline Mini",
          freshness: "unavailable",
          through: "hub",
          accounts: [],
        },
      ],
      refresh: vi.fn(async () => {}),
    });
    try {
      render(
        <ProviderUsageLimitsPanel
          client={{ list: async () => data, refresh: async () => data }}
          instances={[provider]}
        />,
      );
      expect(
        await screen.findByRole("meter", {
          name: "Primary provider · Studio, 5-hour window remaining",
        }),
      ).toHaveValue(25);
      expect(screen.getByText("Private Laptop · Usage sharing off")).toBeVisible();
      expect(screen.getByText("Offline Mini · Unavailable")).toBeVisible();
      // Unread hub members never produce fake-zero meters.
      expect(screen.queryByRole("meter", { name: /Private Laptop/ })).toBeNull();
      expect(screen.queryByRole("meter", { name: /Offline Mini/ })).toBeNull();
    } finally {
      paired.mockRestore();
      vi.useRealTimers();
    }
  });
});
