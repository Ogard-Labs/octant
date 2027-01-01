import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DotColumns } from "./DotColumns";
import { DOT_GRID_FINE } from "./dotBar";

const { pitch } = DOT_GRID_FINE;
/** As wide as so many columns. */
const wide = (columns: number) => columns * pitch - 1;

/** How many rows of dots each column of a path has, from the top row that is there. */
function heights(path: Element | null | undefined, columns: number): ReadonlyArray<number> {
  const top = Array.from({ length: columns }, () => 0);
  for (const [, x, y] of (path?.getAttribute("d") ?? "").matchAll(/M(\d+) (-\d+)h/gu)) {
    const column = Number(x) / pitch;
    top[column] = Math.max(top[column] ?? 0, -Number(y) / pitch);
  }
  return top;
}

describe("a small chart in columns of dots", () => {
  it("spreads few readings over the whole width", () => {
    const { container } = render(<DotColumns max={4} rows={4} values={[4, 1]} width={wide(6)} />);
    expect(heights(container.querySelector("path"), 6)).toEqual([4, 4, 4, 1, 1, 1]);
  });

  it("keeps the highest reading of those that share a column, so no spike falls out", () => {
    const { container } = render(
      <DotColumns max={4} rows={4} values={[0, 4, 0, 0, 1, 2]} width={wide(3)} />,
    );
    expect(heights(container.querySelector("path"), 3)).toEqual([4, 0, 2]);
  });

  it("hangs a second reading from the line on the same scale", () => {
    const { container } = render(
      <DotColumns below={[1, 2]} max={4} rows={4} values={[4, 0]} width={wide(2)} />,
    );
    const below = container.querySelector(".dot-columns__below");
    expect(heights(below, 2)).toEqual([1, 2]);
    expect(below?.getAttribute("transform")).toContain("scale(1 -1)");
    expect(container.querySelector("svg")).toHaveAttribute("height", String(2 * 4 * pitch + 1));
  });

  it("tells whoever holds it which reading the pointer is at, and when it leaves", () => {
    const onRead = vi.fn();
    const { container } = render(
      <DotColumns max={4} onRead={onRead} rows={4} values={[0, 4, 0, 0, 1, 2]} width={wide(3)} />,
    );
    const chart = container.firstElementChild as HTMLElement;
    fireEvent.pointerMove(chart, { clientX: 1 });
    // The first column stands for the first two readings and shows the second.
    expect(onRead).toHaveBeenLastCalledWith(1);
    fireEvent.pointerMove(chart, { clientX: 2 * pitch });
    expect(onRead).toHaveBeenLastCalledWith(5);
    fireEvent.pointerLeave(chart);
    expect(onRead).toHaveBeenLastCalledWith(undefined);
  });

  it("marks the column of the reading that is read out", () => {
    const { container } = render(
      <DotColumns max={4} read={1} rows={4} values={[1, 4]} width={wide(6)} />,
    );
    expect(container.querySelector(".dot-columns__read")).toHaveAttribute("x", String(3 * pitch));
  });

  it("is a picture with a name where it has one, and decoration otherwise", () => {
    const { container } = render(
      <>
        <DotColumns label="Processor use" max={1} rows={2} values={[1]} width={30} />
        <DotColumns max={1} rows={2} values={[1]} width={30} />
      </>,
    );
    expect(screen.getByRole("img", { name: "Processor use" })).toBeInTheDocument();
    expect(container.lastElementChild).toHaveAttribute("aria-hidden", "true");
  });
});
