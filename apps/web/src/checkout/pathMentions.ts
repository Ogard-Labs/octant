/**
 * `@file` mentions in the checkout and folder composers.
 *
 * Completing a path writes it into the draft as `@path` text. The turn also
 * names the selected paths so the host can re-check the bound root and read
 * the file itself. The picker only offers what a confined listing already
 * returned; it grants nothing by naming a file.
 */

import { atMentionTail } from "@octant/domain/agent-mentions";

export interface PathMentionCandidate {
  readonly path: string;
  readonly kind: "file" | "directory";
}

export interface PathMentionQuery {
  /** Index of the `@` that opened this mention. */
  readonly start: number;
  /** Text typed after the `@`, used to filter candidates. */
  readonly query: string;
}

export const MAX_PATH_MENTION_CANDIDATES = 8;

/**
 * Finds the `@…` token the caret sits in, if any.
 *
 * A mention only opens at a word boundary so an email address or a decorator
 * mid-word does not turn into a picker, and it closes at whitespace so the
 * token stays one path.
 */
export function readPathMentionQuery(draft: string, caret: number): PathMentionQuery | undefined {
  if (caret < 0 || caret > draft.length) return undefined;
  const before = draft.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at === -1) return undefined;
  const preceding = at === 0 ? "" : before.charAt(at - 1);
  if (preceding !== "" && !/\s/.test(preceding)) return undefined;
  const query = before.slice(at + 1);
  if (/\s/.test(query)) return undefined;
  return { start: at, query };
}

function score(candidate: PathMentionCandidate, query: string): number {
  const path = candidate.path.toLocaleLowerCase();
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (query === "") return candidate.kind === "directory" ? 1 : 0;
  if (name.startsWith(query)) return 0;
  if (path.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  if (path.includes(query)) return 3;
  return Number.POSITIVE_INFINITY;
}

/**
 * Ranks candidates for a query: closest match first, then shortest path, so the
 * top suggestion is the one the user most likely meant.
 */
export function rankPathMentionCandidates(
  candidates: ReadonlyArray<PathMentionCandidate>,
  query: string,
  limit: number = MAX_PATH_MENTION_CANDIDATES,
): ReadonlyArray<PathMentionCandidate> {
  if (limit <= 0 || candidates.length === 0) return [];
  const needle = query.toLocaleLowerCase();
  const top: Array<{ readonly candidate: PathMentionCandidate; readonly rank: number }> = [];
  const compare = (
    left: { readonly candidate: PathMentionCandidate; readonly rank: number },
    right: { readonly candidate: PathMentionCandidate; readonly rank: number },
  ) =>
    left.rank - right.rank ||
    left.candidate.path.length - right.candidate.path.length ||
    (left.candidate.path < right.candidate.path
      ? -1
      : left.candidate.path > right.candidate.path
        ? 1
        : 0);
  for (const candidate of candidates) {
    const rank = score(candidate, needle);
    if (!Number.isFinite(rank)) continue;
    const entry = { candidate, rank };
    const last = top[top.length - 1];
    if (top.length >= limit && last !== undefined && compare(entry, last) >= 0) continue;
    let insertAt = top.length;
    while (insertAt > 0) {
      const prev = top[insertAt - 1];
      if (prev === undefined || compare(entry, prev) >= 0) break;
      insertAt -= 1;
    }
    top.splice(insertAt, 0, entry);
    if (top.length > limit) top.pop();
  }
  return top.map((entry) => entry.candidate);
}

export interface AppliedPathMention {
  readonly draft: string;
  readonly caret: number;
}

/**
 * Replaces the open `@…` token with the chosen path. A directory keeps its
 * trailing slash so the user can keep typing into it.
 */
export function applyPathMention(
  draft: string,
  mention: PathMentionQuery,
  candidate: PathMentionCandidate,
): AppliedPathMention {
  const caret = mention.start + 1 + mention.query.length;
  const after = draft.slice(caret + atMentionTail(draft, caret).length);
  const suffix = candidate.kind === "directory" ? "/" : /^[\s.,;:!?)}\]]/.test(after) ? "" : " ";
  const replacement = `@${candidate.path}${suffix}`;
  return {
    draft: `${draft.slice(0, mention.start)}${replacement}${after}`,
    caret: mention.start + replacement.length,
  };
}
