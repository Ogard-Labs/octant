import {
  CREDENTIAL_LABEL,
  PRIVATE_KEY_BLOCK,
  SECRET_BEARER_SOURCE,
  SECRET_KEY_PREFIX_SOURCE,
  SECRET_SHAPED,
} from "./secretShapedTextPolicy";

export type SourceTokenKind = "comment" | "string" | "template" | "regex" | "code";

/** A run of the source by what it is; offsets are UTF-16 indexes, `end` exclusive. */
export interface SourceToken {
  readonly kind: SourceTokenKind;
  readonly start: number;
  readonly end: number;
}

export type SourceSecretKind =
  | "key-prefix"
  | "private-key"
  | "bearer"
  | "host-secret"
  | "quoted-credential"
  | "comment-secret";

export interface SourceSecretFinding {
  readonly kind: SourceSecretKind;
  readonly start: number;
  readonly end: number;
}

/** After one of these a slash starts a regex even though a word came before it. */
const KEYWORDS_BEFORE_A_VALUE = new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "case",
  "do",
  "else",
  "yield",
  "await",
]);

const WORD = /[\p{L}\p{N}_$]+/uy;

/**
 * Splits workflow source into comments, strings, templates, regexes and the
 * code between them, so a rule can tell a comment from a `//` inside a string.
 * It is a lexer, not a parser: it decides only where each of those begins and
 * ends. A slash is division after a value (a word, a number, `)` or `]`) and a
 * regex otherwise. An unterminated string, template or comment runs to the end
 * of the text, so what follows a stray quote is still scanned.
 */
export function lexScriptedWorkflowSource(text: string): ReadonlyArray<SourceToken> {
  const tokens: SourceToken[] = [];
  // Open `{` of plain code, or of a template's `${`, so a `}` closes the right one.
  const open: Array<"brace" | "template"> = [];
  let position = 0;
  let codeStart = 0;
  let afterValue = false;

  const emit = (kind: SourceTokenKind, start: number, end: number): void => {
    if (start > codeStart) tokens.push({ kind: "code", start: codeStart, end: start });
    tokens.push({ kind, start, end });
    codeStart = end;
    position = end;
  };

  /** `start` is the opening backtick, or the `}` that closes a `${`. */
  const templateSegment = (start: number): void => {
    let index = start + 1;
    while (index < text.length) {
      const char = text[index];
      if (char === "\\") index += 2;
      else if (char === "`") {
        emit("template", start, index + 1);
        afterValue = true;
        return;
      } else if (char === "$" && text[index + 1] === "{") {
        emit("template", start, index + 2);
        open.push("template");
        afterValue = false;
        return;
      } else index += 1;
    }
    emit("template", start, text.length);
  };

  while (position < text.length) {
    const char = text[position] ?? "";
    const next = text[position + 1];
    if (char === "/" && next === "/") {
      const newline = text.indexOf("\n", position);
      emit("comment", position, newline === -1 ? text.length : newline);
    } else if (char === "/" && next === "*") {
      const close = text.indexOf("*/", position + 2);
      emit("comment", position, close === -1 ? text.length : close + 2);
    } else if (char === "/") {
      if (afterValue) {
        position += 1;
        afterValue = false;
      } else {
        let index = position + 1;
        let inClass = false;
        while (index < text.length && text[index] !== "\n") {
          const inner = text[index];
          if (inner === "\\") index += 1;
          else if (inner === "[") inClass = true;
          else if (inner === "]") inClass = false;
          else if (inner === "/" && !inClass) {
            index += 1;
            while (/[a-z]/i.test(text[index] ?? "")) index += 1;
            break;
          }
          index += 1;
        }
        emit("regex", position, Math.min(index, text.length));
        afterValue = true;
      }
    } else if (char === '"' || char === "'") {
      let index = position + 1;
      while (index < text.length && text[index] !== char) index += text[index] === "\\" ? 2 : 1;
      emit("string", position, Math.min(index + 1, text.length));
      afterValue = true;
    } else if (char === "`") {
      templateSegment(position);
    } else if (char === "{") {
      open.push("brace");
      position += 1;
      afterValue = false;
    } else if (char === "}") {
      if (open.pop() === "template") templateSegment(position);
      else {
        position += 1;
        afterValue = false;
      }
    } else if (/\s/.test(char)) {
      position += 1;
    } else {
      WORD.lastIndex = position;
      const word = WORD.exec(text)?.[0];
      if (word !== undefined) {
        position += word.length;
        afterValue = !KEYWORDS_BEFORE_A_VALUE.has(word);
      } else {
        position += 1;
        afterValue = char === ")" || char === "]";
      }
    }
  }
  if (text.length > codeStart) tokens.push({ kind: "code", start: codeStart, end: text.length });
  return tokens;
}

const KEY_PREFIX = new RegExp(SECRET_KEY_PREFIX_SOURCE, "gi");
const BEARER = new RegExp(SECRET_BEARER_SOURCE, "gi");
/** A credential's label, `:` or `=`, and nothing but space up to the end. */
const LABEL_BEFORE_VALUE = new RegExp(`(?:${CREDENTIAL_LABEL})\\s*$`, "i");
/** More than any label, its prefix and the space after it. */
const LABEL_LOOKBEHIND = 160;

function* matchesOf(
  pattern: RegExp,
  text: string,
  kind: SourceSecretKind,
  offset = 0,
): Generator<SourceSecretFinding> {
  for (const match of text.matchAll(pattern)) {
    if (match[0].length === 0) continue;
    yield { kind, start: offset + match.index, end: offset + match.index + match[0].length };
  }
}

/**
 * What refuses Enable in a workflow's source, narrower than the rule journaled
 * run data keeps: a script's own `token: string` or `await step(...)` names a
 * credential without holding one. Refused anywhere in the file are a provider's
 * key prefix, a private key block, a bearer token and a value the host knows;
 * a credential's name given a quoted value, and anything the full rule matches
 * inside a comment, are refused too.
 */
export function sourceSecretFindings(
  text: string,
  hostSecretValues: ReadonlyArray<string>,
): ReadonlyArray<SourceSecretFinding> {
  const findings: SourceSecretFinding[] = [
    ...matchesOf(KEY_PREFIX, text, "key-prefix"),
    ...matchesOf(PRIVATE_KEY_BLOCK, text, "private-key"),
    ...matchesOf(BEARER, text, "bearer"),
  ];
  for (const value of hostSecretValues) {
    if (value.length === 0) continue;
    for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + value.length)) {
      findings.push({ kind: "host-secret", start: at, end: at + value.length });
    }
  }
  for (const token of lexScriptedWorkflowSource(text)) {
    const literal = text.slice(token.start, token.end);
    if (token.kind === "comment") {
      findings.push(...matchesOf(SECRET_SHAPED, literal, "comment-secret", token.start));
    } else if (token.kind === "string" || token.kind === "template") {
      // A template that starts and ends with a backtick has no `${` in it.
      const whole = token.kind === "string" || (literal.startsWith("`") && literal.endsWith("`"));
      if (
        whole &&
        literal.length > 2 &&
        LABEL_BEFORE_VALUE.test(
          text.slice(Math.max(0, token.start - LABEL_LOOKBEHIND), token.start),
        )
      ) {
        findings.push({ kind: "quoted-credential", start: token.start, end: token.end });
      }
    }
  }
  return findings.toSorted((a, b) => a.start - b.start || a.end - b.end);
}

export interface ScriptedWorkflowCallSites {
  readonly agent: number;
  readonly ask: number;
  readonly wait: number;
  readonly start: number;
}

const CALL_SITE = /\b(agent|ask|wait|start)(?:\s*\.\s*try)?\s*\(/g;

/**
 * The `agent`, `ask`, `wait` and `start` call sites in the code of a
 * workflow's source, for the review sheet. They are counted from the lexer's
 * code runs, so a call named inside a comment, string or template text is not
 * a call site. The source digest already pins the count, so replay never
 * compares it.
 */
export function countScriptedWorkflowCallSites(text: string): ScriptedWorkflowCallSites {
  const counts = { agent: 0, ask: 0, wait: 0, start: 0 };
  for (const token of lexScriptedWorkflowSource(text)) {
    if (token.kind !== "code") continue;
    for (const match of text.slice(token.start, token.end).matchAll(CALL_SITE)) {
      const name = match[1];
      if (name === "agent" || name === "ask" || name === "wait" || name === "start") {
        counts[name] += 1;
      }
    }
  }
  return counts;
}
