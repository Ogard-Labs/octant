import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DockToolStrip } from "./DockToolStrip";
import { RIGHT_UTILITY_DOCK_SURFACES } from "./rightUtilityDockModel";

function surface(id: (typeof RIGHT_UTILITY_DOCK_SURFACES)[number]["id"]) {
  const found = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`Missing ${id} dock surface.`);
  return found;
}

const browser = surface("browser");
const files = surface("files");
const terminal = surface("terminal");
const tests = surface("tests");
const canvas = surface("artifacts");

describe("the dock tool strip", () => {
  it.each(["label", "buttons"])(
    "keeps a narrow restored strip stable when overflow clips its %s",
    (clippedPart) => {
      const overflowing = (element: HTMLElement) =>
        Boolean(element.closest(".dock-tool-strip")?.querySelector(".dock-tool-strip__overflow"));
      const width = vi
        .spyOn(HTMLElement.prototype, "clientWidth", "get")
        .mockImplementation(function (this: HTMLElement) {
          if (this.dataset.testCluster === "true") return 160;
          return this.matches(".dock-tool-strip__select > span")
            ? clippedPart === "buttons"
              ? 20
              : overflowing(this)
                ? 40
                : 104
            : 0;
        });
      const scrollWidth = vi
        .spyOn(HTMLElement.prototype, "scrollWidth", "get")
        .mockImplementation(function (this: HTMLElement) {
          return this.matches(".dock-tool-strip__select > span")
            ? clippedPart === "buttons"
              ? 20
              : 104
            : 0;
        });
      const bounds = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: HTMLElement) {
          return DOMRect.fromRect({
            width: this.classList.contains("dock-tool-strip__tab")
              ? overflowing(this)
                ? 40
                : 104
              : clippedPart === "buttons" && this.tagName === "BUTTON"
                ? 52
                : 0,
            height: 30,
          });
        });
      try {
        render(
          <div data-test-cluster="true">
            <DockToolStrip
              active="tests"
              onClose={vi.fn()}
              onSelect={vi.fn()}
              tabs={[files, tests]}
            />
          </div>,
        );
        expect(screen.getAllByRole("tab")).toHaveLength(1);
        expect(screen.getByRole("tab", { name: "Tests" })).toBeVisible();
        expect(screen.getByRole("button", { name: "1 more open tab" })).toBeVisible();
      } finally {
        width.mockRestore();
        scrollWidth.mockRestore();
        bounds.mockRestore();
      }
    },
  );

  it("keeps tabs out of the space reserved for window controls", () => {
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.dataset.testCluster === "true" ? 340 : 0;
      });
    const siblingWidth = vi
      .spyOn(HTMLElement.prototype, "offsetWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute("aria-label") === "Add tool" ? 32 : 0;
      });
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return DOMRect.fromRect({
          width: this.classList.contains("dock-tool-strip__tab") ? 104 : 0,
          height: 30,
        });
      });
    try {
      render(
        <div data-test-cluster="true" style={{ paddingLeft: 8, paddingRight: 76, gap: 8 }}>
          <DockToolStrip
            active="terminal"
            onClose={vi.fn()}
            onSelect={vi.fn()}
            tabs={[browser, files, terminal, tests, canvas]}
          />
          <button aria-label="Add tool" />
        </div>,
      );
      expect(screen.getAllByRole("tab")).toHaveLength(1);
      expect(screen.getByRole("tab", { name: "Terminal" })).toBeVisible();
      expect(screen.getByRole("button", { name: "4 more open tabs" })).toBeVisible();
    } finally {
      width.mockRestore();
      siblingWidth.mockRestore();
      bounds.mockRestore();
    }
  });

  it("marks the active tool and closes it without stopping other tools", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSelect = vi.fn();
    render(
      <DockToolStrip
        active="browser"
        onClose={onClose}
        onSelect={onSelect}
        tabs={[browser, terminal]}
      />,
    );

    expect(screen.getByRole("tab", { name: "Browser" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "false");
    await user.click(screen.getByRole("button", { name: "Hide Browser" }));
    expect(onClose).toHaveBeenCalledWith("browser");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("moves among open tools with arrow keys and reaches the last tool with End", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <DockToolStrip
        active="browser"
        onClose={vi.fn()}
        onSelect={onSelect}
        tabs={[browser, files, terminal]}
      />,
    );

    screen.getByRole("tab", { name: "Browser" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(onSelect).toHaveBeenLastCalledWith("files");
    await user.keyboard("{End}");
    expect(onSelect).toHaveBeenLastCalledWith("terminal");
    await user.keyboard("{Home}");
    expect(onSelect).toHaveBeenLastCalledWith("browser");
  });

  it("counts the tabs that do not fit and lists them in a menu instead of dropping them", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <DockToolStrip
        active="browser"
        capacity={4}
        onClose={vi.fn()}
        onSelect={onSelect}
        tabs={[browser, files, terminal, tests, canvas]}
      />,
    );

    expect(screen.getByRole("tab", { name: "Browser" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: "Artifacts" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "1 more open tab" }));
    await user.click(screen.getByRole("button", { name: "Artifacts" }));
    expect(onSelect).toHaveBeenCalledWith("artifacts");
  });

  it("closes the overflow menu with Escape while focus is still on its count", async () => {
    const user = userEvent.setup();
    render(
      <DockToolStrip
        active="browser"
        capacity={4}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        tabs={[browser, files, terminal, tests, canvas]}
      />,
    );

    const count = screen.getByRole("button", { name: "1 more open tab" });
    await user.click(count);
    expect(screen.getByRole("button", { name: "Artifacts" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "Artifacts" })).not.toBeInTheDocument();
    expect(count).toHaveFocus();
  });

  it("opens the overflow menu from the strip's left edge so the dock never clips it", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/dock.css"), "utf8");
    expect(styles).toMatch(/\.dock-tool-strip \{[^}]*position: relative;/);
    expect(styles).not.toMatch(/\.dock-tool-strip__overflow \{[^}]*position: relative;/);
    expect(styles).toMatch(/\.dock-tool-strip__overflow-menu \{[^}]*right: auto;\s*left: 0;/);
  });

  it("opens a tab's menu from the pointer with the items it was given and reports the choice", async () => {
    const user = userEvent.setup();
    const onMenuAction = vi.fn();
    render(
      <DockToolStrip
        active="artifacts"
        capacity={3}
        menuFor={(tabId) =>
          tabId === "files"
            ? [
                { label: "Show beside", value: "beside" },
                { label: "Show below", value: "below", disabled: true },
              ]
            : []
        }
        onClose={vi.fn()}
        onMenuAction={onMenuAction}
        onSelect={vi.fn()}
        tabs={[files, canvas]}
      />,
    );
    await user.pointer({
      target: screen.getByRole("tab", { name: "Files" }),
      keys: "[MouseRight]",
    });
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Show beside", "Show below"]);
    await user.click(screen.getByRole("menuitem", { name: "Show beside" }));
    expect(onMenuAction).toHaveBeenCalledWith("files", "beside");
  });

  it("gives a tab with no menu items no menu, and marks shown tabs for assistive technology", () => {
    render(
      <DockToolStrip
        active="artifacts"
        capacity={3}
        menuFor={() => []}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        shown={new Set(["files", "artifacts"])}
        tabs={[files, canvas, terminal]}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Files" }));
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-description", "Shown");
    expect(screen.getByRole("tab", { name: "Artifacts" })).not.toHaveAttribute("aria-description");
    expect(screen.getByRole("tab", { name: "Terminal" })).not.toHaveAttribute("aria-description");
  });

  it("keeps a tab's button when its menu gains items, so focus and a drag in flight survive", () => {
    const props = {
      active: "files",
      capacity: 2,
      onClose: vi.fn(),
      onSelect: vi.fn(),
      tabs: [files, canvas],
    };
    const { rerender } = render(<DockToolStrip {...props} menuFor={() => []} />);
    const before = screen.getByRole("tab", { name: "Artifacts" });
    before.focus();
    rerender(
      <DockToolStrip {...props} menuFor={() => [{ label: "Show beside", value: "beside" }]} />,
    );
    expect(screen.getByRole("tab", { name: "Artifacts" })).toBe(before);
    expect(before).toHaveFocus();
  });

  it("opens a tab's menu from Shift+F10 as well as the menu key", async () => {
    render(
      <DockToolStrip
        active="files"
        capacity={2}
        menuFor={() => [{ label: "Show beside", value: "beside" }]}
        onClose={vi.fn()}
        onSelect={vi.fn()}
        tabs={[files, canvas]}
      />,
    );
    fireEvent.keyDown(screen.getByRole("tab", { name: "Artifacts" }), {
      key: "F10",
      shiftKey: true,
    });
    expect(await screen.findByRole("menuitem", { name: "Show beside" })).toBeVisible();
  });

  it("gives every tab one shared pill: selected by aria-selected, a close control kept in its own slot, shared by Browser and Terminal", () => {
    render(
      <DockToolStrip
        active="terminal"
        onClose={vi.fn()}
        onSelect={vi.fn()}
        tabs={[browser, terminal]}
      />,
    );
    expect(screen.getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Browser" })).toHaveAttribute("aria-selected", "false");
    for (const name of ["Browser", "Terminal"]) {
      const tab = screen.getByRole("tab", { name: name });
      expect(tab.className).toContain("content-tab__select");
      expect(tab.closest(".content-tab")).not.toBeNull();
      // The close control is always in the tab, so the label never shifts when
      // it appears; only its opacity changes.
      expect(screen.getByRole("button", { name: `Hide ${name}` })).toBeInTheDocument();
    }
  });

  it("reserves the close control's slot and reveals it by opacity alone", () => {
    const styles = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");
    const from = styles.indexOf(".content-tab > .content-tab__close {");
    const idle = styles.slice(from, styles.indexOf("}", from));
    expect(idle).toMatch(/width:\s*16px/);
    expect(idle).toMatch(/opacity:\s*0/);
    expect(idle).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    const shown = styles.slice(styles.indexOf(".content-tab:hover > .content-tab__close,"));
    expect(shown.slice(0, shown.indexOf("}"))).toMatch(/\[aria-selected="true"\]/);
  });

  it("draws a tile bar's actions at the glyph's own 16px drawing, never sized by the stylesheet", () => {
    const dock = readFileSync(resolve(import.meta.dirname, "../styles/dock.css"), "utf8");
    expect(dock).not.toContain(".dock-tile__control > svg");
    const row = readFileSync(resolve(import.meta.dirname, "DockBarRow.tsx"), "utf8");
    expect(row).toMatch(/dock-tile__control[^>]*>\s*<[A-Za-z]+ aria-hidden="true" size=\{16\}/);
    expect(row).not.toMatch(/dock-tile__control[^>]*>\s*<[A-Za-z]+ aria-hidden="true" size=\{20\}/);
  });
});
