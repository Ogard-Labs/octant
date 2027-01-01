import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { Info, Monitor, PanelBottom, Rows2 } from "../ui/icons";
import type { DockToolButton, DockToolButtonsModel } from "./dockToolButtonsModel";
import {
  PaneDockToolGroup,
  PaneDockToolsContext,
  SidePanelWindowToggles,
  type PaneDockTools,
} from "./PaneDockTools";
import { holdPanelToggleSlot } from "./panelToggleSlot";
import { SidePanelAddMenu, SidePanelEmptyPicker } from "./SidePanelTabBar";

function button(
  id: DockToolButton["id"],
  label: string,
  overrides: Partial<DockToolButton> = {},
): DockToolButton {
  return {
    id,
    label,
    pressed: false,
    open: false,
    press: { kind: "open" },
    tabIds: [],
    menu: [],
    ...overrides,
  };
}

const model = (overrides: Partial<DockToolButtonsModel> = {}): DockToolButtonsModel => ({
  buttons: [button("terminal", "Terminal"), button("files", "Files")],
  more: [button("plan", "Plan")],
  environment: button("environment", "Environment", { pressed: true }),
  ...overrides,
});

function header(tools: Partial<PaneDockTools> = {}) {
  const value: PaneDockTools = {
    model: model(),
    sidePanelShown: false,
    bottomPanelShown: false,
    onPress: vi.fn(),
    onMenuAction: vi.fn(),
    onTogglePanel: vi.fn(),
    ...tools,
  };
  render(
    <PaneDockToolsContext.Provider value={value}>
      <PaneDockToolGroup />
      <SidePanelWindowToggles />
    </PaneDockToolsContext.Provider>,
  );
  return value;
}

describe("the thread's own controls at the end of its header", () => {
  it("ends with Environment, then bottom panel on the left of side panel while the side panel is hidden", () => {
    header();
    expect(screen.getAllByRole("button").map((item) => item.getAttribute("aria-label"))).toEqual([
      "Environment",
      "Show bottom panel",
      "Show side panel",
    ]);
    expect(screen.getByRole("button", { name: "Environment" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Show bottom panel" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByRole("button", { name: "Show side panel" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    // No row of tools: they open from the side panel's +.
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Terminal" })).toBeNull();
  });

  it("draws Environment as its own mark and the bottom panel as its own outline, so the tower stays the computer", () => {
    header();
    const drawn = (name: string) => screen.getByRole("button", { name }).querySelector("svg");
    const markup = (node: ReactElement) => {
      const { container, unmount } = render(node);
      const html = container.querySelector("svg")?.innerHTML;
      unmount();
      return html;
    };
    expect(drawn("Environment")?.innerHTML).toBe(markup(<Info size={16} />));
    expect(drawn("Environment")?.innerHTML).not.toBe(markup(<Monitor size={16} />));
    expect(drawn("Show bottom panel")?.innerHTML).toBe(markup(<PanelBottom size={16} />));
    expect(drawn("Show bottom panel")?.innerHTML).not.toBe(markup(<Rows2 size={16} />));
  });

  it("moves bottom panel (left) and side panel (right) to the side panel bar while expanded, keeping Environment on the thread header", async () => {
    const tools = header({ sidePanelShown: true });
    const headerTools = document.querySelector<HTMLElement>(".workspace-pane__header-tools");
    const sideBarToggles = document.querySelector<HTMLElement>(".side-panel-bar__toggles");
    expect(headerTools).not.toBeNull();
    expect(sideBarToggles).not.toBeNull();
    expect(
      within(headerTools as HTMLElement)
        .getAllByRole("button")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual(["Environment"]);
    expect(
      within(sideBarToggles as HTMLElement)
        .getAllByRole("button")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual(["Show bottom panel", "Hide side panel"]);
    const side = screen.getByRole("button", { name: "Hide side panel" });
    expect(side).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(side);
    expect(tools.onTogglePanel).toHaveBeenCalledWith("side", side);
  });

  it("ends a pinned Environment's head with both panel toggles, and keeps the keyboard on one through the move", () => {
    header();
    const names = (place: HTMLElement) =>
      within(place)
        .queryAllByRole("button")
        .map((item) => item.getAttribute("aria-label"));
    const headerTools = document.querySelector<HTMLElement>(".workspace-pane__header-tools");
    if (headerTools === null) throw new Error("The header drew no controls.");
    const side = screen.getByRole("button", { name: "Show side panel" });
    side.focus();
    const corner = document.createElement("span");
    document.body.append(corner);
    let letGo: (() => void) | undefined;
    act(() => {
      letGo = holdPanelToggleSlot(corner);
    });
    expect(names(headerTools)).toEqual(["Environment"]);
    expect(names(corner)).toEqual(["Show bottom panel", "Show side panel"]);
    // The same button, not a new one in its place.
    expect(corner).toContainElement(side);
    expect(side).toHaveFocus();

    act(() => letGo?.());
    expect(names(headerTools)).toEqual(["Environment", "Show bottom panel", "Show side panel"]);
    expect(side).toHaveFocus();
    corner.remove();
  });

  it("leaves the end of a pinned Environment's head empty while the side panel's bar has the toggles", () => {
    const corner = document.createElement("span");
    document.body.append(corner);
    const letGo = holdPanelToggleSlot(corner);
    header({ sidePanelShown: true });
    expect(corner).toBeEmptyDOMElement();
    expect(screen.getAllByRole("button", { name: /side panel$/ })).toHaveLength(1);
    act(() => letGo?.());
    corner.remove();
  });

  it("follows the focused header toggle when the side panel finishes loading", () => {
    const pendingSidePanelFocus = { current: true };
    header({ sidePanelShown: true, pendingSidePanelFocus });
    expect(screen.getByRole("button", { name: "Hide side panel" })).toHaveFocus();
  });

  it("leaves focus in the thread if it moved while the side panel was loading", () => {
    const pendingSidePanelFocus = { current: true };
    render(<input aria-label="Draft" />);
    const draft = screen.getByRole("textbox", { name: "Draft" });
    draft.focus();
    header({ sidePanelShown: true, pendingSidePanelFocus });
    expect(draft).toHaveFocus();
    expect(pendingSidePanelFocus.current).toBe(false);
  });

  it("hands each press to the shell with its panel and the button", async () => {
    const tools = header();
    const side = screen.getByRole("button", { name: "Show side panel" });
    await userEvent.click(side);
    expect(tools.onTogglePanel).toHaveBeenCalledWith("side", side);
    const bottom = screen.getByRole("button", { name: "Show bottom panel" });
    await userEvent.click(bottom);
    expect(tools.onTogglePanel).toHaveBeenCalledWith("bottom", bottom);
    const environment = screen.getByRole("button", { name: "Environment" });
    await userEvent.click(environment);
    expect(tools.onPress).toHaveBeenCalledWith("environment", environment);
  });

  it("draws no bottom panel toggle where the thread can have no bottom panel", () => {
    render(
      <PaneDockToolsContext.Provider
        value={{
          // A narrow window's sheet holds Environment as a tab, so it has no button here.
          model: { buttons: [button("environment", "Environment")], more: [] },
          sidePanelShown: false,
          onPress: vi.fn(),
          onMenuAction: vi.fn(),
          onTogglePanel: vi.fn(),
        }}
      >
        <PaneDockToolGroup />
      </PaneDockToolsContext.Provider>,
    );
    expect(screen.getAllByRole("button").map((item) => item.getAttribute("aria-label"))).toEqual([
      "Show side panel",
    ]);
  });

  it("draws nothing where the thread has no tools", () => {
    const { container } = render(
      <PaneDockToolsContext.Provider
        value={{
          model: { buttons: [], more: [] },
          sidePanelShown: false,
          onPress: vi.fn(),
          onMenuAction: vi.fn(),
          onTogglePanel: vi.fn(),
        }}
      >
        <PaneDockToolGroup />
      </PaneDockToolsContext.Provider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps a disabled Environment focusable, says why, and ignores a press", async () => {
    const tools = header({
      model: model({
        environment: button("environment", "Environment", {
          disabledReason: "Available once the task starts",
          press: { kind: "refused" },
        }),
      }),
    });
    const environment = screen.getByRole("button", { name: "Environment" });
    expect(environment).toHaveAttribute("aria-disabled", "true");
    expect(environment).toHaveAttribute("aria-description", "Available once the task starts");
    await userEvent.click(environment);
    expect(tools.onPress).not.toHaveBeenCalled();
  });
});

describe("the side panel's Maximize button", () => {
  it("leads the bar's panel toggles and says Restore while the panel is maximized", async () => {
    const user = userEvent.setup();
    const onToggleSidePanelMaximized = vi.fn();
    header({ sidePanelShown: true, onToggleSidePanelMaximized });
    const bar = document.querySelector<HTMLElement>(".side-panel-bar__toggles");
    if (bar === null) throw new Error("No panel toggles");
    const names = within(bar)
      .getAllByRole("button")
      .map((each) => each.getAttribute("aria-label"));
    expect(names).toEqual(["Maximize panel", "Show bottom panel", "Hide side panel"]);
    expect(screen.getByRole("button", { name: "Maximize panel" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(screen.getByRole("button", { name: "Maximize panel" }));
    expect(onToggleSidePanelMaximized).toHaveBeenCalledTimes(1);
  });

  it("is a pressed Restore button while the panel is maximized", () => {
    header({
      sidePanelShown: true,
      sidePanelMaximized: true,
      onToggleSidePanelMaximized: vi.fn(),
    });
    expect(screen.getByRole("button", { name: "Restore panel" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("offers no Maximize in the narrow sheet", () => {
    header({ sidePanelShown: true, narrow: true, onToggleSidePanelMaximized: vi.fn() });
    expect(screen.queryByRole("button", { name: /Maximize panel|Restore panel/ })).toBeNull();
  });

  it("offers no Maximize while the panel has no tool to maximize", () => {
    header({ sidePanelShown: true });
    expect(screen.queryByRole("button", { name: /Maximize panel|Restore panel/ })).toBeNull();
  });
});

describe("the side panel's + menu", () => {
  it("lists related requests behind one count and shows the repository once", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const props = {
      onChoose: vi.fn(),
      references: [
        {
          id: "pr-1",
          number: 7,
          title: "Tidy the list",
          state: "draft",
          detail: "acme/app",
          onOpen,
        },
        {
          id: "pr-2",
          number: 8,
          title: "Add search",
          state: "open",
          detail: "acme/app",
          onOpen: vi.fn(),
        },
      ] as const,
      tools: [button("plan", "Plan")],
    };
    const { rerender } = render(<SidePanelAddMenu {...props} />);
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    const menu = within(await screen.findByRole("menu", { name: "Add tool" }));
    expect(menu.queryByText(/Tidy the list/)).toBeNull();
    const related = menu.getByRole("menuitem", { name: /Related pull requests/ });
    expect(related).toHaveTextContent("2");
    await user.click(related);
    expect(menu.getByText("acme/app")).toBeVisible();
    expect(menu.getByText("#7")).toHaveAttribute("data-forge-state", "draft");
    const draft = menu.getByRole("menuitem", { name: /#7 Tidy the list/ });
    expect(draft.querySelector("svg")).toHaveAttribute("data-forge-state", "draft");
    await user.click(draft);
    expect(onOpen).toHaveBeenCalledOnce();
    rerender(<SidePanelEmptyPicker {...props} />);
    const open = screen.getByRole("button", { name: /#8 Add search/ });
    expect(open.querySelector("svg")).toHaveAttribute("data-forge-state", "open");
    expect(within(open).getByText("#8")).toHaveAttribute("data-forge-state", "open");
  });

  it("searches across groups without firing letter shortcuts and opens a match by keyboard", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onChoose = vi.fn();
    render(
      <SidePanelAddMenu
        onChoose={onChoose}
        references={[
          {
            id: "pr-1",
            number: 7,
            title: "Tidy the list",
            state: "open",
            detail: "acme/app",
            onOpen,
          },
        ]}
        tools={[
          button("terminal", "Terminal"),
          button("tests", "Tests", { disabledReason: "Unavailable" }),
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Add tool" });
    await user.click(trigger);
    const field = await screen.findByRole("searchbox", { name: "Find a tool or pull request" });
    // The cursor waits in the field: "t" types there instead of opening Terminal.
    await waitFor(() => expect(field).toHaveFocus());
    await user.keyboard("tests{Enter}");
    expect(field).toHaveValue("tests");
    expect(screen.getByRole("menuitem", { name: "Tests" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(onChoose).not.toHaveBeenCalled();
    await user.keyboard("x");
    expect(screen.getByText("No tools or pull requests found")).toBeVisible();
    await user.keyboard("{Escape}");
    expect(field).toHaveValue("");
    await user.type(field, "#7");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onOpen).toHaveBeenCalledOnce();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("returns from a group to the same item by Escape or Back", async () => {
    const user = userEvent.setup();
    render(
      <SidePanelAddMenu
        tools={[button("files", "Files"), button("plan", "Plan")]}
        onChoose={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    const group = () => screen.getByRole("menuitem", { name: "More tools" });
    await user.click(await screen.findByRole("menuitem", { name: "More tools" }));
    const back = () => screen.getByRole("menuitem", { name: /Back/ });
    expect(back()).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("searchbox")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(group()).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.click(back());
    expect(group()).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("gives a tool's letter to that tool alone, never to the menu's type-to-find", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(
      <SidePanelAddMenu
        onChoose={onChoose}
        tools={[
          button("files", "Files"),
          button("terminal", "Terminal", { disabledReason: "Available once the task starts" }),
          button("tests", "Tests"),
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    const menu = await screen.findByRole("menu", { name: "Add tool" });
    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Find a tool or pull request" })).toHaveFocus(),
    );
    // Letters are shortcuts once the keyboard is on the rows, not in the field.
    await user.keyboard("{ArrowDown}");
    const before = document.activeElement;
    expect(before).toHaveAttribute("role", "menuitem");
    // T is Terminal's, which cannot open yet: the menu stays as it was. The
    // menu's type-to-find also answered the letter, and moved to Terminal.
    await user.keyboard("t");
    expect(onChoose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(before);
    expect(within(menu).getByRole("menuitem", { name: "Terminal" })).not.toHaveAttribute(
      "data-highlighted",
    );
  });

  it("says in view why a tool in the empty panel is dimmed", () => {
    render(
      <SidePanelEmptyPicker
        onChoose={vi.fn()}
        tools={[
          button("terminal", "Terminal", { disabledReason: "Available once the task starts" }),
        ]}
      />,
    );
    const terminal = screen.getByRole("button", { name: "Terminal" });
    expect(terminal).toBeDisabled();
    expect(within(terminal).getByText("Available once the task starts")).toBeVisible();
    expect(terminal).toHaveAccessibleDescription("Available once the task starts");
  });

  it("opens the tool whose letter is pressed and closes the menu", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(
      <SidePanelAddMenu
        onChoose={onChoose}
        tools={[button("terminal", "Terminal"), button("tests", "Tests")]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await screen.findByRole("menu", { name: "Add tool" });
    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Find a tool or pull request" })).toHaveFocus(),
    );
    await user.keyboard("{ArrowDown}t");
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("terminal");
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Add tool" })).toBeNull());
  });

  it("keeps the + for the pull requests alone when no tool is left", () => {
    render(
      <SidePanelAddMenu
        onChoose={vi.fn()}
        references={[
          { id: "pr-1", number: 7, title: "Tidy the list", state: "open", onOpen: vi.fn() },
        ]}
        tools={[]}
      />,
    );
    expect(screen.getByRole("button", { name: "Add tool" })).toBeInTheDocument();
  });
});
