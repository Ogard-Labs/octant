import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { octantSettingsRegistry } from "../settings/octantSettingsRegistry";
import { SETTINGS_PAGE_GROUPS } from "../settings/settingsPages";
import {
  SettingsNavigation,
  SettingsPageParts,
  type SettingsNavigationItem,
} from "./SettingsNavigation";

const settingsStyles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");

describe("SettingsNavigation", () => {
  it("lists only implemented visible sections, grouped, with providers before instructions", () => {
    const sections: SettingsNavigationItem[] = [
      { id: "general", label: "General" },
      { id: "appearance", label: "Appearance" },
      { id: "keybindings", label: "Keybindings" },
      { id: "instructions", label: "Instructions" },
      { id: "providers", label: "Providers" },
    ];
    render(
      <SettingsNavigation sections={sections} activeSection="appearance" onSelect={vi.fn()} />,
    );

    const navigation = screen.getByRole("navigation", { name: "Settings sections" });
    const buttons = within(navigation).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "General",
      "Appearance",
      "Keybindings",
      "Models",
      "Threads",
    ]);
    expect(screen.queryByRole("button", { name: /theme|typography|extensions/i })).toBeNull();
  });

  it("keeps a filtered rail in navigation order, groups and pages alike", () => {
    const sections: SettingsNavigationItem[] = [
      { id: "browser", label: "Browser" },
      { id: "remote-access", label: "Computers & devices" },
      { id: "data", label: "Data & storage" },
      { id: "limits", label: "Limits" },
    ];
    render(<SettingsNavigation activeSection="general" onSelect={vi.fn()} sections={sections} />);

    const navigation = screen.getByRole("navigation", { name: "Settings sections" });
    expect(
      within(navigation)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Agents & limits", "Browser & apps", "Computers & devices", "This computer"]);
  });

  it("marks the active section with aria-current and switches on click", () => {
    const sections: SettingsNavigationItem[] = [
      { id: "general", label: "General" },
      { id: "appearance", label: "Appearance" },
    ];
    const onSelect = vi.fn();
    render(<SettingsNavigation sections={sections} activeSection="general" onSelect={onSelect} />);

    const general = screen.getByRole("button", { name: "General" });
    const appearance = screen.getByRole("button", { name: "Appearance" });
    expect(general).toHaveAttribute("aria-current", "page");
    expect(appearance).not.toHaveAttribute("aria-current");

    fireEvent.click(appearance);
    expect(onSelect).toHaveBeenCalledWith("appearance", undefined);
  });

  it("keeps every settings row aligned to the navigation edge", () => {
    expect(settingsStyles).toMatch(
      /\.settings-navigation \.setnav-item\s*\{[^}]*justify-content:\s*flex-start;/s,
    );
  });

  it("uses the control radius on navigation rows and keeps panels and groups shadowless", () => {
    render(
      <SettingsNavigation
        sections={[{ id: "general", label: "General" }]}
        activeSection="general"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "General" })).toHaveClass("rounded-lg");
    expect(settingsStyles).not.toMatch(
      /\.settings-navigation \.setnav-item\s*\{[^}]*border-radius:/s,
    );
    expect(settingsStyles).toMatch(
      /\.setgroup\s*\{[^}]*border-radius:\s*0;[^}]*box-shadow:\s*none;/s,
    );
    expect(settingsStyles).toMatch(/\.settings-panel\s*\{[^}]*box-shadow:\s*none;/s);
    expect(settingsStyles).toMatch(/\.settings-panel\s*\{[^}]*background:\s*transparent;/s);
  });

  // docs/design/settings.md, Groups and pages: the table there is the page
  // list, and the rail is drawn from it and from nothing else.
  it("lists the groups, pages and parts the Settings specification lists, in its order", () => {
    const specification = readFileSync(
      resolve(process.cwd(), "../../docs/design/settings.md"),
      "utf8",
    );
    // A page may have a comma in its own name, so a middle dot parts them.
    const table = (head: string) =>
      (
        new RegExp(`\\| ${head}[^\\n]*\\n\\|[- |]+\\n((?:\\|[^\\n]*\\n)+)`).exec(
          specification,
        )?.[1] ?? ""
      )
        .trim()
        .split("\n")
        .map((row) => row.split("|").map((cell) => cell.trim()))
        .map(([, name = "", list = ""]) => ({
          name,
          list: list.split("·").map((each) => each.trim()),
        }));
    const sections = octantSettingsRegistry.sections.map(({ id, label }) => ({ id, label }));
    render(
      <SettingsNavigation
        sections={sections}
        activeSection="general"
        onSelect={vi.fn()}
        pagesOnly
      />,
    );
    const drawn = within(screen.getByRole("navigation", { name: "Settings sections" }))
      .getAllByRole("list")
      .map((group) => ({
        name: group.getAttribute("aria-label"),
        list: within(group)
          .getAllByRole("button")
          .map((button) => button.textContent),
      }));
    const specified = table("Group +\\| Pages, in order");
    expect(specified.flatMap(({ list }) => list)).toHaveLength(15);
    expect(drawn).toEqual(specified);

    const read = SETTINGS_PAGE_GROUPS.flatMap(({ pages }) => pages)
      .filter(({ parts }) => parts.length > 1)
      .map(({ label, parts }) => ({
        name: label,
        list: parts.map((part) => sections.find(({ id }) => id === part)?.label),
      }));
    expect(read).toEqual(table("Page +\\| Its parts, in order"));
    // Every section of the registry is read on exactly one page.
    const parts = SETTINGS_PAGE_GROUPS.flatMap(({ pages }) => pages.flatMap((page) => page.parts));
    expect([...parts].sort()).toEqual(sections.map(({ id }) => id).sort());
  });

  it("has the open page's parts under its row, where its own row opens the first of them", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const sections: SettingsNavigationItem[] = [
      { id: "general", label: "General" },
      { id: "experimental", label: "Experimental" },
      { id: "providers", label: "Providers & Models" },
      { id: "voice", label: "Voice, images & video" },
      {
        id: "usage",
        label: "Usage",
        own: [
          { id: "provider", label: "Spending" },
          { id: "octant", label: "Requests" },
        ],
      },
    ];
    const at = (
      activeSection: SettingsNavigationItem["id"],
      more: { readonly activePart?: string; readonly pagesOnly?: boolean } = {},
    ) => (
      <SettingsNavigation
        activeSection={activeSection}
        onSelect={onSelect}
        sections={sections}
        {...more}
      />
    );
    const under = (page: string) =>
      within(screen.getByRole("list", { name: page }))
        .getAllByRole("button")
        .map((row) => row.textContent);
    const open = () => screen.getByRole("button", { current: "page" }).textContent;

    // A page whose first part has its name is that part, and the others stand under it.
    const { rerender } = render(at("general"));
    expect(under("General")).toEqual(["Experimental"]);
    expect(open()).toBe("General");
    expect(screen.queryByRole("list", { name: "Models" })).toBeNull();

    rerender(at("voice"));
    expect(under("Models")).toEqual(["Providers & Models", "Voice, images & video"]);
    expect(open()).toBe("Voice, images & video");
    await user.click(screen.getByRole("button", { name: "Models" }));
    expect(onSelect).toHaveBeenLastCalledWith("providers", undefined);

    // The parts a page keeps itself stand there the same way.
    rerender(at("usage", { activePart: "octant" }));
    expect(under("Usage")).toEqual(["Spending", "Requests"]);
    expect(open()).toBe("Requests");
    await user.click(screen.getByRole("button", { name: "Spending" }));
    expect(onSelect).toHaveBeenLastCalledWith("usage", "provider");
    rerender(at("usage"));
    expect(open()).toBe("Spending");

    // Under a search, and where the page has them as tabs, the list is pages alone.
    rerender(at("usage", { activePart: "octant", pagesOnly: true }));
    expect(screen.getAllByRole("button").map((row) => row.textContent)).toEqual([
      "General",
      "Models",
      "Usage",
    ]);
    expect(open()).toBe("Usage");
  });

  it("keeps the parts of a page that was opened, so no row moves from under the pointer or goes with the keyboard on it", () => {
    const sections = octantSettingsRegistry.sections.map(({ id, label }) => ({ id, label }));
    const at = (activeSection: SettingsNavigationItem["id"]) => (
      <SettingsNavigation activeSection={activeSection} onSelect={vi.fn()} sections={sections} />
    );
    const withParts = () =>
      screen
        .getAllByRole("list")
        .map((list) => list.getAttribute("aria-label"))
        .filter((name) => !SETTINGS_PAGE_GROUPS.some(({ label }) => label === name));
    const rowsOver = (page: string) => {
      const rows = screen.getAllByRole("button").map((row) => row.textContent);
      return rows.slice(0, rows.indexOf(page));
    };
    const { rerender } = render(at("providers"));
    expect(withParts()).toEqual(["Models"]);

    const over = rowsOver("Skills & connectors");
    rerender(at("connectors"));
    expect(rowsOver("Skills & connectors")).toEqual(over);
    expect(withParts()).toEqual(["Models", "Skills & connectors"]);

    const part = screen.getByRole("button", { name: "MCP servers" });
    part.focus();
    rerender(at("general"));
    expect(withParts()).toEqual(["General", "Models", "Skills & connectors"]);
    expect(part).toHaveFocus();
  });

  it("shows a page's parts as tabs in the page's order, only those this window can show", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const sections: SettingsNavigationItem[] = [
      { id: "limits", label: "Limits" },
      { id: "diagnostics", label: "Diagnostics" },
      { id: "host", label: "This computer" },
    ];
    const { rerender } = render(
      <SettingsPageParts sections={sections} activeSection="host" onSelect={onSelect} />,
    );
    const tabs = within(
      screen.getByRole("tablist", { name: "Parts of This computer" }),
    ).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["This computer", "Diagnostics"]);
    await user.click(tabs[1]!);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("diagnostics", undefined);

    // One part left is the page itself.
    rerender(<SettingsPageParts sections={sections} activeSection="limits" onSelect={onSelect} />);
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("draws no row for a page that was folded into another", () => {
    render(
      <SettingsNavigation
        sections={[
          { id: "computer-use", label: "Computer use" },
          { id: "device-tools", label: "Device tools" },
          { id: "todos", label: "To-dos" },
        ]}
        activeSection="computer-use"
        onSelect={vi.fn()}
      />,
    );
    expect(
      within(screen.getByRole("navigation", { name: "Settings sections" }))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Browser & apps"]);
  });

  it("is one Tab stop that the arrow keys walk and Enter opens", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <>
        <SettingsNavigation
          sections={[
            { id: "general", label: "General" },
            { id: "appearance", label: "Appearance" },
            { id: "text", label: "Text" },
            { id: "notifications", label: "Notifications" },
            { id: "browser", label: "Browser" },
          ]}
          activeSection="appearance"
          onSelect={onSelect}
        />
        <button type="button">The page</button>
      </>,
    );
    const row = (name: string) => screen.getByRole("button", { name });

    // Tab enters on the open row, and the keys go through its parts and across the groups.
    await user.tab();
    expect(row("Appearance")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(row("Text")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(row("Notifications")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(row("Browser & apps")).toHaveFocus();
    await user.keyboard("{Home}");
    expect(row("General")).toHaveFocus();
    await user.keyboard("{End}");
    expect(row("Browser & apps")).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(row("Notifications")).toHaveFocus();
    // Moving opens nothing; Enter does.
    expect(onSelect).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("notifications", undefined);

    await user.tab();
    expect(row("The page")).toHaveFocus();
    // Coming back starts on the open row again.
    await user.tab({ shift: true });
    expect(row("Appearance")).toHaveFocus();
  });

  it("stays absent when search leaves no implemented section", () => {
    const { container } = render(
      <SettingsNavigation sections={[]} activeSection="general" onSelect={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("the Settings frame", () => {
  it("cannot be scrolled by a section jump, so the list and title stay put while the page moves", () => {
    // `overflow: hidden` still lets scrollIntoView slide a box; a chip click
    // pushed the whole page up, list and title with it. `clip` cannot scroll.
    const rule = (css: string, selector: string) =>
      new RegExp(`(?:^|\\n)${selector.replaceAll(".", "\\.")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    for (const frame of [
      ".settings-view",
      ".settings-view__columns",
      ".settings-view__list",
      ".settings-view__page",
    ]) {
      expect(rule(settingsStyles, frame), frame).toContain("overflow: clip;");
    }
  });
});
