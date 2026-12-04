import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { isApplePlatform } from "../platform";
import { useThreadSearchShortcut } from "./useThreadSearchShortcut";

function Shortcut(props: { readonly onSearch: () => void }) {
  useThreadSearchShortcut(props.onSearch);
  return (
    <>
      <textarea aria-label="Prompt" />
      <div className="monaco-editor">
        <textarea aria-label="Editor" />
      </div>
    </>
  );
}

function press(key: string, target: EventTarget, modifiers: { shift: boolean }): KeyboardEvent {
  const apple = isApplePlatform();
  const event = new KeyboardEvent("keydown", {
    key,
    metaKey: apple,
    ctrlKey: !apple,
    shiftKey: modifiers.shift,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe("the thread search shortcut", () => {
  it("searches on Mod+Shift+K from the prompt and leaves Mod+K to the command palette", () => {
    const onSearch = vi.fn();
    const view = render(<Shortcut onSearch={onSearch} />);

    const event = press("K", view.getByLabelText("Prompt"), { shift: true });
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);

    press("k", view.getByLabelText("Prompt"), { shift: false });
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it("leaves the chord to the code editor, which deletes a line with it", () => {
    const onSearch = vi.fn();
    const view = render(<Shortcut onSearch={onSearch} />);
    const event = press("K", view.getByLabelText("Editor"), { shift: true });
    expect(onSearch).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});
