import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { octantSettingsRegistry } from "../settings/octantSettingsRegistry";
import { SettingsNavigation, type SettingsNavigationItem } from "./SettingsNavigation";

const settingsStyles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");

describe("SettingsNavigation", () => {
  it("lists only implemented visible sections, grouped, with providers before instructions", () => {
    const sections: SettingsNavigationItem[] = [
      { id: "general", label: "General" },
      { id: "appearance", label: "Appearance" },
      { id: "keybindings", label: "Keybindings" },
      { id: "chat-work", label: "Instructions" },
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
      "Providers",
      "Instructions",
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
    ).toEqual(["Browser", "Limits", "Computers & devices", "Data & storage"]);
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
    expect(onSelect).toHaveBeenCalledWith("appearance");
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
  it("lists the groups and pages the Settings specification lists, in its order", () => {
    const specification = readFileSync(
      resolve(process.cwd(), "../../docs/design/settings.md"),
      "utf8",
    );
    const table = /\| Group +\| Pages, in order[^\n]*\n\|[- |]+\n((?:\|[^\n]*\n)+)/.exec(
      specification,
    )?.[1];
    const specified = (table ?? "")
      .trim()
      .split("\n")
      .map((row) => row.split("|").map((cell) => cell.trim()))
      .map(([, group, pages]) => ({
        group,
        // A page may have a comma in its own name, so a middle dot parts them.
        pages: (pages ?? "").split("·").map((page) => page.trim()),
      }));
    expect(specified).toHaveLength(7);
    expect(specified.flatMap(({ pages }) => pages)).toHaveLength(29);

    render(
      <SettingsNavigation
        sections={octantSettingsRegistry.sections.map(({ id, label }) => ({ id, label }))}
        activeSection="general"
        onSelect={vi.fn()}
      />,
    );
    const drawn = [
      ...screen
        .getByRole("navigation", { name: "Settings sections" })
        .querySelectorAll(".settings-navigation__group"),
    ].map((group) => ({
      group: group.querySelector("p")?.textContent,
      pages: within(group as HTMLElement)
        .getAllByRole("button")
        .map((button) => button.textContent),
    }));
    expect(drawn).toEqual(specified);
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
    ).toEqual(["Computer use"]);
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
            { id: "browser", label: "Browser" },
          ]}
          activeSection="appearance"
          onSelect={onSelect}
        />
        <button type="button">The page</button>
      </>,
    );
    const row = (name: string) => screen.getByRole("button", { name });

    // Tab enters on the open page, across the groups.
    await user.tab();
    expect(row("Appearance")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(row("Text")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(row("Browser")).toHaveFocus();
    await user.keyboard("{Home}");
    expect(row("General")).toHaveFocus();
    await user.keyboard("{End}");
    expect(row("Browser")).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(row("Text")).toHaveFocus();
    // Moving opens nothing; Enter does.
    expect(onSelect).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("text");

    await user.tab();
    expect(row("The page")).toHaveFocus();
    // Coming back starts on the open page again.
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
