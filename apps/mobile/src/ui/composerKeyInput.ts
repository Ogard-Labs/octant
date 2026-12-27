export interface ComposerKeyPressInput {
  readonly key: string;
  readonly shiftKey?: boolean | undefined;
  readonly metaKey?: boolean | undefined;
  readonly ctrlKey?: boolean | undefined;
  readonly altKey?: boolean | undefined;
  readonly canSend: boolean;
  /** True for web or attached hardware keyboards; false keeps software Return as newline. */
  readonly hardwareKeyboard: boolean;
}

/** `send-other`: the send that goes the other way while a turn runs, and is Send otherwise. */
export type ComposerKeyAction = "send" | "send-other" | "newline" | "ignore";

/**
 * Decides whether a key press in a composer should send the message, insert a
 * newline, or pass through untouched.
 *
 * - Plain Return/Enter on a hardware keyboard sends when the draft can send.
 * - Shift+Return always inserts a newline without sending.
 * - Command/Ctrl+Return is the other send when the draft can send.
 * - Touch software keyboards keep Return as a newline so multiline drafts work
 *   comfortably on a phone.
 */
export function classifyComposerKeyPress(input: ComposerKeyPressInput): ComposerKeyAction {
  const isEnter = input.key === "Enter" || input.key === "\r" || input.key === "\n";
  if (!isEnter) return "ignore";
  if (input.shiftKey === true) return "newline";
  if (input.altKey === true) return "ignore";
  if (input.metaKey === true || input.ctrlKey === true) {
    return input.canSend ? "send-other" : "ignore";
  }
  if (!input.hardwareKeyboard) return "newline";
  return input.canSend ? "send" : "ignore";
}
