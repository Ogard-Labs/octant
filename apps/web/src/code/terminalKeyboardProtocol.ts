import type { IDisposable, Terminal } from "@xterm/xterm";

/**
 * The first level of the progressive keyboard protocol modern full-screen
 * programs ask for: "disambiguate escape codes". The engine's stable release
 * has none of it, so the terminal answers through the engine's parser hooks:
 * a program that asks (`CSI > 1 u`) gets keys a legacy terminal sends the
 * same way, such as Shift+Enter and Enter, as distinct `CSI … u` sequences,
 * and a program that never asks, a plain shell among them, gets the legacy
 * bytes it always had. Only this level is offered; a program asking for more
 * is told it has this one.
 */
const DISAMBIGUATE = 0b1;
const SUPPORTED_FLAGS = DISAMBIGUATE;
/**
 * The protocol has a program push its flags and pop them on exit; one that
 * pushes without popping would grow the stack forever, so the oldest entry
 * goes, as the protocol says a full stack does.
 */
const MAX_STACK_ENTRIES = 64;

export interface KeyboardProtocol extends IDisposable {
  /** Whether keys are to be sent disambiguated on the screen now in use. */
  readonly disambiguates: () => boolean;
  /** Forgets every program's flags, as a full reset does. */
  readonly reset: () => void;
}

/**
 * `answers` says whether this view may reply to a query now: not while it
 * replays output a program printed earlier, whose questions were answered
 * then, and not from a second view of a shell another view answers for.
 */
export function followKeyboardProtocol(
  terminal: Terminal,
  answers: () => boolean = () => true,
): KeyboardProtocol {
  // The main and alternate screens keep separate stacks, so a full-screen
  // program's flags end with its screen.
  const stacks = { normal: [] as number[], alternate: [] as number[] };
  const stack = () => stacks[terminal.buffer.active.type];
  const current = () => stack().at(-1) ?? 0;
  const handlers: IDisposable[] = [
    // Query: answered with the flags in force.
    terminal.parser.registerCsiHandler({ prefix: "?", final: "u" }, () => {
      if (answers()) terminal.input(`\u001b[?${String(current())}u`, false);
      return true;
    }),
    // Push.
    terminal.parser.registerCsiHandler({ prefix: ">", final: "u" }, (params) => {
      const entries = stack();
      entries.push(flagsOf(params[0]));
      if (entries.length > MAX_STACK_ENTRIES) entries.shift();
      return true;
    }),
    // Pop, one entry unless told how many.
    terminal.parser.registerCsiHandler({ prefix: "<", final: "u" }, (params) => {
      const count = Math.max(1, numberOf(params[0]) ?? 1);
      const entries = stack();
      entries.splice(Math.max(0, entries.length - count), count);
      return true;
    }),
    // Set, add or remove flags in place.
    terminal.parser.registerCsiHandler({ prefix: "=", final: "u" }, (params) => {
      const flags = flagsOf(params[0]);
      const mode = numberOf(params[1]) ?? 1;
      const entries = stack();
      const now = entries.at(-1) ?? 0;
      const next = mode === 2 ? now | flags : mode === 3 ? now & ~flags : flags;
      if (entries.length === 0) entries.push(next);
      else entries[entries.length - 1] = next;
      return true;
    }),
    // A full reset drops every program's flags; the engine still resets.
    terminal.parser.registerEscHandler({ final: "c" }, () => {
      reset();
      return false;
    }),
    // A full-screen program that ended without popping its flags (it
    // crashed, or was killed) must not hand them to the next one: the
    // alternate screen's stack ends when the screen does.
    terminal.buffer.onBufferChange((buffer) => {
      if (buffer.type === "normal") stacks.alternate.length = 0;
    }),
  ];
  const reset = () => {
    stacks.normal.length = 0;
    stacks.alternate.length = 0;
  };
  return {
    disambiguates: () => (current() & DISAMBIGUATE) !== 0,
    reset,
    dispose: () => {
      for (const handler of handlers) handler.dispose();
    },
  };
}

function numberOf(param: number | ReadonlyArray<number> | undefined): number | undefined {
  const value = Array.isArray(param) ? param[0] : param;
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function flagsOf(param: number | ReadonlyArray<number> | undefined): number {
  return (numberOf(param) ?? 0) & SUPPORTED_FLAGS;
}

const LEGACY_UNLESS_MODIFIED: Readonly<Record<string, number>> = {
  Enter: 13,
  Tab: 9,
  Backspace: 127,
};

/**
 * The bytes a key sends once a program asked for disambiguated keys, or
 * nothing where the legacy bytes stand: Escape always, Enter, Tab and
 * Backspace only with a modifier (bare, they stay legacy so a person can still
 * type `reset` after a program that asked exits without undoing it), and a
 * text key with Control or Alt. On Apple hardware Option types characters
 * (`@` and `{` on many keyboards), so it is no modifier for a text key there.
 */
export function disambiguatedKey(event: KeyboardEvent, apple: boolean): string | undefined {
  if (event.metaKey || event.isComposing || event.getModifierState?.("AltGraph") === true) {
    return undefined;
  }
  const modifiers = (event.shiftKey ? 1 : 0) + (event.altKey ? 2 : 0) + (event.ctrlKey ? 4 : 0);
  const sequence = (code: number, mods: number) =>
    mods === 0 ? `\u001b[${String(code)}u` : `\u001b[${String(code)};${String(mods + 1)}u`;
  if (event.key === "Escape") return sequence(27, modifiers);
  const legacy = LEGACY_UNLESS_MODIFIED[event.key];
  if (legacy !== undefined) return modifiers === 0 ? undefined : sequence(legacy, modifiers);
  if ([...event.key].length !== 1) return undefined;
  const textModifiers = apple ? modifiers & ~2 : modifiers;
  // Shift alone only chooses the character, which is typed as text.
  if ((textModifiers & ~1) === 0) return undefined;
  // Off Apple hardware Control+Shift+C and Control+Shift+V are how a terminal
  // copies and pastes; the engine never sends them, so they stay the browser's.
  const letter = event.key.toLowerCase();
  if (!apple && textModifiers === 5 && (letter === "c" || letter === "v")) {
    return undefined;
  }
  // The protocol names a key by its unshifted character: Control+Shift+2 is
  // `2` with Shift, not `@`.
  const base = event.shiftKey ? (UNSHIFTED_BY_CODE[event.code] ?? event.key) : event.key;
  const code = base.toLowerCase().codePointAt(0);
  return code === undefined ? undefined : sequence(code, textModifiers);
}

/**
 * The character each key of the reference layout types without Shift, by its
 * physical position. Letters lower-case on their own; these are the keys whose
 * shifted character is another symbol.
 */
const UNSHIFTED_BY_CODE: Readonly<Record<string, string>> = {
  Digit0: "0",
  Digit1: "1",
  Digit2: "2",
  Digit3: "3",
  Digit4: "4",
  Digit5: "5",
  Digit6: "6",
  Digit7: "7",
  Digit8: "8",
  Digit9: "9",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Comma: ",",
  Period: ".",
  Slash: "/",
};
