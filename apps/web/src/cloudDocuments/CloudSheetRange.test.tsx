import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { CloudSheetRange } from "./CloudSheetRange";

it.each([
  ["B3:C4", "one\ttwo"],
  ["B3:C4", "one\ttwo\nthree"],
  ["B3:C4", "one\ttwo\textra\nthree\tfour"],
  ["B3:C4", "one\ttwo\nextra\nthree\tfour"],
  ["B3:C4", "one\ttwo\r\nthree\tfour"],
  ["B4:B3", "two\none"],
  ["'Unclosed!A1:B1", "one\ttwo"],
  ["A1:A4097", "x\n".repeat(4096) + "x"],
])("keeps the text without guessed addresses for ambiguous range %s (case %#)", (anchor, text) => {
  render(<CloudSheetRange reading="Read only." title="Range" anchor={anchor} text={text} />);
  expect(screen.queryByRole("grid")).toBeNull();
  expect(screen.getByText(/range may be incomplete/)).toBeVisible();
  const region = screen.getByRole("region", { name: "Available range text" });
  expect(region.textContent).toBe(text);
  // The class that sets the tab stops, so its columns line up as the editor's do.
  expect(region).toHaveClass("cloud-document-cells");
});

it("retains an empty last row and an empty first column", () => {
  render(
    <CloudSheetRange
      reading="Read only."
      title="Range"
      anchor="AA123456:AB123457"
      text={"\tTRUE\n\t"}
    />,
  );
  expect(screen.getByRole("gridcell", { name: "AA123456 Empty cell" })).toBeVisible();
  expect(screen.getByRole("gridcell", { name: "AB123456 TRUE" })).toBeVisible();
  expect(screen.getByRole("gridcell", { name: "AA123457 Empty cell" })).toBeVisible();
  expect(screen.getByRole("gridcell", { name: "AB123457 Empty cell" })).toBeVisible();
});

it("reaches the last cell of a long range without fetching or mounting the whole column", async () => {
  const user = userEvent.setup();
  const text = "first\n" + "\n".repeat(4094) + "last";
  render(<CloudSheetRange reading="Read only." title="Range" anchor="Z101:Z4196" text={text} />);
  const grid = screen.getByRole("grid");
  expect(grid).toHaveAttribute("aria-rowcount", "4097");
  expect(screen.queryByRole("gridcell", { name: "Z4196 last" })).toBeNull();
  await user.click(screen.getByRole("gridcell", { name: "Z101 first" }));
  await user.keyboard("{PageDown}");
  expect(screen.getByRole("gridcell", { name: "Z111 Empty cell" })).toHaveFocus();
  await user.keyboard("{Control>}{End}{/Control}");
  expect(screen.getByRole("gridcell", { name: "Z4196 last" })).toHaveFocus();
  expect(screen.getByRole("region", { name: "Cell Z4196 contents" })).toHaveTextContent("last");
  await user.keyboard("{Control>}{Home}{/Control}");
  expect(screen.getByRole("gridcell", { name: "Z101 first" })).toHaveFocus();
});
