import { describe, expect, it } from "vitest";
import { laneLine } from "./connectionLines";

describe("laneLine", () => {
  it("runs straight between two places at the same height", () => {
    expect(laneLine({ x: 0, y: 20 }, 40, { x: 80, y: 20 })).toBe("M0 20H80");
  });

  it("turns into its lane and out of it again, down or up", () => {
    expect(laneLine({ x: 0, y: 0 }, 40, { x: 80, y: 60 })).toBe(
      "M0 0H32Q40 0 40 8V52Q40 60 48 60H80",
    );
    expect(laneLine({ x: 0, y: 60 }, 40, { x: 80, y: 0 })).toBe(
      "M0 60H32Q40 60 40 52V8Q40 0 48 0H80",
    );
  });

  it("rounds no more than there is room for", () => {
    expect(laneLine({ x: 0, y: 0 }, 40, { x: 80, y: 6 })).toBe("M0 0H37Q40 0 40 3V3Q40 6 43 6H80");
  });
});
