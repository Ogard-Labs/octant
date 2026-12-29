/** A stretch of a turn's reply and the steps the turn took just before it. */
export interface ReplySection<Step> {
  readonly steps: ReadonlyArray<Step>;
  /** Empty when the turn took these steps and wrote nothing after them. */
  readonly text: string;
}

interface PlacedStep {
  /** How many UTF-8 bytes of the reply stood when the step began. */
  readonly replyBytes?: number | undefined;
}

/**
 * A turn's reply and its steps in the order they came: the first steps, the
 * words that followed them, the next steps, and so on. Steps with no words
 * between them stay together. A step with no recorded place stands with the one
 * before it, so a turn recorded before places were kept reads as one section
 * with every step above the reply.
 *
 * Each section's text is drawn as Markdown of its own, so the reply is never
 * parted inside a line or a fenced block: a step that began there waits for the
 * next paragraph.
 */
export function replySections<Step extends PlacedStep>(
  reply: string,
  steps: ReadonlyArray<Step>,
): ReadonlyArray<ReplySection<Step>> {
  const sections: Array<ReplySection<Step>> = [];
  let current: Step[] = [];
  let cut = 0;
  let index = 0;
  let bytes = 0;
  let fences: ReadonlyArray<Fence> | undefined;
  for (const step of steps) {
    const target = step.replyBytes ?? bytes;
    while (bytes < target && index < reply.length) {
      const point = reply.codePointAt(index) ?? 0;
      bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
      index += point < 0x10000 ? 1 : 2;
    }
    if (index > cut) {
      fences ??= fencedBlocks(reply);
      const next = paragraphBreak(reply, index, fences);
      const text = reply.slice(cut, next);
      if (text.trim() !== "") {
        sections.push({ steps: current, text });
        current = [];
        cut = next;
      }
    }
    current.push(step);
  }
  sections.push({ steps: current, text: reply.slice(cut) });
  return sections;
}

interface Fence {
  readonly start: number;
  readonly end: number;
}

/** The reply's fenced blocks, each up to the end of its closing line; an open one runs to the end. */
function fencedBlocks(reply: string): ReadonlyArray<Fence> {
  const fences: Fence[] = [];
  let open: { readonly start: number; readonly mark: string } | undefined;
  let start = 0;
  while (start < reply.length) {
    const newline = reply.indexOf("\n", start);
    const end = newline === -1 ? reply.length : newline + 1;
    const mark = /^\s*(`{3,}|~{3,})(.*)/.exec(reply.slice(start, end));
    if (mark?.[1] !== undefined) {
      if (open === undefined) open = { start, mark: mark[1] };
      else if (mark[1].startsWith(open.mark) && mark[2]?.trim() === "") {
        fences.push({ start: open.start, end });
        open = undefined;
      }
    }
    start = end;
  }
  if (open !== undefined) fences.push({ start: open.start, end: reply.length });
  return fences;
}

/** Where the reply may be parted at or after `index`: a line's edge outside every fenced block. */
function paragraphBreak(reply: string, index: number, fences: ReadonlyArray<Fence>): number {
  let at = index;
  for (;;) {
    const position = at;
    const fence = fences.find(({ start, end }) => position > start && position < end);
    if (fence !== undefined) at = fence.end;
    if (at >= reply.length || reply[at - 1] === "\n" || reply[at] === "\n") return at;
    const blank = /\n[ \t]*\n/g;
    blank.lastIndex = at;
    const next = blank.exec(reply);
    if (next === null) return reply.length;
    at = next.index;
  }
}
