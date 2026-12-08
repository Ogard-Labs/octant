import { describe, expect, it, vi } from "vitest";
import { mount } from "./xtermRuntime";

/**
 * These run the real terminal engine: whether a key becomes bytes for the shell
 * is the engine's decision, so a stub could only repeat what the code asks of it.
 */
function stubMatchMedia(): void {
  // jsdom has no media queries; the engine asks for the pixel ratio on open.
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }),
  });
}

function mounted(interceptKey?: (event: KeyboardEvent) => boolean) {
  stubMatchMedia();
  const host = document.createElement("div");
  document.body.append(host);
  const onData = vi.fn();
  const session = mount(host, {
    interactive: true,
    onData,
    onResize: vi.fn(),
    output: "",
    ...(interceptKey === undefined ? {} : { interceptKey }),
  });
  const input = host.querySelector("textarea");
  if (input === null) throw new Error("The terminal did not open its input.");
  const press = (init: KeyboardEventInit & { key: string }) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    input.dispatchEvent(event);
    return event;
  };
  return { host, input, onData, press, session };
}

describe("terminal keyboard", () => {
  it("sends an ordinary Tab, Shift+Tab and Escape to the shell", () => {
    const { host, onData, press, session } = mounted(() => false);

    press({ key: "Tab", code: "Tab", keyCode: 9 });
    press({ key: "Tab", code: "Tab", keyCode: 9, shiftKey: true });
    press({ key: "Escape", code: "Escape", keyCode: 27 });

    expect(onData.mock.calls.map(([data]) => data)).toEqual(["\t", "\u001b[Z", "\u001b"]);
    session.dispose();
    host.remove();
  });

  it("sends nothing to the shell for a key the app claims", () => {
    const claimed = (event: KeyboardEvent) => event.key === "Escape" && event.metaKey;
    const { host, onData, press, session } = mounted(claimed);

    press({ key: "Escape", code: "Escape", keyCode: 27, metaKey: true });
    expect(onData).not.toHaveBeenCalled();

    press({ key: "Escape", code: "Escape", keyCode: 27 });
    expect(onData).toHaveBeenCalledWith("\u001b");
    session.dispose();
    host.remove();
  });

  /** Output the engine has parsed, proven by its answer to a question written after it. */
  async function written(
    session: ReturnType<typeof mounted>["session"],
    onData: ReturnType<typeof vi.fn>,
    text: string,
  ) {
    onData.mockClear();
    session.appendOutput?.(`${text}\u001b[5n`);
    await vi.waitFor(() => expect(onData).toHaveBeenCalledWith("\u001b[0n"));
    onData.mockClear();
  }

  it("Shift+Enter reaches a program that asked for modified keys, and a plain shell still gets Enter", async () => {
    const { host, onData, press, session } = mounted(() => false);
    const shiftEnter = () => press({ key: "Enter", code: "Enter", keyCode: 13, shiftKey: true });

    shiftEnter();
    expect(onData.mock.calls.map(([data]) => data)).toEqual(["\r"]);

    // The program asks what the terminal does, then pushes the first level.
    onData.mockClear();
    session.appendOutput?.("\u001b[?u");
    await vi.waitFor(() => expect(onData).toHaveBeenCalledWith("\u001b[?0u"));
    await written(session, onData, "\u001b[>1u");
    shiftEnter();
    press({ key: "Enter", code: "Enter", keyCode: 13 });
    press({ key: "Escape", code: "Escape", keyCode: 27 });
    expect(onData.mock.calls.map(([data]) => data)).toEqual(["\u001b[13;2u", "\r", "\u001b[27u"]);

    // On exit it pops its flags, and the shell gets the legacy bytes again.
    await written(session, onData, "\u001b[<u");
    shiftEnter();
    expect(onData.mock.calls.map(([data]) => data)).toEqual(["\r"]);
    session.dispose();
    host.remove();
  });

  it("a program that asked for modified keys gets a shifted symbol by its key, and Control+Shift+V still pastes", async () => {
    const { host, onData, press, session } = mounted(() => false);
    await written(session, onData, "\u001b[>1u");

    // Off Apple hardware Control+Shift+V is the terminal's paste; the press
    // stays with the browser, which pastes, and the program reads nothing.
    const paste = press({ key: "V", code: "KeyV", keyCode: 86, ctrlKey: true, shiftKey: true });
    expect(paste.defaultPrevented).toBe(false);
    expect(onData).not.toHaveBeenCalled();

    press({ key: "@", code: "Digit2", keyCode: 50, ctrlKey: true, shiftKey: true });
    expect(onData.mock.calls.map(([data]) => data)).toEqual(["\u001b[50;6u"]);
    session.dispose();
    host.remove();
  });

  it("an emoji takes two cells", async () => {
    const { host, onData, session } = mounted(() => false);
    await written(session, onData, "\u{1F600}x");
    // The cursor stands after the emoji's two cells and the x.
    session.appendOutput?.("\u001b[6n");
    await vi.waitFor(() => expect(onData).toHaveBeenCalledWith("\u001b[1;4R"));
    session.dispose();
    host.remove();
  });
});
