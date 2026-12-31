import { act, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterPress, useAfterPress } from "./afterPress";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  // No test leaves the pointer down for the next one.
  fireEvent.pointerCancel(document.body);
  act(() => vi.runAllTimers());
  vi.useRealTimers();
});

const finish = () => act(() => vi.runAllTimers());

describe("what waits for a press to end", () => {
  it("runs at once when nothing is pressed", () => {
    const run = vi.fn();
    afterPress(run);
    expect(run).toHaveBeenCalledOnce();
  });

  it("runs after the click, so the button that was pressed gets it first", () => {
    const said: string[] = [];
    const button = document.createElement("button");
    button.addEventListener("click", () => said.push("the button's own work"));
    document.body.append(button);
    // Listening starts with the first question, as a mounted box asks it.
    afterPress(() => undefined);
    fireEvent.pointerDown(button);
    afterPress(() => said.push("the layout"));
    expect(said).toEqual([]);
    fireEvent.pointerUp(button);
    expect(said).toEqual([]);
    fireEvent.click(button);
    finish();
    expect(said).toEqual(["the button's own work", "the layout"]);
    button.remove();
  });

  it.each([
    ["a drag that ends without a click", () => fireEvent.pointerUp(document.body)],
    [
      "a press that opens a menu, whose end never comes",
      () => fireEvent.contextMenu(document.body),
    ],
    ["a press the system takes over", () => fireEvent.pointerCancel(document.body)],
  ])("runs after %s", (_name, end) => {
    const run = vi.fn();
    afterPress(() => undefined);
    fireEvent.pointerDown(document.body);
    afterPress(run);
    end();
    finish();
    expect(run).toHaveBeenCalledOnce();
  });

  it("can be called off", () => {
    const run = vi.fn();
    afterPress(() => undefined);
    fireEvent.pointerDown(document.body);
    const callOff = afterPress(run);
    callOff();
    fireEvent.pointerUp(document.body);
    finish();
    expect(run).not.toHaveBeenCalled();
  });
});

describe("a value that follows but never moves under a pressed pointer", () => {
  it("changes at once from the keyboard, and once the press has ended from the pointer", () => {
    const before = vi.fn();
    const { result, rerender } = renderHook(({ value }) => useAfterPress(value, before), {
      initialProps: { value: "whole" },
    });
    rerender({ value: "line" });
    expect(result.current).toBe("line");
    expect(before).toHaveBeenLastCalledWith("line");

    fireEvent.pointerDown(document.body);
    rerender({ value: "whole" });
    expect(result.current).toBe("line");
    expect(before).toHaveBeenCalledOnce();
    fireEvent.pointerUp(document.body);
    finish();
    expect(result.current).toBe("whole");
    expect(before).toHaveBeenLastCalledWith("whole");
  });

  it("stays as it was when the value came back during the press", () => {
    const before = vi.fn();
    const { result, rerender } = renderHook(({ value }) => useAfterPress(value, before), {
      initialProps: { value: 1 },
    });
    fireEvent.pointerDown(document.body);
    rerender({ value: 2 });
    rerender({ value: 1 });
    fireEvent.pointerUp(document.body);
    finish();
    expect(result.current).toBe(1);
    expect(before).not.toHaveBeenCalled();
  });
});
