import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { DockTerminalProgramKeyContext } from "../checkout/terminalRunningPrograms";
import { forgetRunningPrograms, publishRunningProgram } from "../checkout/terminalShellPrograms";
import { dockTerminalTabKey } from "../dockModules/workspaceDockTab";
import { BottomUtilityPanel } from "./BottomUtilityPanel";
import { RIGHT_UTILITY_DOCK_SURFACES } from "./rightUtilityDockModel";
import { BehindSettings } from "./SettingsStage";

function surface(id: "browser" | "terminal") {
  const found = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`Missing ${id} dock surface.`);
  return found;
}

const terminal = surface("terminal");
const browser = surface("browser");

describe("BottomUtilityPanel", () => {
  it("hosts the active thread Terminal and closes from a visible control", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onOpenTool = vi.fn();
    render(
      <BottomUtilityPanel
        activeSurface={terminal}
        height={260}
        launchableSurfaces={[terminal, browser]}
        tabs={[terminal]}
        onClose={onClose}
        onCommitHeight={vi.fn()}
        onOpenTool={onOpenTool}
        onPreviewHeight={vi.fn()}
        content={<p>Live Terminal</p>}
      />,
    );

    expect(screen.getByRole("region", { name: "Bottom panel" })).toHaveStyle(
      "--octant-bottom-panel-height: 260px",
    );
    expect(screen.getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Live Terminal")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByRole("menuitem", { name: "Browser" }));
    expect(onOpenTool).toHaveBeenCalledWith("browser");
    await user.click(screen.getByRole("button", { name: "Hide bottom panel" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("leaves the screen under Settings with its tool still running", () => {
    const view = (covered: boolean) => (
      <BehindSettings covered={covered}>
        <BottomUtilityPanel
          activeSurface={terminal}
          height={260}
          launchableSurfaces={[terminal]}
          tabs={[terminal]}
          onClose={vi.fn()}
          onCommitHeight={vi.fn()}
          onOpenTool={vi.fn()}
          onPreviewHeight={vi.fn()}
          content={<p>Live Terminal</p>}
        />
      </BehindSettings>
    );
    const { rerender } = render(view(false));
    const tool = screen.getByText("Live Terminal");
    rerender(view(true));
    expect(tool).not.toBeVisible();
    rerender(view(false));
    expect(screen.getByText("Live Terminal")).toBe(tool);
    expect(tool).toBeVisible();
  });

  it("names only its own thread's program on the thread's Terminal tab", () => {
    const keyFor = (threadId: string) => (tabId: string) => dockTerminalTabKey(tabId, threadId);
    const panel = (threadId: string) => (
      <DockTerminalProgramKeyContext value={keyFor(threadId)}>
        <BottomUtilityPanel
          activeSurface={terminal}
          height={260}
          launchableSurfaces={[terminal]}
          tabs={[terminal]}
          onClose={vi.fn()}
          onCommitHeight={vi.fn()}
          onOpenTool={vi.fn()}
          onPreviewHeight={vi.fn()}
          content={<p>Live Terminal</p>}
        />
      </DockTerminalProgramKeyContext>
    );
    act(() => publishRunningProgram(keyFor("thread-a")("terminal"), "vim"));
    const { rerender } = render(panel("thread-b"));
    expect(screen.getByRole("tab", { name: "Terminal" })).toBeVisible();

    rerender(panel("thread-a"));
    expect(screen.getByRole("tab", { name: /vim/ })).toBeVisible();
    act(() => forgetRunningPrograms(keyFor("thread-a")("terminal")));
  });

  it("keeps opened bottom tools selectable while one shared panel is mounted", async () => {
    const user = userEvent.setup();
    const onOpenTool = vi.fn();
    render(
      <BottomUtilityPanel
        activeSurface={browser}
        content={<p>Live Browser</p>}
        height={260}
        launchableSurfaces={[terminal]}
        onClose={vi.fn()}
        onCommitHeight={vi.fn()}
        onOpenTool={onOpenTool}
        onPreviewHeight={vi.fn()}
        tabs={[terminal, browser]}
      />,
    );

    expect(screen.getAllByRole("tab")).toHaveLength(2);
    await user.click(screen.getByRole("tab", { name: "Terminal" }));
    expect(onOpenTool).toHaveBeenCalledWith("terminal");
  });

  it("offers Minimize to picture-in-picture on the Browser tab without closing it", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onMinimizeBrowser = vi.fn();
    render(
      <BottomUtilityPanel
        activeSurface={browser}
        content={<p>Live Browser</p>}
        height={260}
        launchableSurfaces={[terminal]}
        onClose={onClose}
        onCommitHeight={vi.fn()}
        onMinimizeBrowser={onMinimizeBrowser}
        onMoveToSide={vi.fn()}
        onOpenTool={vi.fn()}
        onPreviewHeight={vi.fn()}
        tabs={[terminal, browser]}
      />,
    );

    fireEvent.contextMenu(screen.getByRole("tab", { name: "Browser" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Minimize to picture-in-picture" }),
    );
    expect(onMinimizeBrowser).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });
});
