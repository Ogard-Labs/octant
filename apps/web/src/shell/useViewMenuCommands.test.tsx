import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useViewMenuCommands } from "./useViewMenuCommands";
import { KEYBINDINGS_STORAGE_KEY } from "../keybindings/useKeybindings";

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
    expect(setViewMenuShortcuts).toHaveBeenCalledWith({
      "toggle-sidebar": "Mod+\\",
      "toggle-terminal": "Mod+J",
    });
    unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("shows no terminal chord in the menu while another action holds it", () => {
    // The sidebar, listed first, rebound onto the terminal's chord keeps it.
    window.localStorage.setItem(
      KEYBINDINGS_STORAGE_KEY,
      JSON.stringify({ "toggle-sidebar": "Mod+J" }),
    );
    try {
      const setViewMenuShortcuts = vi.fn();
      const { unmount } = renderHook(() =>
        useViewMenuCommands(
          { subscribeViewMenuCommand: () => () => undefined, setViewMenuShortcuts },
          { toggleSidebar: vi.fn(), toggleTerminal: vi.fn(), toggleEnvironment: vi.fn() },
        ),
      );
      expect(setViewMenuShortcuts).toHaveBeenLastCalledWith({ "toggle-sidebar": "Mod+J" });
      unmount();
    } finally {
      window.localStorage.removeItem(KEYBINDINGS_STORAGE_KEY);
    }
  });

  it("the toggle chord hides the terminal and stops no shell", () => {
    const actions = {
      toggleSidebar: vi.fn(),
      toggleTerminal: vi.fn(),
      toggleEnvironment: vi.fn(),
    };
    const { unmount } = renderHook(() => useViewMenuCommands(undefined, actions));
    // It answers in a text field too, where it types nothing.
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      field.dispatchEvent(event);
      return event;
    };
    const chord = navigator.platform.startsWith("Mac") ? { metaKey: true } : { ctrlKey: true };

    const pressed = press({ key: "j", code: "KeyJ", ...chord });
    expect(pressed.defaultPrevented).toBe(true);
    expect(actions.toggleTerminal).toHaveBeenCalledOnce();
    expect(actions.toggleTerminal).toHaveBeenCalledWith(field);

    // A key the terminal already claimed and handled is not run twice.
    const claimed = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "j",
      code: "KeyJ",
      ...chord,
    });
    claimed.preventDefault();
    field.dispatchEvent(claimed);
    expect(actions.toggleTerminal).toHaveBeenCalledOnce();
    expect(actions.toggleSidebar).not.toHaveBeenCalled();
    expect(actions.toggleEnvironment).not.toHaveBeenCalled();
    field.remove();
    unmount();
  });
});
