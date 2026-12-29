import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_HOST_RESOURCE_POLICY, decodeAgentRunPolicySettings } from "@octant/contracts";
import type { KeepAwakeStatus } from "../shell/hostBridge";
import { HostResourceSettings } from "./HostResourceSettings";

describe("computer resource settings", () => {
  it.each([
    { memory: { availableMemoryBytes: 8 * 2 ** 30 }, label: "8 GiB available" },
    { memory: { memoryPressure: "normal" as const }, label: "Memory pressure: normal" },
  ])(
    "shows $label and saves a pause without changing helper permissions",
    async ({ memory, label }) => {
      const settings = decodeAgentRunPolicySettings({
        creationPosture: "off",
        version: 2,
        updatedAt: "2026-11-12T12:00:00.000Z",
      });
      const update = vi.fn(async (input) =>
        decodeAgentRunPolicySettings({
          ...settings,
          resourcePolicy: input.resourcePolicy,
          version: 3,
        }),
      );
      const view = render(
        <HostResourceSettings
          client={{ current: async () => settings, update }}
          readResources={async () => ({
            policy: DEFAULT_HOST_RESOURCE_POLICY,
            cores: 8,
            cpuPercent: 20,
            totalMemoryBytes: 16 * 2 ** 30,
            ...memory,
            commands: 2,
            workers: 2,
            agents: 2,
            activeCommands: 1,
            queuedCommands: 1,
            reason: "ready",
          })}
        />,
      );
      expect(await screen.findByText(/8 cores/)).toBeTruthy();
      // The readings are the Load readings row's own description, in the card.
      const readings = screen.getByRole("group", { name: "Load readings setting" });
      expect(readings).toHaveAccessibleDescription(expect.stringContaining("8 cores"));
      expect(readings.closest("fieldset")).toBe(
        screen.getByRole("group", { name: "Computer resource limits" }),
      );
      expect(screen.getByText((text) => text.includes(label))).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Pause new work" }));
      await waitFor(() =>
        expect(update).toHaveBeenCalledWith(
          expect.objectContaining({
            creationPosture: "off",
            expectedVersion: 2,
            resourcePolicy: expect.objectContaining({ mode: "paused" }),
          }),
        ),
      );
      expect(await screen.findByRole("button", { name: "Resume automatic limits" })).toBeTruthy();
      // The limits hold nothing while new work is paused, so the row says that instead.
      expect(
        screen.getByText(
          "New work is paused, and Resume starts it again with Automatic limits on.",
        ),
      ).toBeVisible();
      expect(screen.queryByText(/your limits apply as set/)).not.toBeInTheDocument();
      view.unmount();
    },
  );
  it("draws its rows from the first frame with nothing to read or press, so the page holds still", async () => {
    let answer: (value: ReturnType<typeof decodeAgentRunPolicySettings>) => void = () => undefined;
    const current = vi.fn(
      () =>
        new Promise<ReturnType<typeof decodeAgentRunPolicySettings>>((done) => {
          answer = done;
        }),
    );
    render(<HostResourceSettings client={{ current, update: vi.fn() }} />);

    const group = screen.getByRole("group", { name: "Computer resource limits" });
    expect(screen.getByRole("heading", { name: "Computer resources" })).toBeVisible();
    expect(screen.getByText("Concurrent commands")).toBeVisible();
    expect(group).toBeDisabled();
    expect(group).toHaveAttribute("data-loading", "true");
    expect(screen.getByText("Reading this computer's load…")).toBeVisible();

    answer(
      decodeAgentRunPolicySettings({
        creationPosture: "off",
        version: 2,
        updatedAt: "2026-11-12T12:00:00.000Z",
      }),
    );
    await waitFor(() => expect(group).not.toHaveAttribute("data-loading"));
    expect(group).toBeEnabled();
  });

  it("makes a failed load retryable instead of presenting unsaved defaults", async () => {
    const current = vi.fn().mockRejectedValue(new Error("offline"));
    render(<HostResourceSettings client={{ current, update: vi.fn() }} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(current).toHaveBeenCalledTimes(2));
  });

  it("offers Always, While on power, and Never for keeping the computer awake, saves changes immediately, and shows live held, idle, and unavailable statuses", async () => {
    const user = userEvent.setup();
    let stored = decodeAgentRunPolicySettings({
      creationPosture: "automatic",
      version: 1,
      updatedAt: "2026-11-19T20:00:00.000Z",
    });
    const update = vi.fn(async (input) => {
      stored = decodeAgentRunPolicySettings({
        ...stored,
        resourcePolicy: input.resourcePolicy,
        version: stored.version + 1,
      });
      return stored;
    });
    let publishStatus: ((status: KeepAwakeStatus) => void) | undefined;
    const refreshKeepAwakeStatus = vi.fn(async (): Promise<KeepAwakeStatus> => ({
      state: "active",
      summary: "Kept awake: 2 turns running",
    }));

    render(
      <HostResourceSettings
        client={{ current: async () => stored, update }}
        hostBridge={{
          subscribeKeepAwakeStatus: (listener) => {
            publishStatus = listener;
            listener({ state: "idle", reason: "no-work" });
            return () => {
              publishStatus = undefined;
            };
          },
          refreshKeepAwakeStatus,
        }}
      />,
    );

    const select = await screen.findByRole("combobox", {
      name: "Keep the computer awake while agents work",
    });
    await waitFor(() => expect(select).toBeEnabled());
    expect(select).toHaveTextContent("Always");
    expect(screen.getByText("Idle. No agent work is running.")).toBeVisible();

    await user.click(select);
    expect(await screen.findByRole("option", { name: "While on power" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Always" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Never" })).toBeVisible();

    await user.click(screen.getByRole("option", { name: "While on power" }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          creationPosture: "automatic",
          expectedVersion: 1,
          resourcePolicy: expect.objectContaining({ keepAwake: "on-power" }),
        }),
      ),
    );
    expect(refreshKeepAwakeStatus).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Kept awake: 2 turns running")).toBeVisible();

    // Live updates from the desktop main process reflect battery, disabled, and unavailable states.
    act(() => publishStatus?.({ state: "idle", reason: "on-battery" }));
    expect(screen.getByText("Idle. This computer is on battery power.")).toBeVisible();

    act(() => publishStatus?.({ state: "idle", reason: "disabled" }));
    expect(screen.getByText("Off. This computer may sleep while agents work.")).toBeVisible();

    act(() => publishStatus?.({ state: "unavailable" }));
    expect(screen.getByText("This computer did not let Octant prevent sleep.")).toBeVisible();

    // Saving limits keeps the saved keep-awake choice intact, and how many
    // agents may run at once, which is set on Limits.
    const save = screen.getByRole("button", { name: "Save limits" });
    expect(save).toBeDisabled();
    expect(screen.queryByRole("spinbutton", { name: "Agents" })).toBeNull();
    const commands = screen.getByRole("spinbutton", { name: "Concurrent commands" });
    await user.clear(commands);
    await user.type(commands, "3");
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() =>
      expect(update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          expectedVersion: 2,
          resourcePolicy: expect.objectContaining({
            keepAwake: "on-power",
            maxAgents: DEFAULT_HOST_RESOURCE_POLICY.maxAgents,
            maxCommands: 3,
          }),
        }),
      ),
    );
  });

  it("shows the host's own keep-awake line in a window with no desktop bridge", async () => {
    const settings = decodeAgentRunPolicySettings({
      creationPosture: "automatic",
      version: 1,
      updatedAt: "2026-12-08T12:00:00.000Z",
    });
    const reading = {
      policy: DEFAULT_HOST_RESOURCE_POLICY,
      cores: 8,
      cpuPercent: 20,
      totalMemoryBytes: 16 * 2 ** 30,
      availableMemoryBytes: 8 * 2 ** 30,
      commands: 2,
      workers: 2,
      agents: 2,
      activeCommands: 0,
      queuedCommands: 0,
      reason: "ready" as const,
    };
    let keepAwake: KeepAwakeStatus | undefined = {
      state: "active",
      summary: "Kept awake: 1 turn running",
    };
    const resources = vi.fn(async () =>
      keepAwake === undefined ? reading : { ...reading, keepAwake },
    );
    const view = render(
      <HostResourceSettings
        client={{ current: async () => settings, update: vi.fn() }}
        readResources={resources}
      />,
    );
    expect(await screen.findByText("Kept awake: 1 turn running")).toBeVisible();

    // Refresh load reads the host's hold again.
    keepAwake = { state: "idle", reason: "no-work" };
    fireEvent.click(screen.getByRole("button", { name: "Refresh load" }));
    expect(await screen.findByText("Idle. No agent work is running.")).toBeVisible();

    // A host the desktop app owns sends no status, and the window shows no line.
    keepAwake = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Refresh load" }));
    await waitFor(() =>
      expect(screen.queryByText("Idle. No agent work is running.")).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByText("Checking whether the computer is kept awake…"),
    ).not.toBeInTheDocument();
    view.unmount();
  });
});
