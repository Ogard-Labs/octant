import { AgentRunSettingsClientFailure } from "@octant/client-runtime/agent-run-settings-client";
import {
  DEFAULT_HOST_RESOURCE_POLICY,
  decodeAgentRunPolicySettings,
  type AgentRunPolicySettings,
} from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { LimitsSettingsPage } from "./LimitsSettingsPage";

type View = ComponentProps<typeof LimitsSettingsPage>["view"];

const policy = (maxAgents: number, version = 2): AgentRunPolicySettings =>
  decodeAgentRunPolicySettings({
    creationPosture: "automatic",
    version,
    updatedAt: "2026-11-12T12:00:00.000Z",
    resourcePolicy: { ...DEFAULT_HOST_RESOURCE_POLICY, maxCommands: 7, maxAgents },
  });

function client(maxAgents = DEFAULT_HOST_RESOURCE_POLICY.maxAgents) {
  let saved = policy(maxAgents);
  return {
    current: vi.fn(async () => saved),
    update: vi.fn(async (input: { readonly resourcePolicy?: { readonly maxAgents: number } }) => {
      saved = policy(input.resourcePolicy?.maxAgents ?? maxAgents, saved.version + 1);
      return saved;
    }),
  };
}

function page(options: {
  readonly settings?: Partial<View["settings"]>;
  readonly agentRunSettingsClient?: View["agentRunSettingsClient"];
}) {
  const onSettingsChange = vi.fn();
  const onApplyDeepLink = vi.fn();
  render(
    <LimitsSettingsPage
      focusedSetting={undefined}
      onApplyDeepLink={onApplyDeepLink}
      view={{
        settings: { ...defaultShellSettings(), ...options.settings },
        onSettingsChange,
        ...(options.agentRunSettingsClient === undefined
          ? {}
          : { agentRunSettingsClient: options.agentRunSettingsClient }),
      }}
    />,
  );
  return { onApplyDeepLink, onSettingsChange, user: userEvent.setup() };
}

const headings = () =>
  screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);

describe("Settings › Limits", () => {
  it("opens on whether anything was changed, then agents at once and spending", async () => {
    page({ agentRunSettingsClient: client() });
    expect(await screen.findByText("All limits are at their defaults")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Show changed" })).toBeNull();
    expect(headings().slice(0, 3)).toEqual(["Changed limits", "Agents and spending", "Tool steps"]);
    expect(screen.getByRole("spinbutton", { name: "Agents at once" })).toHaveValue(
      DEFAULT_HOST_RESOURCE_POLICY.maxAgents,
    );
  });

  it("does not vouch for the limits until the one kept elsewhere was read", async () => {
    page({
      agentRunSettingsClient: {
        current: async () => {
          throw new Error("offline");
        },
        update: vi.fn(),
      },
    });
    expect(screen.getByText("Reading the limits…")).toBeVisible();
    expect(
      await screen.findByText("The limits that could be read are at their defaults"),
    ).toBeVisible();
    expect(screen.queryByText("All limits are at their defaults")).toBeNull();
  });

  it("counts what was changed and narrows the page to it", async () => {
    const { user } = page({
      agentRunSettingsClient: client(9),
      settings: { threadWakeupsWaitingLimit: 12, threadWakeupsRunMissedOnReturn: false },
    });
    expect(await screen.findByText("3 changed")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show changed" }));
    expect(headings()).toEqual(["Changed limits", "Agents and spending", "Wake-ups and messages"]);
    expect(screen.getAllByRole("spinbutton")).toHaveLength(2);
    expect(screen.getByRole("switch", { name: "Run missed wake-ups on return" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(headings()).toContain("Pull requests");
  });

  it("asks before a reset, names every limit it puts back, and touches no other setting", async () => {
    const agents = client(9);
    const { onSettingsChange, user } = page({
      agentRunSettingsClient: agents,
      settings: { threadWakeupsWaitingLimit: 12, workflowsEnabled: true },
    });
    await screen.findByText("2 changed");
    await user.click(screen.getByRole("button", { name: "Reset the changed limits" }));
    const dialog = screen.getByRole("dialog", { name: "Reset 2 limits to their defaults?" });
    expect(within(dialog).getByText("Agents at once: 9 to 4")).toBeVisible();
    expect(
      within(dialog).getByText("Wake-ups an agent may set in one thread: 12 to 8"),
    ).toBeVisible();
    expect(onSettingsChange).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Reset" }));
    expect(onSettingsChange).toHaveBeenCalledExactlyOnceWith({ threadWakeupsWaitingLimit: 8 });
    // The rest of the computer's resource policy goes back as it was read.
    await waitFor(() =>
      expect(agents.update).toHaveBeenCalledExactlyOnceWith({
        creationPosture: "automatic",
        expectedVersion: 2,
        resourcePolicy: { ...DEFAULT_HOST_RESOURCE_POLICY, maxCommands: 7, maxAgents: 4 },
      }),
    );
  });

  it("says when agents at once was changed elsewhere, and shows the number saved now", async () => {
    let stored = policy(4);
    const { user } = page({
      agentRunSettingsClient: {
        current: vi.fn(async () => stored),
        update: vi.fn(async () => {
          stored = policy(6, 3);
          throw new AgentRunSettingsClientFailure("conflict", "Changed elsewhere.");
        }),
      },
    });
    const field = await screen.findByRole("spinbutton", { name: "Agents at once" });
    await user.clear(field);
    await user.type(field, "8");
    expect(await screen.findByText(/This limit was changed elsewhere/)).toBeVisible();
    expect(screen.getByRole("spinbutton", { name: "Agents at once" })).toHaveValue(6);
  });

  it("says a spend ceiling belongs to a thread or a Project, and opens where it is shown", async () => {
    const { onApplyDeepLink, user } = page({});
    expect(screen.queryByRole("spinbutton", { name: "Agents at once" })).toBeNull();
    expect(screen.getByText("Set on a thread or a Project")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Spend ceiling" }));
    expect(screen.getByText(/A turn already running can go over it/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open Usage" }));
    expect(onApplyDeepLink).toHaveBeenCalledWith({
      section: "usage",
      setting: "spend-ceiling-shown",
    });
  });
});
