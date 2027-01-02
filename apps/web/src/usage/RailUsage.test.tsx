import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import {
  decodeProviderInstance,
  decodeProviderUsageLimitsSnapshot,
  type ProviderInstanceId,
} from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RailAccount, SidebarProfile } from "../shell/SidebarProfile";
import { PlanUsageProvider } from "./PlanUsageContext";

const observedAt = "2026-10-20T12:00:00.000Z";

interface Account {
  readonly name: string;
  /** How much of each window is used, 0 to 1. */
  readonly windows: Readonly<Record<string, number>>;
  readonly exhausted?: true;
  readonly resetsAt?: string;
  /** The provider behind the account; Claude when absent. */
  readonly driver?: "codex" | "ollama";
}

const CONFIGURATIONS = {
  claude: {
    kind: "claude-agent-sdk",
    binaryPath: "/opt/homebrew/bin/claude",
    authentication: "subscription",
  },
  codex: { kind: "codex-cli", binaryPath: "/opt/homebrew/bin/codex" },
  ollama: { kind: "ollama-native-http", baseUrl: "http://127.0.0.1:11434" },
} as const;

/** The account ids run against the person's order, which the host's snapshot never follows. */
function planUsage(accounts: ReadonlyArray<Account>) {
  const rows = accounts.map((account, index) => ({
    ...account,
    id: `10000000-0000-4000-8000-00000000000${String(9 - index)}`,
  }));
  const snapshot = decodeProviderUsageLimitsSnapshot({
    version: 1,
    refreshedAt: observedAt,
    entries: [...rows].reverse().map((row) => ({
      providerInstanceId: row.id,
      status: "available",
      source: "provider-runtime",
      observedAt,
      limits: {
        providerInstanceId: row.id,
        scope: "account",
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
        retry: { status: "inactive" },
        quota: "available",
        source: "observed-evidence",
        confidence: "high",
        updatedAt: observedAt,
        rateLimitWindows: Object.entries(row.windows).map(([window, utilization]) => ({
          window,
          status: row.exhausted === true ? "exhausted" : "allowed",
          utilization,
          ...(row.resetsAt === undefined ? {} : { resetsAt: row.resetsAt }),
          observedAt,
        })),
      },
    })),
  });
  return {
    client: { list: async () => snapshot } as unknown as ProviderUsageLimitsClient,
    instances: rows.map((row) =>
      decodeProviderInstance({
        id: row.id,
        displayName: row.name,
        driverKind: row.driver ?? "claude",
        configuration: CONFIGURATIONS[row.driver ?? "claude"],
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: observedAt,
        updatedAt: observedAt,
      }),
    ),
  };
}

const profile = { ...defaultShellSettings().userProfile, displayName: "Ada" };
const four: ReadonlyArray<Account> = [
  { name: "Personal", windows: { five_hour: 0.2 } },
  { name: "Team", windows: { five_hour: 0.9 } },
  { name: "Lab", windows: { five_hour: 0.1 } },
  { name: "Studio", windows: { five_hour: 0.5 } },
];

function face() {
  return screen.getByRole("button", { name: "Account menu, Ada" });
}

async function ring(): Promise<SVGElement> {
  return waitFor(() => {
    const drawn = document.querySelector<SVGElement>(".rail-usage-ring");
    if (drawn === null) throw new Error("No ring yet.");
    return drawn;
  });
}

function railAccount(
  onOpenSettings = vi.fn(),
  usagePresentation: "ring" | "button" | "hidden" = "ring",
) {
  return (
    <RailAccount
      onOpenNavigator={vi.fn()}
      onOpenSettings={onOpenSettings}
      profile={profile}
      usagePresentation={usagePresentation}
    />
  );
}

/** How many of the ring's 28 dots are drawn as still left. */
function dotsLeft(drawn: SVGElement): number {
  return Number(drawn.querySelector<SVGElement>(".rail-usage-ring__arc")?.dataset["dots"] ?? 0);
}

describe("the rail's one usage ring", () => {
  it("draws one ring round the face for the account that stops work first, and says it in words", async () => {
    render(<PlanUsageProvider {...planUsage(four)}>{railAccount()}</PlanUsageProvider>);

    const drawn = await ring();
    expect(document.querySelectorAll(".rail-usage-ring")).toHaveLength(1);
    expect(face()).toContainElement(drawn);
    // The name stays short and names the person; the standing is its description.
    expect(face()).toHaveAccessibleName("Account menu, Ada");
    expect(face()).toHaveAccessibleDescription("Plan usage, Team, 5h 10% left");
    expect(drawn.dataset.level).toBe("near");
  });

  it("draws no ring while no account reports a window, and the face stays", () => {
    render(
      <PlanUsageProvider {...planUsage([{ name: "API key", windows: {} }])}>
        {railAccount()}
      </PlanUsageProvider>,
    );
    expect(document.querySelector(".rail-usage-ring")).toBeNull();
    expect(face()).not.toHaveAttribute("aria-describedby");
  });

  it("rings an account at its limit before those that only have less unused, with no arc left on it", async () => {
    render(
      <PlanUsageProvider
        {...planUsage([
          ...four.filter((account) => account.name !== "Lab"),
          { name: "Codex", windows: { five_hour: 0.1 }, exhausted: true },
        ])}
      >
        {railAccount()}
      </PlanUsageProvider>,
    );

    const drawn = await ring();
    expect(drawn.dataset.level).toBe("spent");
    expect(drawn.querySelector(".rail-usage-ring__arc")).toBeNull();
    expect(face()).toHaveAccessibleDescription("Plan usage, Codex, 5h limit reached");
  });

  it("shows that account's windows in a card when the pointer rests on the face", async () => {
    render(
      <PlanUsageProvider
        {...planUsage([{ name: "Claude Max", windows: { seven_day: 0.2, five_hour: 0.4 } }])}
      >
        {railAccount()}
      </PlanUsageProvider>,
    );

    await ring();
    await userEvent.hover(face());
    const card = await screen.findByRole("group", { name: "Claude Max plan usage" });
    expect(await within(card).findByText("60% left")).toBeVisible();
    expect(card).toHaveTextContent("80% left");
  });

  it("describes the account, remaining usage and reset when the ring receives keyboard focus", async () => {
    const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
    render(
      <PlanUsageProvider {...planUsage([{ name: "Team", windows: { five_hour: 0.9 }, resetsAt }])}>
        {railAccount()}
      </PlanUsageProvider>,
    );
    await ring();
    await userEvent.tab();
    expect(face()).toHaveFocus();
    const card = await screen.findByRole("group", { name: "Team plan usage" });
    expect(await within(card).findByText("Resets in 1h 0m")).toBeVisible();
    expect(card).toHaveTextContent("10% left");
    expect(face()).toHaveAccessibleDescription("Plan usage, Team, 5h 10% left, Resets in 1h 0m");
  });

  it("closes the usage card when the face's menu opens, and keeps it closed as focus returns to the face", async () => {
    const user = userEvent.setup();
    render(
      <PlanUsageProvider {...planUsage([{ name: "Claude Max", windows: { five_hour: 0.4 } }])}>
        {railAccount()}
      </PlanUsageProvider>,
    );

    await ring();
    await user.hover(face());
    expect(await screen.findByRole("group", { name: "Claude Max plan usage" })).toBeVisible();

    await user.click(face());
    expect(await screen.findByRole("menu")).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Claude Max plan usage" })).toBeNull(),
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(face()).toHaveFocus());
    // Longer than the card's delay: focus coming back from the menu is not a
    // request to see the card again.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.queryByRole("group", { name: "Claude Max plan usage" })).toBeNull();
  });

  it("offers nothing as left of a window the provider calls exhausted, whatever it left unused", async () => {
    render(
      <PlanUsageProvider
        {...planUsage([{ name: "Codex", windows: { five_hour: 0.4 }, exhausted: true }])}
      >
        {railAccount()}
      </PlanUsageProvider>,
    );

    await ring();
    await userEvent.hover(face());
    const card = await screen.findByRole("group", { name: "Codex plan usage" });
    expect(await within(card).findByText("Limit reached")).toBeVisible();
    expect(card).not.toHaveTextContent("60%");
    expect(card.querySelector(".dot-meter")).toHaveAttribute("data-reach", "none");
  });

  it("says in the face's menu, on the Usage row, what is left where a plan runs out first", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <PlanUsageProvider {...planUsage([...four, { name: "API key", windows: {} }])}>
        {railAccount(onOpenSettings)}
      </PlanUsageProvider>,
    );

    await ring();
    await user.click(face());
    // One row, not one per account: Usage and the Usage button's card list them all.
    const usage = await screen.findByRole("menuitem", { name: "Usage" });
    expect(usage).toHaveAccessibleDescription("Team 10% left");
    // The account has the line under the row's name: beside the share a long one was cut.
    expect(within(usage).getByText("Team")).toHaveClass("oct-menu-detail");
    expect(screen.queryByRole("menuitem", { name: /Personal|Lab|Studio/ })).toBeNull();
    await user.click(usage);
    expect(onOpenSettings).toHaveBeenCalledWith({ section: "usage" });
  });

  it("says a spent plan's limit is reached on the Usage row", async () => {
    const user = userEvent.setup();
    render(
      <PlanUsageProvider
        {...planUsage([{ name: "Codex", windows: { five_hour: 0.4 }, exhausted: true }])}
      >
        {railAccount()}
      </PlanUsageProvider>,
    );
    await ring();
    await user.click(face());
    expect(await screen.findByRole("menuitem", { name: "Usage" })).toHaveAccessibleDescription(
      "Codex limit reached",
    );
  });

  it("follows the person's provider order in the Usage button's card, before the registry is read again", async () => {
    const user = userEvent.setup();
    const usage = planUsage(four.slice(0, 2));
    const order: ReadonlyArray<ProviderInstanceId> = usage.instances.map(({ id }) => id).reverse();
    render(
      <PlanUsageProvider {...usage} order={order}>
        {railAccount(vi.fn(), "button")}
      </PlanUsageProvider>,
    );
    await act(async () => undefined);
    await user.hover(screen.getByRole("button", { name: "Usage" }));
    const card = await screen.findByRole("group", { name: "Plan usage of every account" });
    await waitFor(() => expect(card).toHaveTextContent(/Team.*Personal/));
  });

  it("says what is left in the account menu under a sidebar with no rail", async () => {
    const user = userEvent.setup();
    render(
      <PlanUsageProvider {...planUsage(four.slice(0, 2))}>
        <SidebarProfile onOpenNavigator={vi.fn()} onOpenSettings={vi.fn()} profile={profile} />
      </PlanUsageProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Account menu, Ada" }));
    expect(await screen.findByRole("menuitem", { name: "Usage" })).toHaveAccessibleDescription(
      "Team 10% left",
    );
  });

  it.each([
    { used: 0.7, left: 30, dots: 8 },
    { used: 0, left: 100, dots: 28 },
    // The last of a plan still has a dot, so it never looks like a spent one.
    { used: 0.99, left: 1, dots: 1 },
  ])("draws $dots of the ring's 28 dots with $left% left", async ({ used, left, dots }) => {
    render(
      <PlanUsageProvider
        {...planUsage([
          { name: "Claude Max", windows: { five_hour: 0 } },
          { name: "Codex", windows: { five_hour: used }, driver: "codex" },
        ])}
      >
        {railAccount()}
      </PlanUsageProvider>,
    );

    const drawn = await ring();
    if (left < 100) {
      expect(face()).toHaveAccessibleDescription(`Plan usage, Codex, 5h ${String(left)}% left`);
    }
    expect(dotsLeft(drawn)).toBe(dots);
  });

  it("puts a Usage button above the face in place of the ring, its card listing every account in the person's order", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <PlanUsageProvider
        {...planUsage([
          { name: "Claude Max", windows: { five_hour: 0.2 } },
          { name: "API key", windows: {} },
          { name: "Codex", windows: { five_hour: 0.9 }, driver: "codex" },
        ])}
      >
        {railAccount(onOpenSettings, "button")}
      </PlanUsageProvider>,
    );
    // Let the host's reading arrive before the pointer comes.
    await act(async () => undefined);

    const button = screen.getByRole("button", { name: "Usage" });
    expect(button.compareDocumentPosition(face()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(face()).not.toHaveAttribute("aria-describedby");

    await user.hover(button);
    const card = await screen.findByRole("group", { name: "Plan usage of every account" });
    await within(card).findByText("Codex");
    expect(
      [...card.querySelectorAll(".rail-usage-card__title")].map((title) => title.textContent),
    ).toEqual(["Claude Max", "Codex"]);
    // The card's part has loaded, and still no ring stands round the face.
    expect(document.querySelector(".rail-usage-ring")).toBeNull();

    await user.click(button);
    expect(onOpenSettings).toHaveBeenCalledWith({ section: "usage" });
  });

  it("keeps the Usage button with only its name when no account reports a reading", async () => {
    const user = userEvent.setup();
    render(
      <PlanUsageProvider {...planUsage([{ name: "API key", windows: {} }])}>
        {railAccount(vi.fn(), "button")}
      </PlanUsageProvider>,
    );
    await act(async () => undefined);

    await user.hover(screen.getByRole("button", { name: "Usage" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Usage");
    expect(screen.queryByRole("group", { name: "Plan usage of every account" })).toBeNull();
  });

  it("shows no ring and no Usage button when plan usage is hidden, and the menu still says it", async () => {
    const user = userEvent.setup();
    render(
      <PlanUsageProvider {...planUsage(four.slice(0, 2))}>
        {railAccount(vi.fn(), "hidden")}
      </PlanUsageProvider>,
    );

    expect(screen.queryByRole("button", { name: "Usage" })).toBeNull();
    expect(face()).not.toHaveAttribute("aria-describedby");
    await user.click(face());
    expect(await screen.findByRole("menuitem", { name: "Usage" })).toHaveAccessibleDescription(
      "Team 10% left",
    );
    expect(document.querySelector(".rail-usage-ring")).toBeNull();
  });
});
