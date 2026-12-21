import {
  CANVAS_MAX_BLOCKS,
  CANVAS_MAX_TABLE_COLUMNS,
  CANVAS_MAX_TABLE_ROWS,
  CANVAS_MAX_TEXT_BYTES,
  CANVAS_MAX_TEXT_LENGTH,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
} from "@octant/contracts/canvas";

/**
 * Importing a Word document, a Markdown file, or a PowerPoint file into a new
 * Canvas. Each reader turns its file into the parts below; this turns the
 * parts into typed blocks within the Canvas's bounds, so every format meets
 * the same limits and reports what it left out the same way.
 */

/** One piece of an imported document, in reading order. */
export type CanvasImportPart =
  | { readonly kind: "heading"; readonly level: number; readonly text: string }
  /** Safe Markdown: no raw HTML and no images, which the readers take out. */
  | { readonly kind: "text"; readonly markdown: string }
  | {
      readonly kind: "table";
      readonly header: ReadonlyArray<string>;
      readonly rows: ReadonlyArray<ReadonlyArray<string>>;
    }
  | { readonly kind: "code"; readonly language: string; readonly code: string }
  | { readonly kind: "notes"; readonly text: string }
  | { readonly kind: "divider" };

/** What an import took out or cut short, so the person reads it before they rely on it. */
export interface CanvasImportLeftOut {
  /** Pictures, which an import does not carry. */
  readonly images: number;
  /** Raw HTML in a Markdown file, which a Canvas never draws. */
  readonly markup: number;
  /** The file held more than a Canvas does, so the import stopped at its bound. */
  readonly truncated: boolean;
}

export interface CanvasImportedDocument {
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly leftOut: CanvasImportLeftOut;
}

/**
 * A language name a code block may carry, spelled as a token ("c++" as "cpp",
 * "c#" as "csharp"); anything else reads as plain text.
 */
function codeLanguage(value: string): string {
  const token = value.trim().toLowerCase().replace(/\+/g, "p").replace(/#/g, "sharp");
  return /^[a-z0-9][a-z0-9._-]{0,31}$/.test(token) ? token : "text";
}

/** Text cut to what a block holds, on a line or word where it can be. */
function bounded(text: string, limit = CANVAS_MAX_TEXT_LENGTH): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const edge = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
  return (edge > limit / 2 ? cut.slice(0, edge) : cut).trimEnd();
}

/**
 * What an import's blocks may take, as JSON: the Canvas's text budget less
 * room for its title and layout, so an imported Canvas always fits the
 * aggregate bounds the policy re-checks.
 */
const IMPORT_BLOCK_BUDGET_BYTES = CANVAS_MAX_TEXT_BYTES - 16 * 1024;

const encoder = new TextEncoder();
const jsonBytes = (value: unknown): number => encoder.encode(JSON.stringify(value)).byteLength;

/**
 * Whether text `length` long joins the text block in hand, already `pending`
 * long (0 for none), or starts the next one: consecutive text shares a block
 * until it would pass a block's length. A reader that places something in
 * each block, as Markdown places a footnote's definition, reads the same rule.
 */
export function canvasImportTextJoins(pending: number, length: number): boolean {
  return pending === 0 || pending + 2 + length <= CANVAS_MAX_TEXT_LENGTH;
}

/**
 * The blocks of an imported document: a heading per heading, consecutive text
 * joined into one block until it would pass a block's length, a table per
 * table, a code block per code block, a slide's notes as an info callout, and
 * a divider per rule. A passage past a block's length or a table past its
 * bounds is cut and the import goes on; at the Canvas's block or text bound
 * the import stops. Either way it says so.
 */
export function canvasImportBlocks(
  parts: ReadonlyArray<CanvasImportPart>,
  found: { readonly images: number; readonly markup: number },
): CanvasImportedDocument {
  const blocks: CanvasBlock[] = [];
  let used = 0;
  /** The Canvas is full: nothing more is read. */
  let stopped = false;
  /** Something was cut short or left out, and the rest still came in. */
  let cut = false;
  let pending: string[] = [];
  /** How long the pending text reads once joined, kept as it grows rather than joined again. */
  let pendingLength = 0;
  const decoded = (value: Record<string, unknown>): CanvasBlock | undefined => {
    try {
      return decodeCanvasBlock({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        blockId: `imported-${String(blocks.length + 1)}`,
        ...value,
      });
    } catch {
      cut = true;
      return undefined;
    }
  };
  const add = (block: CanvasBlock | undefined): void => {
    if (block === undefined || stopped) return;
    const bytes = jsonBytes(block);
    if (blocks.length >= CANVAS_MAX_BLOCKS || used + bytes > IMPORT_BLOCK_BUDGET_BYTES) {
      stopped = true;
      return;
    }
    used += bytes;
    blocks.push(block);
  };
  const flush = () => {
    const text = pending.join("\n\n").trim();
    pending = [];
    pendingLength = 0;
    if (text.length === 0) return;
    if (text.length > CANVAS_MAX_TEXT_LENGTH) cut = true;
    add(decoded({ kind: "rich-text", text: bounded(text) }));
  };
  for (const part of parts) {
    if (stopped) break;
    if (part.kind === "text") {
      const markdown = part.markdown.trim();
      if (markdown.length === 0) continue;
      if (!canvasImportTextJoins(pendingLength, markdown.length)) flush();
      pendingLength += (pending.length === 0 ? 0 : 2) + markdown.length;
      pending.push(markdown);
      continue;
    }
    flush();
    switch (part.kind) {
      case "heading": {
        const text = part.text.replace(/\s+/g, " ").trim();
        if (text.length > 0) {
          add(
            decoded({
              kind: "heading",
              level: Math.min(6, Math.max(1, part.level)),
              text: bounded(text, 512),
            }),
          );
        }
        break;
      }
      case "table":
        add(
          tableBlock(part, decoded, IMPORT_BLOCK_BUDGET_BYTES - used, () => {
            cut = true;
          }),
        );
        break;
      case "code": {
        const code = part.code.trim();
        if (code.length > 0) {
          if (code.length > CANVAS_MAX_TEXT_LENGTH) cut = true;
          add(
            decoded({
              kind: "code-excerpt",
              language: codeLanguage(part.language),
              code: bounded(code),
            }),
          );
        }
        break;
      }
      case "notes": {
        const text = part.text.trim();
        if (text.length > 0) {
          add(
            decoded({ kind: "callout", tone: "info", title: "Speaker notes", text: bounded(text) }),
          );
        }
        break;
      }
      case "divider":
        add(decoded({ kind: "divider" }));
        break;
    }
  }
  if (!stopped) flush();
  return {
    blocks,
    leftOut: { images: found.images, markup: found.markup, truncated: stopped || cut },
  };
}

/**
 * A table within the Canvas's bounds and the room left: at most 64 columns
 * and 1,024 rows, and only the rows that fit. A header cell left blank reads
 * as its column's number.
 */
function tableBlock(
  part: Extract<CanvasImportPart, { readonly kind: "table" }>,
  decoded: (value: Record<string, unknown>) => CanvasBlock | undefined,
  room: number,
  markCut: () => void,
): CanvasBlock | undefined {
  const width = Math.max(part.header.length, ...part.rows.map((row) => row.length));
  if (width === 0) return undefined;
  if (width > CANVAS_MAX_TABLE_COLUMNS || part.rows.length > CANVAS_MAX_TABLE_ROWS) markCut();
  const columns = Array.from(
    { length: Math.min(width, CANVAS_MAX_TABLE_COLUMNS) },
    (_unused, index) => ({
      id: `c${String(index + 1)}`,
      label: bounded(part.header[index]?.trim() || `Column ${String(index + 1)}`, 120),
      type: "text",
    }),
  );
  let left = room - jsonBytes({ kind: "table", columns, rows: [] }) - 64;
  const rows: string[][] = [];
  for (const row of part.rows.slice(0, CANVAS_MAX_TABLE_ROWS)) {
    const cells = columns.map((_column, index) => bounded(row[index]?.trim() ?? "", 4_096));
    const bytes = jsonBytes(cells) + 1;
    if (bytes > left) {
      markCut();
      break;
    }
    left -= bytes;
    rows.push(cells);
  }
  return decoded({ kind: "table", columns, rows });
}
