import type { PlaybookPersonCommand } from "@octant/contracts/playbook";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AgentRunSettingsClientFailure } from "@octant/client-runtime/agent-run-settings-client";
import { SettingsPages } from "../shell/SettingsPages";
import { AgentRunSettingsPanel, CoordinatorPlaybookSettings } from "./AgentRunSettingsPanel";

function baseSettings(
  overrides: Partial<{ creationPosture: "off" | "automatic"; version: number }> = {},
) {
  return {
    creationPosture: overrides.creationPosture ?? "automatic",
    version: (overrides.version ?? 1) as never,
    updatedAt: "2026-08-01T15:00:00.000Z" as never,
  };
}

function toggle() {
  return screen.getByRole("switch", { name: "Let threads start agents" });
}

describe("leaving a page whose numbers were saved", () => {
  const minutes = () =>
    screen.getByRole("spinbutton", { name: "Working time per attempt, in minutes" });
  const steps = () => screen.getByRole("spinbutton", { name: "Steps per playbook" });

  it("reads the host again on coming back, and keeps a number whose save is under way or was refused", async () => {
    const user = userEvent.setup();
    let stored = { ...baseSettings(), workingTimeLimitMinutes: 30 };
    let answer = Promise.withResolvers<void>();
    const agents = {
      current: vi.fn(async () => stored),
      update: vi.fn(async (change: { readonly workingTimeLimitMinutes?: number }) => {
        await answer.promise;
        return (stored = {
          ...stored,
          workingTimeLimitMinutes: change.workingTimeLimitMinutes ?? 30,
        });
      }),
    };
    const page = (front: "agents" | "text") => (
      <SettingsPages page={front}>
        {front === "agents" ? <AgentRunSettingsPanel client={agents as never} /> : <p>Fonts</p>}
      </SettingsPages>
    );
    const { rerender } = render(page("agents"));
    await waitFor(() => expect(minutes()).toHaveValue(30));
    fireEvent.focus(minutes());
    fireEvent.input(minutes(), { target: { value: "45" } });
    rerender(page("text"));
    expect(screen.getByLabelText("Working time per attempt, in minutes")).toHaveValue(45);
    await act(async () => answer.resolve());
    expect(screen.queryByLabelText("Working time per attempt, in minutes")).toBeNull();

    // Changed in another window meanwhile, it is what the host says now.
    stored = { ...stored, workingTimeLimitMinutes: 60 };
    rerender(page("agents"));
    await waitFor(() => expect(minutes()).toHaveValue(60));

    answer = Promise.withResolvers<void>();
    await user.clear(minutes());
    fireEvent.input(minutes(), { target: { value: "90" } });
    await act(async () => answer.reject(new Error("offline")));
    rerender(page("text"));
    expect(screen.getByLabelText("Working time per attempt, in minutes")).toHaveValue(90);
  });

  it("does so for the playbook limits", async () => {
    let stored = { stepsPerPlaybook: 16, playbooksPerProject: 32, resultBytes: 32_768 };
    const client = {
      limits: vi.fn(async () => ({ version: 1, limits: stored })),
      execute: vi.fn(async (command: PlaybookPersonCommand) => {
        if (command.kind === "set-playbook-limits") stored = command.limits;
        return { status: "ok" as const };
      }),
    };
    const page = (front: "playbooks" | "text") => (
      <SettingsPages page={front}>
        {front === "playbooks" ? (
          <CoordinatorPlaybookSettings client={{} as never} playbooks={client as never} />
        ) : (
          <p>Fonts</p>
        )}
      </SettingsPages>
    );
    const { rerender } = render(page("playbooks"));
    await waitFor(() => expect(steps()).toHaveValue(16));
    fireEvent.focus(steps());
    fireEvent.input(steps(), { target: { value: "20" } });
    await act(async () => undefined);
    rerender(page("text"));
    expect(screen.queryByLabelText("Steps per playbook")).toBeNull();
    stored = { ...stored, stepsPerPlaybook: 24 };
    rerender(page("playbooks"));
    await waitFor(() => expect(steps()).toHaveValue(24));
  });
});

describe("AgentRunSettingsPanel", () => {
  it("shows the agent may start helper agents when the host lets it", async () => {
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "automatic" })),
      update: vi.fn(),
    };
    render(<AgentRunSettingsPanel client={client} />);
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(screen.getByText(/A thread can hand work to agents/)).toBeVisible();
  });

  it("offers only on or off, with no choice to start helper agents by hand", async () => {
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "off" })),
      update: vi.fn(),
    };
    render(<AgentRunSettingsPanel client={client} />);
    await waitFor(() => expect(toggle()).not.toBeChecked());
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/Only when I start them/)).toBeNull();
    expect(screen.getByText(/does all the work itself/)).toBeVisible();
  });

  it("turns helper agents on with the expected version and reflects the server's response", async () => {
    const user = userEvent.setup();
    const update = vi.fn(async () => baseSettings({ creationPosture: "automatic", version: 2 }));
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "off", version: 1 })),
      update,
    };
    render(<AgentRunSettingsPanel client={client} />);
    await waitFor(() => expect(toggle()).not.toBeChecked());

    await user.click(toggle());

    expect(update).toHaveBeenCalledWith({ creationPosture: "automatic", expectedVersion: 1 });
    await waitFor(() => expect(toggle()).toBeChecked());
  });

  it("raises how many helpers run at once in a thread, keeping the app limit and posture", async () => {
    const user = userEvent.setup();
    const update = vi.fn(async () => ({
      ...baseSettings({ creationPosture: "automatic", version: 2 }),
      concurrency: { perThread: 5, onHost: 8 },
    }));
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "automatic", version: 1 })),
      update,
    };
    render(<AgentRunSettingsPanel client={client} />);
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(screen.getByRole("spinbutton", { name: "At once in one thread" })).toHaveValue(4);
    expect(screen.getByRole("spinbutton", { name: "At once across Octant" })).toHaveValue(8);

    const perThread = screen.getByRole("spinbutton", { name: "At once in one thread" });
    await user.clear(perThread);
    await user.type(perThread, "5");

    expect(update).toHaveBeenCalledWith({
      creationPosture: "automatic",
      concurrency: { perThread: 5, onHost: 8 },
      expectedVersion: 1,
    });
    await waitFor(() =>
      expect(screen.getByRole("spinbutton", { name: "At once in one thread" })).toHaveValue(5),
    );
  });

  it("starts helpers at 120 working minutes with no limit at Full access, and lets a person keep the limit there", async () => {
    const user = userEvent.setup();
    const update = vi.fn(async () => ({
      ...baseSettings({ creationPosture: "automatic", version: 2 }),
      noWorkingTimeLimitAtFullAccess: false,
    }));
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "automatic", version: 1 })),
      update,
    };
    render(<AgentRunSettingsPanel client={client} />);
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(
      screen.getByRole("spinbutton", { name: "Working time per attempt, in minutes" }),
    ).toHaveValue(120);
    expect(
      screen.getByText("Stops an agent after this long on one try, unless the row below lifts it."),
    ).toBeInTheDocument();
    const lift = () => screen.getByRole("switch", { name: "No time limit at Full access" });
    expect(lift()).toBeChecked();
    // The thread's level decides, whatever level the agent itself was given.
    expect(
      screen.getByText("Lets agents of a thread at Full access work for as long as they need."),
    ).toBeInTheDocument();
    // On by default, but a thread with Strict on counts only a choice the person made.
    const strict =
      /With Strict on, the row above still counts until you turn this off and on again/;
    expect(screen.getByText(strict)).toBeInTheDocument();

    await user.click(lift());

    expect(update).toHaveBeenCalledWith({
      creationPosture: "automatic",
      noWorkingTimeLimitAtFullAccess: false,
      expectedVersion: 1,
    });
    await waitFor(() => expect(lift()).not.toBeChecked());
    expect(screen.queryByText(strict)).toBeNull();
  });

  it("waits 30 minutes for a full provider until a person changes the wait", async () => {
    const user = userEvent.setup();
    const update = vi.fn(async () => ({
      ...baseSettings({ creationPosture: "automatic", version: 2 }),
      providerSlotWaitMinutes: 31,
    }));
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "automatic", version: 1 })),
      update,
    };
    render(<AgentRunSettingsPanel client={client} />);
    await waitFor(() => expect(toggle()).toBeChecked());
    const wait = () =>
      screen.getByRole("spinbutton", { name: "Wait for a full provider, in minutes" });
    expect(wait()).toHaveValue(30);

    // One change event, so the saved version the mock hands back is not
    // consumed by a half-typed "3" first.
    fireEvent.change(wait(), { target: { value: "31" } });

    expect(update).toHaveBeenCalledWith({
      creationPosture: "automatic",
      providerSlotWaitMinutes: 31,
      expectedVersion: 1,
    });
    await waitFor(() => expect(wait()).toHaveValue(31));
  });

  it("turns helper agents off", async () => {
    const user = userEvent.setup();
    const update = vi.fn(async () => baseSettings({ creationPosture: "off", version: 2 }));
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "automatic", version: 1 })),
      update,
    };
    render(<AgentRunSettingsPanel client={client} />);
    await waitFor(() => expect(toggle()).toBeChecked());

    await user.click(toggle());

    expect(update).toHaveBeenCalledWith({ creationPosture: "off", expectedVersion: 1 });
    await waitFor(() => expect(toggle()).not.toBeChecked());
  });

  it("reloads the authoritative policy after a concurrent-change conflict", async () => {
    const user = userEvent.setup();
    const current = vi
      .fn()
      .mockResolvedValueOnce(baseSettings({ creationPosture: "automatic", version: 1 }))
      .mockResolvedValueOnce(baseSettings({ creationPosture: "off", version: 5 }));
    const update = vi
      .fn()
      .mockRejectedValueOnce(new AgentRunSettingsClientFailure("conflict", "stale"));
    const client = { current, update };
    render(<AgentRunSettingsPanel client={client} />);
    await waitFor(() => expect(toggle()).toBeChecked());

    await user.click(toggle());

    await waitFor(() => expect(toggle()).not.toBeChecked());
    expect(screen.getByText(/changed elsewhere/i)).toBeInTheDocument();
  });

  it("lands a link to the setting on its control", async () => {
    const client = { current: vi.fn(async () => baseSettings()), update: vi.fn() };
    render(<AgentRunSettingsPanel client={client} focused />);
    await waitFor(() => expect(toggle()).toHaveFocus());
  });

  it("shows an alert when the initial load fails", async () => {
    const client = {
      current: vi.fn(async () => {
        throw new AgentRunSettingsClientFailure("unavailable", "Agents settings are down.");
      }),
      update: vi.fn(),
    };
    render(<AgentRunSettingsPanel client={client} />);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Agents settings are down."),
    );
    expect(screen.getByRole("heading", { name: "Agents" })).toBeVisible();
  });

  it("keeps its heading while the settings load", () => {
    render(
      <AgentRunSettingsPanel
        client={{ current: () => new Promise(() => undefined), update: vi.fn() }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Agents" })).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});

describe("playbook limits", () => {
  it("saves a raised playbook step limit", async () => {
    const user = userEvent.setup();
    const defaults = { stepsPerPlaybook: 16, playbooksPerProject: 32, resultBytes: 32_768 };
    let stored = { limits: defaults, version: 0 };
    const execute = vi.fn(async (command: PlaybookPersonCommand) => {
      if (command.kind === "set-playbook-limits") {
        stored = { limits: command.limits, version: stored.version + 1 };
      }
      return { status: "ok" as const };
    });
    const playbooks = { limits: vi.fn(async () => stored), execute };
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "automatic", version: 1 })),
      update: vi.fn(),
    };
    render(<CoordinatorPlaybookSettings client={client} playbooks={playbooks} />);
    const steps = await screen.findByRole("spinbutton", { name: "Steps per playbook" });
    expect(steps).toHaveValue(16);

    await user.clear(steps);
    await user.type(steps, "40");
    fireEvent.blur(steps);

    await waitFor(() =>
      expect(execute).toHaveBeenLastCalledWith({
        kind: "set-playbook-limits",
        limits: { ...defaults, stepsPerPlaybook: 40 },
        expectedVersion: expect.any(Number),
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("spinbutton", { name: "Steps per playbook" })).toHaveValue(40),
    );
  });

  it("shows and saves the step result size in KB", async () => {
    const defaults = { stepsPerPlaybook: 16, playbooksPerProject: 32, resultBytes: 32_768 };
    let stored = { limits: defaults, version: 0 };
    const execute = vi.fn(async (command: PlaybookPersonCommand) => {
      if (command.kind === "set-playbook-limits") {
        stored = { limits: command.limits, version: stored.version + 1 };
      }
      return { status: "ok" as const };
    });
    const playbooks = { limits: vi.fn(async () => stored), execute };
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "automatic", version: 1 })),
      update: vi.fn(),
    };
    render(<CoordinatorPlaybookSettings client={client} playbooks={playbooks} />);
    const size = await screen.findByRole("spinbutton", { name: "Step result size" });
    expect(size).toHaveValue(32);
    expect(screen.getByText("KB")).toBeVisible();

    fireEvent.change(size, { target: { value: "64" } });
    fireEvent.blur(size);
    await waitFor(() =>
      expect(execute).toHaveBeenLastCalledWith({
        kind: "set-playbook-limits",
        limits: { ...defaults, resultBytes: 65_536 },
        expectedVersion: expect.any(Number),
      }),
    );
  });

  it("keeps a raised limit when another limit changes while the first save is still in flight", async () => {
    const user = userEvent.setup();
    const defaults = { stepsPerPlaybook: 16, playbooksPerProject: 32, resultBytes: 32_768 };
    let stored = { limits: defaults, version: 0 };
    // The save that carries 40 is held, so the next edit is made while it is
    // in flight and nothing else is queued.
    let releaseHeld: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      releaseHeld = resolve;
    });
    let heldSaveStarted = false;
    const execute = vi.fn(async (command: PlaybookPersonCommand) => {
      if (command.kind === "set-playbook-limits" && command.limits.stepsPerPlaybook === 40) {
        heldSaveStarted = true;
        await held;
      }
      if (command.kind === "set-playbook-limits") {
        stored = { limits: command.limits, version: stored.version + 1 };
      }
      return { status: "ok" as const };
    });
    const playbooks = { limits: vi.fn(async () => stored), execute };
    const client = {
      current: vi.fn(async () => baseSettings({ creationPosture: "automatic", version: 1 })),
      update: vi.fn(),
    };
    render(<CoordinatorPlaybookSettings client={client} playbooks={playbooks} />);
    const steps = await screen.findByRole("spinbutton", { name: "Steps per playbook" });
    await user.clear(steps);
    await user.type(steps, "40");
    await waitFor(() => expect(heldSaveStarted).toBe(true));
    const savesBefore = execute.mock.calls.length;

    // Changed without moving focus: a blur of the steps field would commit
    // 40 again on its own and hide what the next edit is built from.
    const count = screen.getByRole("spinbutton", { name: "Playbooks per Project" });
    fireEvent.change(count, { target: { value: "50" } });
    releaseHeld();

    await waitFor(() => expect(execute.mock.calls.length).toBeGreaterThan(savesBefore));
    await waitFor(() => expect(stored.limits.playbooksPerProject).toBe(50));
    expect(execute).toHaveBeenLastCalledWith({
      kind: "set-playbook-limits",
      limits: { ...defaults, stepsPerPlaybook: 40, playbooksPerProject: 50 },
      expectedVersion: expect.any(Number),
    });
    await waitFor(() => {
      expect(screen.getByRole("spinbutton", { name: "Steps per playbook" })).toHaveValue(40);
      expect(screen.getByRole("spinbutton", { name: "Playbooks per Project" })).toHaveValue(50);
    });
  });
});
