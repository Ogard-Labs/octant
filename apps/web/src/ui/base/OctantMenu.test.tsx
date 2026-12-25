import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { OctantContextMenu } from "./OctantContextMenu";
import { OctantDialog } from "./OctantDialog";
import {
  closeOpenMenus,
  OctantMenu,
  OctantMenuCheckboxItem,
  OctantMenuChoiceItem,
  OctantMenuChoiceList,
  OctantMenuGroupLabel,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuSub,
  OctantMenuSubPopup,
  OctantMenuSubTrigger,
  OctantMenuSwitchItem,
  OctantMenuTrigger,
} from "./OctantMenu";

describe("OctantMenu", () => {
  it.each([
    ["Enter", "{Enter}"],
    ["Space", " "],
    ["ArrowUp", "{ArrowUp}"],
  ])("opens from the trigger with %s", async (_keyName, key) => {
    const user = userEvent.setup();
    render(
      <OctantMenu
        items={[
          { label: "First", value: "first" },
          { label: "Second", value: "second" },
        ]}
        onValueChange={vi.fn()}
        trigger={<span>First</span>}
        triggerLabel="Choose item, First"
        value="first"
      />,
    );
    const trigger = screen.getByRole("button", { name: "Choose item, First" });

    trigger.focus();
    await user.keyboard(key);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await waitFor(() =>
      expect(
        screen.getByRole("menuitemradio", {
          name: key === "{ArrowUp}" ? "Second" : "First",
        }),
      ).toHaveFocus(),
    );
  });

  it("exposes radio selection, keyboard navigation, dismissal, and restored trigger focus", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <OctantMenu
        items={[
          { description: "First description", label: "First", value: "first" },
          { description: "Second description", label: "Second", value: "second" },
          { description: "Third description", label: "Third", value: "third" },
        ]}
        onValueChange={onValueChange}
        trigger={<span>First</span>}
        triggerLabel="Choose item, First"
        value="first"
      />,
    );

    const trigger = screen.getByRole("button", { name: "Choose item, First" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    trigger.focus();
    await user.keyboard("{ArrowDown}");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: "First" })).toHaveFocus());
    await user.keyboard("{End}");
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: "Third" })).toHaveFocus());
    await user.keyboard("{Home}");
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: "First" })).toHaveFocus());
    await user.keyboard("{ArrowDown}{ArrowDown}");
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: "Third" })).toHaveFocus());
    await user.keyboard(" ");
    expect(onValueChange).toHaveBeenCalledWith("third");
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.keyboard("{Enter}");
    expect(screen.getByRole("menuitemradio", { name: "First" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{ArrowDown}");
    await user.click(document.body);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(document.body).toHaveFocus();
  });

  it("keeps focus in a dialog opened before the menu finishes closing", async () => {
    const user = userEvent.setup();
    function Fixture() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <OctantMenu
            items={[{ label: "First", value: "first" }]}
            actions={[{ label: "Delete", onSelect: () => setOpen(true) }]}
            onValueChange={vi.fn()}
            trigger={<span>First</span>}
            triggerLabel="Choose item"
            value="first"
          />
          <OctantDialog label="Delete item?" open={open} onClose={() => setOpen(false)}>
            <button type="button">Cancel</button>
          </OctantDialog>
        </>
      );
    }
    render(<Fixture />);
    const trigger = screen.getByRole("button", { name: "Choose item" });
    trigger.focus();
    await user.keyboard("{ArrowUp}");
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus());
    const menu = screen.getByRole("menu");
    // Keep the exiting menu mounted until the dialog has taken focus.
    const exit = Promise.withResolvers<void>();
    Object.defineProperty(menu, "getAnimations", { value: () => [{ finished: exit.promise }] });
    await user.keyboard("{Enter}");
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    expect(menu).toBeInTheDocument();
    await act(async () => exit.resolve());
    await waitFor(() => expect(menu).not.toBeInTheDocument());
    expect(cancel).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("exposes checkbox, separator, and submenu items to keyboard and assistive tech", async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    const onValueChange = vi.fn();
    render(
      <OctantMenuRoot>
        <OctantMenuTrigger aria-label="More actions">Open</OctantMenuTrigger>
        <OctantMenuPortal>
          <OctantMenuPositioner>
            <OctantMenuPopup>
              <OctantMenuCheckboxItem checked={false} onCheckedChange={onCheckedChange}>
                Show empty Projects
              </OctantMenuCheckboxItem>
              <OctantMenuSeparator />
              <OctantMenuSub>
                <OctantMenuSubTrigger>Group by</OctantMenuSubTrigger>
                <OctantMenuSubPopup>
                  <OctantMenuRadioGroup onValueChange={onValueChange} value="project">
                    <OctantMenuRadioItem closeOnClick={false} value="project">
                      Project
                    </OctantMenuRadioItem>
                    <OctantMenuRadioItem closeOnClick={false} value="none">
                      None
                    </OctantMenuRadioItem>
                  </OctantMenuRadioGroup>
                </OctantMenuSubPopup>
              </OctantMenuSub>
            </OctantMenuPopup>
          </OctantMenuPositioner>
        </OctantMenuPortal>
      </OctantMenuRoot>,
    );

    const trigger = screen.getByRole("button", { name: "More actions" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    await waitFor(() =>
      expect(screen.getByRole("menuitemcheckbox", { name: "Show empty Projects" })).toHaveFocus(),
    );
    expect(screen.getByRole("separator")).toBeInTheDocument();
    await user.keyboard(" ");
    expect(onCheckedChange).toHaveBeenCalledWith(true, expect.anything());
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Group by" })).toHaveFocus());
    await user.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: "Project" })).toHaveFocus(),
    );
    await user.keyboard("{ArrowDown}");
    await user.keyboard(" ");
    expect(onValueChange).toHaveBeenCalledWith("none", expect.anything());
  });

  it("names choices and a switch by their labels, starts on the chosen choice, and keeps the menu open when the switch turns over", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const onCheckedChange = vi.fn();
    render(
      <OctantMenuRoot>
        <OctantMenuTrigger aria-label="Speed">Open</OctantMenuTrigger>
        <OctantMenuPortal>
          <OctantMenuPositioner>
            <OctantMenuPopup>
              <OctantMenuChoiceList onValueChange={onValueChange} value="steady">
                <OctantMenuGroupLabel>Pace</OctantMenuGroupLabel>
                <OctantMenuChoiceItem
                  description="Waits for each step"
                  label="Careful"
                  value="careful"
                />
                <OctantMenuChoiceItem
                  description="One step at a time"
                  label="Steady"
                  value="steady"
                />
              </OctantMenuChoiceList>
              <OctantMenuSeparator />
              <OctantMenuSwitchItem
                checked={false}
                description="From this Project"
                label="Quiet"
                onCheckedChange={onCheckedChange}
              />
            </OctantMenuPopup>
          </OctantMenuPositioner>
        </OctantMenuPortal>
      </OctantMenuRoot>,
    );

    const trigger = screen.getByRole("button", { name: "Speed" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    const steady = screen.getByRole("menuitemradio", { name: "Steady" });
    await waitFor(() => expect(steady).toHaveFocus());
    expect(screen.getByRole("group", { name: "Pace" })).toContainElement(steady);
    expect(steady).toHaveAccessibleDescription("One step at a time");
    expect(steady).toHaveAttribute("aria-checked", "true");

    await user.keyboard("{ArrowDown}");
    const quiet = screen.getByRole("menuitemcheckbox", { name: "Quiet" });
    await waitFor(() => expect(quiet).toHaveFocus());
    expect(quiet).toHaveAccessibleDescription("From this Project");
    // The 22px switch stands in the row's padding, so a one-line switch row is
    // the 28px menu row, not 30px.
    expect(quiet.querySelector('[data-slot="switch"]')).toHaveClass("-my-1");
    await user.keyboard(" ");
    expect(onCheckedChange).toHaveBeenCalledWith(true);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    await user.keyboard("{ArrowUp}{ArrowUp}");
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: "Careful" })).toHaveFocus(),
    );
    await user.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenCalledWith("careful", expect.anything());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

describe("menus in the desktop app", () => {
  it("open in the page even where the desktop offers its own menus, so a row keeps its description", async () => {
    const popup = vi.fn(async () => ({ kind: "dismissed" }));
    Object.defineProperty(window, "octantHost", {
      configurable: true,
      value: { popupNativeMenu: popup },
    });
    try {
      const user = userEvent.setup();
      render(
        <OctantMenu
          items={[
            { value: "work", label: "Work", description: "Files and documents" },
            { value: "code", label: "Code", description: "A checkout and a terminal" },
          ]}
          onValueChange={vi.fn()}
          trigger="Mode"
          triggerLabel="Mode"
          value="work"
        />,
      );
      await user.click(screen.getByRole("button", { name: "Mode" }));
      expect(
        await screen.findByRole("menuitemradio", { name: "Code" }),
      ).toHaveAccessibleDescription("A checkout and a terminal");
      expect(popup).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "octantHost");
    }
  });

  it("caps its popup at the room the window leaves and lets the rows scroll", async () => {
    const user = userEvent.setup();
    render(
      <OctantMenu
        items={[
          { label: "First", value: "first" },
          { label: "Second", value: "second" },
        ]}
        onValueChange={vi.fn()}
        trigger="Pick"
        triggerLabel="Pick"
        value="first"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Pick" }));
    const popup = (await screen.findByRole("menu")) as HTMLElement;
    expect(popup.className).toContain("max-h-(--available-height)");
    expect(popup.className).toContain("overflow-y-auto");
  });

  it("draws a destructive action in the danger ink and leaves the others plain", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <OctantMenu
        items={[
          { label: "Rename", value: "rename" },
          { destructive: true, label: "Delete", value: "delete" },
        ]}
        onValueChange={onValueChange}
        selectionMode="action"
        trigger="Actions"
        triggerLabel="Actions"
        value=""
      />,
    );
    await user.click(screen.getByRole("button", { name: "Actions" }));
    expect(await screen.findByRole("menuitem", { name: "Delete" })).toHaveAttribute(
      "data-destructive",
    );
    expect(screen.getByRole("menuitem", { name: "Rename" })).not.toHaveAttribute(
      "data-destructive",
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onValueChange).toHaveBeenCalledWith("delete");
  });

  it("closes whichever menu is open for a page that takes its place, and tells its owner", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <>
        <OctantMenuRoot onOpenChange={onOpenChange}>
          <OctantMenuTrigger>Sort</OctantMenuTrigger>
          <OctantMenuPortal>
            <OctantMenuPositioner>
              <OctantMenuPopup>
                <OctantMenuCheckboxItem checked>By name</OctantMenuCheckboxItem>
              </OctantMenuPopup>
            </OctantMenuPositioner>
          </OctantMenuPortal>
        </OctantMenuRoot>
        <OctantContextMenu items={[{ label: "Rename", value: "rename" }]} onValueChange={vi.fn()}>
          <p>A thread</p>
        </OctantContextMenu>
      </>,
    );
    // With nothing open there is nothing to close.
    act(closeOpenMenus);
    expect(onOpenChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Sort" }));
    expect(await screen.findByRole("menu")).toBeVisible();
    act(closeOpenMenus);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(onOpenChange).toHaveBeenLastCalledWith(false, expect.anything());

    fireEvent.contextMenu(screen.getByText("A thread"));
    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeVisible();
    act(closeOpenMenus);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});
