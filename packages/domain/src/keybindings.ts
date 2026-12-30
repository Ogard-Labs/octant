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
  | "new-coordinator"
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
  | "composer-model-picker"
  | "composer-effort-picker"
  | "composer-access-picker"
  | "composer-where-picker"
  | "composer-branch-picker"
  | "composer-send-other"
  | "composer-send-queued-now"
  | "composer-edit-queued"
  | "composer-effort-up"
  | "composer-effort-down"
  | "model-picker-previous-provider"
  | "model-picker-next-provider"
  | "thread-next"
  | "thread-previous"
  | OctantThreadJumpActionId
  | "thread-stop"
  | "composer-send-and-next"
  | OctantTerminalActionId;

/** Open the nth visible sidebar thread, for n from 1 to 9. */
export type OctantThreadJumpActionId =
  | "thread-jump-1"
  | "thread-jump-2"
  | "thread-jump-3"
  | "thread-jump-4"
  | "thread-jump-5"
  | "thread-jump-6"
  | "thread-jump-7"
  | "thread-jump-8"
  | "thread-jump-9";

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
  readonly area: "App" | "Threads" | "Composer" | "Files" | "Review" | "Terminal";
  /**
   * The default on Apple hardware, and everywhere when no other is given. An
   * action without one ships unbound and answers only once the person records
   * a chord for it.
   */
  readonly defaultChord?: string;
  /**
   * The default on Windows and Linux, where it differs. There `Mod` is
   * Control, and Control with a letter is a key the shell reads, so a
   * terminal command that takes a plain `Mod` letter on Apple hardware needs
   * another chord there.
   */
  readonly windowsLinuxDefaultChord?: string;
  /**
   * Ships unbound on Windows and Linux, where the system already holds the
   * Apple default's keys. The person can still record a chord.
   */
  readonly unsetOnWindowsLinux?: true;
  /**
   * Ships unbound in a browser client, where the browser keeps the chord for
   * its own tabs. The desktop app has no tabs to protect, so it takes the
   * default.
   */
  readonly desktopAppOnly?: true;
  /**
   * An action that only means something while one page has focus. Its chord
   * may be a bare key, because that page decides when a keystroke is typing
   * and when it is a command; every other action must hold Mod or Alt.
   */
  readonly page?: "review";
  /**
   * An action that answers only while a terminal or composer holds focus, or
   * while the model picker is open. A terminal chord must hold Mod or Alt, and
   * may name Escape with a modifier so ordinary Escape can still reach the
   * shell. A composer chord may name Enter with Mod or Alt, because the
   * composer decides what each send key does; plain Enter stays reserved.
   */
  readonly scope?: "terminal" | "composer" | "model-picker";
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
    area: "App",
    defaultChord: "Mod+K",
  },
  {
    id: "context-usage",
    label: "Show context usage",
    area: "App",
    defaultChord: "Mod+Shift+U",
  },
  {
    id: "toggle-sidebar",
    label: "Show or hide the sidebar",
    area: "App",
    defaultChord: "Mod+\\",
  },
  { id: "home", label: "Go to the home screen", area: "App", defaultChord: "Mod+Shift+H" },
  { id: "new-thread", label: "Start a new thread", area: "Threads", defaultChord: "Mod+N" },
  {
    id: "new-coordinator",
    label: "Start a new coordinator",
    area: "Threads",
    defaultChord: "Mod+Alt+C",
  },
  // L for list. Held by no other default and no desktop menu item. Like the
  // home chord it answers in a text field, where a thought to note down often
  // arrives.
  { id: "new-todo", label: "Add a to-do", area: "App", defaultChord: "Mod+Shift+L" },
  {
    id: "next-waiting-thread",
    label: "Jump to the next thread that needs you",
    area: "Threads",
    defaultChord: "Mod+Shift+J",
  },
  {
    id: "reply-detail-cycle",
    label: "Change reply detail in this thread",
    area: "Threads",
    // R for reply. Its first default, Mod+Shift+D, now dictates, as the
    // composer pickers' chords follow the reference product (maintainer
    // decision, 2026-12-07). Held by no other default, no desktop menu item,
    // and no browser or system chord; on Apple hardware chordFromEvent reads
    // the letter through Option.
    defaultChord: "Mod+Alt+R",
  },
  {
    id: "zen-next-space",
    label: "Show the next Zen space",
    area: "App",
    defaultChord: "Mod+Alt+]",
  },
  {
    id: "zen-previous-space",
    label: "Show the previous Zen space",
    area: "App",
    defaultChord: "Mod+Alt+[",
  },
  { id: "code-file-search", label: "Find a file by name", area: "Files", defaultChord: "Mod+P" },
  {
    id: "code-content-search",
    label: "Find text across the repository",
    area: "Files",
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
    area: "Composer",
    // D for dictate. Its first default, Mod+Shift+M, now opens the model
    // picker (maintainer decision, 2026-12-07). A terminal's split takes the
    // chord while a terminal has focus; dictation starts only from a focused
    // composer, so the two never answer in the same place. It answers in a
    // text field, which is where dictation goes.
    defaultChord: "Mod+Shift+D",
  },
  {
    id: "zen-mode",
    label: "Toggle Zen desk",
    area: "App",
    // E for enter. Mod+Shift+E now opens the effort picker (maintainer
    // decision, 2026-12-07), and its first default, Mod+Shift+Z, is Redo in a
    // text field. Held by no other default and no desktop menu item; on Apple
    // hardware chordFromEvent reads the letter through Option.
    defaultChord: "Mod+Alt+E",
  },
  {
    id: "composer-stash",
    label: "Save or restore a draft in the composer",
    area: "Composer",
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
    area: "App",
    // A for ask. Mod+Shift+A now opens the access picker (maintainer decision,
    // 2026-12-07). Held by no other default and no desktop menu item, and it
    // types nothing in a text field, where it also answers; on Apple hardware
    // chordFromEvent reads the letter through Option.
    defaultChord: "Mod+Alt+A",
  },
  {
    id: "thread-search",
    label: "Search threads",
    area: "Threads",
    // K beside the palette's Mod+K: one key for finding a command, the other
    // for finding a thread. Held by no other default and no desktop menu item;
    // the code editor keeps its own Delete Line on it. Listed last, so a chord
    // a person already saved on an earlier action stays with that action.
    defaultChord: "Mod+Shift+K",
  },
  {
    id: "toggle-side-panel",
    label: "Show or hide the side panel",
    area: "App",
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
  // The composer's pickers. Their chords follow the reference product
  // (maintainer decision, 2026-12-07). They answer anywhere in the window except
  // the code editor, a terminal or a Browser page, and open the picker of the
  // composer in front; the person still picks. Listed last, so a chord a person
  // saved on an earlier action stays with that action.
  {
    id: "composer-model-picker",
    label: "Open the model picker",
    area: "Composer",
    defaultChord: "Mod+Shift+M",
  },
  {
    id: "composer-effort-picker",
    label: "Open the effort picker",
    area: "Composer",
    defaultChord: "Mod+Shift+E",
  },
  {
    id: "composer-access-picker",
    label: "Open the access picker",
    area: "Composer",
    defaultChord: "Mod+Shift+A",
  },
  {
    id: "composer-where-picker",
    label: "Open the worktree picker",
    area: "Composer",
    defaultChord: "Mod+Shift+X",
  },
  {
    id: "composer-branch-picker",
    label: "Open the branch picker",
    area: "Composer",
    defaultChord: "Mod+Shift+G",
  },
  // More composer actions, as the reference product offers them (maintainer
  // decision, 2026-12-07). The composer answers its own: the other send and the
  // queue chords only while a composer has focus.
  {
    id: "composer-send-other",
    label: "Steer or queue instead",
    area: "Composer",
    // Whenever Mod+Enter is what sends, the composer answers this default on
    // Mod+Shift+Enter instead; a recorded chord is used as recorded.
    defaultChord: "Mod+Enter",
    scope: "composer",
  },
  {
    id: "composer-send-queued-now",
    label: "Send the first queued message now",
    area: "Composer",
    // Shared with the other send while Mod+Enter sends: this one answers first
    // when a queued message can be sent now, as in the reference product.
    defaultChord: "Mod+Shift+Enter",
    scope: "composer",
  },
  {
    id: "composer-edit-queued",
    label: "Edit the last queued message",
    area: "Composer",
    // Answers only with the caret at the start of the prompt, where Alt+Up
    // would otherwise move nowhere.
    defaultChord: "Alt+ArrowUp",
    scope: "composer",
  },
  // Unbound, as in the reference product: one level each way is easy to press
  // by accident, so the person chooses a chord before it can change anything.
  { id: "composer-effort-up", label: "Raise the effort level", area: "Composer" },
  { id: "composer-effort-down", label: "Lower the effort level", area: "Composer" },
  // Only while the model picker is open, so they share their chords with the
  // terminal cycle without competing for them.
  {
    id: "model-picker-previous-provider",
    label: "Show the previous provider in the model picker",
    area: "Composer",
    defaultChord: "Mod+Shift+ArrowUp",
    scope: "model-picker",
  },
  {
    id: "model-picker-next-provider",
    label: "Show the next provider in the model picker",
    area: "Composer",
    defaultChord: "Mod+Shift+ArrowDown",
    scope: "model-picker",
  },
  // Moving between threads. Listed last, so a chord a person saved on an
  // earlier action stays with that action. The sidebar's own arrows move focus
  // only while it has focus; these open the thread. On Windows and Linux
  // Ctrl+Alt+Arrow switches workspaces or rotates the screen, so the pair
  // ships unset there.
  {
    id: "thread-next",
    label: "Open the next thread in the sidebar",
    area: "Threads",
    defaultChord: "Mod+Alt+ArrowDown",
    unsetOnWindowsLinux: true,
  },
  {
    id: "thread-previous",
    label: "Open the previous thread in the sidebar",
    area: "Threads",
    defaultChord: "Mod+Alt+ArrowUp",
    unsetOnWindowsLinux: true,
  },
  {
    id: "thread-jump-1",
    label: "Open visible thread 1",
    area: "Threads",
    defaultChord: "Mod+1",
    desktopAppOnly: true,
  },
  {
    id: "thread-jump-2",
    label: "Open visible thread 2",
    area: "Threads",
    defaultChord: "Mod+2",
    desktopAppOnly: true,
  },
  {
    id: "thread-jump-3",
    label: "Open visible thread 3",
    area: "Threads",
    defaultChord: "Mod+3",
    desktopAppOnly: true,
  },
  {
    id: "thread-jump-4",
    label: "Open visible thread 4",
    area: "Threads",
    defaultChord: "Mod+4",
    desktopAppOnly: true,
  },
  {
    id: "thread-jump-5",
    label: "Open visible thread 5",
    area: "Threads",
    defaultChord: "Mod+5",
    desktopAppOnly: true,
  },
  {
    id: "thread-jump-6",
    label: "Open visible thread 6",
    area: "Threads",
    defaultChord: "Mod+6",
    desktopAppOnly: true,
  },
  {
    id: "thread-jump-7",
    label: "Open visible thread 7",
    area: "Threads",
    defaultChord: "Mod+7",
    desktopAppOnly: true,
  },
  {
    id: "thread-jump-8",
    label: "Open visible thread 8",
    area: "Threads",
    defaultChord: "Mod+8",
    desktopAppOnly: true,
  },
  {
    id: "thread-jump-9",
    label: "Open visible thread 9",
    area: "Threads",
    defaultChord: "Mod+9",
    desktopAppOnly: true,
  },
  {
    id: "thread-stop",
    label: "Stop the running turn",
    area: "Threads",
    // Escape already closes cards, pickers and Find, so it cannot stop a turn.
    // The code editor keeps Mod+. for Quick Fix.
    defaultChord: "Mod+.",
  },
  {
    id: "composer-send-and-next",
    label: "Send and go to the next thread that needs you",
    area: "Composer",
    defaultChord: "Mod+Alt+Enter",
    scope: "composer",
  },
];

/** The default chord an action starts on, on this platform; none when it ships unbound. */
export function defaultChordFor(
  action: OctantKeybindingAction,
  apple: boolean,
  desktopApp = true,
): string | undefined {
  if (action.desktopAppOnly === true && !desktopApp) return undefined;
  if (!apple && action.unsetOnWindowsLinux === true) return undefined;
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
 * A composer's own chords may name Enter with Mod or Alt: the composer decides
 * which Enter sends. Plain Enter stays out of reach because every chord here
 * must hold Mod or Alt.
 */
const COMPOSER_RESERVED_KEYS = new Set(["tab", "escape", " "]);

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

/**
 * The composer's formatting keys and its task box key. They are refused for
 * every action whether or not Markdown as you type is on: while it is on the
 * composer acts on them first, so an action bound to one would never run from
 * the prompt, and an action that worked only while the switch was off would
 * stop working the moment it was turned on.
 */
const COMPOSER_FORMATTING_CHORDS: ReadonlyMap<string, string> = new Map([
  ["Mod+B", "Bold"],
  ["Mod+I", "Italic"],
  ["Mod+Shift+S", "Strike-through"],
  ["Mod+E", "Code"],
  ["Mod+Shift+C", "Check a task"],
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
  options: {
    readonly page?: boolean;
    readonly terminal?: boolean;
    readonly composer?: boolean;
  } = {},
): OctantChordParse {
  const parts = text
    .split("+")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return { status: "invalid", reason: "Write a shortcut, such as Mod+K." };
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
      return { status: "invalid", reason: "A shortcut may name only one key." };
    }
    key = normalized;
  }
  if (key === undefined) return { status: "invalid", reason: "A shortcut must name a key." };
  const reserved =
    options.terminal === true
      ? TERMINAL_RESERVED_KEYS
      : options.page === true
        ? PAGE_RESERVED_KEYS
        : options.composer === true
          ? COMPOSER_RESERVED_KEYS
          : RESERVED_KEYS;
  if (reserved.has(key)) {
    return { status: "invalid", reason: `${part(key)} is reserved for the platform.` };
  }
  if (!mod && !alt && options.page !== true) {
    return {
      status: "invalid",
      reason: "A shortcut must hold Command, Ctrl or Alt, so it cannot swallow ordinary typing.",
    };
  }
  const chord = { mod, shift, alt, key };
  if (options.page !== true && options.terminal !== true) {
    const written = formatChord(chord);
    const command = TEXT_EDITING_CHORDS.get(written);
    if (command !== undefined) {
      return { status: "invalid", reason: `${written} is ${command} in text fields.` };
    }
    const format = COMPOSER_FORMATTING_CHORDS.get(written);
    if (format !== undefined) {
      return { status: "invalid", reason: `${written} is ${format} in the composer.` };
    }
  }
  return { status: "ok", chord };
}

/**
 * How a chord for this action is read: pages allow bare keys, terminals allow
 * Escape, composers allow Enter with a modifier.
 */
export function chordRulesFor(action: OctantKeybindingAction): {
  readonly page: boolean;
  readonly terminal: boolean;
  readonly composer: boolean;
} {
  return {
    page: action.page !== undefined,
    terminal: action.scope === "terminal",
    composer: action.scope === "composer",
  };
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
 *
 * There, too, Option turns a letter into another character (Option+R types ®,
 * Option+E is a dead key), so with Command and Option held the letter is read
 * from the physical key. Elsewhere `event.key` is left alone: Control+Alt is
 * AltGr on many layouts and types letters such as ą and €.
 */
export function chordFromEvent(
  event: {
    readonly key: string;
    readonly code?: string;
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
    key: optionLetter(event, apple) ?? event.key.toLowerCase(),
  };
}

function optionLetter(
  event: {
    readonly key: string;
    readonly code?: string;
    readonly metaKey: boolean;
    readonly altKey: boolean;
  },
  apple: boolean,
): string | undefined {
  if (!apple || !event.metaKey || !event.altKey) return undefined;
  if (/^[a-z]$/i.test(event.key)) return undefined;
  const match = /^Key([A-Z])$/.exec(event.code ?? "");
  return match?.[1]?.toLowerCase();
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
 * Every action with a default always ends up bound: an override that cannot be
 * read or names an action that does not exist leaves that action on its
 * default rather than unreachable. An action that ships without a default stays
 * unbound until the person records a chord for it. `apple` picks each action's
 * default for the keyboard in front of the person.
 */
export function resolveKeybindings(
  overrides: Readonly<Record<string, string>>,
  apple: boolean,
  desktopApp = true,
): OctantKeybindings {
  const bindings = new Map<OctantKeybindingActionId, OctantChord>();
  const rejected: OctantKeybindingRejection[] = [];
  const cleared = new Set<OctantKeybindingActionId>();
  const known = new Map(OCTANT_KEYBINDING_ACTIONS.map((action) => [String(action.id), action]));

  for (const [actionId, chord] of Object.entries(overrides)) {
    const action = known.get(actionId);
    if (action === undefined) {
      rejected.push({ actionId, chord, reason: "No such action." });
      continue;
    }
    // The person cleared this one: it has no keys, not its default ones.
    if (chord === "") {
      cleared.add(action.id);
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
    if (bindings.has(action.id) || cleared.has(action.id)) continue;
    const chord = defaultChordFor(action, apple, desktopApp);
    if (chord === undefined) continue;
    const fallback = parseChord(chord, chordRulesFor(action));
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
 * Whether a keyboard event is this action's chord and the action keeps it.
 *
 * For the surfaces that answer their own actions (a composer, the open model
 * picker): each asks only for the actions it can run, so an action an earlier
 * one shadows never runs from there either.
 */
export function eventRunsKeybinding(
  keybindings: OctantKeybindings,
  actionId: OctantKeybindingActionId,
  event: Parameters<typeof chordFromEvent>[0],
  apple: boolean,
): boolean {
  const bound = keybindings.bindings.get(actionId);
  return (
    bound !== undefined &&
    sameChord(bound, chordFromEvent(event, apple)) &&
    !isShadowedKeybinding(keybindings, actionId)
  );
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
    return {
      status: "invalid",
      reason: "Keybindings must be a JSON object of action to shortcut.",
    };
  }
  const overrides: Record<string, string> = {};
  for (const [actionId, chord] of Object.entries(parsed)) {
    if (typeof chord !== "string") {
      return { status: "invalid", reason: `The shortcut for ${actionId} must be text.` };
    }
    overrides[actionId] = chord;
  }
  return { status: "ok", overrides };
}

const ARROW_SYMBOLS: Readonly<Record<string, string>> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
};

/** The keys an Apple keyboard prints and its menus write as a symbol. */
const APPLE_KEY_SYMBOLS: Readonly<Record<string, string>> = {
  ...ARROW_SYMBOLS,
  enter: "↩",
  escape: "⎋",
};

/**
 * How the chord reads on this platform's keyboard. Every key has the one
 * spelling a person meets: an arrow is its arrow, and on Apple hardware Enter
 * and Escape are the symbols beside ⌘, never a word next to it.
 */
export function describeChord(chord: OctantChord, apple: boolean): string {
  return [
    ...(chord.mod ? [apple ? "⌘" : "Ctrl"] : []),
    ...(chord.alt ? [apple ? "⌥" : "Alt"] : []),
    ...(chord.shift ? [apple ? "⇧" : "Shift"] : []),
    (apple ? APPLE_KEY_SYMBOLS : ARROW_SYMBOLS)[chord.key] ?? part(chord.key),
  ].join(apple ? "" : "+");
}
