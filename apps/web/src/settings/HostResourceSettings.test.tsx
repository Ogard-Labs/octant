import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { AgentRunSettingsClientFailure } from "@octant/client-runtime/agent-run-settings-client";
import {
  DEFAULT_HOST_RESOURCE_POLICY,
  decodeAgentRunPolicySettings,
  type HostResourcePolicy,
} from "@octant/contracts";
import type { KeepAwakeStatus } from "../shell/hostBridge";
import { HostResourceSettings } from "./HostResourceSettings";

describe("computer resource settings", () => {
  it.each([
    { memory: { availableMemoryBytes: 8 * 2 ** 30 }, label: "8 GB available" },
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
      expect(screen.queryByText(/instead of always using your limits/)).not.toBeInTheDocument();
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

  /** A computer that keeps what it is sent and refuses a change made from an older version. */
  function computer(policy: Partial<HostResourcePolicy> = {}) {
    let stored = decodeAgentRunPolicySettings({
      creationPosture: "off",
      resourcePolicy: { ...DEFAULT_HOST_RESOURCE_POLICY, ...policy },
      version: 1,
      updatedAt: "2026-12-29T09:00:00.000Z",
    });
    const save = (resourcePolicy: unknown) => {
      stored = decodeAgentRunPolicySettings({
        ...stored,
        resourcePolicy,
        version: stored.version + 1,
      });
    };
    const update = vi.fn(async (input) => {
      if (input.expectedVersion !== stored.version) {
        throw new AgentRunSettingsClientFailure("conflict", "Changed elsewhere.");
      }
      save(input.resourcePolicy);
      return stored;
    });
    return {
      update,
      current: async () => stored,
      policy: () => stored.resourcePolicy,
      /** Another window saves something. */
      elsewhere: (change: Partial<HostResourcePolicy>) =>
        save({ ...stored.resourcePolicy, ...change }),
    };
  }
  type Computer = ReturnType<typeof computer>;

  async function open(host: Pick<Computer, "current" | "update">) {
    const user = userEvent.setup();
    const view = render(<HostResourceSettings client={host} />);
    const limits = screen.getByRole("switch", { name: "Automatic limits" });
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Computer resource limits" })).toBeEnabled(),
    );
    const commands = screen.getByRole("spinbutton", { name: "Concurrent commands" });
    return {
      view,
      user,
      limits,
      commands,
      save: screen.getByRole("button", { name: "Save limits" }),
      type: async (value: string) => {
        await user.clear(commands);
        await user.type(commands, value);
      },
    };
  }

  it("saves Automatic limits as it is switched, without the numbers still being typed", async () => {
    const host = computer();
    const { user, limits, commands, save, type } = await open(host);
    await type("3");
    await user.click(limits);
    await waitFor(() => expect(host.update).toHaveBeenCalledTimes(1));
    expect(host.policy()).toEqual({ ...DEFAULT_HOST_RESOURCE_POLICY, mode: "manual" });
    expect(limits).not.toBeChecked();
    expect(commands).toHaveValue(3);
    expect(save).toBeEnabled();
    expect(
      screen.getByText(
        "Not saved yet; Save covers the four limits above, for work that starts after that.",
      ),
    ).toBeVisible();
  });

  it("puts Automatic limits back when it could not be saved, and says so beside it", async () => {
    const host = computer();
    host.update.mockRejectedValueOnce(new AgentRunSettingsClientFailure("unavailable", "Down."));
    const { user, limits } = await open(host);
    await user.click(limits);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't change “Automatic limits”. Octant did not answer.",
    );
    expect(limits).toBeChecked();
    await user.click(limits);
    await waitFor(() => expect(limits).not.toBeChecked());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the numbers typed when the settings were changed elsewhere, and saves them next time", async () => {
    const host = computer();
    const { user, commands, save, type } = await open(host);
    host.elsewhere({ maxWorkers: 8, mode: "paused" });
    await type("3");
    await user.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "These settings were changed elsewhere. Your numbers are kept here; save again to use them.",
    );
    expect(commands).toHaveValue(3);
    expect(screen.getByRole("spinbutton", { name: "Total test workers" })).toHaveValue(8);
    await user.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    expect(host.policy()).toEqual({
      ...DEFAULT_HOST_RESOURCE_POLICY,
      maxCommands: 3,
      maxWorkers: 8,
      mode: "paused",
    });
  });

  it("has nothing to save after Pause, and leaves work paused when a number is saved", async () => {
    const host = computer();
    const { user, limits, save, type } = await open(host);
    await user.click(screen.getByRole("button", { name: "Pause new work" }));
    await screen.findByRole("button", { name: "Resume automatic limits" });
    expect(save).toBeDisabled();
    expect(screen.queryByText(/Not saved yet/)).not.toBeInTheDocument();
    // The switch would start work again, so it waits for Resume.
    expect(limits).toHaveAttribute("aria-disabled", "true");
    expect(limits).toHaveAccessibleDescription("Resume new work first.");
    await type("3");
    await user.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    expect(host.policy()).toEqual({
      ...DEFAULT_HOST_RESOURCE_POLICY,
      maxCommands: 3,
      mode: "paused",
    });
  });

  it("never starts paused work from the switch, whichever of the two is saved last", async () => {
    const host = computer();
    const { limits } = await open(host);
    // Both are pressed before the computer has answered the first.
    fireEvent.click(screen.getByRole("button", { name: "Pause new work" }));
    fireEvent.click(limits);
    await screen.findByRole("button", { name: "Resume automatic limits" });
    await waitFor(() => expect(limits).toHaveAttribute("aria-disabled", "true"));
    expect(host.update).toHaveBeenCalledTimes(1);
    expect(host.policy()?.mode).toBe("paused");
  });

  /** A clock the test moves; the button's own is `performance.now`. */
  function clock() {
    let now = performance.now();
    vi.spyOn(performance, "now").mockImplementation(() => now);
    onTestFinished(() => void vi.restoreAllMocks());
    return { pass: (ms: number) => void (now += ms) };
  }
  const pause = () => screen.findByRole("button", { name: "Pause new work" });
  const resume = () => screen.findByRole("button", { name: "Resume automatic limits" });

  // A browser may count the second press of a double tap as a first click.
  it.each([{ detail: 1 }, { detail: 2 }])(
    "takes a double click on Pause or Resume as one press, its second click counted $detail",
    async (second) => {
      const { pass } = clock();
      const host = computer();
      await open(host);
      fireEvent.click(await pause(), { detail: 1 });
      const resuming = await resume();
      pass(120);
      fireEvent.click(resuming, second);
      await act(async () => undefined);
      expect(host.policy()?.mode).toBe("paused");
      pass(600);
      fireEvent.click(await resume(), { detail: 1 });
      const pausing = await pause();
      pass(120);
      fireEvent.click(pausing, second);
      await act(async () => undefined);
      expect(host.policy()?.mode).toBe("automatic");
      expect(host.update).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps work paused when the button is pressed again as a slow answer comes in", async () => {
    const { pass } = clock();
    const host = computer();
    const answers: Array<() => void> = [];
    const update = vi.fn(async (input) => {
      await new Promise<void>((answer) => answers.push(answer));
      return host.update(input);
    });
    const { user } = await open({ current: host.current, update });
    const button = await pause();
    await user.click(button);
    // The press shows as under way, and a second one meanwhile is not kept.
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
    pass(700);
    fireEvent.click(button, { detail: 1 });
    await act(async () => answers[0]?.());
    expect(await resume()).toHaveFocus();
    expect(button).not.toHaveAttribute("aria-disabled", "true");
    pass(40);
    fireEvent.click(button, { detail: 1 });
    await act(async () => undefined);
    expect(update).toHaveBeenCalledTimes(1);
    expect(host.policy()?.mode).toBe("paused");
  });

  it("takes a later press whatever the browser counts it as", async () => {
    const { pass } = clock();
    const host = computer();
    await open(host);
    fireEvent.click(await pause(), { detail: 1 });
    const button = await resume();
    pass(400);
    fireEvent.click(button, { detail: 2 });
    await act(async () => undefined);
    expect(host.policy()?.mode).toBe("paused");
    pass(400);
    fireEvent.click(button, { detail: 3 });
    await pause();
    expect(host.policy()?.mode).toBe("automatic");
  });

  it("pauses and resumes from the keyboard, once for each press of a key", async () => {
    const { pass } = clock();
    const host = computer();
    const { user } = await open(host);
    const button = await pause();
    act(() => button.focus());
    await user.keyboard("{Enter}");
    expect(await resume()).toHaveFocus();
    expect(host.policy()?.mode).toBe("paused");
    pass(600);
    // Enter held down: a browser clicks for each repeat that is not stopped.
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false);
    await user.keyboard("{Enter}");
    await pause();
    pass(600);
    await user.keyboard(" ");
    await resume();
    expect(host.update).toHaveBeenCalledTimes(3);
  });

  it("sends quick changes in order, each on top of the one before, and keeps focus where it was", async () => {
    const host = computer();
    const answers: Array<() => void> = [];
    const update = vi.fn(async (input) => {
      await new Promise<void>((answer) => answers.push(answer));
      return host.update(input);
    });
    const { user, limits } = await open({ current: host.current, update });
    await user.click(limits);
    expect(limits).toHaveFocus();
    expect(limits).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Pause new work" }));
    expect(screen.getByRole("button", { name: "Pause new work" })).toHaveFocus();
    expect(update).toHaveBeenCalledTimes(1);
    act(() => answers[0]?.());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedVersion: 2,
        resourcePolicy: { ...DEFAULT_HOST_RESOURCE_POLICY, mode: "paused" },
      }),
    );
    act(() => answers[1]?.());
    expect(await screen.findByRole("button", { name: "Resume automatic limits" })).toHaveFocus();
  });

  it("keeps a number typed back to the saved one while Save was on its way", async () => {
    const host = computer({ maxCommands: 4 });
    const answers: Array<() => void> = [];
    const update = vi.fn(async (input) => {
      await new Promise<void>((answer) => answers.push(answer));
      return host.update(input);
    });
    const { user, limits, commands, save, type } = await open({ current: host.current, update });
    // The switch is answered first, while Save waits behind it.
    await user.click(limits);
    await type("3");
    await user.click(save);
    await type("4");
    act(() => answers[0]?.());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    act(() => answers[1]?.());
    await waitFor(() => expect(host.policy()?.maxCommands).toBe(3));
    await waitFor(() => expect(save).toBeEnabled());
    expect(commands).toHaveValue(4);
    await user.click(save);
    act(() => answers[2]?.());
    await waitFor(() => expect(host.policy()?.maxCommands).toBe(4));
    await waitFor(() => expect(save).toBeDisabled());
  });

  it("drops a failure once the switch is back where it was saved", async () => {
    const host = computer();
    const refuse: Array<() => void> = [];
    const update = vi.fn(
      () =>
        new Promise<never>((_, reject) =>
          refuse.push(() => reject(new AgentRunSettingsClientFailure("unavailable", "Down."))),
        ),
    );
    const { user, limits } = await open({ current: host.current, update });
    await user.click(limits);
    await user.click(limits);
    await act(async () => refuse[0]?.());
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Computer resource limits" })).not.toHaveAttribute(
        "aria-busy",
      ),
    );
    expect(limits).toBeChecked();
    expect(update).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("stops asking to save again once no number is left to save", async () => {
    const host = computer({ maxCommands: 4 });
    const { user, save, type } = await open(host);
    host.elsewhere({ maxWorkers: 8 });
    await type("3");
    await user.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("save again to use them");
    await type("4");
    expect(save).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says that the settings may be out of date when they cannot be read again, until they can", async () => {
    const host = computer();
    const { view, user, limits } = await open(host);
    const current = vi.fn(host.current).mockRejectedValue(new Error("offline"));
    view.rerender(<HostResourceSettings client={{ current, update: host.update }} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't read these settings again, so they may be out of date.",
    );
    expect(limits).toBeChecked();
    const retry = screen.getByRole("button", { name: "Retry" });
    await user.click(retry);
    await waitFor(() => expect(current).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(retry).not.toHaveAttribute("aria-disabled", "true"));
    expect(retry).toHaveFocus();
    host.elsewhere({ mode: "manual" });
    current.mockImplementation(host.current);
    await user.click(retry);
    await waitFor(() => expect(limits).not.toBeChecked());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // The button went with the notice, so focus goes to the first setting it read.
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Automatic limits setting" })).toHaveFocus(),
    );
  });

  it("does not claim to show what is saved when that could not be read", async () => {
    const host = computer();
    const current = vi.fn(host.current);
    const { user, limits } = await open({ current, update: host.update });
    host.elsewhere({ maxWorkers: 8 });
    current.mockRejectedValueOnce(new Error("restarting"));
    await user.click(limits);
    expect(
      await screen.findByText(
        "Couldn't change “Automatic limits”. The settings were changed elsewhere.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/now show what is saved/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.getByRole("spinbutton", { name: "Total test workers" })).toHaveValue(8),
    );
  });
});
