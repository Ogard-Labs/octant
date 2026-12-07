import { describe, expect, it } from "vitest";
import {
  OCTANT_KEYBINDING_ACTIONS,
  formatChord,
  isShadowedKeybinding,
  matchKeybinding,
  matchPageKeybinding,
  matchTerminalKeybinding,
  chordRulesFor,
  parseChord,
  parseKeybindingOverrides,
  defaultChordFor,
  resolveKeybindings,
  type OctantKeybindings,
} from "./keybindings";

/** The chords a person on Apple hardware resolves to. */
const resolveOnApple = (overrides: Readonly<Record<string, string>> = {}) =>
  resolveKeybindings(overrides, true);
/** The chords a person on Windows or Linux resolves to. */
const resolveElsewhere = (overrides: Readonly<Record<string, string>> = {}) =>
  resolveKeybindings(overrides, false);

const keyEvent = (
  key: string,
  modifiers: { meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean } = {},
) => ({
  key,
  metaKey: modifiers.meta === true,
  ctrlKey: modifiers.ctrl === true,
  shiftKey: modifiers.shift === true,
  altKey: modifiers.alt === true,
});

const shadowedActions = (keybindings: OctantKeybindings) =>
  OCTANT_KEYBINDING_ACTIONS.map((action) => action.id).filter((actionId) =>
    isShadowedKeybinding(keybindings, actionId),
  );

describe("parseChord", () => {
  it("reads modifiers in any order and any casing", () => {
    expect(parseChord("shift+MOD+f")).toEqual({
      status: "ok",
      chord: { mod: true, shift: true, alt: false, key: "f" },
    });
    expect(formatChord({ mod: true, shift: true, alt: true, key: "f" })).toBe("Mod+Alt+Shift+F");
  });

  it("refuses a chord that would swallow ordinary typing", () => {
    // Unqualified or Shift-only keys are what a text field receives.
    expect(parseChord("k")).toMatchObject({ status: "invalid" });
    expect(parseChord("Shift+K")).toMatchObject({ status: "invalid" });
    expect(parseChord("Mod+Escape")).toMatchObject({ status: "invalid" });
    expect(parseChord("Mod+Tab")).toMatchObject({ status: "invalid" });
    expect(parseChord("Mod")).toMatchObject({ status: "invalid" });
    expect(parseChord("Mod+K+P")).toMatchObject({ status: "invalid" });
  });
});

describe("the text editing chords", () => {
  const editing = [
    ["Mod+Z", "Undo"],
    ["Mod+Shift+Z", "Redo"],
    ["Mod+Y", "Redo"],
    ["Mod+Shift+Y", "Redo"],
    ["Mod+X", "Cut"],
    ["Mod+C", "Copy"],
    ["Mod+V", "Paste"],
    ["Mod+A", "Select All"],
  ] as const;

  it("refuses to bind an action to the editor's undo chord and says why", () => {
    for (const [chord, command] of editing) {
      expect(parseChord(chord)).toEqual({
        status: "invalid",
        reason: `${chord} is ${command} in text fields.`,
      });
    }
    // However it is written, and only for the exact chord.
    expect(parseChord("shift+ctrl+z")).toMatchObject({ status: "invalid" });
    expect(parseChord("Mod+Alt+Z")).toMatchObject({ status: "ok" });
    expect(parseChord("Mod+Shift+C")).toMatchObject({ status: "ok" });
  });

  it("a saved override on an editor chord falls back to the default and is reported", () => {
    const resolved = resolveOnApple({ dictate: "Mod+Z", "zen-mode": "Mod+Shift+Z" });

    expect(resolved.rejected).toEqual([
      { actionId: "dictate", chord: "Mod+Z", reason: "Mod+Z is Undo in text fields." },
      {
        actionId: "zen-mode",
        chord: "Mod+Shift+Z",
        reason: "Mod+Shift+Z is Redo in text fields.",
      },
    ]);
    expect(matchKeybinding(resolved, keyEvent("z", { meta: true }), true)).toBeUndefined();
    expect(matchKeybinding(resolved, keyEvent("m", { meta: true, shift: true }), true)).toBe(
      "dictate",
    );
    expect(matchKeybinding(resolved, keyEvent("e", { meta: true, shift: true }), true)).toBe(
      "zen-mode",
    );
  });

  it("leaves a page's and a terminal's own chords to their own rules", () => {
    const resolved = resolveOnApple({
      "review-snooze": "Mod+Z",
      "terminal-focus-next": "Mod+Y",
    });

    expect(resolved.rejected).toEqual([]);
  });

  it("binds every action by default, none of them on an editor chord", () => {
    for (const apple of [true, false]) {
      const resolved = resolveKeybindings({}, apple);

      expect(resolved.bindings.size).toBe(OCTANT_KEYBINDING_ACTIONS.length);
      expect(
        OCTANT_KEYBINDING_ACTIONS.filter((action) => isShadowedKeybinding(resolved, action.id)),
      ).toEqual([]);
      for (const action of OCTANT_KEYBINDING_ACTIONS) {
        expect(parseChord(defaultChordFor(action, apple), chordRulesFor(action))).toMatchObject({
          status: "ok",
        });
      }
    }
  });

  it("keeps a chord saved on another action before Zen's default moved onto it", () => {
    const resolved = resolveOnApple({ home: "Mod+Shift+E" });

    expect(matchKeybinding(resolved, keyEvent("e", { meta: true, shift: true }), true)).toBe(
      "home",
    );
  });
});

describe("resolveKeybindings", () => {
  it("binds every action even when an override is unusable", () => {
    const resolved = resolveOnApple({
      "command-palette": "Mod+U",
      "code-file-search": "p",
      "not-an-action": "Mod+Y",
    });

    expect(formatChord(resolved.bindings.get("command-palette")!)).toBe("Mod+U");
    // A rejected override falls back to the default rather than unbinding it.
    expect(formatChord(resolved.bindings.get("code-file-search")!)).toBe("Mod+P");
    expect(resolved.rejected).toEqual([
      expect.objectContaining({ actionId: "code-file-search" }),
      expect.objectContaining({ actionId: "not-an-action", reason: "No such action." }),
    ]);
    expect(shadowedActions(resolved)).toEqual([]);
  });

  it("reports two actions that ended up on the same chord", () => {
    const resolved = resolveOnApple({ "code-file-search": "Mod+K" });

    expect(shadowedActions(resolved)).toEqual(["code-file-search"]);
    // The collision is reported, not silently resolved by dropping a binding.
    expect(formatChord(resolved.bindings.get("code-file-search")!)).toBe("Mod+K");
  });

  it("does not report a Review-page key and a global action on the same chord as a conflict", () => {
    const resolved = resolveOnApple({ "review-next": "Mod+Shift+M" });

    expect(shadowedActions(resolved)).toEqual([]);
    const pressed = keyEvent("M", { meta: true, shift: true });
    expect(matchKeybinding(resolved, pressed, true)).toBe("dictate");
    expect(matchPageKeybinding(resolved, "review", pressed, true)).toBe("review-next");
  });

  it("still reports two global actions on the same chord", () => {
    const resolved = resolveOnApple({
      "review-next": "Mod+K",
      "code-file-search": "Mod+K",
    });

    expect(shadowedActions(resolved)).toEqual(["code-file-search"]);
    expect(matchKeybinding(resolved, keyEvent("k", { meta: true }), true)).toBe("command-palette");
  });

  it("still reports two commands of one page on the same key", () => {
    const resolved = resolveOnApple({ "review-previous": "J" });

    expect(shadowedActions(resolved)).toEqual(["review-previous"]);
    expect(matchPageKeybinding(resolved, "review", keyEvent("j"), true)).toBe("review-next");
  });

  it("focuses thread search on Mod+Shift+K and leaves the command palette on Mod+K", () => {
    const resolved = resolveOnApple();

    expect(matchKeybinding(resolved, keyEvent("K", { meta: true, shift: true }), true)).toBe(
      "thread-search",
    );
    expect(matchKeybinding(resolved, keyEvent("K", { ctrl: true, shift: true }), false)).toBe(
      "thread-search",
    );
    expect(matchKeybinding(resolved, keyEvent("k", { meta: true }), true)).toBe("command-palette");
    expect(OCTANT_KEYBINDING_ACTIONS.findIndex((action) => action.id === "thread-search")).toBe(
      OCTANT_KEYBINDING_ACTIONS.findIndex((action) => action.id === "toggle-side-panel") - 1,
    );
  });

  it("shows or hides the side panel on Mod+Shift+B, listed after every earlier action", () => {
    const resolved = resolveOnApple();

    expect(matchKeybinding(resolved, keyEvent("B", { meta: true, shift: true }), true)).toBe(
      "toggle-side-panel",
    );
    expect(matchKeybinding(resolved, keyEvent("B", { ctrl: true, shift: true }), false)).toBe(
      "toggle-side-panel",
    );
    // Appended after every earlier action; later actions follow it.
    expect(
      OCTANT_KEYBINDING_ACTIONS.slice(
        OCTANT_KEYBINDING_ACTIONS.findIndex((action) => action.id === "toggle-side-panel") + 1,
      ).map((action) => action.id),
    ).toEqual([
      "terminal-find",
      "terminal-toggle",
      "terminal-new",
      "terminal-close",
      "terminal-split-right",
      "terminal-split-down",
    ]);
    // A chord a person saved on an earlier action keeps it.
    expect(shadowedActions(resolveOnApple({ "new-todo": "Mod+Shift+B" }))).toEqual([
      "toggle-side-panel",
    ]);
  });

  it("keeps a chord a person saved on another action before thread search existed", () => {
    for (const saved of [
      { "new-todo": "Mod+Shift+K" },
      { "command-palette": "Mod+Shift+K" },
    ] as const) {
      const resolved = resolveOnApple(saved);
      const [actionId] = Object.keys(saved);

      expect(shadowedActions(resolved)).toEqual(["thread-search"]);
      expect(matchKeybinding(resolved, keyEvent("K", { meta: true, shift: true }), true)).toBe(
        actionId,
      );
    }
  });

  it("keeps a chord saved before Dictate existed on the action it was saved for", () => {
    const resolved = resolveOnApple({ "code-file-search": "Mod+Shift+M" });

    expect(shadowedActions(resolved)).toEqual(["dictate"]);
    expect(matchKeybinding(resolved, keyEvent("M", { meta: true, shift: true }), true)).toBe(
      "code-file-search",
    );
  });
});

describe("matchKeybinding", () => {
  const bindings = resolveOnApple();

  it("matches the platform's own meaning of Mod", () => {
    expect(matchKeybinding(bindings, keyEvent("k", { meta: true }), true)).toBe("command-palette");
    // Control is Cocoa text editing on Apple hardware; it never stands for Mod.
    expect(matchKeybinding(bindings, keyEvent("k", { ctrl: true }), true)).toBeUndefined();
    expect(matchKeybinding(bindings, keyEvent("k", { ctrl: true }), false)).toBe("command-palette");
  });

  it("separates chords that differ only by Shift", () => {
    expect(matchKeybinding(bindings, keyEvent("f", { meta: true, shift: true }), true)).toBe(
      "code-content-search",
    );
    expect(matchKeybinding(bindings, keyEvent("f", { meta: true }), true)).toBeUndefined();
    expect(matchKeybinding(bindings, keyEvent("p", { meta: true, shift: true }), true)).toBe(
      undefined,
    );
  });

  it("never matches an unqualified key", () => {
    expect(matchKeybinding(bindings, keyEvent("k"), true)).toBeUndefined();
  });

  it("opens context usage on the configured chord", () => {
    expect(matchKeybinding(bindings, keyEvent("u", { meta: true, shift: true }), true)).toBe(
      "context-usage",
    );
  });

  it("changes the thread's reply detail on Mod+Shift+D, a chord no other default holds", () => {
    expect(matchKeybinding(bindings, keyEvent("D", { meta: true, shift: true }), true)).toBe(
      "reply-detail-cycle",
    );
    expect(matchKeybinding(bindings, keyEvent("D", { ctrl: true, shift: true }), false)).toBe(
      "reply-detail-cycle",
    );
    expect(shadowedActions(bindings)).toEqual([]);
  });

  it("keeps existing shortcuts that share the new composer default", () => {
    expect(matchKeybinding(bindings, keyEvent("s", { meta: true }), true)).toBeUndefined();
    for (const action of ["dictate", "zen-mode"] as const) {
      const customized = resolveOnApple({ [action]: "Mod+S" });
      expect(matchKeybinding(customized, keyEvent("s", { meta: true }), true)).toBe(action);
      expect(isShadowedKeybinding(customized, "composer-stash")).toBe(true);
    }
  });

  it("keeps overrides saved before reply detail had a chord", () => {
    const saved = parseKeybindingOverrides('{ "command-palette": "Mod+J" }\n');
    if (saved.status !== "ok") throw new Error("expected the saved document to read");
    const resolved = resolveOnApple(saved.overrides);
    const chordOf = (actionId: Parameters<typeof resolved.bindings.get>[0]) => {
      const chord = resolved.bindings.get(actionId);
      return chord === undefined ? undefined : formatChord(chord);
    };
    expect(resolved.rejected).toEqual([]);
    expect(chordOf("command-palette")).toBe("Mod+J");
    expect(chordOf("reply-detail-cycle")).toBe("Mod+Shift+D");
  });

  it("runs the override rather than the default once one is set", () => {
    const rebound = resolveOnApple({ "command-palette": "Alt+Shift+K" });

    expect(matchKeybinding(rebound, keyEvent("k", { meta: true }), true)).toBeUndefined();
    expect(matchKeybinding(rebound, keyEvent("k", { alt: true, shift: true }), true)).toBe(
      "command-palette",
    );
  });
});

describe("a page's own commands", () => {
  const bindings = resolveOnApple();

  it("answers to bare keys on that page and nowhere else", () => {
    expect(matchPageKeybinding(bindings, "review", keyEvent("j"), true)).toBe("review-next");
    expect(matchPageKeybinding(bindings, "review", keyEvent("Enter"), true)).toBe("review-open");
    // The window-level matcher never runs a page's command, bare or qualified.
    expect(matchKeybinding(bindings, keyEvent("j"), true)).toBeUndefined();
    const rebound = resolveOnApple({ "review-next": "Mod+U" });
    expect(matchKeybinding(rebound, keyEvent("u", { meta: true }), true)).toBeUndefined();
    expect(matchPageKeybinding(rebound, "review", keyEvent("u", { meta: true }), true)).toBe(
      "review-next",
    );
  });

  it("lets a page action be rebound to another bare key but still refuses Escape and Tab", () => {
    expect(parseChord("x", { page: true })).toMatchObject({ status: "ok" });
    expect(parseChord("Escape", { page: true })).toMatchObject({ status: "invalid" });
    expect(parseChord("Tab", { page: true })).toMatchObject({ status: "invalid" });
    const resolved = resolveOnApple({ "review-complete": "x", "command-palette": "x" });
    expect(formatChord(resolved.bindings.get("review-complete")!)).toBe("X");
    // A global action still cannot be a bare key.
    expect(formatChord(resolved.bindings.get("command-palette")!)).toBe("Mod+K");
  });
});

describe("the terminal's way out", () => {
  const bindings = resolveOnApple();

  it("moves to the next control on Mod+Escape and to the previous one with Shift", () => {
    expect(matchTerminalKeybinding(bindings, keyEvent("Escape", { meta: true }), true)).toBe(
      "terminal-focus-next",
    );
    expect(
      matchTerminalKeybinding(bindings, keyEvent("Escape", { meta: true, shift: true }), true),
    ).toBe("terminal-focus-previous");
    expect(matchTerminalKeybinding(bindings, keyEvent("Escape", { ctrl: true }), false)).toBe(
      "terminal-focus-next",
    );
  });

  it("leaves a bare Escape, a bare Tab, and Control on Apple hardware to the shell", () => {
    expect(matchTerminalKeybinding(bindings, keyEvent("Escape"), true)).toBeUndefined();
    expect(matchTerminalKeybinding(bindings, keyEvent("Tab"), true)).toBeUndefined();
    expect(
      matchTerminalKeybinding(bindings, keyEvent("Tab", { shift: true }), true),
    ).toBeUndefined();
    expect(
      matchTerminalKeybinding(bindings, keyEvent("Escape", { ctrl: true }), true),
    ).toBeUndefined();
  });

  it("is never run by the window-level matcher", () => {
    expect(matchKeybinding(bindings, keyEvent("Escape", { meta: true }), true)).toBeUndefined();
  });

  it("accepts a modified Escape or Tab only for a terminal action", () => {
    expect(parseChord("Mod+Escape", { terminal: true })).toMatchObject({ status: "ok" });
    expect(parseChord("Alt+Tab", { terminal: true })).toMatchObject({ status: "ok" });
    expect(parseChord("Escape", { terminal: true })).toMatchObject({ status: "invalid" });
    expect(parseChord("Mod+Enter", { terminal: true })).toMatchObject({ status: "invalid" });
    const resolved = resolveOnApple({
      "terminal-focus-next": "Alt+Tab",
      "command-palette": "Mod+Escape",
    });
    expect(formatChord(resolved.bindings.get("terminal-focus-next")!)).toBe("Alt+Tab");
    expect(formatChord(resolved.bindings.get("command-palette")!)).toBe("Mod+K");
  });

  it("does not report a terminal action on a global action's chord as shadowed", () => {
    const shared = resolveOnApple({ "terminal-focus-next": "Mod+K" });
    expect(shadowedActions(shared)).toEqual([]);
  });

  it("still reports two terminal actions on the same chord", () => {
    const shared = resolveOnApple({ "terminal-focus-previous": "Mod+Escape" });
    expect(shadowedActions(shared)).toEqual(["terminal-focus-previous"]);
    expect(matchTerminalKeybinding(shared, keyEvent("Escape", { meta: true }), true)).toBe(
      "terminal-focus-next",
    );
  });

  it("reports no conflict where both the terminal action and the global one run", () => {
    // The terminal keeps a chord it holds ahead of a later global action, and
    // that action still runs everywhere else.
    const shared = resolveOnApple({ "terminal-focus-next": "Mod+Shift+M" });
    expect(shadowedActions(shared)).toEqual([]);
    const pressed = keyEvent("M", { meta: true, shift: true });
    expect(matchTerminalKeybinding(shared, pressed, true)).toBe("terminal-focus-next");
    expect(matchKeybinding(shared, pressed, true)).toBe("dictate");
  });

  it("runs a terminal command that shares its chord only with a page's command", () => {
    const shared = resolveOnApple({
      "review-next": "Mod+Shift+Y",
      "terminal-focus-next": "Mod+Shift+Y",
    });
    expect(shadowedActions(shared)).toEqual([]);
    expect(matchTerminalKeybinding(shared, keyEvent("Y", { meta: true, shift: true }), true)).toBe(
      "terminal-focus-next",
    );
  });

  it("a terminal command on a global action's chord runs in the terminal and the global action runs everywhere else", () => {
    const shared = resolveOnApple({ "terminal-focus-next": "Mod+K" });
    const pressed = keyEvent("k", { meta: true });
    expect(matchTerminalKeybinding(shared, pressed, true)).toBe("terminal-focus-next");
    expect(matchKeybinding(shared, pressed, true)).toBe("command-palette");
    expect(isShadowedKeybinding(shared, "terminal-focus-next")).toBe(false);
    expect(isShadowedKeybinding(shared, "command-palette")).toBe(false);
  });

  it("off Apple hardware an action takes its Windows and Linux default where it has one, and its Apple default otherwise", () => {
    const apple = resolveOnApple();
    const elsewhere = resolveElsewhere();
    const chordOf = (keybindings: OctantKeybindings, id: "terminal-find" | "command-palette") => {
      const chord = keybindings.bindings.get(id);
      return chord === undefined ? undefined : formatChord(chord);
    };

    expect(chordOf(apple, "terminal-find")).toBe("Mod+F");
    expect(chordOf(elsewhere, "terminal-find")).toBe("Mod+Shift+F");
    expect(chordOf(apple, "command-palette")).toBe("Mod+K");
    expect(chordOf(elsewhere, "command-palette")).toBe("Mod+K");
    // Control+F stays the shell's on Windows and Linux.
    expect(
      matchTerminalKeybinding(elsewhere, keyEvent("f", { ctrl: true }), false),
    ).toBeUndefined();
    expect(
      matchTerminalKeybinding(elsewhere, keyEvent("F", { ctrl: true, shift: true }), false),
    ).toBe("terminal-find");
    // Repository search keeps the chord everywhere but a focused terminal.
    expect(matchKeybinding(elsewhere, keyEvent("F", { ctrl: true, shift: true }), false)).toBe(
      "code-content-search",
    );
    // A saved chord wins over either platform's default.
    expect(chordOf(resolveElsewhere({ "terminal-find": "Alt+F" }), "terminal-find")).toBe("Alt+F");
  });
});

describe("parseKeybindingOverrides", () => {
  it("accepts an object of chords and an empty document", () => {
    expect(parseKeybindingOverrides('{"command-palette":"Mod+J"}')).toEqual({
      status: "ok",
      overrides: { "command-palette": "Mod+J" },
    });
    expect(parseKeybindingOverrides("  ")).toEqual({ status: "ok", overrides: {} });
  });

  it("refuses a malformed document whole rather than applying half of it", () => {
    expect(parseKeybindingOverrides("{")).toMatchObject({ status: "invalid" });
    expect(parseKeybindingOverrides('["Mod+J"]')).toMatchObject({ status: "invalid" });
    expect(parseKeybindingOverrides('{"command-palette":3}')).toMatchObject({ status: "invalid" });
  });
});

describe("cycling between open terminals", () => {
  const down = (modifiers: { meta?: boolean; ctrl?: boolean }) =>
    keyEvent("ArrowDown", { ...modifiers, shift: true });
  const up = (modifiers: { meta?: boolean; ctrl?: boolean }) =>
    keyEvent("ArrowUp", { ...modifiers, shift: true });

  it("moves to the next terminal on Mod+Shift+ArrowDown and back on ArrowUp", () => {
    const bindings = resolveOnApple();
    expect(matchTerminalKeybinding(bindings, down({ meta: true }), true)).toBe(
      "terminal-cycle-next",
    );
    expect(matchTerminalKeybinding(bindings, up({ meta: true }), true)).toBe(
      "terminal-cycle-previous",
    );
    expect(matchTerminalKeybinding(bindings, down({ ctrl: true }), false)).toBe(
      "terminal-cycle-next",
    );
    expect(matchKeybinding(bindings, down({ meta: true }), true)).toBeUndefined();
    expect(shadowedActions(bindings)).toEqual([]);
  });

  it("leaves the shell its arrow keys, with or without Shift, Alt or Mod alone", () => {
    const bindings = resolveOnApple();
    for (const event of [
      keyEvent("ArrowDown"),
      keyEvent("ArrowDown", { shift: true }),
      keyEvent("ArrowDown", { alt: true }),
      keyEvent("ArrowDown", { ctrl: true }),
    ]) {
      expect(matchTerminalKeybinding(bindings, event, false)).toBeUndefined();
    }
  });

  it("no two actions that answer in the same place share a default chord, on either platform", () => {
    const place = (action: (typeof OCTANT_KEYBINDING_ACTIONS)[number]) =>
      action.page ?? action.scope ?? "global";
    for (const apple of [true, false]) {
      const chords = OCTANT_KEYBINDING_ACTIONS.map(
        (action) => `${place(action)} ${defaultChordFor(action, apple)}`,
      );
      expect(new Set(chords).size).toBe(chords.length);
    }
  });

  it("writes the arrow keys the way a person reads them, and reads them back", () => {
    const chord = resolveOnApple().bindings.get("terminal-cycle-next");
    if (chord === undefined) throw new Error("expected a default chord");
    expect(formatChord(chord)).toBe("Mod+Shift+ArrowDown");
    expect(parseChord("Mod+Shift+ArrowDown", { terminal: true })).toEqual({
      status: "ok",
      chord,
    });
  });
});
