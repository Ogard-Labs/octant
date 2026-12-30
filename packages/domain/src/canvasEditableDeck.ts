import {
  canvasTableRowCells,
  type CanvasBlock,
  type CanvasBlockId,
  type CanvasDeckSlide,
  type CanvasTableBlock,
} from "@octant/contracts/canvas";
import { isCanvasShareSafeText } from "@octant/contracts/canvas-share";
import { canvasDeckSlideLabel, canvasDeckSlideLayout, canvasDeckSlideTitle } from "./canvasDeckKit";
import { formatCanvasNumber } from "./canvasNumberFormat";

export type EditableSlideBody =
  | { readonly kind: "text"; readonly lines: ReadonlyArray<string> }
  | { readonly kind: "number"; readonly value: string; readonly label: string }
  | { readonly kind: "table"; readonly rows: ReadonlyArray<ReadonlyArray<string>> };

export interface CanvasEditableSlide {
  readonly title: string;
  readonly header: string;
  readonly footer: string;
  readonly position: string;
  readonly takeaway: string;
  readonly split: boolean;
  readonly body: EditableSlideBody;
}

export type CanvasEditableDeck =
  | {
      readonly kind: "ready";
      readonly title: string;
      readonly slides: ReadonlyArray<CanvasEditableSlide>;
    }
  | {
      readonly kind: "unavailable";
      readonly message: string;
      /** The slide and the part of it that hold the file back, where a fixed copy would do. */
      readonly blocked?: string;
    };

/** The text shown before downloading a deck or approving a folder copy. */
export function canvasEditableSlidePreview(slide: CanvasEditableSlide): string {
  const { body } = slide;
  const content =
    body.kind === "text"
      ? body.lines
      : body.kind === "number"
        ? [body.value, body.label === slide.title ? "" : body.label]
        : body.rows.map((cells) => cells.join(" · "));
  return [slide.header, slide.title, ...content, slide.takeaway, slide.footer, slide.position]
    .filter(Boolean)
    .join("\n");
}

/** Check the text as written, including after removing characters XML cannot carry. */
export function canvasDeckExportText(value: string, fallback?: string): string {
  // A removed control can hide the start of a path or join a split secret.
  if (!isCanvasShareSafeText(value)) return fallback ?? "[redacted]";
  const clean = value
    .toWellFormed()
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, "")
    .trim();
  if (!clean) return fallback ?? "";
  if (clean !== value && !isCanvasShareSafeText(clean)) return fallback ?? "[redacted]";
  // PowerPoint writes each paragraph separately and turns list markers into bullets.
  if (
    /[\r\n]|^[-*+]\s/.test(clean) &&
    clean
      .split(/\r\n?|\n/)
      .some((line) => !isCanvasShareSafeText(line.trim().replace(/^[-*+]\s+/, "")))
  )
    return fallback ?? "[redacted]";
  return clean;
}

// Tables do not auto-fit the way PowerPoint text boxes do. Keep a small grid
// of plain cells, with room for two lines in each. Never trim a row to fit.
function tableBody(block: CanvasTableBlock, split: boolean): EditableSlideBody | undefined {
  if (
    block.sourceSheet !== undefined ||
    block.figure !== undefined ||
    block.columns.length > (split ? 3 : 6) ||
    block.rows.length > 6 ||
    block.columns.some((column) => column.display !== undefined && column.display !== "text")
  )
    return undefined;
  const rows = [block.columns.map((column) => canvasDeckExportText(column.label))];
  for (const row of block.rows) {
    const cells = canvasTableRowCells(row);
    if (cells.length !== block.columns.length) return undefined;
    rows.push(
      cells.map((value, index) => {
        if (typeof value === "number")
          return formatCanvasNumber(value, block.columns[index]?.format, "en-US");
        if (typeof value === "boolean") return value ? "Yes" : "No";
        return canvasDeckExportText(value ?? "—");
      }),
    );
  }
  const limit = Math.floor((split ? 57 : 95) / block.columns.length);
  if (rows.some((row) => row.some((cell) => cell.length > limit || /[\r\n]/.test(cell))))
    return undefined;
  return { kind: "table", rows };
}

function slideBody(slide: CanvasDeckSlide, block: CanvasBlock): EditableSlideBody | undefined {
  const layout = canvasDeckSlideLayout(slide, block.kind);
  if (layout === "big-number" && block.kind === "metric" && block.sourceSheet === undefined) {
    // Present's big-number layout draws just the value, unit and label.
    const reading =
      typeof block.value === "number"
        ? formatCanvasNumber(block.value, block.format, "en-US")
        : String(block.value ?? "");
    const value = canvasDeckExportText([reading, block.unit].join(" "));
    const label = canvasDeckExportText(block.label);
    if (!value || value.length > 32 || label.length > 100) return undefined;
    return { kind: "number", value, label };
  }
  if (layout !== "headline" && layout !== "split") return undefined;
  if (block.kind === "table") return tableBody(block, layout === "split");
  if (block.kind !== "rich-text") return undefined;
  // Only prose and simple list lines. Never expose hidden link destinations,
  // comments, inline references or embedded media as the slide's source.
  if (/\[|<|\x60|\||octant:|\*\*|__|~~|^\s*(?:#|>|---)/im.test(block.text)) return undefined;
  const text = canvasDeckExportText(block.text);
  const lines = text
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 8 || text.length > (layout === "split" ? 320 : 480))
    return undefined;
  return { kind: "text", lines };
}

const PART_WORDS: Partial<Record<CanvasBlock["kind"], string>> = {
  "rich-text": "its text, which is too long or has links or formatting",
  table: "its table, which is too large or has charts or long cells",
  metric: "its key figure",
  design: "its design",
  image: "its image",
  spreadsheet: "its sheet",
};

/** What on a slide cannot be written, in the everyday word for it. */
function blockedPart(block: CanvasBlock): string {
  return PART_WORDS[block.kind] ?? `its ${block.kind.replaceAll("-", " ")}`;
}

/** The sanitized preview and the writer take exactly the same active blocks from one version. */
export function canvasEditableDeck(
  blocks: ReadonlyArray<CanvasBlock>,
  blockId: CanvasBlockId | undefined,
): CanvasEditableDeck {
  const matches = blocks.filter((block) => block.blockId === blockId);
  const deck = matches[0];
  if (deck?.kind !== "deck" || matches.length !== 1) {
    return { kind: "unavailable", message: "The selected deck is unavailable in this version." };
  }
  const slides: CanvasEditableSlide[] = [];
  for (const [index, slide] of deck.slides.entries()) {
    const sources = blocks.filter((block) => block.blockId === slide.blockId);
    const block = sources[0];
    const number = index + 1;
    if (block === undefined || sources.length !== 1) {
      return {
        kind: "unavailable",
        message: `Slide ${String(number)} is unavailable in this version.`,
      };
    }
    const body = slideBody(slide, block);
    if (body === undefined) {
      const blocked = `Slide ${String(number)} cannot be made editable because of ${blockedPart(block)}.`;
      return {
        kind: "unavailable",
        blocked,
        message: `${blocked} Use Print / Save PDF for a fixed copy of this artifact.`,
      };
    }
    slides.push({
      title: canvasDeckExportText(canvasDeckSlideTitle({ slide, block }, number)),
      header: canvasDeckExportText(deck.header ?? ""),
      footer: canvasDeckExportText(deck.footer ?? ""),
      position: canvasDeckSlideLabel(number, deck.slides.length),
      takeaway: canvasDeckExportText(slide.takeaway ?? ""),
      split: slide.layout === "split",
      body,
    });
  }
  return { kind: "ready", title: canvasDeckExportText(deck.title), slides };
}
