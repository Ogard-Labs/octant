import {
  FOLLOW_UP_BLOCK_LANGUAGE,
  TURN_DECISION_BLOCK_LANGUAGE,
  type FolderlessMessagePart,
  type FolderlessToolPartStatus,
} from "@octant/contracts";
import { readTurnDecisionBlock } from "./turnDecisionPolicy";

/**
 * Distilled message-part resolution for Octant clients.
 * Prefer structured `parts` when present; otherwise parse body conventions.
 * Shared by mobile and the web chat transcript.
 */

export type MarkdownBlock =
  | { readonly type: "paragraph"; readonly text: string }
  | { readonly type: "heading"; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly type: "list"; readonly ordered: boolean; readonly items: ReadonlyArray<string> }
  | { readonly type: "code"; readonly language: string | undefined; readonly code: string };

const FENCE = /```([^\n`]*)\n([\s\S]*?)```/g;
// `think` is the shorter tag several open models emit inline (GLM, DeepSeek,
// Qwen) when their reasoning arrives as text rather than a separate channel.
const REASONING_TAGS = ["thinking", "reasoning", "think"] as const;

/**
 * Each closed `<tag>…</tag>` pair, first closer after each opener. Found by
 * index rather than a lazy regex: on model output with many openers and no
 * closer, `/<tag>([\s\S]*?)<\/tag>/` rescans to the end from every opener.
 */
function closedTagSpans(
  body: string,
  lower: string,
  tag: string,
): ReadonlyArray<{ readonly start: number; readonly end: number; readonly text: string }> {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const spans: Array<{ start: number; end: number; text: string }> = [];
  let from = 0;
  for (;;) {
    const start = lower.indexOf(open, from);
    if (start === -1) break;
    const inner = start + open.length;
    const closing = lower.indexOf(close, inner);
    // No closer after this opener means none after any later opener either.
    if (closing === -1) break;
    spans.push({ start, end: closing + close.length, text: body.slice(inner, closing) });
    from = closing + close.length;
  }
  return spans;
}

function normalizeStatus(raw: string | undefined): FolderlessToolPartStatus {
  const value = (raw ?? "").toLowerCase();
  if (value.includes("fail") || value.includes("error") || value.includes("denied")) {
    return "failed";
  }
  if (value.includes("run") || value.includes("progress") || value.includes("start")) {
    return "running";
  }
  return "done";
}

function parseToolMeta(info: string): { name: string; status: FolderlessToolPartStatus } {
  const trimmed = info.trim();
  const nameMatch = /(?:name\s*=\s*["']?([\w./:-]+)["']?|^([\w./:-]+))/i.exec(trimmed);
  const statusMatch = /status\s*=\s*["']?([\w-]+)["']?/i.exec(trimmed);
  const name = nameMatch?.[1] ?? nameMatch?.[2] ?? "tool";
  return { name, status: normalizeStatus(statusMatch?.[1] ?? trimmed) };
}

// Codex research replies carry private-use citation markers: U+E200 opens a
// marker, U+E202 separates its fields, and U+E201 closes it, as in
// "\ue200cite\ue202turn9view0\ue202turn12search0\ue201". The ids inside name
// provider-internal records the Codex driver never reports as citations, so
// there is nothing to resolve and the reader sees none of it. A marker can
// arrive split across deltas; callers join a reply's refs before parsing, so
// an opener with no closer means the marker is still streaming in and the
// tail is held back with it.
const CITATION_MARKER_OPEN = "\uE200";
const CITATION_MARKER_CLOSE = "\uE201";

/** Remove every provider citation marker span from a reply body. */
export function withoutProviderCitationMarkers(body: string): string {
  let cleaned = "";
  let from = 0;
  for (;;) {
    const open = body.indexOf(CITATION_MARKER_OPEN, from);
    if (open === -1) {
      cleaned += body.slice(from);
      break;
    }
    cleaned += body.slice(from, open);
    const close = body.indexOf(CITATION_MARKER_CLOSE, open + 1);
    if (close === -1) break;
    from = close + 1;
  }
  // Separator and close characters outside a span are leftover fragments.
  return cleaned.replace(/[\uE201\uE202]/g, "");
}

const FENCED_CODE_LITERAL =
  /^ {0,3}((`|~)\2{2,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1\2*[ \t]*(?:\n|$)|(?![\s\S]))/gm;
const INLINE_CODE_LITERAL = /(?<!`)(`+)(?!`)[\s\S]*?\1(?!`)/g;
const OPEN_TAG_TAIL = /<(?:think|thinking|reasoning)>/gi;
const OPEN_FENCE_TAIL = /^```(?:reasoning|thinking)[^\n]*\n/gm;

/**
 * Split a host message body into reasoning / tool / markdown parts.
 * Recognizes ```reasoning|thinking fences, ```tool fences, and <thinking>,
 * <reasoning>, and <think> tags — the closed pairs, plus an open tail at the end of a
 * body that is still streaming. A follow-up suggestion block is not prose: the
 * host reads it and surfaces offer it as chips, so it is left out here, even
 * while it is still streaming in.
 */
export function parseFolderlessMessageBody(streamed: string): ReadonlyArray<FolderlessMessagePart> {
  const body = withoutOpenFollowUpBlock(withoutProviderCitationMarkers(streamed));
  if (body.length === 0) return [{ kind: "markdown", text: "" }];

  const hasAngle = body.includes("<");
  const hasBacktickFence = body.includes("```");
  // Ordinary prose without tags or triple-backtick fences needs no regex scans
  // or lowercase copies on 60 fps streaming frames.
  if (!hasAngle && !hasBacktickFence) {
    const trimmed = body.trim();
    return [{ kind: "markdown", text: trimmed.length > 0 ? trimmed : body }];
  }

  // Reasoning markers inside code samples are literal source, including an
  // unfinished fenced sample arriving over a live stream.
  const hasCodeDelimiter = hasBacktickFence || body.includes("`") || body.includes("~~~");
  const literalRanges = hasCodeDelimiter
    ? [...body.matchAll(FENCED_CODE_LITERAL), ...body.matchAll(INLINE_CODE_LITERAL)].map(
        (match) => ({ start: match.index, end: match.index + match[0].length }),
      )
    : [];
  const insideCode = (position: number) =>
    literalRanges.some((range) => position >= range.start && position < range.end);

  const parts: FolderlessMessagePart[] = [];
  let cursor = 0;
  // A part left undefined marks a span the reader never sees.
  const annotated: Array<{ start: number; end: number; part: FolderlessMessagePart | undefined }> =
    [];

  if (hasAngle) {
    const lower = body.toLowerCase();
    for (const tag of REASONING_TAGS) {
      for (const span of closedTagSpans(body, lower, tag)) {
        if (insideCode(span.start)) continue;
        annotated.push({
          start: span.start,
          end: span.end,
          part: { kind: "reasoning", text: span.text.trim() },
        });
      }
    }
  }
  if (hasBacktickFence) {
    for (const match of body.matchAll(FENCE)) {
      const start = match.index ?? 0;
      const info = (match[1] ?? "").trim();
      const code = match[2] ?? "";
      const lang = info.split(/\s+/)[0]?.toLowerCase() ?? "";
      if (lang === "reasoning" || lang === "thinking") {
        annotated.push({
          start,
          end: start + match[0].length,
          part: { kind: "reasoning", text: code.trim() },
        });
        continue;
      }
      if (lang === FOLLOW_UP_BLOCK_LANGUAGE) {
        annotated.push({ start, end: start + match[0].length, part: undefined });
        continue;
      }
      if (lang === TURN_DECISION_BLOCK_LANGUAGE) {
        // The thread reads the ask as words with its numbered options, the same
        // ones its cards offer; a block the host could not read shows nothing.
        const decision = readTurnDecisionBlock(code);
        annotated.push({
          start,
          end: start + match[0].length,
          part:
            decision === undefined
              ? undefined
              : {
                  kind: "markdown",
                  text: [
                    decision.ask,
                    "",
                    ...(decision.why === undefined ? [] : [decision.why, ""]),
                    ...decision.options.map(
                      (option, index) =>
                        `${String(index + 1)}. ${option.label}${option.recommended ? " (recommended)" : ""}${option.detail === undefined ? "" : ` — ${option.detail}`}`,
                    ),
                  ].join("\n"),
                },
        });
        continue;
      }
      if (lang === "tool") {
        const meta = parseToolMeta(info.slice(lang.length));
        annotated.push({
          start,
          end: start + match[0].length,
          part: {
            kind: "tool",
            name: meta.name,
            status: meta.status,
            summary: code.trim(),
          },
        });
      }
    }
  }

  annotated.sort((a, b) => a.start - b.start);
  for (const item of annotated) {
    if (item.start < cursor) continue;
    if (item.start > cursor) {
      const text = body.slice(cursor, item.start).trim();
      if (text.length > 0) parts.push({ kind: "markdown", text });
    }
    if (
      item.part === undefined ||
      (item.part.kind === "reasoning" && item.part.text.length === 0)
    ) {
      cursor = item.end;
      continue;
    }
    parts.push(item.part);
    cursor = item.end;
  }
  // A reply that is still streaming ends inside its reasoning: the opener has
  // arrived but the closer has not. Parse the open tail as reasoning so the
  // person can watch the thinking while it streams, rather than reading
  // nothing until the block finally closes.
  const tail = body.slice(cursor);
  const tailOpeners = [
    ...(hasAngle
      ? Array.from(tail.matchAll(OPEN_TAG_TAIL)).filter(
          (match) => !insideCode(cursor + match.index),
        )
      : []),
    ...(hasBacktickFence
      ? Array.from(tail.matchAll(OPEN_FENCE_TAIL)).filter(
          (match) =>
            !literalRanges.some(
              (range) => range.start < cursor + match.index && cursor + match.index < range.end,
            ),
        )
      : []),
  ].sort((left, right) => (right.index ?? 0) - (left.index ?? 0));
  const openTail = tailOpeners[0];
  if (openTail !== undefined) {
    const openerAt = openTail.index ?? 0;
    const before = tail.slice(0, openerAt).trim();
    if (before.length > 0) parts.push({ kind: "markdown", text: before });
    const streaming = tail.slice(openerAt + openTail[0].length).trim();
    if (streaming.length > 0) parts.push({ kind: "reasoning", text: streaming });
    return parts.length === 0 ? [{ kind: "markdown", text: body }] : parts;
  }
  if (cursor < body.length) {
    const text = body.slice(cursor).trim();
    if (text.length > 0) parts.push({ kind: "markdown", text });
  }
  if (parts.length === 0) {
    const hidden = annotated.some((item) => item.part === undefined);
    return [{ kind: "markdown", text: hidden ? "" : body }];
  }
  return parts;
}

/**
 * A reply as a surface that prints plain text shows it: the follow-up
 * suggestion block is left out, because the surface offers those as a list of
 * its own. Everything else, reasoning and decision blocks included, is
 * untouched, and text before a block never moves, so a reader that prints only
 * what grew since the last call never has to take anything back.
 *
 * While the reply is still streaming, an opener that has only partly arrived
 * ("```octant-fol") is held back too, since it may turn out to be the block.
 */
export function withoutFollowUpBlocks(streamed: string, options: { streaming: boolean }): string {
  const body = withoutProviderCitationMarkers(streamed);
  let visible = "";
  let cursor = 0;
  for (const match of body.matchAll(FENCE)) {
    const lang = (match[1] ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    if (lang !== FOLLOW_UP_BLOCK_LANGUAGE) continue;
    const start = match.index ?? 0;
    visible += body.slice(cursor, start);
    cursor = start + match[0].length;
  }
  visible += body.slice(cursor);
  const opener = `\`\`\`${FOLLOW_UP_BLOCK_LANGUAGE}`;
  const open = visible.lastIndexOf(opener);
  if (open !== -1 && visible.indexOf("```", open + opener.length) === -1) {
    return visible.slice(0, open);
  }
  if (!options.streaming) return visible;
  const lineStart = visible.lastIndexOf("\n") + 1;
  // A fence may be indented by up to three spaces and still be a fence; four
  // is an indented code block, which is never the block. The indentation stays
  // shown, so only the fragment of the opener is held back.
  const line = /^( {0,3})(?! )(.*)$/.exec(visible.slice(lineStart));
  const indent = line?.[1] ?? "";
  const fragment = line?.[2] ?? "";
  return fragment.length > 0 && opener.startsWith(fragment)
    ? visible.slice(0, lineStart + indent.length)
    : visible;
}

/** A reply cut at a follow-up or decision block whose closing fence has not streamed in yet. */
function withoutOpenFollowUpBlock(body: string): string {
  const openers = Array.from(
    body.matchAll(
      new RegExp(
        `^\`\`\`(?:${FOLLOW_UP_BLOCK_LANGUAGE}|${TURN_DECISION_BLOCK_LANGUAGE})[^\n]*$`,
        "gm",
      ),
    ),
  );
  const last = openers.at(-1);
  if (last === undefined) return body;
  const closed = body.indexOf("```", last.index + last[0].length) !== -1;
  return closed ? body : body.slice(0, last.index).trimEnd();
}

/** Prefer structured parts; otherwise derive from role + body text. */
export function resolveFolderlessMessageParts(input: {
  readonly role: string;
  readonly body: string;
  readonly parts?: ReadonlyArray<FolderlessMessagePart>;
}): ReadonlyArray<FolderlessMessagePart> {
  if (input.parts !== undefined && input.parts.length > 0) {
    return input.parts;
  }
  if (input.role.toLowerCase() === "research") {
    return [{ kind: "reasoning", text: input.body }];
  }
  return parseFolderlessMessageBody(input.body);
}

/** Parse a markdown substring into renderable blocks (no dependency). */
export function parseMarkdownBlocks(source: string): ReadonlyArray<MarkdownBlock> {
  const blocks: MarkdownBlock[] = [];
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim().length === 0) {
      i += 1;
      continue;
    }

    if (line.startsWith("```")) {
      const language = line.slice(3).trim() || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", language, code: codeLines.join("\n") });
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      blocks.push({
        type: "heading",
        level: (heading[1] ?? "").length as 1 | 2 | 3,
        text: (heading[2] ?? "").trim(),
      });
      i += 1;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length) {
        const itemLine = lines[i] ?? "";
        const bullet = ordered
          ? /^\s*\d+\.\s+(.+)$/.exec(itemLine)
          : /^\s*[-*]\s+(.+)$/.exec(itemLine);
        if (!bullet) break;
        items.push((bullet[1] ?? "").trim());
        i += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const para: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? "";
      if (
        next.trim().length === 0 ||
        next.startsWith("```") ||
        /^#{1,3}\s+/.test(next) ||
        /^\s*[-*]\s+/.test(next) ||
        /^\s*\d+\.\s+/.test(next)
      ) {
        break;
      }
      para.push(next);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: para.join(" ").trim() });
  }

  return blocks;
}
