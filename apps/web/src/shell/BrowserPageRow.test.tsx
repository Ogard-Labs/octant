import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useRef, useState } from "react";
import { BrowserPageRow } from "./BrowserPageRow";
import { BrowserPagesContext } from "./browserPages";

const PAGES = [
  { id: "a", title: "Octant docs" },
  { id: "b", title: "Example" },
  { id: "c", title: "New tab" },
];

function Row(props: { readonly onNew?: () => void; readonly onClose?: (id: string) => void }) {
  const [front, setFront] = useState("b");
  const keyboardInRow = useRef(false);
  const address = useRef<HTMLInputElement>(null);
  return (
    <BrowserPagesContext.Provider
      value={{
        pages: PAGES,
        startPage: "c",
        front,
        onSelect: setFront,
        onClose: props.onClose ?? vi.fn(),
        onNew: props.onNew ?? vi.fn(),
        keyboardInRow,
        keyboardInAddress: { current: false },
        keyboardInSideBySide: { current: false },
      }}
    >
      <input aria-label="Browser URL" ref={address} />
      <BrowserPageRow key={front} focusAddress={() => address.current?.focus()} />
    </BrowserPagesContext.Provider>
  );
}

describe("the Browser's page row", () => {
  it("moves between pages with the arrow keys, Home and End, and keeps the keyboard in the row", async () => {
    const user = userEvent.setup();
    render(<Row />);
    const row = () => within(screen.getByRole("tablist", { name: "Browser pages" }));
    row().getByRole("tab", { name: "Example" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(row().getByRole("tab", { name: "New tab" })).toHaveAttribute("aria-selected", "true");
    expect(row().getByRole("tab", { name: "New tab" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(row().getByRole("tab", { name: "Octant docs" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(row().getByRole("tab", { name: "New tab" })).toHaveFocus();
  });

  it("opens a new page from the row's +", async () => {
    const user = userEvent.setup();
    const onNew = vi.fn();
    render(<Row onNew={onNew} />);
    await user.click(screen.getByRole("button", { name: "New page" }));
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it("focuses the address field when New page already has a blank page in front", async () => {
    const user = userEvent.setup();
    const onNew = vi.fn();
    render(<Row onNew={onNew} />);
    await user.click(screen.getByRole("tab", { name: "New tab" }));
    await user.click(screen.getByRole("button", { name: "New page" }));
    expect(screen.getByRole("textbox", { name: "Browser URL" })).toHaveFocus();
    expect(onNew).not.toHaveBeenCalled();
  });

  it("closes a page from its close button and from Delete", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Row onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: "Close Octant docs" }));
    expect(onClose).toHaveBeenLastCalledWith("a");
    screen.getByRole("tab", { name: "Example" }).focus();
    await user.keyboard("{Delete}");
    expect(onClose).toHaveBeenLastCalledWith("b");
  });

  it("stands only for a Browser with two or more pages, and not outside the side panel", () => {
    const { rerender } = render(<BrowserPageRow />);
    expect(screen.queryByRole("tablist")).toBeNull();
    rerender(
      <BrowserPagesContext.Provider
        value={{
          pages: [{ id: "a", title: "One" }],
          front: "a",
          onSelect: vi.fn(),
          onClose: vi.fn(),
          onNew: vi.fn(),
          keyboardInRow: { current: false },
          keyboardInAddress: { current: false },
          keyboardInSideBySide: { current: false },
        }}
      >
        <BrowserPageRow />
      </BrowserPagesContext.Provider>,
    );
    expect(screen.queryByRole("tablist")).toBeNull();
  });
});
