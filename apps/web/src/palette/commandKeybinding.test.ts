import { describe, expect, it } from "vitest";
import { keybindingActionForCommand } from "./commandKeybinding";

describe("keybindingActionForCommand", () => {
  it("keeps the saved thread and coordinator shortcuts on their own commands", () => {
    expect(keybindingActionForCommand("thread:new")).toBe("new-thread");
    expect(keybindingActionForCommand("thread:new:coordinator")).toBe("new-coordinator");
    for (const mode of ["chat", "work", "code"]) {
      expect(keybindingActionForCommand(`thread:new:${mode}`)).toBeUndefined();
    }
  });

  it("maps a command that shares a user-bindable chord", () => {
    expect(keybindingActionForCommand("workspace:zen-mode")).toBe("zen-mode");
    expect(keybindingActionForCommand("code:file-search")).toBe("code-file-search");
    expect(keybindingActionForCommand("thread:search")).toBe("thread-search");
    expect(keybindingActionForCommand("destination:home")).toBe("home");
  });

  it("leaves navigation commands without a badge", () => {
    expect(keybindingActionForCommand("settings:open")).toBeUndefined();
  });
});
