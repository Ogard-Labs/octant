import { describe, expect, it } from "vitest";
import { visuallyHiddenStyle } from "./shellCommandWiring";

describe("shell command wiring", () => {
  it("hides live announcements from layout while keeping them readable", () => {
    expect(visuallyHiddenStyle.position).toBe("absolute");
    expect(visuallyHiddenStyle.clipPath).toBe("inset(50%)");
  });
});
