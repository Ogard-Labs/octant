import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { CloudSheetRange } from "./CloudSheetRange";
import { useSheetRangeEdit } from "./useSheetRangeEdit";

const original = "North\t1\nSouth\t2\nWest\t";

function Range(props: { readonly held?: boolean }) {
  const [text, setText] = useState(original);
  const { editing, refusal } = useSheetRangeEdit({
    anchor: "B3:C5",
    text,
    original,
    word: "Was",
    held: props.held === true,
    onChange: setText,
  });
  return (
    <>
      <CloudSheetRange anchor="B3:C5" editing={editing} text={text} />
      <button type="button">After</button>
      <output>{text}</output>
      <p role="alert">{refusal}</p>
    </>
  );
}

function setup() {
  const user = userEvent.setup();
  const view = render(<Range />);
  const cell = (name: string | RegExp) => screen.getByRole("gridcell", { name });
  const text = () => screen.getByRole("status").textContent;
  const field = () => screen.queryByRole("textbox", { name: /^Edit cell/ });
  return { user, view, cell, text, field };
}

/** Copies or cuts at the focused cell, where a browser sends the event with no text selected. */
function taken(kind: "copy" | "cut") {
  let copied: string | undefined;
  const clipboardData = { setData: (_: string, value: string) => (copied = value) };
  fireEvent[kind](document.activeElement ?? document.body, { clipboardData });
  return copied;
}

describe("editing an opened range", () => {
  it("replaces a cell with the character typed, and Escape puts the text and the focus back", async () => {
    const { user, cell, text, field } = setup();
    await user.click(cell("B3 North"));
    await user.keyboard("N");
    expect(screen.getByRole("textbox", { name: "Edit cell B3" })).toHaveValue("N");
    await user.keyboard("ord{Escape}");
    expect(field()).toBeNull();
    expect(cell("B3 North")).toHaveFocus();
    expect(text()).toBe(original);
    // Option types a character on a Mac; a command never does.
    await user.keyboard("{Meta>}k{/Meta}{Control>}k{/Control}");
    expect(field()).toBeNull();
  });

  it.each([{ key: "Dead" }, { key: "Process" }, { key: "n", keyCode: 229 }])(
    "opens a cell for text that is composed, and leaves it as it was when none came ($key)",
    async (press) => {
      const { user, cell, text, field } = setup();
      await user.click(cell("B3 North"));
      // Not cancelled, so the composition goes on in the field.
      expect(fireEvent.keyDown(cell("B3 North"), press)).toBe(true);
      expect(field()).toHaveFocus();
      expect(field()).toHaveValue("North");
      await user.click(cell("B4 South"));
      expect(text()).toBe(original);
      await user.click(cell("B3 North"));
      fireEvent.keyDown(cell("B3 North"), press);
      // What is typed takes the place of what the cell held.
      await user.keyboard("é{Enter}");
      expect(cell("B3 é, was North")).toBeVisible();
    },
  );

  it("writes downwards with Enter and sideways with Tab, and stops at the edges", async () => {
    const { user, cell, text, field } = setup();
    await user.click(cell("B4 South"));
    await user.keyboard("{Enter}ern{Enter}");
    expect(cell("B4 Southern, was South")).toBeVisible();
    expect(cell("B5 West")).toHaveFocus();
    await user.keyboard("{F2}ern{Enter}");
    // The last row: the cell keeps the focus, and nothing is added under it.
    expect(cell("B5 Western, was West")).toHaveFocus();
    await user.keyboard("{Enter}{Tab}");
    expect(cell("C5 Empty cell")).toHaveFocus();
    await user.keyboard("3.10{Tab}");
    expect(field()).toBeNull();
    expect(cell("C5 3.10, was empty")).toHaveFocus();
    expect(text()).toBe("North\t1\nSouthern\t2\nWestern\t3.10");
    await user.keyboard("4{Shift>}{Tab}{/Shift}");
    expect(cell(/^B5/)).toHaveFocus();
    // Outside a field Tab leaves the table, and Shift+Tab goes to the bar.
    await user.tab();
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    expect(screen.getByRole("textbox", { name: "Cell B5 contents" })).toHaveFocus();
  });

  it("writes the open cell when the person presses somewhere else", async () => {
    const { user, cell, text } = setup();
    await user.dblClick(cell("C3 1"));
    await user.keyboard("0");
    await user.click(cell("B5 West"));
    expect(cell("B5 West")).toHaveFocus();
    expect(text()).toBe("North\t10\nSouth\t2\nWest\t");
  });

  it("empties, copies, cuts and fills a selection, each as one step", async () => {
    const { user, cell, text } = setup();
    await user.click(cell("B4 South"));
    await user.keyboard("{Shift>}{ArrowRight}{ArrowDown}{/Shift}");
    // The addresses are the sheet's own, not the table's.
    expect(screen.getByText("B4:C5")).toBeVisible();
    expect(taken("copy")).toBe("South\t2\nWest\t");
    await user.keyboard("{Delete}");
    expect(text()).toBe("North\t1\n\t\n\t");
    await user.keyboard("{Control>}z{/Control}");
    expect(text()).toBe(original);
    expect(cell("B4 South")).toHaveFocus();
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(text()).toBe("North\t1\n\t\n\t");
    await user.keyboard("{Control>}z{/Control}{Control>}a{/Control}");
    expect(taken("cut")).toBe(original);
    expect(text()).toBe("\t\n\t\n\t");
    await user.paste("=A1");
    expect(text()).toBe("=A1\t=A1\n=A1\t=A1\n=A1\t=A1");
    await user.keyboard("{Control>}z{/Control}{Control>}z{/Control}");
    expect(text()).toBe(original);
  });

  it("pastes back what was cut here, quotation marks and apostrophes too", async () => {
    const { user, cell, text } = setup();
    await user.click(cell("B3 North"));
    await user.paste('"Big\n\'- size 5"');
    // Not a block from here, so its quotes may hold one cell together.
    expect(text()).toBe(original);
    for (const value of ['"Big', "'- size 5\""]) await user.keyboard(value + "{Enter}");
    await user.click(cell(/^B3/));
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    const before = text();
    const cut = taken("cut") ?? "";
    expect(cut).toBe('"Big\n\'- size 5"');
    expect(text()).toBe("\t1\n\t2\nWest\t");
    // Windows hands the same text back with its own line ends.
    await user.paste(cut.replaceAll("\n", "\r\n"));
    expect(text()).toBe(before);
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
  });

  it("edits a long value in the bar, on one line until it has the caret", async () => {
    const { user, cell, text } = setup();
    await user.click(cell("B3 North"));
    const bar = screen.getByRole("textbox", { name: "Cell B3 contents" });
    await user.type(bar, " and\teast");
    expect(text()).toBe(original);
    await user.keyboard("{Escape}");
    expect(bar).toHaveValue("North");
    expect(cell("B3 North")).toHaveFocus();
    await user.type(bar, "ern{Enter}");
    expect(cell("B3 Northern, was North")).toBeVisible();
    expect(cell("B4 South")).toHaveFocus();
  });

  it("keeps what is being typed when the table is held under the person", async () => {
    const { user, view, cell, text, field } = setup();
    await user.click(cell("B3 North"));
    await user.keyboard("Nord");
    view.rerender(<Range held />);
    expect(field()).toBeNull();
    expect(text()).toBe("Nord\t1\nSouth\t2\nWest\t");
    view.rerender(<Range />);
    await user.type(screen.getByRole("textbox", { name: "Cell B3 contents" }), "en");
    view.rerender(<Range held />);
    expect(text()).toBe("Norden\t1\nSouth\t2\nWest\t");
  });

  it("refuses a change that would take the range past its limit, and keeps the typing", async () => {
    const { user, cell, text } = setup();
    await user.click(cell("B3 North"));
    await user.paste("x".repeat(65_000));
    const before = text();
    await user.click(cell("B4 South"));
    await user.paste("y".repeat(600));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Nothing was changed. This range can't hold more text.",
    );
    expect(text()).toBe(before);
  });
});
