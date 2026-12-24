import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SidebarDestinationSettings } from "./SidebarDestinationSettings";

const untouched = { order: [], visibility: [] } as const;

describe("SidebarDestinationSettings", () => {
  it("lists every destination with its effective visibility", () => {
    render(<SidebarDestinationSettings customization={untouched} onChange={vi.fn()} />);

    for (const label of [
      "New thread",
      "To-dos",
      "Decisions",
      "Board",
      "Pull requests",
      "Issues",
      "Linear",
      "Projects",
      "Agents",
      "Automations",
      "Artifacts",
    ]) {
      expect(screen.getByRole("combobox", { name: `${label} visibility` })).toHaveTextContent(
        ["New thread", "Pull requests", "Issues", "Linear", "Projects"].includes(label)
          ? "Always show"
          : "Menu only",
      );
    }
  });

  it("does not list the Image generator, which opens from Artifacts", () => {
    render(<SidebarDestinationSettings customization={untouched} onChange={vi.fn()} />);
    expect(
      screen.queryByRole("combobox", { name: "Image generator visibility" }),
    ).not.toBeInTheDocument();
  });

  it("does not list Plugins, which the sidebar no longer draws, and still moves a row past its stored place", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SidebarDestinationSettings
        customization={{ order: ["new-thread", "plugins", "inbox"], visibility: [] }}
        onChange={onChange}
      />,
    );
    expect(screen.queryByText("Plugins")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Move Inbox up" }));
    const next = onChange.mock.lastCall?.[0] as { readonly order: ReadonlyArray<string> };
    expect(next.order.indexOf("inbox")).toBeLessThan(next.order.indexOf("new-thread"));
  });

  it("hides the optional Board even from More", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SidebarDestinationSettings customization={untouched} onChange={onChange} />);

    await user.click(screen.getByRole("combobox", { name: "Board visibility" }));
    await user.click(await screen.findByRole("option", { name: "Don't show" }));
    expect(onChange).toHaveBeenLastCalledWith({
      order: [],
      visibility: [{ id: "board", visibility: "hidden" }],
    });
  });

  it("offers no way to hide Inbox, says it is always shown, and still moves it", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SidebarDestinationSettings
        customization={{ order: [], visibility: [{ id: "inbox", visibility: "hidden" }] }}
        onChange={onChange}
      />,
    );

    const row = screen.getByText("Inbox").closest("li");
    expect(row).not.toBeNull();
    if (row === null) return;
    expect(within(row).queryByRole("combobox", { name: "Inbox visibility" })).toBeNull();
    expect(within(row).queryByText("Don't show")).toBeNull();
    expect(row).toHaveTextContent("Always shown");
    await user.click(within(row).getByRole("button", { name: "Move Inbox down" }));
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("promotes a menu destination and returns it to the menu", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <SidebarDestinationSettings customization={untouched} onChange={onChange} />,
    );

    await user.click(screen.getByRole("combobox", { name: "Agents visibility" }));
    await user.click(await screen.findByRole("option", { name: "Always show" }));
    expect(onChange).toHaveBeenLastCalledWith({
      order: [],
      visibility: [{ id: "agents", visibility: "shown" }],
    });

    rerender(
      <SidebarDestinationSettings
        customization={{ order: [], visibility: [{ id: "agents", visibility: "shown" }] }}
        onChange={onChange}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Agents visibility" }));
    await user.click(await screen.findByRole("option", { name: "Menu only" }));
    expect(onChange).toHaveBeenLastCalledWith({ order: [], visibility: [] });
  });

  it("reorders a destination with the move controls", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SidebarDestinationSettings customization={untouched} onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "Move Inbox down" }));
    expect(onChange).toHaveBeenLastCalledWith({
      order: ["new-thread", "decisions", "inbox"],
      visibility: [],
    });
    expect(screen.getByText(/^Inbox moved to position 3 of \d+\.$/)).toBeInTheDocument();
  });

  it("moves a destination dragged by its handle onto another row's place", () => {
    const onChange = vi.fn();
    render(<SidebarDestinationSettings customization={untouched} onChange={onChange} />);
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const agents = screen.getByText("Agents").closest("li");
    const newThread = screen.getByText("New thread").closest("li");
    const handle = agents?.querySelector(".sidebar-destinations__grip");
    if (handle == null || newThread === null) throw new Error("Missing destination rows");

    fireEvent.dragStart(handle, { dataTransfer });
    fireEvent.dragOver(newThread, { dataTransfer });
    fireEvent.drop(newThread, { dataTransfer });

    const next = onChange.mock.lastCall?.[0] as { readonly order: ReadonlyArray<string> };
    expect(next.order[0]).toBe("agents");
    expect(screen.getByText(/^Agents moved to position 1 of \d+\.$/)).toBeInTheDocument();
  });

  it("returns the sidebar to the untouched shell", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SidebarDestinationSettings
        customization={{ order: ["inbox"], visibility: [{ id: "agents", visibility: "shown" }] }}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Reset sidebar destinations" }));
    expect(onChange).toHaveBeenLastCalledWith({ order: [], visibility: [] });
  });
});
