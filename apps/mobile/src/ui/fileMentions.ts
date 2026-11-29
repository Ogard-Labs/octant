export interface ActiveFileMention {
  /** Index of the `@` character in the draft. */
  readonly start: number;
  /** End index of the active `@query` token. */
  readonly end: number;
  /** The characters typed after `@`, without whitespace. */
  readonly query: string;
}

const VALID_MENTION_QUERY = /^[^\s@]*$/;

/**
 * Finds an active `@file` mention token at the caret (or end of draft).
 * Requires `@` to stand at the start of the text or right after whitespace so
 * email addresses like `name@example.com` do not open the file picker.
 */
export function activeFileMentionQuery(
  draft: string,
  caret: number = draft.length,
): ActiveFileMention | undefined {
  const clamped = Math.max(0, Math.min(caret, draft.length));
  const prefix = draft.slice(0, clamped);
  const atIndex = prefix.lastIndexOf("@");
  if (atIndex < 0) return undefined;
  if (atIndex > 0 && !/\s/.test(prefix[atIndex - 1] ?? "")) return undefined;
  const query = prefix.slice(atIndex + 1);
  if (!VALID_MENTION_QUERY.test(query)) return undefined;
  return { start: atIndex, end: clamped, query };
}

/**
 * Replaces the active `@query` span with `@<path> ` while preserving any text
 * before and after the token.
 */
export function applyFileMention(
  draft: string,
  active: ActiveFileMention,
  relativePath: string,
): string {
  const before = draft.slice(0, active.start);
  const after = draft.slice(active.end);
  const needsSpace = after.length === 0 || !/^\s/.test(after);
  return `${before}@${relativePath}${needsSpace ? " " : ""}${after}`;
}
