import { describe, expect, it } from "vitest";
import { isScratchProject } from "./scratchProject";

describe("private Project classification", () => {
  it.each(["work", "code"] as const)(
    "keeps %s scratch folders out of reusable Project lists until promotion",
    (type) => {
      expect(isScratchProject({ type, origin: "scratch" })).toBe(true);
      expect(isScratchProject({ type, origin: "default-folder" })).toBe(false);
      expect(isScratchProject({ type })).toBe(false);
    },
  );
});
