import { decodeCanvasBlock } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import { canvasBlockLabel } from "./canvasBlockLabel";
import { canvasFixture } from "./test-fixtures";

const base = { schemaVersion: canvasFixture.schemaVersion } as const;

describe("what a reader calls a block", () => {
  it("names a kind with no name of its own in sentence case, every hyphen a space", () => {
    const named = (block: unknown) => canvasBlockLabel(decodeCanvasBlock(block));
    expect(named({ ...base, blockId: "intro", kind: "rich-text", text: "Hi" })).toBe("Rich text");
    expect(
      named({ ...base, blockId: "facts", kind: "key-value", entries: [{ key: "A", value: 1 }] }),
    ).toBe("Key value");
    expect(named({ ...base, blockId: "rule", kind: "divider" })).toBe("Divider");
  });
});
