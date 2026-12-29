import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SidePanelPanes, type SidePanelPaneContent } from "./SidePanelPanes";
import { AgentHierarchyPanel } from "../agents/AgentHierarchyPanel";
import type { AgentHierarchyInputEntry } from "../agents/buildAgentHierarchyModel";
import { SideChatPanel } from "../folderless/SideChatPanel";
import type { ThreadMentionClient } from "@octant/client-runtime";
import { decodeDesktopLease, type MentionableThreadId } from "@octant/contracts";
import { DesktopToolbar } from "../desktop/DesktopPane";
import { DeviceToolbar } from "../device/DeviceToolbar";
import { DockBarTestHost } from "./dockBarHost.test-support";
import { DockBarContext, type DockBarItem, type DockBarPlacement } from "./dockBarControls";

const placements: ReadonlyArray<DockBarPlacement> = ["side", "bottom"];

function hosted(placement: DockBarPlacement, node: React.ReactNode) {
  const handed: (ReadonlyArray<DockBarItem> | undefined)[] = [];
  render(
    <DockBarContext.Provider value={{ placement, set: (_owner, items) => handed.push(items) }}>
      {node}
    </DockBarContext.Provider>,
  );
  return () => handed.filter((items) => items !== undefined).at(-1) ?? [];
}

/** A Side Chat the computer is still opening, which already says what it is about. */
function OpeningSideChat() {
  const client: ThreadMentionClient = {
    search: vi.fn(),
    searchThread: vi.fn(),
    resolve: vi.fn(),
    openSideChat: () => new Promise(() => {}),
    execute: vi.fn(),
  };
  return (
    <SideChatPanel
      client={client}
      renderSidecar={() => null}
      sourceThreadId={"00000000-0000-4000-8000-000000000101" as MentionableThreadId}
      sourceTitle="Fix the build"
    />
  );
}

const entry: AgentHierarchyInputEntry = {
  runId: "run-live",
  role: "research",
  task: "Active research",
  lifecycleStatus: "running",
  executionKind: "octant-managed",
  usageQuality: "provider-reported",
  resultAcknowledgement: { required: false, acknowledged: false },
  version: 2,
  updatedAt: "2026-08-01T15:01:00.000Z",
};

describe.each(placements)("a converted tool placed %s", (placement) => {
  it("hands the Agents view switch up in words and keeps only a hidden heading", () => {
    const onViewChange = vi.fn();
    const items = hosted(
      placement,
      <AgentHierarchyPanel
        creationPosture="automatic"
        entries={[entry]}
        onViewChange={onViewChange}
        view="list"
      />,
    );
    expect(screen.queryByRole("group", { name: "View" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Agents" })).toHaveClass("visually-hidden");
    const choice = items().find((item) => item.kind === "choice");
    expect(choice).toMatchObject({ label: "View", value: "list" });
    if (choice?.kind !== "choice") throw new Error("Expected a view switch.");
    expect(choice.options.map((option) => option.label)).toEqual(["List", "Graph"]);
    choice.onChange("graph");
    expect(onViewChange).toHaveBeenCalledWith("graph");
  });

  it("hands the device's name, state and actions up and draws no toolbar of its own", () => {
    const onKey = vi.fn();
    const items = hosted(
      placement,
      <DeviceToolbar
        controls={{
          device: true,
          hardware: true,
          back: false,
          screenshot: true,
          typeText: false,
          openUrl: false,
          recordScreen: false,
          recording: false,
          rotate: false,
          fold: false,
          volume: false,
          switchDevice: false,
          stopLiveView: false,
          shutdown: false,
        }}
        devices={[]}
        dot="running"
        label="Simulator"
        onKey={onKey}
        onMenu={() => {}}
        onScreenshot={() => {}}
        os="iOS 27"
        state="Running"
        title="Phone"
        wide
      />,
    );
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(items().map((item) => item.id)).toEqual([
      "device",
      "state",
      "home",
      "screenshot",
      "lock",
      "more",
    ]);
    const home = items().find((item) => item.id === "home");
    if (home?.kind !== "button") throw new Error("Expected Home.");
    home.onSelect();
    expect(onKey).toHaveBeenCalledWith("home");
  });

  it("hands up the device's state alone while no device is chosen, not the tab's name again", () => {
    const items = hosted(
      placement,
      <DeviceToolbar
        controls={{
          device: false,
          hardware: false,
          back: true,
          screenshot: false,
          typeText: false,
          openUrl: false,
          recordScreen: false,
          recording: false,
          rotate: false,
          fold: false,
          volume: false,
          switchDevice: false,
          stopLiveView: false,
          shutdown: false,
        }}
        devices={[]}
        dot="idle"
        label="Android emulator"
        onKey={() => {}}
        onMenu={() => {}}
        onScreenshot={() => {}}
        state="Not set up"
        title="Android emulator"
        wide
      />,
    );
    expect(items()).toEqual([
      expect.objectContaining({ id: "state", text: "Not set up", dot: "idle" }),
    ]);
  });

  it("keeps the Side Chat's own row for what it is about", () => {
    hosted(placement, <OpeningSideChat />);
    expect(screen.getByText("About Fix the build")).toBeInTheDocument();
    expect(screen.queryByText(/Side Chat about/)).toBeNull();
  });
});

describe("a converted tool placed where nothing hosts it", () => {
  it("keeps drawing its own header, as a central tab or a page always did", () => {
    render(
      <AgentHierarchyPanel
        creationPosture="automatic"
        entries={[entry]}
        onViewChange={() => {}}
        view="list"
      />,
    );
    expect(screen.getByRole("group", { name: "View" })).toBeInTheDocument();
    render(<OpeningSideChat />);
    expect(screen.getByText("Side Chat about Fix the build")).toBeInTheDocument();
  });
});

const deviceControls = {
  device: true,
  hardware: true,
  back: false,
  screenshot: true,
  typeText: false,
  openUrl: false,
  recordScreen: false,
  recording: false,
  rotate: false,
  fold: false,
  volume: false,
  switchDevice: false,
  stopLiveView: false,
  shutdown: false,
};

describe("a device's state kept visible in a bar", () => {
  afterEach(() => vi.restoreAllMocks());

  it("names each device's system and state under it in the device menu", () => {
    const items = hosted(
      "side",
      <DeviceToolbar
        controls={deviceControls}
        currentId="a"
        devices={[
          { id: "a", name: "Phone", os: "iOS 27.0", state: "booted" },
          { id: "b", name: "Tablet", os: "iOS 27.0", state: "shutdown" },
        ]}
        dot="running"
        label="Simulator"
        onKey={() => {}}
        onMenu={() => {}}
        onScreenshot={() => {}}
        onSelectDevice={() => {}}
        state="Running"
        title="Phone"
        wide
      />,
    );
    const choice = items().find((item) => item.kind === "choice");
    if (choice?.kind !== "choice") throw new Error("Expected a device choice.");
    expect(choice.options.map((option) => option.description)).toEqual([
      "iOS 27.0 · Running",
      "iOS 27.0 · Shut down",
    ]);
    const state = items().find((item) => item.id === "state");
    expect(state).toMatchObject({ kind: "text", dot: "running" });
  });

  it("reads the device's state first in the badged More menu at the dock's minimum, View only beside the folded actions", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains("dock-tile__bar") ? 280 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return (this.dataset.ruler ?? "").startsWith("text:") ? 90 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      // The split title occupies 92px including its 16px icon and 8px gap.
      if (this.classList.contains("dock-tile__name")) return 68;
      return this.classList.contains("dock-tile__lead") ? 92 : 0;
    });
    const onShowApproval = vi.fn();
    const onKey = vi.fn();
    const tool = (
      <DeviceToolbar
        controls={deviceControls}
        devices={[]}
        dot="busy"
        label="Simulator"
        onKey={onKey}
        onMenu={() => {}}
        onScreenshot={() => {}}
        os="iOS 27.0"
        state="Booting"
        title="Phone"
        viewOnly={{ onShowApproval }}
        wide
      />
    );
    const content: SidePanelPaneContent = {
      key: "one",
      label: "Simulator",
      surface: "ios-simulator",
      bodyClassName: "right-utility-dock__tool",
      inset: false,
      children: tool,
    };
    render(
      <SidePanelPanes
        focusedTabId="one"
        onFocusPane={() => {}}
        onResizeSplit={() => {}}
        renderPane={(tabId) =>
          tabId === "one" ? content : { ...content, key: "two", label: "two", children: null }
        }
        share={0.5}
        shownTabIds={["one", "two"]}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Simulator controls" });
    expect(screen.queryByRole("button", { name: "Home" })).toBeNull();
    // At the dock's minimum even the state cue folds: the More button wears
    // its badge and reads it as the menu's first rows, still whole.
    const more = within(toolbar).getByRole("button", { name: "More Simulator actions" });
    expect(more).toHaveAttribute("data-cue");
    await userEvent.click(more);
    const popup = await screen.findByRole("menu", { name: "More Simulator actions" });
    const rows = popup.querySelectorAll(".dock-bar-cue-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Phone");
    expect(rows[0]?.querySelector('[data-dot="busy"]')).not.toBeNull();
    expect(rows[1]).toHaveTextContent("iOS 27.0 · Booting");
    // View only is a named control: folded with the actions, same callback.
    await userEvent.click(within(popup).getByRole("menuitem", { name: "View only" }));
    expect(onShowApproval).toHaveBeenCalledTimes(1);
    await userEvent.click(within(toolbar).getByRole("button", { name: "More Simulator actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Home" }));
    expect(onKey).toHaveBeenCalledWith("home");
  });
});

describe("a desktop's controls under the fold", () => {
  afterEach(() => vi.restoreAllMocks());

  const lease = decodeDesktopLease({
    leaseId: "80000000-0000-4000-8000-000000000002",
    owner: { mode: "code", threadId: "80000000-0000-4000-8000-000000000001" },
    providerId: "host-local",
    locality: "host-local",
    billed: false,
    state: "ready",
    requestedAt: "2026-10-27T12:00:00.000Z",
    expiresAt: "2026-10-27T12:30:00.000Z",
    maximumExpiresAt: "2026-10-27T16:00:00.000Z",
    idleMinutes: 15,
    updatedAt: "2026-10-27T12:00:05.000Z",
  });

  it("hands up the desktop's state alone while none is chosen, not the tab's name again", () => {
    const items = hosted(
      "side",
      <DesktopToolbar
        describe={() => "This host"}
        leases={[]}
        now={() => Date.parse("2026-10-27T12:05:00.000Z")}
        onExtend={() => {}}
        onRelease={() => {}}
        onSelect={() => {}}
        pending={undefined}
        selected={undefined}
        state={{ kind: "loading" }}
        title="Desktop"
      />,
    );
    expect(items()).toEqual([
      expect.objectContaining({ id: "state", text: "Checking", dot: "idle", cue: true }),
    ]);
  });

  it("keeps Extend and Release reachable in the More menu once the bar has folded them", async () => {
    const onExtend = vi.fn();
    const onRelease = vi.fn();
    render(
      <DockBarTestHost fold="menu" placement="side" toolLabel="Desktop">
        <DesktopToolbar
          describe={() => "This host"}
          leases={[lease]}
          now={() => Date.parse("2026-10-27T12:05:00.000Z")}
          onExtend={onExtend}
          onRelease={onRelease}
          onSelect={() => {}}
          pending={undefined}
          selected={lease}
          state={{ kind: "live", lease }}
          title="This host"
        />
      </DockBarTestHost>,
    );
    expect(screen.queryByRole("button", { name: "Release desktop" })).toBeNull();
    const bar = within(screen.getByTestId("bar"));
    await userEvent.click(bar.getByRole("button", { name: "More Desktop actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Add \d+ minutes$/ }));
    expect(onExtend).toHaveBeenCalledTimes(1);
    await userEvent.click(bar.getByRole("button", { name: "More Desktop actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Release desktop" }));
    expect(onRelease).toHaveBeenCalledTimes(1);
  });
});
