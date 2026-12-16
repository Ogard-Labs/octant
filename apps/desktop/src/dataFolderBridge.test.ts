import { describe, expect, it } from "vitest";
import { decodeDataFolderChoice, decodeDataFolderMoveStart } from "./dataFolderBridge";

describe("Data folder answers a window receives", () => {
  it("passes the command-line service refusal through, so Settings can say what to do", () => {
    expect(decodeDataFolderChoice({ kind: "refused", reason: "named-by-service" })).toEqual({
      kind: "refused",
      reason: "named-by-service",
    });
    expect(decodeDataFolderMoveStart({ kind: "refused", reason: "named-by-service" })).toEqual({
      kind: "refused",
      reason: "named-by-service",
    });
  });

  it("refuses a reason the contract does not name", () => {
    expect(() => decodeDataFolderChoice({ kind: "refused", reason: "toString" })).toThrow(
      TypeError,
    );
    expect(() => decodeDataFolderMoveStart({ kind: "refused", reason: "busy" })).toThrow(TypeError);
  });
});
