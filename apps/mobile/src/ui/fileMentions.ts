import { atMentionTail, insertAtMentionText } from "@octant/domain/agent-mentions";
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
 * Finds an active `@` mention token at the caret (or end of draft).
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
  // A tap can put the caret midway through a name. Replace the whole name,
  // leaving punctuation and the next word in place.
  const rest = atMentionTail(draft, clamped);
  return { start: atIndex, end: clamped + rest.length, query: query + rest };
}

/**
 * Replaces the active `@query` span with `@<path> ` while preserving any text
 * before and after the token.
 */
export function applyFileMention(
  draft: string,
  active: ActiveFileMention,
  relativePath: string,
): { readonly draft: string; readonly caret: number } {
  return insertAtMentionText(draft, active, "@" + relativePath);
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
