/**
 * The chords that reach Octant's global surfaces, and the rules for changing
 * them.
 *
 * Keybindings are a preference about this client's own keyboard, not an
 * authority: rebinding a chord changes which panel a key opens and nothing
 * else. Every effect a surface can reach is still decided on the server, so
 * this module stays pure — it parses, formats, matches, and merges, and never
 * reads a keyboard or a file.
 */

/** An action a chord can be bound to. Ids are durable: overrides name them. */
export type OctantKeybindingActionId =
  | "command-palette"
  | "context-usage"
  | "code-file-search"
  | "code-content-search"
  | "zen-mode"
  | "toggle-sidebar"
  | "home"
  | "new-thread"
  | "new-todo"
  | "next-waiting-thread"
  | "reply-detail-cycle"
  | "dictate"
  | "composer-stash"
  | "zen-next-space"
  | "zen-previous-space"
  | "open-navigator"
  | "review-next"
  | "review-previous"
  | "review-open"
  | "review-complete"
  | "review-send-back"
  | "review-snooze"
  | "review-mark-seen"
  | "thread-search"
  | "toggle-side-panel"
  | "terminal-toggle"
  | OctantTerminalActionId;

/** The actions a terminal itself answers, so its handler can cover every one. */
export type OctantTerminalActionId =
  | "terminal-focus-next"
  | "terminal-focus-previous"
  | "terminal-cycle-next"
  | "terminal-cycle-previous"
  | "terminal-find"
  | "terminal-new"
  | "terminal-close"
  | "terminal-split-right"
  | "terminal-split-down";

const TERMINAL_ACTION_IDS: Readonly<Record<OctantTerminalActionId, true>> = {
  "terminal-focus-next": true,
  "terminal-focus-previous": true,
  "terminal-cycle-next": true,
  "terminal-cycle-previous": true,
  "terminal-find": true,
  "terminal-new": true,
  "terminal-close": true,
  "terminal-split-right": true,
  "terminal-split-down": true,
};

function isTerminalAction(id: OctantKeybindingActionId): id is OctantTerminalActionId {
  return Object.hasOwn(TERMINAL_ACTION_IDS, id);
}

export interface OctantKeybindingAction {
  readonly id: OctantKeybindingActionId;
  readonly label: string;
  /** Where the action lives, so the settings list can group it. */
  readonly area: "Shell" | "Code" | "Review" | "Terminal";
  /** The default on Apple hardware, and everywhere when no other is given. */
  readonly defaultChord: string;
  /**
   * The default on Windows and Linux, where it differs. There `Mod` is
   * Control, and Control with a letter is a key the shell reads, so a
   * terminal command that takes a plain `Mod` letter on Apple hardware needs
   * another chord there.
   */
  readonly windowsLinuxDefaultChord?: string;
  /**
   * An action that only means something while one page has focus. Its chord
   * may be a bare key, because that page decides when a keystroke is typing
   * and when it is a command; every other action must hold Mod or Alt.
   */
  readonly page?: "review";
  /**
   * An action that answers only while a terminal or composer holds focus.
   * A terminal chord must hold Mod or Alt, and may name Escape with a modifier
   * so ordinary Escape can still reach the shell.
   */
  readonly scope?: "terminal" | "composer";
}

/**
 * `Mod` is Command on Apple hardware and Control elsewhere. Writing the
 * defaults with it keeps one binding correct on both rather than shipping two
 * tables that can drift apart.
 */
export const OCTANT_KEYBINDING_ACTIONS: ReadonlyArray<OctantKeybindingAction> = [
  {
    id: "command-palette",
    label: "Open the command palette",
    area: "Shell",
    defaultChord: "Mod+K",
  },
  {
    id: "context-usage",
    label: "Show context usage",
    area: "Shell",
    defaultChord: "Mod+Shift+U",
  },
  {
    id: "toggle-sidebar",
    label: "Show or hide the sidebar",
    area: "Shell",
    defaultChord: "Mod+\\",
  },
  { id: "home", label: "Go to the home screen", area: "Shell", defaultChord: "Mod+Shift+H" },
  { id: "new-thread", label: "Start a new thread", area: "Shell", defaultChord: "Mod+N" },
  // L for list. Held by no other default and no desktop menu item. Like the
  // home chord it answers in a text field, where a thought to note down often
  // arrives.
  { id: "new-todo", label: "Add a to-do", area: "Shell", defaultChord: "Mod+Shift+L" },
  {
    id: "next-waiting-thread",
    label: "Jump to the next thread that needs you",
    area: "Shell",
    defaultChord: "Mod+Shift+J",
  },
  {
    id: "reply-detail-cycle",
    label: "Change reply detail in this thread",
    area: "Shell",
    // Mod+Shift+D is held by no default here, no desktop menu item, and no
    // macOS or Windows system chord. In a browser it is Bookmark all tabs
    // (Safari: Add to Reading List), which a page may take; the window
    // listener prevents the default only when the chord runs this action.
    defaultChord: "Mod+Shift+D",
  },
  {
    id: "zen-next-space",
    label: "Show the next Zen space",
    area: "Shell",
    defaultChord: "Mod+Alt+]",
  },
  {
    id: "zen-previous-space",
    label: "Show the previous Zen space",
    area: "Shell",
    defaultChord: "Mod+Alt+[",
  },
  { id: "code-file-search", label: "Find a file by name", area: "Code", defaultChord: "Mod+P" },
  {
    id: "code-content-search",
    label: "Find text across the repository",
    area: "Code",
    defaultChord: "Mod+Shift+F",
  },
  {
    id: "review-next",
    label: "Next finished thread",
    area: "Review",
    defaultChord: "J",
    page: "review",
  },
  {
    id: "review-previous",
    label: "Previous finished thread",
    area: "Review",
    defaultChord: "K",
    page: "review",
  },
  {
    id: "review-open",
    label: "Open the finished thread",
    area: "Review",
    defaultChord: "Enter",
    page: "review",
  },
  {
    id: "review-complete",
    label: "Settle the thread",
    area: "Review",
    defaultChord: "C",
    page: "review",
  },
  {
    id: "review-send-back",
    label: "Send the thread back with a follow-up",
    area: "Review",
    defaultChord: "S",
    page: "review",
  },
  {
    id: "review-snooze",
    label: "Snooze the thread",
    area: "Review",
    defaultChord: "Z",
    page: "review",
  },
  {
    id: "review-mark-seen",
    label: "Mark the thread seen",
    area: "Review",
    defaultChord: "E",
    page: "review",
  },
  {
    id: "terminal-focus-next",
    label: "Move focus out of the terminal to the next control",
    area: "Terminal",
    defaultChord: "Mod+Escape",
    scope: "terminal",
  },
  {
    id: "terminal-focus-previous",
    label: "Move focus out of the terminal to the previous control",
    area: "Terminal",
    defaultChord: "Mod+Shift+Escape",
    scope: "terminal",
  },
  {
    id: "dictate",
    label: "Dictate into the focused message (tap to toggle, hold to talk)",
    area: "Shell",
    // M for microphone. The desktop menu holds Mod+M (Minimize) but not this,
    // and no other default does. It answers in a text field, which is where
    // dictation goes. Earlier actions keep priority for a shared chord, so a
    // person who already saved that chord for another action keeps it.
    defaultChord: "Mod+Shift+M",
  },
  {
    id: "zen-mode",
    label: "Toggle Zen desk",
    area: "Shell",
    // E for enter. Held by no other default and no desktop menu item. Its first
    // default, Mod+Shift+Z, is Redo in a text field. It follows existing
    // actions so their saved chords keep priority.
    defaultChord: "Mod+Shift+E",
  },
  {
    id: "composer-stash",
    label: "Stash or restore a draft in the composer",
    area: "Shell",
    scope: "composer",
    // Keep existing custom chords ahead of the newly introduced default.
    defaultChord: "Mod+S",
  },
  // Listed last, so a chord a person saved on an earlier action stays with it.
  // Shells read the arrows alone, with Alt or with Control, and none binds them
  // with both Mod and Shift; no browser, desktop menu or system chord holds
  // Mod+Shift with Up or Down.
  {
    id: "terminal-cycle-next",
    label: "Focus the next open terminal of this thread",
    area: "Terminal",
    defaultChord: "Mod+Shift+ArrowDown",
    scope: "terminal",
  },
  {
    id: "terminal-cycle-previous",
    label: "Focus the previous open terminal of this thread",
    area: "Terminal",
    defaultChord: "Mod+Shift+ArrowUp",
    scope: "terminal",
  },
  {
    id: "open-navigator",
    label: "Open Navigator",
    area: "Shell",
    // A for ask. Held by no other default and no desktop menu item, and it
    // types nothing in a text field, where it also answers. Listed after every
    // earlier action, so a chord a person already saved on one stays with it.
    defaultChord: "Mod+Shift+A",
  },
  {
    id: "thread-search",
    label: "Search threads",
    area: "Shell",
    // K beside the palette's Mod+K: one key for finding a command, the other
    // for finding a thread. Held by no other default and no desktop menu item;
    // the code editor keeps its own Delete Line on it. Listed last, so a chord
    // a person already saved on an earlier action stays with that action.
    defaultChord: "Mod+Shift+K",
  },
  {
    id: "toggle-side-panel",
    label: "Show or hide the side panel",
    area: "Shell",
    // B for beside. Held by no other default and no desktop menu item, and it
    // types nothing in a text field, where it also answers: hiding the tools
    // while writing is when a person wants the room. Listed last, so a chord a
    // person already saved on an earlier action stays with that action.
    defaultChord: "Mod+Shift+B",
  },
  {
    id: "terminal-find",
    label: "Find in the terminal's output",
    area: "Terminal",
    // Octant's own: the terminal it otherwise follows has no find. In a
    // focused terminal it takes the chord a global action may also hold
    // (repository search, off Apple hardware); everywhere else that action
    // still runs. Control+F is a shell key on Windows and Linux (forward one
    // character), so there it holds Shift as well.
    defaultChord: "Mod+F",
    windowsLinuxDefaultChord: "Mod+Shift+F",
    scope: "terminal",
  },
  // The chords below follow, on Apple hardware, the terminal Octant otherwise
  // follows (maintainer decision, 2026-12-07). On Windows and Linux, Control
  // with D, N and W are keys the shell reads (end of input, next line, delete
  // a word), so there they hold Shift as well and depart from it on purpose.
  {
    id: "terminal-toggle",
    label: "Show or hide the terminal",
    area: "Terminal",
    // The same everywhere, and the window's while a terminal has focus, so the
    // shell receives nothing. On Windows and Linux that is Control+J, which a
    // shell reads as Enter but some programs bind (nano justifies, fzf and vim
    // move down a line, less moves forward a line): those lose it unless the
    // person rebinds this action in Settings. It answers in a text field and
    // the code editor too, where it types nothing.
    defaultChord: "Mod+J",
  },
  {
    id: "terminal-new",
    label: "Open a new terminal",
    area: "Terminal",
    defaultChord: "Mod+N",
    windowsLinuxDefaultChord: "Mod+Shift+N",
    scope: "terminal",
  },
  {
    id: "terminal-close",
    label: "Close the terminal",
    area: "Terminal",
    defaultChord: "Mod+W",
    windowsLinuxDefaultChord: "Mod+Shift+W",
    scope: "terminal",
  },
  {
    id: "terminal-split-right",
    label: "Split the terminal to the right",
    area: "Terminal",
    defaultChord: "Mod+D",
    windowsLinuxDefaultChord: "Mod+Shift+D",
    scope: "terminal",
  },
  {
    id: "terminal-split-down",
    label: "Split the terminal down",
    area: "Terminal",
    defaultChord: "Mod+Shift+D",
    windowsLinuxDefaultChord: "Mod+Alt+Shift+D",
    scope: "terminal",
  },
];

/** The default chord an action starts on, on this platform. */
export function defaultChordFor(action: OctantKeybindingAction, apple: boolean): string {
  return apple ? action.defaultChord : (action.windowsLinuxDefaultChord ?? action.defaultChord);
}

export interface OctantChord {
  /** Command on Apple hardware, Control elsewhere. */
  readonly mod: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  /** The printable key, lowercased, or a named key such as `Escape`. */
  readonly key: string;
}

/**
 * Keys a binding may not take over.
 *
 * A chord that is just a letter, or one qualified only by Shift, is ordinary
 * typing; accepting it would make the app swallow characters in every text
 * field. Tab and Escape are how a keyboard user leaves a surface, so they stay
 * with the platform whatever modifiers are held.
 */
const RESERVED_KEYS = new Set(["tab", "escape", "enter", " "]);
/** A page's own commands may take Enter, because the page decides when it is typing. */
const PAGE_RESERVED_KEYS = new Set(["tab", "escape", " "]);
/**
 * The terminal's own chords sit on top of a surface that already owns Tab and
 * Escape, so a chord there may name them with a modifier. Enter and Space stay
 * reserved: the shell types them.
 */
const TERMINAL_RESERVED_KEYS = new Set(["enter", " "]);

/**
 * Chords a text field, the message editor or the desktop Edit menu already
 * answers. The message editor undoes and redoes on keydown, and the window
 * listeners act on the same event: a shortcut on Mod+Z undid the text and ran
 * as well, and one on Mod+C ran instead of copying. The editor redoes on Mod+Y
 * whether or not Shift is held, so both are here.
 */
const TEXT_EDITING_CHORDS: ReadonlyMap<string, string> = new Map([
  ["Mod+Z", "Undo"],
  ["Mod+Shift+Z", "Redo"],
  ["Mod+Y", "Redo"],
  ["Mod+Shift+Y", "Redo"],
  ["Mod+X", "Cut"],
  ["Mod+C", "Copy"],
  ["Mod+V", "Paste"],
  ["Mod+A", "Select All"],
]);

export type OctantChordParse =
  | { readonly status: "ok"; readonly chord: OctantChord }
  | { readonly status: "invalid"; readonly reason: string };

/**
 * Read a chord written as `Mod+Shift+F`.
 *
 * Deliberately strict: an override the user typed by hand is rejected with a
 * reason rather than silently becoming a chord they did not ask for.
 */
export function parseChord(
  text: string,
  options: { readonly page?: boolean; readonly terminal?: boolean } = {},
): OctantChordParse {
  const parts = text
    .split("+")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return { status: "invalid", reason: "Write a chord, such as Mod+K." };
  let mod = false;
  let shift = false;
  let alt = false;
  let key: string | undefined;
  for (const part of parts) {
    const normalized = part.toLowerCase();
    if (normalized === "mod" || normalized === "cmd" || normalized === "ctrl") {
      mod = true;
      continue;
    }
    if (normalized === "shift") {
      shift = true;
      continue;
    }
    if (normalized === "alt" || normalized === "option") {
      alt = true;
      continue;
    }
    if (key !== undefined) {
      return { status: "invalid", reason: "A chord may name only one key." };
    }
    key = normalized;
  }
  if (key === undefined) return { status: "invalid", reason: "A chord must name a key." };
  const reserved =
    options.terminal === true
      ? TERMINAL_RESERVED_KEYS
      : options.page === true
        ? PAGE_RESERVED_KEYS
        : RESERVED_KEYS;
  if (reserved.has(key)) {
    return { status: "invalid", reason: `${part(key)} is reserved for the platform.` };
  }
  if (!mod && !alt && options.page !== true) {
    return {
      status: "invalid",
      reason: "A chord must hold Mod or Alt, so it cannot swallow ordinary typing.",
    };
  }
  const chord = { mod, shift, alt, key };
  if (options.page !== true && options.terminal !== true) {
    const written = formatChord(chord);
    const command = TEXT_EDITING_CHORDS.get(written);
    if (command !== undefined) {
      return { status: "invalid", reason: `${written} is ${command} in text fields.` };
    }
  }
  return { status: "ok", chord };
}

/** How a chord for this action is read: pages allow bare keys, terminals allow Escape. */
export function chordRulesFor(action: OctantKeybindingAction): {
  readonly page: boolean;
  readonly terminal: boolean;
} {
  return { page: action.page !== undefined, terminal: action.scope === "terminal" };
}

/** Chords are matched in lower case; these keys are written back as they are read. */
const NAMED_KEYS: Readonly<Record<string, string>> = {
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
};

function part(key: string): string {
  const named = NAMED_KEYS[key];
  if (named !== undefined) return named;
  return key.length === 1 ? key.toUpperCase() : `${key[0]?.toUpperCase() ?? ""}${key.slice(1)}`;
}

/** Write a chord back out in the form {@link parseChord} reads. */
export function formatChord(chord: OctantChord): string {
  return [
    ...(chord.mod ? ["Mod"] : []),
    ...(chord.alt ? ["Alt"] : []),
    ...(chord.shift ? ["Shift"] : []),
    part(chord.key),
  ].join("+");
}

/**
 * Read the chord a keyboard event carries.
 *
 * On Apple hardware `Mod` is Command alone: Control there is Cocoa's own text
 * editing (Ctrl+K deletes to end of line, Ctrl+A goes to line start), so
 * treating it as `Mod` would take those away from every field in the app.
 */
export function chordFromEvent(
  event: {
    readonly key: string;
    readonly metaKey: boolean;
    readonly ctrlKey: boolean;
    readonly shiftKey: boolean;
    readonly altKey: boolean;
  },
  apple: boolean,
): OctantChord {
  return {
    mod: apple ? event.metaKey : event.metaKey || event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
    key: event.key.toLowerCase(),
  };
}

export function sameChord(left: OctantChord, right: OctantChord): boolean {
  return (
    left.mod === right.mod &&
    left.shift === right.shift &&
    left.alt === right.alt &&
    left.key === right.key
  );
}

export interface OctantKeybindingRejection {
  readonly actionId: string;
  readonly chord: string;
  readonly reason: string;
}

export interface OctantKeybindings {
  /** The chord each action answers to, defaults included. */
  readonly bindings: ReadonlyMap<OctantKeybindingActionId, OctantChord>;
  /**
   * Overrides that were not applied, each with why. Reporting them is what
   * keeps a typo in the JSON from silently leaving an action unreachable.
   */
  readonly rejected: ReadonlyArray<OctantKeybindingRejection>;
}

/**
 * Merge the user's overrides onto the defaults.
 *
 * Every action always ends up bound: an override that cannot be read, names an
 * action that does not exist, or collides with one already taken leaves that
 * action on its default rather than unreachable. `apple` picks each action's
 * default for the keyboard in front of the person.
 */
export function resolveKeybindings(
  overrides: Readonly<Record<string, string>>,
  apple: boolean,
): OctantKeybindings {
  const bindings = new Map<OctantKeybindingActionId, OctantChord>();
  const rejected: OctantKeybindingRejection[] = [];
  const known = new Map(OCTANT_KEYBINDING_ACTIONS.map((action) => [String(action.id), action]));

  for (const [actionId, chord] of Object.entries(overrides)) {
    const action = known.get(actionId);
    if (action === undefined) {
      rejected.push({ actionId, chord, reason: "No such action." });
      continue;
    }
    const parsed = parseChord(chord, chordRulesFor(action));
    if (parsed.status !== "ok") {
      rejected.push({ actionId, chord, reason: parsed.reason });
      continue;
    }
    bindings.set(action.id, parsed.chord);
  }

  for (const action of OCTANT_KEYBINDING_ACTIONS) {
    if (bindings.has(action.id)) continue;
    const fallback = parseChord(defaultChordFor(action, apple), chordRulesFor(action));
    if (fallback.status === "ok") bindings.set(action.id, fallback.chord);
  }

  return { bindings, rejected };
}

/**
 * Which action a keyboard event runs, if any.
 *
 * When two actions share a chord the first in the action table wins, matching
 * what {@link isShadowedKeybinding} reports, so the warning the user sees is on
 * the action that is actually being shadowed.
 */
export function matchKeybinding(
  keybindings: OctantKeybindings,
  event: Parameters<typeof chordFromEvent>[0],
  apple: boolean,
): OctantKeybindingActionId | undefined {
  const chord = chordFromEvent(event, apple);
  if (!chord.mod && !chord.alt) return undefined;
  for (const action of OCTANT_KEYBINDING_ACTIONS) {
    // A page's or a terminal's commands answer only there; the window-level
    // listeners that call this must never run one from anywhere else.
    if (action.page !== undefined || action.scope !== undefined) continue;
    const bound = keybindings.bindings.get(action.id);
    if (bound !== undefined && sameChord(bound, chord)) return action.id;
  }
  return undefined;
}

/**
 * Which of a page's own commands a keyboard event runs, if any.
 *
 * The page calls this only from its own key handler and only when the event is
 * not typing into a field, so a bare letter bound here never reaches the
 * composer or any other text control.
 */
export function matchPageKeybinding(
  keybindings: OctantKeybindings,
  page: NonNullable<OctantKeybindingAction["page"]>,
  event: Parameters<typeof chordFromEvent>[0],
  apple: boolean,
): OctantKeybindingActionId | undefined {
  const chord = chordFromEvent(event, apple);
  for (const action of OCTANT_KEYBINDING_ACTIONS) {
    if (action.page !== page) continue;
    const bound = keybindings.bindings.get(action.id);
    if (bound !== undefined && sameChord(bound, chord)) return action.id;
  }
  return undefined;
}

/**
 * Whether an action lost its chord to an earlier action in the table, and so
 * never runs. Anything that tells the user a chord must ask this first, or it
 * advertises a key that does nothing.
 */
export function isShadowedKeybinding(
  keybindings: OctantKeybindings,
  actionId: OctantKeybindingActionId,
): boolean {
  return keybindingHolder(keybindings, actionId) !== undefined;
}

/**
 * The action that holds this action's chord in its place, when it is not this
 * action itself.
 *
 * Two actions compete for a chord only where both answer. Global chords
 * compete with each other, a page's only with that page's, and a terminal's
 * only with the terminal's: in a focused terminal its command takes the chord,
 * and a global action on the same chord runs everywhere else. A composer's
 * command yields to a global action listed ahead of it. The action listed
 * first keeps the chord.
 */
export function keybindingHolder(
  keybindings: OctantKeybindings,
  actionId: OctantKeybindingActionId,
): OctantKeybindingActionId | undefined {
  const action = OCTANT_KEYBINDING_ACTIONS.find((candidate) => candidate.id === actionId);
  const chord = keybindings.bindings.get(actionId);
  if (action === undefined || chord === undefined) return undefined;
  const holder = OCTANT_KEYBINDING_ACTIONS.find((earlier) => {
    const bound = keybindings.bindings.get(earlier.id);
    return (
      bound !== undefined &&
      sameChord(bound, chord) &&
      earlier.page === action.page &&
      (earlier.scope === action.scope ||
        (earlier.scope === undefined && action.scope === "composer"))
    );
  });
  return holder === undefined || holder === action ? undefined : holder.id;
}

/**
 * Which terminal command a keyboard event runs, if any.
 *
 * The terminal calls this from its own key handler, before the key reaches the
 * shell, and prevents the press's default, so a window listener skips it: a
 * terminal command wins its chord over a global action while the terminal has
 * focus. Two terminal commands on one chord leave it with the one listed
 * first, as {@link isShadowedKeybinding} reports.
 */
export function matchTerminalKeybinding(
  keybindings: OctantKeybindings,
  event: Parameters<typeof chordFromEvent>[0],
  apple: boolean,
): OctantTerminalActionId | undefined {
  const chord = chordFromEvent(event, apple);
  if (!chord.mod && !chord.alt) return undefined;
  for (const action of OCTANT_KEYBINDING_ACTIONS) {
    if (action.scope !== "terminal" || !isTerminalAction(action.id)) continue;
    const bound = keybindings.bindings.get(action.id);
    if (bound === undefined || !sameChord(bound, chord)) continue;
    if (!isShadowedKeybinding(keybindings, action.id)) return action.id;
  }
  return undefined;
}

/**
 * Read overrides out of the JSON document the user edits.
 *
 * A document that is not an object of strings is refused whole: applying half
 * of a malformed file would leave the user guessing which half took effect.
 */
export function parseKeybindingOverrides(text: string):
  | { readonly status: "ok"; readonly overrides: Record<string, string> }
  | {
      readonly status: "invalid";
      readonly reason: string;
    } {
  if (text.trim().length === 0) return { status: "ok", overrides: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: "invalid", reason: "This is not valid JSON." };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { status: "invalid", reason: "Keybindings must be a JSON object of action to chord." };
  }
  const overrides: Record<string, string> = {};
  for (const [actionId, chord] of Object.entries(parsed)) {
    if (typeof chord !== "string") {
      return { status: "invalid", reason: `The chord for ${actionId} must be text.` };
    }
    overrides[actionId] = chord;
  }
  return { status: "ok", overrides };
}

/** How the chord reads on this platform's keyboard. */
export function describeChord(chord: OctantChord, apple: boolean): string {
  return [
    ...(chord.mod ? [apple ? "⌘" : "Ctrl"] : []),
    ...(chord.alt ? [apple ? "⌥" : "Alt"] : []),
    ...(chord.shift ? [apple ? "⇧" : "Shift"] : []),
    part(chord.key),
  ].join(apple ? "" : "+");
}
