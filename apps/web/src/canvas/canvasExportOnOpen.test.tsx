import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askForExportOnOpen, useExportOnOpen } from "./canvasExportOnOpen";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("lets the ask lapse when the artifact never loads, so no dialog opens unasked later", () => {
  const { result } = renderHook(() => useExportOnOpen("one"));
  act(() => askForExportOnOpen("one"));
  expect(result.current).toBe(true);
  act(() => vi.advanceTimersByTime(60_000));
  expect(result.current).toBe(false);
});
