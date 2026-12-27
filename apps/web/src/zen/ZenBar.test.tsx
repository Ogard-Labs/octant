import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ZenBar } from "./ZenBar";

describe("ZenBar", () => {
  it("carries four destinations and the way out, and nothing else", () => {
    const onExit = vi.fn();
    const onHide = vi.fn();
    render(
      <ZenBar
        collapsed={false}
        onExit={onExit}
        onHide={onHide}
        onOpenAdd={() => undefined}
        onOpenAppearance={() => undefined}
        onOpenNavigator={() => undefined}
        onOpenThreads={() => undefined}
      />,
    );

    const bar = screen.getByRole("toolbar", { name: "Navigator Bar" });
    // The bar held nine controls, a model label, and a prompt field, on a
    // surface whose whole point is that there is little on it.
    expect(
      within(bar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Threads", "Add", "Navigator", "Appearance", "Hide Navigator bar", "Exit Zen"]);
    // Asking lives in the Navigator panel, which has the same field and shows
    // the answer; the bar's copy meant asking in one place and reading in
    // another.
    expect(within(bar).queryByRole("textbox")).not.toBeInTheDocument();
    // Navigator wears the same robot here as on the rail.
    expect(
      within(bar)
        .getByRole("button", { name: "Navigator" })
        .querySelector(".octant-icon-bot-sparkle"),
    ).toBeInTheDocument();

    fireEvent.click(within(bar).getByRole("button", { name: "Exit Zen" }));
    expect(onExit).toHaveBeenCalledOnce();
    fireEvent.click(within(bar).getByRole("button", { name: "Hide Navigator bar" }));
    expect(onHide).toHaveBeenCalledOnce();
  });

  it("writes the places a person goes to and the way out in words, and leaves two keys as glyphs", () => {
    render(
      <ZenBar
        collapsed={false}
        onExit={() => undefined}
        onHide={() => undefined}
        onOpenAdd={() => undefined}
        onOpenAppearance={() => undefined}
        onOpenNavigator={() => undefined}
        onOpenThreads={() => undefined}
      />,
    );

    const buttons = within(screen.getByRole("toolbar", { name: "Navigator Bar" })).getAllByRole(
      "button",
    );
    expect(
      within(screen.getByRole("button", { name: "Exit Zen" })).getByText("Exit Zen"),
    ).toBeVisible();
    const glyphsAlone = buttons.filter((button) => (button.textContent ?? "").trim() === "");
    expect(glyphsAlone.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Appearance",
      "Hide Navigator bar",
    ]);
  });

  it("says which sheet is open on the key that opened it", () => {
    render(
      <ZenBar
        collapsed={false}
        onExit={() => undefined}
        onOpenAdd={() => undefined}
        onOpenAppearance={() => undefined}
        onOpenNavigator={() => undefined}
        onOpenThreads={() => undefined}
        open="add"
      />,
    );
    const expanded = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-expanded");
    expect(["Threads", "Add", "Navigator", "Appearance"].map(expanded)).toEqual([
      "false",
      "true",
      "false",
      "false",
    ]);
    expect(expanded("Exit Zen")).toBeNull();
  });

  it("names a glyph alone in a tooltip and gives a key that shows its name none", async () => {
    const user = userEvent.setup();
    render(
      <ZenBar
        collapsed={false}
        onExit={() => undefined}
        onHide={() => undefined}
        onOpenAdd={() => undefined}
        onOpenAppearance={() => undefined}
        onOpenNavigator={() => undefined}
        onOpenThreads={() => undefined}
      />,
    );

    await user.tab();
    expect(screen.getByRole("button", { name: "Threads" })).toHaveFocus();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Appearance" })).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Appearance");
    // Back on Navigator, whose name is on the key: nothing above it says it again.
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Navigator" })).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
  });

  it("collapses to a small bar that still exits Zen", () => {
    const onExit = vi.fn();
    const onExpand = vi.fn();
    render(<ZenBar collapsed onExit={onExit} onExpand={onExpand} />);

    expect(screen.queryByRole("toolbar", { name: "Navigator Bar" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show Navigator bar" }));
    expect(onExpand).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Exit Zen" })).toHaveTextContent("Exit Zen");
    fireEvent.click(screen.getByRole("button", { name: "Exit Zen" }));
    expect(onExit).toHaveBeenCalledOnce();
  });

  it("marks a destination this window cannot reach rather than hiding it", () => {
    render(
      <ZenBar
        collapsed={false}
        onExit={() => undefined}
        onHide={() => undefined}
        onOpenAdd={() => undefined}
        onOpenThreads={() => undefined}
      />,
    );

    expect(screen.getByRole("button", { name: "Threads" })).not.toHaveAttribute("aria-disabled");
    expect(screen.getByRole("button", { name: "Appearance" })).toHaveAttribute("aria-disabled");
  });
});
