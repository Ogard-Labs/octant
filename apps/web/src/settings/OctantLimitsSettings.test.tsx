import { defaultShellSettings } from "@octant/domain";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  AgentAutomationSettings,
  AgentWaitSettings,
  BrowserCaptureLimitSettings,
  CoordinatorsPerProjectSetting,
  OctantLimitsSettings,
} from "./OctantLimitsSettings";

/** A limit's line on Settings › Limits: its name, its value and what it counts. */
function limitLine(id: string): HTMLElement {
  const line = document.querySelector<HTMLElement>(`[data-setting-id="${id}"]`);
  if (line === null) throw new Error(`No line for ${id}`);
  return line;
}

describe("Octant's own limits in Settings", () => {
  it("draws each limit as one line whose name opens what it counts", async () => {
    render(
      <OctantLimitsSettings
        focusedSetting={undefined}
        onSettingsChange={vi.fn()}
        settings={defaultShellSettings()}
      />,
    );
    expect(screen.queryByRole("spinbutton", { name: "Steps per workflow run" })).toBeNull();
    const waiting = limitLine("thread-wakeups-waiting");
    expect(within(waiting).getByRole("spinbutton")).toHaveValue(8);
    // A value that is the default names no default beside itself.
    expect(waiting).not.toHaveTextContent(/Default/);
    expect(screen.queryByText(/One that repeats may run as often as every minute/)).toBeNull();
    await userEvent
      .setup()
      .click(
        within(waiting).getByRole("button", { name: "Wake-ups an agent may set in one thread" }),
      );
    expect(
      within(waiting).getByText(/One that repeats may run as often as every minute/),
    ).toBeVisible();
  });

  it("names the default beside a changed limit alone, and says what zero means", () => {
    render(
      <OctantLimitsSettings
        focusedSetting={undefined}
        onSettingsChange={vi.fn()}
        settings={{ ...defaultShellSettings(), threadWakeupsWaitingLimit: 12 }}
      />,
    );
    expect(limitLine("thread-wakeups-waiting")).toHaveTextContent("Default 8");
    expect(screen.getAllByText(/^Default /)).toHaveLength(1);
    expect(limitLine("tool-steps-per-turn-full-access")).toHaveTextContent("0 is no limit");
  });

  it("says when too many steps stop a turn, and that a spend ceiling waits for the next one", async () => {
    render(
      <OctantLimitsSettings
        focusedSetting={undefined}
        onSettingsChange={vi.fn()}
        settings={defaultShellSettings()}
      />,
    );
    const user = userEvent.setup();
    const below = limitLine("tool-steps-per-turn");
    await user.click(within(below).getByRole("button", { name: "Tool steps kept per turn" }));
    expect(
      within(below).getByText(/With Strict on, and in text conversations, a turn stops/),
    ).toBeVisible();
    const full = limitLine("tool-steps-per-turn-full-access");
    await user.click(
      within(full).getByRole("button", { name: "Tool steps kept per turn at Full access" }),
    );
    expect(
      within(full).getByText(/A spend ceiling, if you set one, refuses the next turn/),
    ).toBeVisible();
  });

  it("leaves what belongs to agents, coordinators and the Browser to their own pages", () => {
    render(
      <OctantLimitsSettings
        focusedSetting={undefined}
        onSettingsChange={vi.fn()}
        settings={{ ...defaultShellSettings(), workflowsEnabled: true }}
      />,
    );
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
    ).toEqual([
      "Tool steps",
      "Wake-ups and messages",
      "Octant Shield",
      "Pull requests",
      "Waiting",
      "Workflows",
    ]);
    for (const name of ["Coordinators per Project", "Properties to look through"]) {
      expect(screen.queryByRole("spinbutton", { name })).toBeNull();
    }
    expect(screen.queryByRole("group", { name: "Browser recording, size limit" })).toBeNull();
  });

  it("sets how many coordinators a Project has and how long a thread waits for an agent", async () => {
    const onSettingsChange = vi.fn();
    const limits = {
      focusedSetting: undefined,
      onSettingsChange,
      settings: defaultShellSettings(),
    };
    render(
      <>
        <CoordinatorsPerProjectSetting {...limits} />
        <AgentWaitSettings {...limits} />
      </>,
    );
    const user = userEvent.setup();
    for (const [label, nextValue, patch] of [
      ["Coordinators per Project", "5", { coordinatorsPerProject: 5 }],
      ["Longest wait for an agent, in seconds", "300", { childRunWaitLimitSeconds: 300 }],
      [
        "Longest wait for another thread, in seconds",
        "300",
        { siblingThreadWaitLimitSeconds: 300 },
      ],
    ] as const) {
      const input = screen.getByRole("spinbutton", { name: label });
      await user.clear(input);
      await user.type(input, nextValue);
      expect(onSettingsChange).toHaveBeenLastCalledWith(patch);
    }
  });

  it("turns off starting agent-created automations active at Full access", async () => {
    const onSettingsChange = vi.fn();
    render(
      <AgentAutomationSettings
        focusedSetting={undefined}
        onSettingsChange={onSettingsChange}
        settings={defaultShellSettings()}
      />,
    );
    await userEvent.setup().click(
      screen.getByRole("switch", {
        name: "Start agent-created automations active at Full access",
      }),
    );
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      agentRoutinesStartActiveAtFullAccess: false,
    });
    expect(
      screen.getByText(
        "Lets an automation an agent sets up by itself at Full access start right away.",
      ),
    ).toBeInTheDocument();
    // Below Full access what it runs on decides, and Strict holds the rest back.
    const more = screen.getByText(/^Off, it waits until you turn it on\./);
    expect(more).toHaveTextContent(
      "Below Full access, one on a schedule or a webhook waits either way, and one that follows new issues, pull requests or merge requests starts at once.",
    );
    expect(more).toHaveTextContent(
      "A follow-up and a wait for another thread can start at once too.",
    );
    expect(more).toHaveTextContent(
      "With Plan access or Strict on, none of these starts without you, except a schedule or a webhook at Full access with this switch on.",
    );
  });

  it("shows the switch that makes an agent's in-thread routine wait for a card", async () => {
    const onSettingsChange = vi.fn();
    render(
      <AgentAutomationSettings
        focusedSetting={undefined}
        onSettingsChange={onSettingsChange}
        settings={defaultShellSettings()}
      />,
    );
    const toggle = screen.getByRole("switch", {
      name: "Confirm automations an agent repeats in its own thread",
    });
    expect(toggle).not.toBeChecked();
    expect(
      screen.getByText("Makes agents ask you before they repeat something in their own thread."),
    ).toBeInTheDocument();
    expect(screen.getByText(/With Strict on, agents ask either way\./)).toBeInTheDocument();
    await userEvent.setup().click(toggle);
    expect(onSettingsChange).toHaveBeenLastCalledWith({ agentInThreadRoutinesWaitForCard: true });
  });

  it("sets the Browser recording frame rate to 60", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(
      <BrowserCaptureLimitSettings
        focusedSetting={undefined}
        onSettingsChange={onSettingsChange}
        settings={defaultShellSettings()}
      />,
    );
    const rate = screen.getByRole("group", { name: "Browser recording, frames a second" });
    expect(within(rate).getByRole("button", { name: "30 fps" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(rate).getByRole("button", { name: "60 fps" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ browserRecordingFrameRate: 60 });
  });

  it("lifts the Browser recording size limit to 200 MiB", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(
      <BrowserCaptureLimitSettings
        focusedSetting={undefined}
        onSettingsChange={onSettingsChange}
        settings={defaultShellSettings()}
      />,
    );
    const limit = screen.getByRole("group", { name: "Browser recording, size limit" });
    expect(within(limit).getByRole("button", { name: "50 MiB" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(limit).getByRole("button", { name: "200 MiB" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ browserRecordingSizeLimitMegabytes: 200 });
  });

  it("names the default beside a limit once it has been changed from it", () => {
    render(
      <CoordinatorsPerProjectSetting
        focusedSetting={undefined}
        onSettingsChange={vi.fn()}
        settings={{ ...defaultShellSettings(), coordinatorsPerProject: 6 }}
      />,
    );
    const row = screen.getByRole("group", { name: "Coordinators per Project setting" });
    expect(row.querySelector(".setrow-default")).toHaveAttribute("data-at-default", "false");
    expect(row).toHaveAccessibleDescription(/Default 4$/);
  });

  it("says every limit in two short sentences at most, with no default in it", () => {
    const limits = {
      focusedSetting: undefined,
      onSettingsChange: vi.fn(),
      settings: defaultShellSettings(),
    };
    render(
      <>
        <OctantLimitsSettings {...limits} />
        <CoordinatorsPerProjectSetting {...limits} />
        <AgentWaitSettings {...limits} />
        <AgentAutomationSettings {...limits} />
        <BrowserCaptureLimitSettings {...limits} />
      </>,
    );
    for (const hint of document.querySelectorAll(".setrow-hint")) {
      // The sentence alone, without the scope label the hint line also carries.
      const sentence = hint.querySelector(":scope > span")?.textContent?.trim() ?? "";
      expect(sentence, sentence).not.toMatch(/Default \d/);
      expect(sentence.split(/(?<=\.)\s+/).length, sentence).toBeLessThanOrEqual(2);
      expect(sentence.length, sentence).toBeLessThanOrEqual(120);
    }
  });

  it("changes Shield's brakes, a follow-up's lateness and a shown command's time from their defaults", async () => {
    const onSettingsChange = vi.fn();
    render(
      <OctantLimitsSettings
        focusedSetting={undefined}
        onSettingsChange={onSettingsChange}
        settings={defaultShellSettings()}
      />,
    );
    const user = userEvent.setup();
    const steps: ReadonlyArray<readonly [string, string, Record<string, number>]> = [
      ["Denials in a row before you decide", "4", { shieldDenialsInARow: 4 }],
      ["Denials per thread before you decide", "21", { shieldDenialsPerThread: 21 }],
      ["How late a follow-up may run, in hours", "25", { followUpLatenessLimitHours: 25 }],
      [
        "How long a provider command waits for you, in minutes",
        "11",
        { toolingCommandConfirmMinutes: 11 },
      ],
    ];
    for (const [label, nextValue, patch] of steps) {
      const input = screen.getByRole("spinbutton", { name: label });
      await user.clear(input);
      await user.type(input, nextValue);
      expect(onSettingsChange).toHaveBeenLastCalledWith(patch);
    }
  });

  it("shows the Strict-only messaging and Browser wait limits at their defaults and emits updated values", async () => {
    const onSettingsChange = vi.fn();
    render(
      <OctantLimitsSettings
        focusedSetting={undefined}
        onSettingsChange={onSettingsChange}
        settings={defaultShellSettings()}
      />,
    );

    // That a limit holds under Strict alone reads on the line itself, closed.
    const strictOnly = [
      "thread-messages-per-turn",
      "sibling-thread-reads-per-turn",
      "sibling-thread-waits-per-turn",
      "browser-wait-limit",
    ];
    for (const id of strictOnly) expect(limitLine(id)).toHaveTextContent("Under Strict");
    expect(screen.getAllByText("Under Strict")).toHaveLength(strictOnly.length);

    const user = userEvent.setup();
    for (const id of strictOnly) {
      const [name] = within(limitLine(id)).getAllByRole("button");
      if (name === undefined) throw new Error(`${id} opens nothing`);
      await user.click(name);
    }
    expect(screen.getByText(/^With Strict on, how many times one turn may ask/)).toBeVisible();
    expect(screen.getByText(/^With Strict on, how many times one turn may read/)).toBeVisible();
    expect(screen.getByText(/^With Strict on, how many times one turn may wait/)).toBeVisible();
    expect(screen.getByText(/^With Strict on, how long an agent's Browser may wait/)).toBeVisible();
    // What holds with Strict off is said there too.
    expect(screen.getAllByText("With Strict off there is no limit.")).toHaveLength(3);
    expect(screen.getByText(/^With Strict off there is no wait limit/)).toBeVisible();

    for (const [label, nextValue, patch] of [
      ["Questions to other threads per turn", "4", { threadMessagesPerTurn: 4 }],
      ["Reads of other threads per turn", "9", { siblingThreadReadsPerTurn: 9 }],
      ["Waits for other threads per turn", "5", { siblingThreadWaitsPerTurn: 5 }],
    ] as const) {
      const input = screen.getByRole("spinbutton", { name: label });
      await user.clear(input);
      await user.type(input, nextValue);
      expect(onSettingsChange).toHaveBeenLastCalledWith(patch);
    }

    const waitInput = screen.getByRole("spinbutton", { name: "Longest Browser wait, in minutes" });
    await user.clear(waitInput);
    await user.type(waitInput, "11");
    expect(onSettingsChange).toHaveBeenLastCalledWith({ browserWaitLimitMinutes: 11 });
  });

  it("changes the picker's property reads and depth on Settings › Browser", async () => {
    const onSettingsChange = vi.fn();
    render(
      <BrowserCaptureLimitSettings
        focusedSetting={undefined}
        onSettingsChange={onSettingsChange}
        settings={defaultShellSettings()}
      />,
    );
    expect(
      screen
        .getByRole("group", { name: "Properties to look through setting" })
        .querySelector(".setrow-default"),
    ).toHaveTextContent("Default 32");
    expect(
      screen
        .getByRole("group", { name: "Levels to look through setting" })
        .querySelector(".setrow-default"),
    ).toHaveTextContent("Default 8");

    const user = userEvent.setup();
    for (const [label, nextValue, patch] of [
      ["Properties to look through", "64", { pickComponentPropertyReads: 64 }],
      ["Levels to look through", "12", { pickComponentDepth: 12 }],
    ] as const) {
      const input = screen.getByRole("spinbutton", { name: label });
      await user.clear(input);
      await user.type(input, nextValue);
      expect(onSettingsChange).toHaveBeenLastCalledWith(patch);
    }
  });

  it("shows the four Workflows limits with their ranges and writes a raised one alone", async () => {
    const onSettingsChange = vi.fn();
    render(
      <OctantLimitsSettings
        focusedSetting={undefined}
        onSettingsChange={onSettingsChange}
        settings={{ ...defaultShellSettings(), workflowsEnabled: true }}
      />,
    );
    const steps = screen.getByRole("spinbutton", { name: "Steps per workflow run" });
    expect(steps).toHaveAttribute("min", "10");
    expect(steps).toHaveAttribute("max", "1000");
    expect(screen.getByRole("spinbutton", { name: "Workflow runs at once" })).toHaveAttribute(
      "max",
      "64",
    );
    expect(
      screen.getByRole("spinbutton", { name: "Agent turns per workflow run" }),
    ).toHaveAttribute("max", "1000");
    expect(
      screen.getByRole("spinbutton", { name: "How long a workflow script may run, in seconds" }),
    ).toHaveAttribute("max", "600");
    await userEvent.setup().clear(steps);
    await userEvent.setup().type(steps, "300");
    expect(onSettingsChange).toHaveBeenLastCalledWith({ workflowStepsPerRunLimit: 300 });
  });
});
