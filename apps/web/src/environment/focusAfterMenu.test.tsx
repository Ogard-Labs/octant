import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusAfterMenu } from "./focusAfterMenu";

describe("focus after a menu's choice", () => {
  let field: HTMLInputElement;
  beforeEach(() => {
    vi.useFakeTimers();
    field = document.body.appendChild(document.createElement("input"));
  });
  afterEach(() => {
    vi.useRealTimers();
    field.remove();
  });

  it("goes to what the choice opened once the menu has given focus back", () => {
    const settled = vi.fn();
    focusAfterMenu(() => field, settled);
    expect(field).not.toHaveFocus();
    vi.runAllTimers();
    expect(field).toHaveFocus();
    expect(settled).toHaveBeenCalledOnce();
  });

  it("stays with a person who has pressed something else by then", () => {
    const settled = vi.fn();
    focusAfterMenu(() => field, settled);
    window.dispatchEvent(new Event("pointerdown"));
    vi.runAllTimers();
    expect(field).not.toHaveFocus();
    expect(settled).toHaveBeenCalledOnce();
  });

  it("says nothing when it is called off", () => {
    const settled = vi.fn();
    focusAfterMenu(() => field, settled)();
    vi.runAllTimers();
    window.dispatchEvent(new Event("pointerdown"));
    expect(field).not.toHaveFocus();
    expect(settled).not.toHaveBeenCalled();
  });
});
