import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { KEYBINDINGS_STORAGE_KEY } from "../keybindings/useKeybindings";
import { ComposerSendKeySettings } from "./ComposerSendKeySettings";

afterEach(() => {
  localStorage.removeItem(KEYBINDINGS_STORAGE_KEY);
});

describe("Send with", () => {
  it("names the recorded chord and what it does while a turn runs", () => {
    localStorage.setItem(KEYBINDINGS_STORAGE_KEY, '{"composer-send-other":"Mod+Alt+Enter"}');
    const view = render(<ComposerSendKeySettings focused={false} />);
    expect(view.container.textContent).toMatch(/Ctrl\+Alt\+Enter queues one message/);
    expect(view.container.textContent).not.toMatch(/Shift\+Enter queues one message/);
  });
});
