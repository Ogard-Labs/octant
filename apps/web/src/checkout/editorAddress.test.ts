import { describe, expect, it } from "vitest";
import { editorAddress } from "./editorAddress";

describe("a file's address in the editor", () => {
  it("ends as a .tsx file does, or every element in it reads as a mistake", () => {
    expect(editorAddress("octant-code://checkout/file", "src/Button.tsx")).toBe(
      "octant-code://checkout/file.tsx",
    );
    expect(editorAddress("octant-code://checkout/file", "src/BUTTON.TSX")).toBe(
      "octant-code://checkout/file.tsx",
    );
  });

  it("says nothing of any other file", () => {
    for (const path of ["src/index.ts", "src/view.jsx", "secret.tsx.enc", "README.md"]) {
      expect(editorAddress("octant-code://checkout/file", path)).toBe(
        "octant-code://checkout/file",
      );
    }
  });
});
