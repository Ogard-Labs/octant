import type { PreviewWorkbookCell, SlideTable } from "@octant/contracts/previews";

export type OfficeSelection =
  | { readonly kind: "document"; readonly index: number; readonly text: string }
  | {
      readonly kind: "workbook";
      readonly workbookCell: PreviewWorkbookCell;
      readonly address: string;
    }
  | {
      readonly kind: "slides";
      readonly slide: number;
      readonly notes: string;
      readonly slideText: string;
      readonly tables: readonly SlideTable[];
    };

export function selectionLabel(selection: OfficeSelection): string {
  switch (selection.kind) {
    case "document":
      return "paragraph " + (selection.index + 1);
    case "workbook":
      return selection.address + " on sheet " + selection.workbookCell.worksheet;
    case "slides":
      return "slide " + selection.slide;
  }
}

export interface Field {
  readonly label: string;
  readonly identity?: string;
  readonly tableCell?: { readonly table: number; readonly row: number; readonly column: number };
  readonly speakerNotes?: true;
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

/** The host sends canonical CSV. Skip quoted separators and embedded line
 * endings without allocating a second grid or normalizing surrounding cells. */
function cell(source: string, selection: Extract<OfficeSelection, { kind: "workbook" }>): Field[] {
  let row = 1;
  let column = 1;
  let start = 0;
  let quoted = false;
  for (let i = 0; i <= source.length; i++) {
    const ch = source[i];
    if (ch === '"') quoted = !quoted;
    if (quoted || (ch !== "," && ch !== "\n" && ch !== undefined)) continue;
    if (row === selection.workbookCell.row && column === selection.workbookCell.column) {
      const raw = source.slice(start, i);
      const value = raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw;
      return [{ label: selection.address, start, end: i, value }];
    }
    if (ch === "\n") {
      if (row === selection.workbookCell.row) break;
      row++;
      column = 1;
    } else column++;
    start = i + 1;
  }
  return [];
}

const maxSlideLines = 128;
const notePrefix = "\n> ";

function slideFields(source: string, slide: number): Field[] {
  const separator = "\n---\n";
  let start = 0;
  for (let i = 1; i < slide; i++) {
    const at = source.indexOf(separator, start);
    if (at < 0) return [];
    start = at + separator.length;
  }
  const next = source.indexOf(separator, start);
  const end = next < 0 ? source.length : next;
  const content = source.slice(start, end);
  const notes = content.indexOf(notePrefix);
  const body = notes < 0 ? content : content.slice(0, notes);
  const fields: Field[] = [];
  let bullet = 0;
  let offset = start;
  const lines = body.split("\n", maxSlideLines + 1);
  if (body && lines.length <= maxSlideLines) {
    for (const line of lines) {
      // The label describes the position. Keep the host's slide and shape
      // identities too so a conflict cannot show a different box or table.
      const box = /^@([1-9]\d*)\.([1-9]\d*)\/\d+\.\d+ /.exec(line);
      const cell = /^\|([1-9]\d*)\.([1-9]\d*)\.([1-9]\d*)\/\d+\.\d+ /.exec(line);
      const identity = box?.[0] ?? cell?.[0];
      if (!identity && !/^[#-] /.test(line)) return [];
      const length = identity?.length ?? 2;
      const label = cell
        ? `Table ${cell[1]}, row ${cell[2]}, column ${cell[3]}`
        : box
          ? `Text box ${box[1]}, line ${box[2]}`
          : line.startsWith("# ")
            ? "Title"
            : "Line " + ++bullet;
      fields.push({
        label,
        ...(identity && { identity }),
        ...(cell && {
          tableCell: { table: Number(cell[1]), row: Number(cell[2]), column: Number(cell[3]) },
        }),
        start: offset + length,
        end: offset + line.length,
        value: line.slice(length),
      });
      offset += line.length + 1;
    }
  }
  fields.push({
    label: "Speaker notes",
    speakerNotes: true,
    start: start + body.length,
    end,
    value: notes < 0 ? "" : content.slice(notes + notePrefix.length).replaceAll(notePrefix, "\n"),
  });
  return fields;
}

export function matchesSlideCell(selection: OfficeSelection, field: Field): boolean {
  if (!field.tableCell || selection.kind !== "slides") return true;
  const { table, row, column } = field.tableCell;
  const range = selection.tables[table - 1]?.rows[row - 1]?.[column - 1];
  return !!range && selection.slideText.slice(range.startOffset, range.endOffset) === field.value;
}

/** Only complete source returned for this exact preview can supply edit offsets. */
export function officeFields(source: string, selection: OfficeSelection): Field[] {
  if (selection.kind === "workbook") return cell(source, selection);
  if (selection.kind === "slides") return slideFields(source, selection.slide);
  let line = 0;
  for (let start = 0; start <= source.length; line++) {
    const newline = source.indexOf("\n", start);
    const end = newline === -1 ? source.length : newline;
    if (line === selection.index)
      return [{ label: selectionLabel(selection), start, end, value: source.slice(start, end) }];
    start = end + 1;
  }
  return [];
}

/**
 * The same place in a newer copy of the file, or undefined when it is gone. A
 * paragraph goes by its number, and one that still stands, whole and once, at
 * another number is followed there: a line added above it moved it. A slide's
 * box or table cell also goes by the identity the host gave it.
 */
export function officeFieldAgain(
  source: string,
  selection: OfficeSelection,
  field: Field,
): { readonly selection: OfficeSelection; readonly field: Field } | undefined {
  const [same] = officeFields(source, selection).filter(
    (item) => item.label === field.label && item.identity === field.identity,
  );
  if (selection.kind === "document" && same?.value !== field.value && field.value.trim() !== "") {
    const lines = source.split("\n");
    const index = lines.indexOf(field.value);
    if (index >= 0 && lines.lastIndexOf(field.value) === index) {
      const moved = { ...selection, index };
      const [there] = officeFields(source, moved);
      if (there !== undefined) return { selection: moved, field: there };
    }
  }
  return same === undefined ? undefined : { selection, field: same };
}

export function replaceOfficeField(
  source: string,
  selection: OfficeSelection,
  field: Field,
  value: string,
): string {
  const next =
    field.speakerNotes && value
      ? notePrefix + value.replaceAll("\n", notePrefix)
      : selection.kind === "workbook" && /[",\n\r]/.test(value)
        ? '"' + value.replaceAll('"', '""') + '"'
        : value;
  return source.slice(0, field.start) + next + source.slice(field.end);
}
