export type OfficeSelection =
  | { readonly kind: "document"; readonly index: number; readonly text: string }
  | {
      readonly kind: "workbook";
      readonly row: number;
      readonly column: number;
      readonly address: string;
    }
  | { readonly kind: "slides"; readonly slide: number };

export function selectionLabel(selection: OfficeSelection): string {
  switch (selection.kind) {
    case "document":
      return "paragraph " + (selection.index + 1);
    case "workbook":
      return selection.address;
    case "slides":
      return "slide " + selection.slide;
  }
}

interface Field {
  readonly label: string;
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
    if (row === selection.row && column === selection.column) {
      const raw = source.slice(start, i);
      const value = raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw;
      return [{ label: selection.address, start, end: i, value }];
    }
    if (ch === "\n") {
      if (row === selection.row) break;
      row++;
      column = 1;
    } else column++;
    start = i + 1;
  }
  return [];
}

/** Only complete source returned for this exact preview can supply edit offsets. */
export function officeFields(source: string, selection: OfficeSelection): Field[] {
  if (selection.kind === "workbook") return cell(source, selection);
  const lines: Field[] = [];
  let slide = 1;
  let bullet = 0;
  let line = 0;
  for (let start = 0; start <= source.length; line++) {
    const newline = source.indexOf("\n", start);
    const end = newline === -1 ? source.length : newline;
    const content = source.slice(start, end);
    if (selection.kind === "document") {
      if (line === selection.index)
        return [{ label: selectionLabel(selection), start, end, value: content }];
    } else if (content === "---") {
      if (++slide > selection.slide) break;
    } else if (slide === selection.slide) {
      if (lines.length >= 128 || !/^[#-] /.test(content)) return [];
      const label = content.startsWith("# ") ? "Title" : "Line " + ++bullet;
      lines.push({ label, start: start + 2, end, value: content.slice(2) });
    }
    start = end + 1;
  }
  return lines;
}

export function replaceOfficeField(
  source: string,
  selection: OfficeSelection,
  field: Field,
  value: string,
): string {
  const next =
    selection.kind === "workbook" && /[",\n\r]/.test(value)
      ? '"' + value.replaceAll('"', '""') + '"'
      : value;
  return source.slice(0, field.start) + next + source.slice(field.end);
}
