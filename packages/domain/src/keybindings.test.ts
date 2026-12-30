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
  eventRunsKeybinding,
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
  modifiers: { meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean; code?: string } = {},
) => ({
  key,
  ...(modifiers.code === undefined ? {} : { code: modifiers.code }),
  metaKey: modifiers.meta === true,
  ctrlKey: modifiers.ctrl === true,
  shiftKey: modifiers.shift === true,
  altKey: modifiers.alt === true,
});

const COMPOSER_ACTION_IDS = [
  "composer-model-picker",
  "composer-effort-picker",
  "composer-access-picker",
  "composer-where-picker",
  "composer-branch-picker",
  "composer-send-other",
  "composer-send-queued-now",
  "composer-edit-queued",
  "composer-effort-up",
  "composer-effort-down",
  "model-picker-previous-provider",
  "model-picker-next-provider",
] as const;

const THREAD_ACTION_IDS = [
  "thread-next",
  "thread-previous",
  "thread-jump-1",
  "thread-jump-2",
  "thread-jump-3",
  "thread-jump-4",
  "thread-jump-5",
  "thread-jump-6",
  "thread-jump-7",
  "thread-jump-8",
  "thread-jump-9",
  "thread-stop",
  "composer-send-and-next",
] as const;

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
    expect(parseChord("Mod+Shift+X")).toMatchObject({ status: "ok" });
  });

  it("refuses the composer's formatting keys and its task box key, and says why", () => {
    for (const [chord, command] of [
      ["Mod+B", "Bold"],
      ["Mod+I", "Italic"],
      ["Mod+Shift+S", "Strike-through"],
      ["Mod+E", "Code"],
      ["Mod+Shift+C", "Check a task"],
    ] as const) {
      expect(parseChord(chord)).toEqual({
        status: "invalid",
        reason: `${chord} is ${command} in the composer.`,
      });
    }
    expect(parseChord("Mod+Shift+B")).toMatchObject({ status: "ok" });
    expect(parseChord("Mod+S")).toMatchObject({ status: "ok" });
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
    expect(matchKeybinding(resolved, keyEvent("d", { meta: true, shift: true }), true)).toBe(
      "dictate",
    );
    expect(matchKeybinding(resolved, keyEvent("e", { meta: true, alt: true }), true)).toBe(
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

  it("binds every action that has a default, none of them on an editor chord", () => {
    for (const apple of [true, false]) {
      const resolved = resolveKeybindings({}, apple);
      const withDefault = OCTANT_KEYBINDING_ACTIONS.filter(
        (action) => defaultChordFor(action, apple) !== undefined,
      );

      expect(resolved.bindings.size).toBe(withDefault.length);
      expect(
        OCTANT_KEYBINDING_ACTIONS.filter((action) => isShadowedKeybinding(resolved, action.id)),
      ).toEqual([]);
      for (const action of withDefault) {
        expect(
          parseChord(defaultChordFor(action, apple) ?? "", chordRulesFor(action)),
        ).toMatchObject({ status: "ok" });
      }
    }
  });

  it("keeps a chord saved on another action before the effort picker's default moved onto it", () => {
    const resolved = resolveOnApple({ home: "Mod+Shift+E" });

    expect(matchKeybinding(resolved, keyEvent("e", { meta: true, shift: true }), true)).toBe(
      "home",
    );
  });
});

describe("resolveKeybindings", () => {
  it("leaves an action whose chord is empty without keys, not on its default", () => {
    const resolved = resolveOnApple({ home: "" });

    expect(resolved.bindings.has("home")).toBe(false);
    expect(resolved.rejected).toEqual([]);
  });

  it("groups file and repository searches under Files without changing their shortcut IDs", () => {
    expect(
      OCTANT_KEYBINDING_ACTIONS.filter((action) => action.area === "Files").map(({ id }) => id),
    ).toEqual(["code-file-search", "code-content-search"]);
  });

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
    expect(matchKeybinding(resolved, pressed, true)).toBe("composer-model-picker");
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
      ...COMPOSER_ACTION_IDS,
      ...THREAD_ACTION_IDS,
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

  it("a chord saved on an earlier action keeps it and the picker action is marked shadowed", () => {
    const resolved = resolveOnApple({ "code-file-search": "Mod+Shift+M" });

    expect(shadowedActions(resolved)).toEqual(["composer-model-picker"]);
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

  it("changes the thread's reply detail on Mod+Alt+R, a chord no other default holds", () => {
    expect(matchKeybinding(bindings, keyEvent("r", { meta: true, alt: true }), true)).toBe(
      "reply-detail-cycle",
    );
    expect(matchKeybinding(bindings, keyEvent("r", { ctrl: true, alt: true }), false)).toBe(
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
    expect(chordOf("reply-detail-cycle")).toBe("Mod+Alt+R");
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
    const shared = resolveOnApple({ "terminal-focus-next": "Mod+Shift+G" });
    expect(shadowedActions(shared)).toEqual([]);
    const pressed = keyEvent("G", { meta: true, shift: true });
    expect(matchTerminalKeybinding(shared, pressed, true)).toBe("terminal-focus-next");
    expect(matchKeybinding(shared, pressed, true)).toBe("composer-branch-picker");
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

describe("the composer's pickers and the moved defaults", () => {
  const bindings = resolveOnApple();

  it("lists the five picker actions after every earlier action, on Mod+Shift+M, E, A, X and G", () => {
    const pickers = [
      ["composer-model-picker", "M"],
      ["composer-effort-picker", "E"],
      ["composer-access-picker", "A"],
      ["composer-where-picker", "X"],
      ["composer-branch-picker", "G"],
    ] as const;
    const firstPicker = OCTANT_KEYBINDING_ACTIONS.findIndex(
      (action) => action.id === "composer-model-picker",
    );
    expect(
      OCTANT_KEYBINDING_ACTIONS.slice(firstPicker, firstPicker + 5).map((action) => action.id),
    ).toEqual(pickers.map(([id]) => id));
    expect(
      OCTANT_KEYBINDING_ACTIONS.findIndex((action) => action.id === "terminal-split-down"),
    ).toBe(firstPicker - 1);
    for (const [id, letter] of pickers) {
      const action = OCTANT_KEYBINDING_ACTIONS.find((entry) => entry.id === id);
      expect(action).toMatchObject({ area: "Composer" });
      expect(action?.scope).toBeUndefined();
      expect(matchKeybinding(bindings, keyEvent(letter, { meta: true, shift: true }), true)).toBe(
        id,
      );
      expect(matchKeybinding(bindings, keyEvent(letter, { ctrl: true, shift: true }), false)).toBe(
        id,
      );
    }
  });

  it("Dictate, Zen, Navigator and reply detail answer on Mod+Shift+D, Mod+Alt+E, Mod+Alt+A and Mod+Alt+R", () => {
    expect(matchKeybinding(bindings, keyEvent("D", { meta: true, shift: true }), true)).toBe(
      "dictate",
    );
    for (const [letter, id] of [
      ["e", "zen-mode"],
      ["a", "open-navigator"],
      ["r", "reply-detail-cycle"],
    ] as const) {
      expect(matchKeybinding(bindings, keyEvent(letter, { meta: true, alt: true }), true)).toBe(id);
      expect(matchKeybinding(bindings, keyEvent(letter, { ctrl: true, alt: true }), false)).toBe(
        id,
      );
    }
  });

  it("on Apple hardware Command+Option with a letter matches although Option changed the key", () => {
    // Option+R types ®, and Option+E is a dead key.
    expect(
      matchKeybinding(bindings, keyEvent("®", { meta: true, alt: true, code: "KeyR" }), true),
    ).toBe("reply-detail-cycle");
    expect(
      matchKeybinding(bindings, keyEvent("Dead", { meta: true, alt: true, code: "KeyE" }), true),
    ).toBe("zen-mode");
    // Control+Alt is AltGr off Apple hardware: the typed letter is what counts.
    expect(
      matchKeybinding(bindings, keyEvent("€", { ctrl: true, alt: true, code: "KeyE" }), false),
    ).toBeUndefined();
    // Without Option the physical key is never read.
    expect(
      matchKeybinding(bindings, keyEvent("®", { meta: true, code: "KeyR" }), true),
    ).toBeUndefined();
  });
});

describe("the composer's own actions", () => {
  it("lists the seven composer actions last, with the effort steps unbound", () => {
    const composerActions = OCTANT_KEYBINDING_ACTIONS.slice(
      -7 - THREAD_ACTION_IDS.length,
      -THREAD_ACTION_IDS.length,
    );
    expect(composerActions.map((action) => action.id)).toEqual(COMPOSER_ACTION_IDS.slice(5));
    for (const action of composerActions) {
      expect(action.area).toBe("Composer");
    }
    const resolved = resolveOnApple();
    expect(resolved.bindings.has("composer-effort-up")).toBe(false);
    expect(resolved.bindings.has("composer-effort-down")).toBe(false);
    const recorded = resolveOnApple({ "composer-effort-up": "Mod+Alt+ArrowUp" });
    expect(recorded.rejected).toEqual([]);
    expect(matchKeybinding(recorded, keyEvent("ArrowUp", { meta: true, alt: true }), true)).toBe(
      "composer-effort-up",
    );
  });

  it("a composer chord may hold Enter with Mod and plain Enter is refused", () => {
    const composer = { composer: true } as const;
    expect(parseChord("Mod+Enter", composer)).toMatchObject({ status: "ok" });
    expect(parseChord("Alt+Shift+Enter", composer)).toMatchObject({ status: "ok" });
    expect(parseChord("Enter", composer)).toMatchObject({ status: "invalid" });
    expect(parseChord("Shift+Enter", composer)).toMatchObject({ status: "invalid" });
    // Everywhere else Enter stays reserved, modifier or not.
    expect(parseChord("Mod+Enter")).toMatchObject({ status: "invalid" });
    expect(resolveOnApple({ "toggle-sidebar": "Mod+Enter" }).rejected).toHaveLength(1);
    expect(resolveOnApple({ "composer-send-other": "Alt+Enter" }).rejected).toEqual([]);
    expect(
      eventRunsKeybinding(
        resolveOnApple(),
        "composer-send-queued-now",
        keyEvent("Enter", { meta: true, shift: true }),
        true,
      ),
    ).toBe(true);
  });

  it("the provider steps do not compete with the terminal cycle on the same chord", () => {
    const resolved = resolveOnApple();
    const down = keyEvent("ArrowDown", { meta: true, shift: true });
    expect(shadowedActions(resolved)).toEqual([]);
    expect(eventRunsKeybinding(resolved, "model-picker-next-provider", down, true)).toBe(true);
    expect(matchTerminalKeybinding(resolved, down, true)).toBe("terminal-cycle-next");
    expect(matchKeybinding(resolved, down, true)).toBeUndefined();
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

  it("shares a default chord with no other action that competes for it, on either platform", () => {
    for (const apple of [true, false]) {
      const resolved = resolveKeybindings({}, apple);
      // Two actions compete only where isShadowedKeybinding would report one;
      // unbound actions hold no chord at all.
      expect(shadowedActions(resolved)).toEqual([]);
      const place = (action: (typeof OCTANT_KEYBINDING_ACTIONS)[number]) =>
        action.page ?? action.scope ?? "global";
      const chords = OCTANT_KEYBINDING_ACTIONS.flatMap((action) => {
        const chord = defaultChordFor(action, apple);
        return chord === undefined ? [] : [`${place(action)} ${chord}`];
      });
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

describe("moving between threads from the keyboard", () => {
  const keyEventOf = (key: string, mods: { meta?: boolean; ctrl?: boolean; alt?: boolean } = {}) =>
    keyEvent(key, mods);

  it("moves to the next and previous thread on Command+Option and the arrows on Apple hardware", () => {
    const bound = resolveOnApple();
    expect(matchKeybinding(bound, keyEventOf("ArrowDown", { meta: true, alt: true }), true)).toBe(
      "thread-next",
    );
    expect(matchKeybinding(bound, keyEventOf("ArrowUp", { meta: true, alt: true }), true)).toBe(
      "thread-previous",
    );
  });

  it("leaves next and previous thread unset on Windows and Linux, where the system holds Ctrl+Alt+Arrow", () => {
    const bound = resolveElsewhere();
    expect(bound.bindings.has("thread-next")).toBe(false);
    expect(bound.bindings.has("thread-previous")).toBe(false);
    expect(
      resolveElsewhere({ "thread-next": "Mod+Alt+J" }).bindings.get("thread-next"),
    ).toBeDefined();
  });

  it("jumps to a numbered thread on Mod+1 to Mod+9 in the desktop app and leaves them unset in a browser", () => {
    const inDesktop = resolveKeybindings({}, true, true);
    const inBrowser = resolveKeybindings({}, true, false);
    expect(matchKeybinding(inDesktop, keyEventOf("3", { meta: true }), true)).toBe("thread-jump-3");
    expect(inBrowser.bindings.has("thread-jump-3")).toBe(false);
    expect(
      resolveKeybindings({ "thread-jump-3": "Mod+Alt+3" }, true, false).bindings.has(
        "thread-jump-3",
      ),
    ).toBe(true);
    const jump = OCTANT_KEYBINDING_ACTIONS.find((action) => action.id === "thread-jump-1");
    expect(jump === undefined ? undefined : defaultChordFor(jump, true, false)).toBeUndefined();
  });

  it("stops the running turn on Mod+. and sends and goes next on Mod+Alt+Enter", () => {
    const bound = resolveOnApple();
    expect(matchKeybinding(bound, keyEventOf(".", { meta: true }), true)).toBe("thread-stop");
    expect(
      eventRunsKeybinding(
        bound,
        "composer-send-and-next",
        keyEventOf("Enter", { meta: true, alt: true }),
        true,
      ),
    ).toBe(true);
  });

  it("lists the new actions after every earlier one, so saved chords keep their action", () => {
    const ids = OCTANT_KEYBINDING_ACTIONS.map((action) => action.id);
    expect(ids.indexOf("thread-next")).toBeGreaterThan(ids.indexOf("model-picker-next-provider"));
    expect(ids.slice(-THREAD_ACTION_IDS.length)).toEqual([...THREAD_ACTION_IDS]);
  });
});
