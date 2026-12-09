import { resolveKeybindings } from "@octant/domain";
import { describe, expect, it } from "vitest";
import {
  composerEnterIntent,
  composerSendHints,
  pressesComposerChord,
  readComposerSendKey,
  sendNeedsMod,
  writeComposerSendKey,
  type ComposerKeyEvent,
} from "./composerSendKey";

const enter = (
  modifiers: { meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean } = {},
  composing = false,
): ComposerKeyEvent => ({
  key: "Enter",
  metaKey: modifiers.meta === true,
  ctrlKey: modifiers.ctrl === true,
  shiftKey: modifiers.shift === true,
  altKey: modifiers.alt === true,
  nativeEvent: { isComposing: composing },
});

const apple = true;
const defaults = resolveKeybindings({}, apple);

describe("the composer's send key", () => {
  it("Enter sends by default, also when storage is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(readComposerSendKey(blocked)).toBe("enter");
    expect(readComposerSendKey({ getItem: () => "something-else" })).toBe("enter");
    expect(composerEnterIntent(enter(), "enter", "hi", apple, defaults)).toBe("send");
    expect(composerEnterIntent(enter({ shift: true }), "enter", "hi", apple, defaults)).toBe(
      undefined,
    );
    expect(composerEnterIntent(enter({ meta: true }), "enter", "hi", apple, defaults)).toBe(
      "send-other",
    );
  });

  it("keeps a choice the browser would not store for this window", () => {
    const refusing = {
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    writeComposerSendKey("mod-enter", refusing);
    expect(readComposerSendKey({ getItem: () => null })).toBe("mod-enter");
    writeComposerSendKey("enter", { setItem: () => undefined });
    expect(readComposerSendKey({ getItem: () => null })).toBe("enter");
  });

  it("with ⌘↩ always, Enter breaks the line, ⌘↩ sends and ⌘⇧↩ is the other send", () => {
    for (const value of ["one line", "two\nlines"]) {
      expect(composerEnterIntent(enter(), "mod-enter", value, apple, defaults)).toBeUndefined();
      expect(
        composerEnterIntent(enter({ shift: true }), "mod-enter", value, apple, defaults),
      ).toBeUndefined();
      expect(composerEnterIntent(enter({ meta: true }), "mod-enter", value, apple, defaults)).toBe(
        "send",
      );
      expect(
        composerEnterIntent(
          enter({ meta: true, shift: true }),
          "mod-enter",
          value,
          apple,
          defaults,
        ),
      ).toBe("send-other");
    }
    // Control stands for Mod off Apple hardware.
    expect(
      composerEnterIntent(
        enter({ ctrl: true }),
        "mod-enter",
        "x",
        false,
        resolveKeybindings({}, false),
      ),
    ).toBe("send");
  });

  it("on a Mac, Control+Enter does what ⌘↩ does for the default chords", () => {
    const defaults = resolveKeybindings({}, true);
    expect(composerEnterIntent(enter({ ctrl: true }), "enter", "x", true, defaults)).toBe(
      "send-other",
    );
    expect(composerEnterIntent(enter({ ctrl: true }), "mod-enter", "x", true, defaults)).toBe(
      "send",
    );
    expect(
      composerEnterIntent(enter({ ctrl: true, shift: true }), "mod-enter", "x", true, defaults),
    ).toBe("send-other");
  });

  it("on a Mac, Control+Shift+Enter sends the first queued message now as ⌘⇧↩ does", () => {
    const defaults = resolveKeybindings({}, true);
    const sendNow = defaults.bindings.get("composer-send-queued-now");
    expect(sendNow).toBeDefined();
    if (sendNow === undefined) return;
    expect(pressesComposerChord(enter({ ctrl: true, shift: true }), sendNow, true)).toBe(true);
    expect(pressesComposerChord(enter({ ctrl: true, shift: true }), sendNow, false)).toBe(true);
    expect(pressesComposerChord(enter({ ctrl: true }), sendNow, true)).toBe(false);
  });

  it("with ⌘↩ for multi-line prompts, Enter sends one line and breaks the line once the prompt has two", () => {
    expect(sendNeedsMod("mod-enter-multiline", "one line")).toBe(false);
    expect(sendNeedsMod("mod-enter-multiline", "two\nlines")).toBe(true);
    expect(composerEnterIntent(enter(), "mod-enter-multiline", "one line", apple, defaults)).toBe(
      "send",
    );
    expect(
      composerEnterIntent(
        enter({ shift: true }),
        "mod-enter-multiline",
        "one line",
        apple,
        defaults,
      ),
    ).toBeUndefined();
    expect(
      composerEnterIntent(
        enter({ meta: true }),
        "mod-enter-multiline",
        "one line",
        apple,
        defaults,
      ),
    ).toBe("send-other");
    expect(
      composerEnterIntent(enter(), "mod-enter-multiline", "two\nlines", apple, defaults),
    ).toBeUndefined();
    expect(
      composerEnterIntent(
        enter({ meta: true }),
        "mod-enter-multiline",
        "two\nlines",
        apple,
        defaults,
      ),
    ).toBe("send");
    expect(composerSendHints("mod-enter-multiline", "two\nlines", apple, defaults)).toEqual({
      send: "⌘Enter",
      newLine: "Enter",
      other: "⌘⇧Enter",
    });
  });

  it("an Enter that commits an input method's text never sends", () => {
    for (const sendKey of ["enter", "mod-enter-multiline", "mod-enter"] as const) {
      expect(composerEnterIntent(enter({}, true), sendKey, "x", apple, defaults)).toBeUndefined();
      expect(
        composerEnterIntent(enter({ meta: true }, true), sendKey, "x", apple, defaults),
      ).toBeUndefined();
    }
  });

  it("a recorded other-send chord is used as recorded under every send key", () => {
    const recorded = resolveKeybindings({ "composer-send-other": "Alt+Enter" }, apple);
    for (const sendKey of ["enter", "mod-enter-multiline", "mod-enter"] as const) {
      expect(composerEnterIntent(enter({ alt: true }), sendKey, "a\nb", apple, recorded)).toBe(
        "send-other",
      );
      // ⌘⇧↩ is no longer the other send once the person chose another chord.
      expect(
        composerEnterIntent(enter({ meta: true, shift: true }), sendKey, "a\nb", apple, recorded),
      ).toBeUndefined();
    }
    expect(composerEnterIntent(enter({ meta: true }), "enter", "x", apple, recorded)).toBe("send");
  });
});
