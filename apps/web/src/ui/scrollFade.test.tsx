import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { scrollFadeInlineRef, scrollFadeRef } from "./scrollFade";

/** jsdom lays nothing out, so a box is given the sizes a browser would read. */
function size(box: HTMLElement, sizes: Partial<Record<keyof HTMLElement, number>>) {
  for (const [name, value] of Object.entries(sizes)) {
    Object.defineProperty(box, name, { configurable: true, value, writable: true });
  }
  fireEvent.scroll(box);
}

it("names the edges a list continues past, and none it has reached", () => {
  render(<ul aria-label="Changes" ref={scrollFadeRef} />);
  const list = screen.getByRole("list", { name: "Changes" });
  expect(list).not.toHaveAttribute("data-more");

  size(list, { clientHeight: 100, scrollHeight: 300, scrollTop: 0 });
  expect(list).toHaveAttribute("data-more", "end");
  size(list, { scrollTop: 80 });
  expect(list).toHaveAttribute("data-more", "both");
  size(list, { scrollTop: 200 });
  expect(list).toHaveAttribute("data-more", "start");
  size(list, { scrollHeight: 100, scrollTop: 0 });
  expect(list).not.toHaveAttribute("data-more");
});

it("reads the width of a sheet, and reads it again when its content changes", async () => {
  render(<pre aria-label="Range" ref={scrollFadeInlineRef} role="region" />);
  const range = screen.getByRole("region", { name: "Range" });
  Object.defineProperty(range, "clientWidth", { value: 100 });
  Object.defineProperty(range, "scrollWidth", {
    get: () => (range.textContent === "" ? 100 : 240),
  });
  expect(range).not.toHaveAttribute("data-more");

  await act(async () => {
    range.textContent = "Region\tUnits";
    await Promise.resolve();
  });
  expect(range).toHaveAttribute("data-more", "end");
});

it("leaves the strip a scrollbar takes out of the fade", () => {
  render(<pre aria-label="Range" ref={scrollFadeInlineRef} role="region" />);
  const range = screen.getByRole("region", { name: "Range" });
  const bars = () =>
    ["x", "y"].map((side) => range.style.getPropertyValue(`--scroll-fade-bar-${side}`));

  // A hairline on each side of the box, and an 11px scrollbar at its right.
  size(range, { clientHeight: 98, clientLeft: 1, clientTop: 1, clientWidth: 287 });
  size(range, { offsetHeight: 100, offsetWidth: 300, scrollWidth: 700 });
  expect(range).toHaveAttribute("data-more", "end");
  expect(bars()).toEqual(["11px", "0px"]);

  // Where the system floats its scrollbars, the content keeps the whole box.
  size(range, { clientWidth: 298 });
  expect(bars()).toEqual(["0px", "0px"]);
});
