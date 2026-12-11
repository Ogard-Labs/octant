import { Fragment, type ReactNode } from "react";

export type PromptTokenKind = "command" | "skill" | "file";

export interface PromptTokenMatch {
  readonly kind: PromptTokenKind;
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

/**
 * Matches unambiguous inline prompt syntax at the start of a message or after
 * whitespace so user prompts are scannable without touching URLs, Unix paths,
 * email addresses, currency amounts, or environment variables:
 * - `/command` (lowercase slash command, never followed by `/`)
 * - `$skill-name` (lowercase skill mention, never `$100` or `$HOME/bin`)
 * - `@path/to/file.ext` or `@handle` (ends on an identifier character so
 *   trailing sentence punctuation stays outside the chip)
 */
const PROMPT_TOKEN_RE =
  /(^|[\s([{"'])(\/[a-z][a-z0-9_-]{0,31}(?=$|[\s,.;:!?)\]}"'])|\$[a-z][a-z0-9_-]{1,63}(?=$|[\s,.;:!?)\]}"'])|@[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*(?<=[A-Za-z0-9_-])(?=$|[\s,.;:!?)\]}"']))/g;

export function findPromptTokens(text: string): ReadonlyArray<PromptTokenMatch> {
  if (text.length < 2 || (!text.includes("/") && !text.includes("$") && !text.includes("@"))) {
    return [];
  }
  const matches: PromptTokenMatch[] = [];
  PROMPT_TOKEN_RE.lastIndex = 0;
  for (let found = PROMPT_TOKEN_RE.exec(text); found !== null; found = PROMPT_TOKEN_RE.exec(text)) {
    const lead = found[1] ?? "";
    const token = found[2];
    if (token === undefined) continue;
    const start = found.index + lead.length;
    const end = start + token.length;
    const kind: PromptTokenKind = token.startsWith("/")
      ? "command"
      : token.startsWith("$")
        ? "skill"
        : "file";
    matches.push({ kind, start, end, value: token });
  }
  return matches;
}

/**
 * Highlights `/command`, `$skill`, and `@file` tokens inside a person's sent
 * message as soft semantic-tinted inline spans while keeping the exact text
 * verbatim for copy/paste and assistive technologies.
 */
export function renderPromptTokens(text: string): ReactNode {
  const matches = findPromptTokens(text);
  if (matches.length === 0) return text;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start > cursor) {
      parts.push(
        <Fragment key={`pt-t-${String(cursor)}`}>{text.slice(cursor, match.start)}</Fragment>,
      );
    }
    parts.push(
      <span
        className={`prompt-token prompt-token--${match.kind}`}
        data-prompt-token={match.kind}
        key={`pt-${String(match.start)}`}
      >
        {match.value}
      </span>,
    );
    cursor = match.end;
  }
  if (cursor < text.length) {
    parts.push(<Fragment key={`pt-t-${String(cursor)}`}>{text.slice(cursor)}</Fragment>);
  }
  return parts;
}
