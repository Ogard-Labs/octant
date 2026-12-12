import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { KEYBINDINGS_STORAGE_KEY } from "../keybindings/useKeybindings";
import { ComposerSendKeySettings } from "./ComposerSendKeySettings";

afterEach(() => {
  localStorage.removeItem(KEYBINDINGS_STORAGE_KEY);
});

describe("Send with", () => {
  it("names the chord the person recorded for sending the other way", () => {
    localStorage.setItem(KEYBINDINGS_STORAGE_KEY, '{"composer-send-other":"Mod+Alt+Enter"}');
    const view = render(<ComposerSendKeySettings focused={false} />);
    expect(view.container.textContent).toMatch(/Ctrl\+Alt\+Enter sends the other way/);
    expect(view.container.textContent).not.toMatch(/Shift\+Enter sends the other way/);
  });
});
