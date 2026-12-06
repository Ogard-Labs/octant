import { describe, expect, it } from "vitest";
import {
  OCTANT_KEYBINDING_ACTIONS,
  formatChord,
  isShadowedKeybinding,
  matchKeybinding,
  matchPageKeybinding,
  matchTerminalKeybinding,
  parseChord,
  parseKeybindingOverrides,
  resolveKeybindings,
  type OctantKeybindings,
} from "./keybindings";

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
    const resolved = resolveKeybindings({ dictate: "Mod+Z", "zen-mode": "Mod+Shift+Z" });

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
    const resolved = resolveKeybindings({
      "review-snooze": "Mod+Z",
      "terminal-focus-next": "Mod+Y",
    });

    expect(resolved.rejected).toEqual([]);
  });

  it("binds every action by default, none of them on an editor chord", () => {
    const resolved = resolveKeybindings();

    expect(resolved.bindings.size).toBe(OCTANT_KEYBINDING_ACTIONS.length);
    expect(
      OCTANT_KEYBINDING_ACTIONS.filter((action) => isShadowedKeybinding(resolved, action.id)),
    ).toEqual([]);
  });

  it("keeps a chord saved on another action before Zen's default moved onto it", () => {
    const resolved = resolveKeybindings({ home: "Mod+Shift+E" });

    expect(matchKeybinding(resolved, keyEvent("e", { meta: true, shift: true }), true)).toBe(
      "home",
    );
  });
});

describe("resolveKeybindings", () => {
  it("binds every action even when an override is unusable", () => {
    const resolved = resolveKeybindings({
      "command-palette": "Mod+J",
      "code-file-search": "p",
      "not-an-action": "Mod+Y",
    });

    expect(formatChord(resolved.bindings.get("command-palette")!)).toBe("Mod+J");
    // A rejected override falls back to the default rather than unbinding it.
    expect(formatChord(resolved.bindings.get("code-file-search")!)).toBe("Mod+P");
    expect(resolved.rejected).toEqual([
      expect.objectContaining({ actionId: "code-file-search" }),
      expect.objectContaining({ actionId: "not-an-action", reason: "No such action." }),
    ]);
    expect(shadowedActions(resolved)).toEqual([]);
  });

  it("reports two actions that ended up on the same chord", () => {
    const resolved = resolveKeybindings({ "code-file-search": "Mod+K" });

    expect(shadowedActions(resolved)).toEqual(["code-file-search"]);
    // The collision is reported, not silently resolved by dropping a binding.
    expect(formatChord(resolved.bindings.get("code-file-search")!)).toBe("Mod+K");
  });

  it("does not report a Review-page key and a global action on the same chord as a conflict", () => {
    const resolved = resolveKeybindings({ "review-next": "Mod+Shift+M" });

    expect(shadowedActions(resolved)).toEqual([]);
    const pressed = keyEvent("M", { meta: true, shift: true });
    expect(matchKeybinding(resolved, pressed, true)).toBe("dictate");
    expect(matchPageKeybinding(resolved, "review", pressed, true)).toBe("review-next");
  });

  it("still reports two global actions on the same chord", () => {
    const resolved = resolveKeybindings({
      "review-next": "Mod+K",
      "code-file-search": "Mod+K",
    });

    expect(shadowedActions(resolved)).toEqual(["code-file-search"]);
    expect(matchKeybinding(resolved, keyEvent("k", { meta: true }), true)).toBe("command-palette");
  });

  it("still reports two commands of one page on the same key", () => {
    const resolved = resolveKeybindings({ "review-previous": "J" });

    expect(shadowedActions(resolved)).toEqual(["review-previous"]);
    expect(matchPageKeybinding(resolved, "review", keyEvent("j"), true)).toBe("review-next");
  });

  it("focuses thread search on Mod+Shift+K and leaves the command palette on Mod+K", () => {
    const resolved = resolveKeybindings();

    expect(matchKeybinding(resolved, keyEvent("K", { meta: true, shift: true }), true)).toBe(
      "thread-search",
    );
    expect(matchKeybinding(resolved, keyEvent("K", { ctrl: true, shift: true }), false)).toBe(
      "thread-search",
    );
    expect(matchKeybinding(resolved, keyEvent("k", { meta: true }), true)).toBe("command-palette");
    expect(OCTANT_KEYBINDING_ACTIONS.at(-2)?.id).toBe("thread-search");
  });

  it("shows or hides the side panel on Mod+Shift+B, listed after every earlier action", () => {
    const resolved = resolveKeybindings();

    expect(matchKeybinding(resolved, keyEvent("B", { meta: true, shift: true }), true)).toBe(
      "toggle-side-panel",
    );
    expect(matchKeybinding(resolved, keyEvent("B", { ctrl: true, shift: true }), false)).toBe(
      "toggle-side-panel",
    );
    expect(OCTANT_KEYBINDING_ACTIONS.at(-1)?.id).toBe("toggle-side-panel");
    // A chord a person saved on an earlier action keeps it.
    expect(shadowedActions(resolveKeybindings({ "new-todo": "Mod+Shift+B" }))).toEqual([
      "toggle-side-panel",
    ]);
  });

  it("keeps a chord a person saved on another action before thread search existed", () => {
    for (const saved of [
      { "new-todo": "Mod+Shift+K" },
      { "command-palette": "Mod+Shift+K" },
    ] as const) {
      const resolved = resolveKeybindings(saved);
      const [actionId] = Object.keys(saved);

      expect(shadowedActions(resolved)).toEqual(["thread-search"]);
      expect(matchKeybinding(resolved, keyEvent("K", { meta: true, shift: true }), true)).toBe(
        actionId,
      );
    }
  });

  it("keeps a chord saved before Dictate existed on the action it was saved for", () => {
    const resolved = resolveKeybindings({ "code-file-search": "Mod+Shift+M" });

    expect(shadowedActions(resolved)).toEqual(["dictate"]);
    expect(matchKeybinding(resolved, keyEvent("M", { meta: true, shift: true }), true)).toBe(
      "code-file-search",
    );
  });
});

describe("matchKeybinding", () => {
  const bindings = resolveKeybindings();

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
      const customized = resolveKeybindings({ [action]: "Mod+S" });
      expect(matchKeybinding(customized, keyEvent("s", { meta: true }), true)).toBe(action);
      expect(isShadowedKeybinding(customized, "composer-stash")).toBe(true);
    }
  });

  it("keeps overrides saved before reply detail had a chord", () => {
    const saved = parseKeybindingOverrides('{ "command-palette": "Mod+J" }\n');
    if (saved.status !== "ok") throw new Error("expected the saved document to read");
    const resolved = resolveKeybindings(saved.overrides);
    const chordOf = (actionId: Parameters<typeof resolved.bindings.get>[0]) => {
      const chord = resolved.bindings.get(actionId);
      return chord === undefined ? undefined : formatChord(chord);
    };
    expect(resolved.rejected).toEqual([]);
    expect(chordOf("command-palette")).toBe("Mod+J");
    expect(chordOf("reply-detail-cycle")).toBe("Mod+Shift+D");
  });

  it("runs the override rather than the default once one is set", () => {
    const rebound = resolveKeybindings({ "command-palette": "Alt+Shift+K" });

    expect(matchKeybinding(rebound, keyEvent("k", { meta: true }), true)).toBeUndefined();
    expect(matchKeybinding(rebound, keyEvent("k", { alt: true, shift: true }), true)).toBe(
      "command-palette",
    );
  });
});

describe("a page's own commands", () => {
  const bindings = resolveKeybindings();

  it("answers to bare keys on that page and nowhere else", () => {
    expect(matchPageKeybinding(bindings, "review", keyEvent("j"), true)).toBe("review-next");
    expect(matchPageKeybinding(bindings, "review", keyEvent("Enter"), true)).toBe("review-open");
    // The window-level matcher never runs a page's command, bare or qualified.
    expect(matchKeybinding(bindings, keyEvent("j"), true)).toBeUndefined();
    const rebound = resolveKeybindings({ "review-next": "Mod+J" });
    expect(matchKeybinding(rebound, keyEvent("j", { meta: true }), true)).toBeUndefined();
    expect(matchPageKeybinding(rebound, "review", keyEvent("j", { meta: true }), true)).toBe(
      "review-next",
    );
  });

  it("lets a page action be rebound to another bare key but still refuses Escape and Tab", () => {
    expect(parseChord("x", { page: true })).toMatchObject({ status: "ok" });
    expect(parseChord("Escape", { page: true })).toMatchObject({ status: "invalid" });
    expect(parseChord("Tab", { page: true })).toMatchObject({ status: "invalid" });
    const resolved = resolveKeybindings({ "review-complete": "x", "command-palette": "x" });
    expect(formatChord(resolved.bindings.get("review-complete")!)).toBe("X");
    // A global action still cannot be a bare key.
    expect(formatChord(resolved.bindings.get("command-palette")!)).toBe("Mod+K");
  });
});

describe("the terminal's way out", () => {
  const bindings = resolveKeybindings();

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
    const resolved = resolveKeybindings({
      "terminal-focus-next": "Alt+Tab",
      "command-palette": "Mod+Escape",
    });
    expect(formatChord(resolved.bindings.get("terminal-focus-next")!)).toBe("Alt+Tab");
    expect(formatChord(resolved.bindings.get("command-palette")!)).toBe("Mod+K");
  });

  it("reports a terminal action that a global action shadows", () => {
    const shared = resolveKeybindings({ "terminal-focus-next": "Mod+K" });
    expect(shadowedActions(shared)).toEqual(["terminal-focus-next"]);
  });

  it("still reports two terminal actions on the same chord", () => {
    const shared = resolveKeybindings({ "terminal-focus-previous": "Mod+Escape" });
    expect(shadowedActions(shared)).toEqual(["terminal-focus-previous"]);
    expect(matchTerminalKeybinding(shared, keyEvent("Escape", { meta: true }), true)).toBe(
      "terminal-focus-next",
    );
  });

  it("reports no conflict where both the terminal action and the global one run", () => {
    // The terminal keeps a chord it holds ahead of a later global action, and
    // that action still runs everywhere else.
    const shared = resolveKeybindings({ "terminal-focus-next": "Mod+Shift+M" });
    expect(shadowedActions(shared)).toEqual([]);
    const pressed = keyEvent("M", { meta: true, shift: true });
    expect(matchTerminalKeybinding(shared, pressed, true)).toBe("terminal-focus-next");
    expect(matchKeybinding(shared, pressed, true)).toBe("dictate");
  });

  it("runs a terminal command that shares its chord only with a page's command", () => {
    const shared = resolveKeybindings({
      "review-next": "Mod+Shift+Y",
      "terminal-focus-next": "Mod+Shift+Y",
    });
    expect(shadowedActions(shared)).toEqual([]);
    expect(matchTerminalKeybinding(shared, keyEvent("Y", { meta: true, shift: true }), true)).toBe(
      "terminal-focus-next",
    );
  });

  it("does not run a terminal command whose chord a global action already holds", () => {
    const shared = resolveKeybindings({ "terminal-focus-next": "Mod+K" });
    expect(matchTerminalKeybinding(shared, keyEvent("k", { meta: true }), true)).toBeUndefined();
    expect(isShadowedKeybinding(shared, "terminal-focus-next")).toBe(true);
    expect(isShadowedKeybinding(shared, "command-palette")).toBe(false);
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
    const bindings = resolveKeybindings();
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
    const bindings = resolveKeybindings();
    for (const event of [
      keyEvent("ArrowDown"),
      keyEvent("ArrowDown", { shift: true }),
      keyEvent("ArrowDown", { alt: true }),
      keyEvent("ArrowDown", { ctrl: true }),
    ]) {
      expect(matchTerminalKeybinding(bindings, event, false)).toBeUndefined();
    }
  });

  it("shares a default chord with no other action", () => {
    const chords = OCTANT_KEYBINDING_ACTIONS.map((action) => action.defaultChord);
    expect(new Set(chords).size).toBe(chords.length);
  });

  it("writes the arrow keys the way a person reads them, and reads them back", () => {
    const chord = resolveKeybindings().bindings.get("terminal-cycle-next");
    if (chord === undefined) throw new Error("expected a default chord");
    expect(formatChord(chord)).toBe("Mod+Shift+ArrowDown");
    expect(parseChord("Mod+Shift+ArrowDown", { terminal: true })).toEqual({
      status: "ok",
      chord,
    });
  });
});
