import { expect, it } from "vitest";
import { destinationDrag } from "./destinationDrag";

it("uses the height of each crossed row and keeps the preview inside either end", () => {
  const heights = [48, 70, 48, 58];
  expect(destinationDrag(heights, 0, 34)).toEqual({ to: 0, offset: 34 });
  expect(destinationDrag(heights, 0, 35)).toEqual({ to: 1, offset: 35 });
  expect(destinationDrag(heights, 0, 96)).toEqual({ to: 2, offset: 96 });
  expect(destinationDrag(heights, 0, 400)).toEqual({ to: 3, offset: 176 });
  expect(destinationDrag(heights, 2, -34)).toEqual({ to: 2, offset: -34 });
  expect(destinationDrag(heights, 2, -37)).toEqual({ to: 1, offset: -37 });
  expect(destinationDrag(heights, 2, -400)).toEqual({ to: 0, offset: -118 });
});
