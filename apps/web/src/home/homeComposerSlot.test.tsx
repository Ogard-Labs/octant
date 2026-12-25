import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setHomeComposerSlot, useHomeComposerSlot } from "./homeComposerSlot";

describe("Home's place for the composer", () => {
  it("is handed to the workspace while Home is open and taken back when it closes", () => {
    const { result } = renderHook(() => useHomeComposerSlot());
    expect(result.current).toBeNull();
    const place = document.createElement("div");
    act(() => setHomeComposerSlot(place));
    expect(result.current).toBe(place);
    act(() => setHomeComposerSlot(null));
    expect(result.current).toBeNull();
  });
});
