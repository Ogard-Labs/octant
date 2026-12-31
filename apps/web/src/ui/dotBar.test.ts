import { describe, expect, it } from "vitest";
import {
  DOT_GRID,
  DOT_GRID_FINE,
  DOT_OPEN_END_ROWS,
  dotBarPath,
  dotColumnsPath,
  dotOpenEndPath,
  dotRows,
} from "./dotBar";

/** The squares of a path, as the column each stands in and its row from the foot. */
function squares(path: string, pitch: number): ReadonlyArray<readonly [number, number]> {
  return [...path.matchAll(/M(-?\d+) (-?\d+)h/gu)].map(
    ([, x, y]) => [Number(x) / pitch, -Number(y) / pitch - 1] as const,
  );
}

const inRow = (path: string, pitch: number, row: number) =>
  squares(path, pitch).filter(([, at]) => at === row).length;

describe("the dots of a bar", () => {
  it("gives anything at all a row, and nothing none", () => {
    expect(dotRows(0, 40)).toBe(0);
    expect(dotRows(0.0001, 40)).toBe(1);
    expect(dotRows(0.5, 40)).toBe(20);
    expect(dotRows(3, 40)).toBe(40);
  });

  it("is whole where its value is read and thins out towards its foot", () => {
    const drawn = squares(dotBarPath(DOT_GRID, 20, 8), DOT_GRID.pitch);
    expect(drawn.filter(([, row]) => row === 19)).toHaveLength(8);
    // The squares repeat every four rows, so how much is there is read four at a time.
    const bands = Array.from(
      { length: 5 },
      (_, band) => drawn.filter(([, row]) => Math.floor(row / 4) === band).length / 32,
    );
    expect(bands).toEqual([...bands].sort((one, two) => one - two));
    expect(bands[0]).toBeLessThan(0.4);
    expect(bands[4]).toBeGreaterThan(0.9);
  });

  it("draws a bar too narrow to thin out whole", () => {
    expect(squares(dotBarPath(DOT_GRID_FINE, 10, 2), DOT_GRID_FINE.pitch)).toHaveLength(20);
  });

  it("stands every square on whole pixels", () => {
    expect(dotBarPath(DOT_GRID, 7, 5)).not.toMatch(/\d\.\d/u);
  });

  it("dissolves upwards where nobody knows how far a bar goes", () => {
    const path = dotOpenEndPath(DOT_GRID, 4);
    const [foot, top] = [0, DOT_OPEN_END_ROWS - 1].map((row) => inRow(path, DOT_GRID.pitch, row));
    expect(foot).toBeGreaterThan(top ?? 0);
    expect(top).toBeGreaterThan(0);
  });
});

describe("the dots of columns side by side", () => {
  const { pitch } = DOT_GRID_FINE;

  it("makes each column as tall as its reading", () => {
    const drawn = squares(dotColumnsPath(DOT_GRID_FINE, [1, 0, 3], 20), pitch);
    const top = (column: number) =>
      Math.max(0, ...drawn.filter(([at]) => at === column).map(([, row]) => row + 1));
    expect([top(0), top(1), top(2)]).toEqual([1, 0, 3]);
  });

  it("keeps a short spike whole where it stands up out of what is around it", () => {
    const low = Array.from({ length: 12 }, () => 4);
    const drawn = squares(dotColumnsPath(DOT_GRID_FINE, [...low, 16, ...low], 20), pitch);
    const spike = drawn.filter(([column, row]) => column === 12 && row >= 4);
    expect(spike).toHaveLength(12);
  });

  it("thins out only where there is height to do it over", () => {
    const heights = Array.from({ length: 10 }, () => 6);
    expect(squares(dotColumnsPath(DOT_GRID_FINE, heights, 6), pitch)).toHaveLength(60);
    expect(squares(dotColumnsPath(DOT_GRID_FINE, heights, 20), pitch).length).toBeLessThan(60);
  });

  it("draws nothing for no readings", () => {
    expect(dotColumnsPath(DOT_GRID_FINE, [], 20)).toBe("");
    expect(dotColumnsPath(DOT_GRID_FINE, [0, 0], 20)).toBe("");
  });
});
