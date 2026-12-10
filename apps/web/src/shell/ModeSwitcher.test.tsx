import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ModeSwitcher } from "./ModeSwitcher";

const modeStyles = readFileSync(resolve(process.cwd(), "src/styles/octant.css"), "utf8");

function cssRule(selector: string): string {
  const match = modeStyles.match(
    new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`),
  );
  expect(match, `missing CSS rule for ${selector}`).not.toBeNull();
  return match?.[1] ?? "";
}

describe("ModeSwitcher", () => {
  it("shows Chat as part of Work beside Code, and avoids redundant commands", async () => {
    const user = userEvent.setup();
    const onSelectMode = vi.fn();
    render(
      <ModeSwitcher
        activeMode="code"
        modes={["code", "chat"]}
        onSelectMode={onSelectMode}
        presentation="buttons"
      />,
    );

    const group = screen.getByRole("group", { name: "Workspace mode" });
    const buttons = screen.getAllByRole("button");
    expect(group).toHaveClass("modeswitch", "window-no-drag");
    expect(group).toHaveAttribute("data-oct-modeswitch", "icons");
    // Chat and Work are one visible mode: enabling only Chat still offers Work.
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Work", "Code"]);
    expect(screen.queryByRole("button", { name: "Chat" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Code" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByText("Octant")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Work" })).not.toHaveAttribute("aria-current");
    expect(cssRule('.mode[aria-current="page"]')).not.toContain("box-shadow:");
    const iconFrames = group.querySelectorAll(".mode__icon-frame");
    expect(iconFrames).toHaveLength(2);
    for (const frame of iconFrames) {
      expect(frame).toContainElement(frame.querySelector("svg.icon"));
    }
    expect(cssRule(".mode__icon-frame")).toContain("place-items: center;");
    expect(cssRule(".mode__icon-frame")).toContain("width: 20px;");
    expect(cssRule(".mode__icon-frame")).toContain("height: 20px;");
    expect(cssRule(".mode__icon-frame > .icon")).toContain("width: 16px;");
    expect(cssRule(".mode__icon-frame > .icon")).toContain("height: 16px;");

    await user.click(screen.getByRole("button", { name: "Code" }));
    expect(onSelectMode).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Work" }));
    expect(onSelectMode).toHaveBeenCalledOnce();
    expect(onSelectMode).toHaveBeenCalledWith("work");
  });

  it("renders the active mode trigger and truthful ordered radio items", async () => {
    const user = userEvent.setup();
    const onSelectMode = vi.fn();
    render(
      <ModeSwitcher
        activeMode="code"
        modes={["code", "chat", "work"]}
        onSelectMode={onSelectMode}
        presentation="dropdown"
      />,
    );

    const trigger = screen.getByRole("button", { name: "Workspace mode, Code" });
    // The mode alone: the window already says which app it is.
    expect(trigger).toHaveTextContent(/^Code$/);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveClass("mode-trigger", "window-no-drag");
    trigger.focus();
    await user.keyboard("{Enter}");

    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringMatching(/Work.*Chat, or work with the files in a folder/),
      expect.stringMatching(/Code.*Build, debug, and ship software/),
    ]);
    expect(screen.getByRole("menuitemradio", { name: "Code" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    // The name is the visible label alone; the one-line help is a description.
    expect(screen.getByRole("menuitemradio", { name: "Work" })).toHaveAccessibleDescription(
      "Chat, or work with the files in a folder",
    );
    expect(
      screen.getByRole("menuitemradio", { name: "Code" }).querySelector(".octant-menu__indicator"),
    ).toBeVisible();

    await user.click(screen.getByRole("menuitemradio", { name: "Code" }));
    expect(onSelectMode).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("menuitemradio", { name: "Work" }));
    expect(onSelectMode).toHaveBeenCalledOnce();
    expect(onSelectMode).toHaveBeenCalledWith("work");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("keeps a stored dropdown when Work and Code are both on", async () => {
    const user = userEvent.setup();
    render(
      <ModeSwitcher
        activeMode="code"
        modes={["code", "work"]}
        onSelectMode={vi.fn()}
        presentation="dropdown"
      />,
    );

    const trigger = screen.getByRole("button", { name: "Workspace mode, Code" });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("menuitemradio", { name: "Chat" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Work" })).toBeVisible();
    expect(screen.getByRole("menuitemradio", { name: "Code" })).toBeVisible();
  });

  it("names each icon button and shows the mode on hover", async () => {
    const user = userEvent.setup();
    render(
      <ModeSwitcher
        activeMode="code"
        modes={["code", "work"]}
        onSelectMode={vi.fn()}
        presentation="buttons"
      />,
    );
    await user.hover(screen.getByRole("button", { name: "Work" }));
    expect(await screen.findByRole("tooltip", { name: "Work" })).toBeVisible();
  });

  it("shows a single label and no control when only one mode is enabled", () => {
    render(
      <ModeSwitcher
        activeMode="code"
        modes={["code"]}
        onSelectMode={vi.fn()}
        presentation="buttons"
      />,
    );
    expect(screen.queryByRole("group", { name: "Workspace mode" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Code" })).not.toBeInTheDocument();
    expect(screen.getByText("Code")).toBeVisible();
    expect(screen.queryByText(/Octant/)).not.toBeInTheDocument();
  });

  it("offers Orchestrator last where it is given, and asks for Code again to leave it", async () => {
    const user = userEvent.setup();
    const onSelectMode = vi.fn();
    const onSelect = vi.fn();
    const switcher = (active: boolean) => (
      <ModeSwitcher
        activeMode="code"
        modes={["chat", "work", "code"]}
        onSelectMode={onSelectMode}
        orchestrator={{ active, onSelect }}
        presentation="buttons"
      />
    );
    const { rerender } = render(switcher(false));

    const names = () =>
      screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    expect(names()).toEqual(["Work", "Code", "Orchestrator"]);
    expect(screen.getByRole("button", { name: "Code" })).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: "Orchestrator" }));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelectMode).not.toHaveBeenCalled();

    // On Orchestrator the server's mode is still Code, and Code is a choice
    // again: it is how the person widens the list.
    rerender(switcher(true));
    expect(screen.getByRole("button", { name: "Orchestrator" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("button", { name: "Code" })).not.toHaveAttribute("aria-current");
    await user.click(screen.getByRole("button", { name: "Orchestrator" }));
    expect(onSelect).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Code" }));
    expect(onSelectMode).toHaveBeenCalledWith("code");
  });

  it("marks Work, not Orchestrator, while the window is on Work with the view kept", () => {
    render(
      <ModeSwitcher
        activeMode="chat"
        modes={["chat", "code"]}
        onSelectMode={vi.fn()}
        orchestrator={{ active: true, onSelect: vi.fn() }}
        presentation="buttons"
      />,
    );
    expect(screen.getByRole("button", { name: "Work" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Orchestrator" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("lists Orchestrator in the dropdown and names it on the trigger while it is on", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const switcher = (active: boolean) => (
      <ModeSwitcher
        activeMode="code"
        modes={["code"]}
        onSelectMode={vi.fn()}
        orchestrator={{ active, onSelect }}
        presentation="dropdown"
      />
    );
    // Code alone still has two choices to offer once Orchestrator is one.
    const { rerender } = render(switcher(false));
    await user.click(screen.getByRole("button", { name: "Workspace mode, Code" }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Orchestrator/ }));
    expect(onSelect).toHaveBeenCalledOnce();

    rerender(switcher(true));
    expect(screen.getByRole("button", { name: "Workspace mode, Orchestrator" })).toBeVisible();
  });
});
