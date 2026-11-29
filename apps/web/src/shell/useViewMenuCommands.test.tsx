import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useViewMenuCommands } from "./useViewMenuCommands";

type ViewCommand = "toggle-sidebar" | "toggle-terminal" | "toggle-environment";

describe("the native View menu", () => {
  it("runs the sidebar's action and presses the Terminal and Environment tools, and shows the sidebar chord", () => {
    let send: ((command: ViewCommand) => void) | undefined;
    const unsubscribe = vi.fn();
    const setViewMenuShortcuts = vi.fn();
    const bridge = {
      subscribeViewMenuCommand: (listener: (command: ViewCommand) => void) => {
        send = listener;
        return unsubscribe;
      },
      setViewMenuShortcuts,
    };
    const actions = {
      toggleSidebar: vi.fn(),
      toggleTerminal: vi.fn(),
      toggleEnvironment: vi.fn(),
    };

    const { unmount } = renderHook(() => useViewMenuCommands(bridge, actions));
    send?.("toggle-sidebar");
    send?.("toggle-terminal");
    send?.("toggle-environment");

    expect(actions.toggleSidebar).toHaveBeenCalledOnce();
    expect(actions.toggleTerminal).toHaveBeenCalledWith(expect.any(HTMLElement));
    expect(actions.toggleEnvironment).toHaveBeenCalledWith(expect.any(HTMLElement));
    expect(setViewMenuShortcuts).toHaveBeenCalledWith({ "toggle-sidebar": "Mod+\\" });
    unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
