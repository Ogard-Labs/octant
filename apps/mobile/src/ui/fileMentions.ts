import { MAX_FILE_MENTIONS_PER_TURN } from "@octant/contracts";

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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Adds a picked `@file` relative path to the turn's mention list without
 * duplicates and within the contract's per-turn cap.
 */
export function recordFileMentionPath(
  paths: ReadonlyArray<string>,
  relativePath: string,
): ReadonlyArray<string> {
  const trimmed = relativePath.trim();
  if (trimmed.length === 0) return paths;
  if (paths.includes(trimmed)) return paths;
  if (paths.length >= MAX_FILE_MENTIONS_PER_TURN) return paths;
  return [...paths, trimmed];
}

/**
 * Keeps only previously picked `@file` paths whose `@<path>` token still
 * appears in the draft. Editing or deleting a mention drops it before send so
 * the host does not attach context for a file the person removed.
 */
export function pruneFileMentionPaths(
  draft: string,
  paths: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (paths.length === 0) return paths;
  const kept = paths.filter((path) => {
    const pattern = new RegExp(
      `(?:^|\\s)@${escapeRegExp(path)}(?=$|[\\s,;:!?)}\\]"']|\\.(?:$|\\s))`,
    );
    return pattern.test(draft);
  });
  return kept.length === paths.length ? paths : kept;
}
