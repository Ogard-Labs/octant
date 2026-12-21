import { MAX_TURN_DECISION_ASK_LENGTH, MAX_TURN_DECISION_WHY_LENGTH } from "@octant/contracts";
import { looksLikeSecret } from "./secretShapedTextPolicy";
import { parseTurnDecision } from "./turnDecisionPolicy";

/** A verbatim question for review. It grants no authority and offers no synthetic answers. */
export interface InferredDecisionSuggestion {
  readonly ask: string;
  readonly excerpt: string;
  /** UTF-16 position in the normalized assistant reply, including any Markdown. */
  readonly offset: number;
}

const MAX_SUGGESTIONS = 3;

// Prefer missing a request over filling Decisions with ordinary question marks.
// Match the speaker asking the person to decide, including a choice with a
// subject between "which" and "should we" ("Which branch should we use?").
const DIRECT_CHOICE =
  /^(?:(?:should|shall) (?:I|we)|(?:would|do) you (?:prefer|want|like|rather)|(?:can|could|would) you (?:please )?(?:choose|confirm|decide|pick)|any preference (?:for|between)|(?:skal|bør) (?:jeg|vi)|(?:vil|ønsker|foretrekker) du|kan du (?:velge|bekrefte))\s+\S/iu;
const ASK_FOR_DIRECTION =
  /^(?:(?:which|what|how|where|when)\b.*\b(?:should (?:I|we)|(?:would|do) you (?:prefer|like|want))|(?:hvilke[ntr]?|hva|hvordan|hvor|når)\b.*\b(?:(?:skal|bør) (?:jeg|vi)|(?:ønsker|vil|foretrekker) du))\b/iu;
const ANSWER =
  /^[\s*_]*(?:(?:a|answer|resolved|decision|svar|avgjørelse)\s*:|(?:yes|no|of course|it depends|the answer is|I chose|we chose|I decided|we decided|I already|I went with|ja|nei|jeg valgte|vi valgte|svaret er)\b)/iu;
const SENSITIVE =
  /\b(?:password|passphrase|passord|secret|api[ -]?key|verification code|one-time code)\b/iu;

function canShow(text: string): boolean {
  return !/[<>{}|\uE200\uE201]/u.test(text) && !SENSITIVE.test(text) && !looksLikeSecret(text);
}

/**
 * Inspect completed, normalized assistant prose locally. Keep source positions
 * even for CRLF and repeated sentences. Read one line at a time so fences and
 * hidden reasoning still count when an earlier paragraph was very long.
 */
export function inferDecisionSuggestions(reply: string): ReadonlyArray<InferredDecisionSuggestion> {
  if (!reply.includes("?")) return [];
  const decision = parseTurnDecision(reply);
  const seen = new Set([decision?.ask.toLowerCase(), decision?.supersedes?.toLowerCase()]);
  const suggestions: InferredDecisionSuggestion[] = [];
  let fence: string | undefined;
  const hidden: string[] = [];
  let example = false;
  for (const row of reply.matchAll(/[^\r\n]+/gu)) {
    const line = row[0];
    const marker = /^ {0,3}(?:(?:[-+*]|\d+[.)])\s+)?(`{3,}|~{3,})/u.exec(line)?.[1];
    if (fence !== undefined) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = undefined;
      continue;
    }
    if (marker !== undefined && hidden.length === 0) {
      fence = marker;
      continue;
    }
    let privateLine = hidden.length > 0;
    for (const tag of line.matchAll(
      /<!--|--!?>|<\/?(?:think|thinking|reasoning|pre|code|blockquote|script)\b/giu,
    )) {
      privateLine = true;
      const token = tag[0] === "--!>" ? "-->" : tag[0].toLowerCase();
      if (hidden.at(-1) === token) hidden.pop();
      else if (token === "<!--") hidden.push("-->");
      else if (token !== "-->" && !token.startsWith("</")) hidden.push(`</${token.slice(1)}`);
    }
    if (privateLine) continue;
    const quoted = example;
    example =
      /(?:\bexample|\bsample|\byou asked|\bfor instance|\beksempel|\bdu spurte):\s*$/iu.test(line);
    if (
      quoted ||
      !line.includes("?") ||
      /^(?: {4}|\t|\s*[>#|"`“‘«])/u.test(line) ||
      /(?:^|[\s:])["`“«][^"`“”«»?]*\?[^"`“”«»]*["`”»]/u.test(line)
    ) {
      continue;
    }

    // A question can sit between two other sentences. Stripping a list marker
    // or outer emphasis changes only the start position, never the wording.
    let start = 0;
    let previous = 0;
    for (const end of line.matchAll(/[.?!](?:\*\*|__)?(?=\s|$)/gu)) {
      const contextFrom = previous;
      const from = start;
      previous = from;
      start = end.index + end[0].length;
      if (end[0][0] !== "?") continue;
      const sentence = line.slice(from, end.index + 1);
      const ask = sentence.replace(/^\s*(?:(?:[-+*]|\d+\))\s+)?(?:\*\*|__)?/u, "");
      if (
        ask.length > MAX_TURN_DECISION_ASK_LENGTH ||
        (!DIRECT_CHOICE.test(ask) && !ASK_FOR_DIRECTION.test(ask)) ||
        !canShow(ask) ||
        seen.has(ask.toLowerCase()) ||
        ANSWER.test(reply.slice(row.index + start, row.index + start + 120))
      ) {
        continue;
      }
      seen.add(ask.toLowerCase());
      // Include a short preceding sentence only when it belongs to the same
      // line. Never borrow context from a neighbouring example or hidden block.
      const excerpt = line.slice(contextFrom, end.index + 1).trim();
      const includeContext =
        contextFrom < from &&
        excerpt.length <= MAX_TURN_DECISION_WHY_LENGTH &&
        !excerpt.slice(0, -ask.length).includes("?") &&
        canShow(excerpt);
      suggestions.push({
        ask,
        excerpt: includeContext ? excerpt : ask,
        offset: row.index + end.index + 1 - ask.length,
      });
      if (suggestions.length === MAX_SUGGESTIONS) return suggestions;
    }
  }
  return suggestions;
}
