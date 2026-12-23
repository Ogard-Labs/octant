import type { OfficePackage } from "./workOfficePackage";
import {
  type OfficeEdit,
  type OfficeNode,
  editOfficeAttribute,
  editText,
  escapeOfficeText,
  officeAttribute,
  officeChild,
  officeText,
  requireOffice,
} from "./workOfficeXml";
import { parseCellRef, parseCsv, quoteCsvField } from "./workXlsxAdapter";

const workbookPath = "xl/workbook.xml";
const firstSheetPath = "xl/worksheets/sheet1.xml";
const sheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

// Keep at most 15 significant decimal digits. A finite JS number can
// still round away digits, underflow to zero or be subnormal in a workbook.
function supportedNumber(value: string): boolean {
  if (value.length > 128) return false;
  const match = /^-?(\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.exec(value);
  if (!match?.[1]) return false;
  const significant = match[1].replace(".", "").replace(/^0+/, "").replace(/0+$/, "");
  if (!significant) return true;
  const magnitude = Math.abs(Number(value));
  return significant.length <= 15 && magnitude >= 2 ** -1022 && magnitude <= 9.99999999999999e307;
}

function supportedText(value: string): boolean {
  return value.length <= 32767 && !/_x[\da-f]{4}_/i.test(value);
}

function editInput(cell: OfficeNode, value: string): OfficeEdit {
  const type = cell.attributes.get("t") ?? "n";
  if (type === "inlineStr") {
    const inline = officeChild(cell, "is");
    const text = officeChild(inline, "t");
    requireOffice(
      inline.children.length === 1 &&
        supportedText(value) &&
        (value.trim() === value || text.attributes.get("xml:space") === "preserve"),
    );
    return editText(text, value);
  }
  const stored = officeChild(cell, "v");
  if (type === "b") {
    requireOffice(value === "TRUE" || value === "FALSE");
    return editText(stored, value === "TRUE" ? "1" : "0");
  }
  requireOffice(type === "n" && supportedNumber(value));
  return editText(stored, value);
}

interface SharedCell {
  readonly cell: OfficeNode;
  readonly replacement: string | undefined;
}

/** Only a single plain text node can be edited or reused without transferring formatting. */
function plainString(item: OfficeNode): string | undefined {
  const text = item.children[0];
  const space = text?.attributes.get("xml:space");
  if (
    item.attributes.size ||
    item.children.length !== 1 ||
    text?.name !== "t" ||
    text.children.length ||
    text.attributes.size !== (space === undefined ? 0 : 1) ||
    (space !== undefined && space !== "preserve" && space !== "default") ||
    item.xml.slice(item.openEnd, text.start).trim() ||
    item.xml.slice(text.end, item.closeStart).trim()
  )
    return undefined;
  const value = officeText(text);
  return supportedText(value) && (value.trim() === value || space === "preserve")
    ? value
    : undefined;
}

function editSharedStrings(
  file: OfficePackage,
  cells: readonly SharedCell[],
  firstEdits: OfficeEdit[],
): void {
  if (!cells.length) return;
  const path = file.singleTarget(workbookPath, "sharedStrings");
  requireOffice(path === "xl/sharedStrings.xml");
  const table = file.part(path, "spreadsheetml.sharedStrings", "sst");
  requireOffice(table.attributes.get("xmlns") === sheetNs);
  const items = table.children.filter((child) => child.name === "si");
  const retained = new Set<number>();
  const changes: { stored: OfficeNode; index: number; value: string }[] = [];
  for (const { cell, replacement } of cells) {
    const stored = officeChild(cell, "v");
    const raw = officeText(stored);
    const index = Number(raw);
    // Validate every sheet against the original table before allocating any new index.
    requireOffice(/^\d+$/.test(raw) && index < items.length);
    if (replacement === undefined) retained.add(index);
    else {
      requireOffice(!stored.attributes.size && supportedText(replacement));
      changes.push({ stored, index, value: replacement });
    }
  }
  if (!changes.length) return;
  requireOffice(items.length === table.children.length);
  for (const [key, total] of [
    ["count", cells.length],
    ["uniqueCount", items.length],
  ] as const) {
    const count = table.attributes.get(key);
    requireOffice(count === undefined || (/^\d+$/.test(count) && Number(count) === total));
  }

  const plain = items.map(plainString);
  const byText = new Map<string, number>();
  for (const [index, text] of plain.entries()) if (text !== undefined) byText.set(text, index);
  // Reserve existing destinations too, including swaps in a single revision.
  for (const { index, value } of changes) {
    requireOffice(plain[index] !== undefined);
    const destination = byText.get(value);
    if (destination !== undefined) retained.add(destination);
  }
  // A previous edit can leave a plain entry unused when two labels become equal.
  // Reuse those slots without moving any other index or growing the table on every split.
  const available: number[] = [];
  for (const [index, text] of plain.entries())
    if (text !== undefined && !retained.has(index)) available.push(index);
  const edits: OfficeEdit[] = [];
  const additions: string[] = [];
  for (const { stored, index, value } of changes) {
    let destination = byText.get(value);
    if (destination === undefined) {
      destination = available.pop() ?? items.length + additions.length;
      byText.set(value, destination);
      const text = items[destination]?.children[0];
      if (
        text &&
        text.openEnd < text.end &&
        (value.trim() === value || text.attributes.get("xml:space") === "preserve")
      ) {
        edits.push(editText(text, value));
      } else {
        const replacement = `<t xml:space="preserve">${escapeOfficeText(value)}</t>`;
        if (text) edits.push({ start: text.start, end: text.end, replacement });
        else additions.push(`<si>${replacement}</si>`);
      }
    }
    if (destination !== index) firstEdits.push(editText(stored, String(destination)));
  }
  if (additions.length) {
    edits.push({ start: table.closeStart, end: table.closeStart, replacement: additions.join("") });
    if (table.attributes.has("uniqueCount"))
      edits.push(editOfficeAttribute(table, "uniqueCount", items.length + additions.length));
  }
  file.edit(path, edits);
}

function recalculate(workbook: OfficeNode): OfficeEdit {
  const calc = workbook.children.filter((child) => child.name === "calcPr");
  const node = calc[0];
  if (!node) {
    // calcPr follows sheets, functionGroups, externalReferences and definedNames.
    const previous = workbook.children.findLast((child) =>
      ["sheets", "functionGroups", "externalReferences", "definedNames"].includes(child.name),
    );
    requireOffice(previous);
    return { start: previous.end, end: previous.end, replacement: '<calcPr fullCalcOnLoad="1"/>' };
  }
  requireOffice(calc.length === 1 && (node.attributes.get("calcMode") ?? "auto") === "auto");
  const fullCalc = node.attributes.get("fullCalcOnLoad");
  if (fullCalc !== undefined) {
    requireOffice(["true", "false", "1", "0"].includes(fullCalc));
    return editOfficeAttribute(node, "fullCalcOnLoad", 1);
  }
  const tag = node.xml.slice(node.start, node.openEnd);
  const replacement = tag.replace(/(\/?>)$/, ' fullCalcOnLoad="1"$1');
  return { start: node.start, end: node.openEnd, replacement };
}

function csv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(quoteCsvField).join(",")).join("\n");
}

/** Legacy CSV addresses only the first sheet. Never interpret text as a formula. */
export function reviseWorkbook(file: OfficePackage, previous: string, content: string): string {
  const workbook = file.main(workbookPath, "spreadsheetml.sheet.main", "workbook");
  requireOffice(workbook.attributes.get("xmlns") === sheetNs);
  const sheets = officeChild(workbook, "sheets").children;
  const names = new Set<string>();
  // Each projected row is a record, even when its last cached value was cleared.
  // Terminate the last record explicitly for the CSV reader.
  const before = parseCsv(previous + "\n");
  const after = parseCsv(content + "\n");
  requireOffice(
    sheets.length &&
      before.length === after.length &&
      csv(after) === content &&
      csv(before) === previous,
  );
  const changed = new Set<string>();
  for (const [y, row] of before.entries()) {
    const next = after[y];
    requireOffice(next?.length === row.length);
    for (const [x, value] of row.entries()) {
      if (next[x] !== value) changed.add(`${y}:${x}`);
    }
  }
  requireOffice(changed.size);
  const ids = new Set<number>();
  const paths = new Set<string>();
  const shared: SharedCell[] = [];
  const firstEdits: OfficeEdit[] = [];
  let formulas = false;
  for (const [index, sheet] of sheets.entries()) {
    const id = Number(officeAttribute(sheet, "sheetId"));
    const name = officeAttribute(sheet, "name").toLowerCase();
    requireOffice(!names.has(name));
    names.add(name);
    const path = file.target(workbookPath, officeAttribute(sheet, "r:id"), "worksheet");
    requireOffice(
      sheet.name === "sheet" && id > 0 && Number.isInteger(id) && !ids.has(id) && !paths.has(path),
    );
    requireOffice(
      index > 0 ||
        (path === firstSheetPath && (sheet.attributes.get("state") ?? "visible") === "visible"),
    );
    ids.add(id);
    paths.add(path);
    const root = file.part(path, "spreadsheetml.worksheet", "worksheet");
    requireOffice(
      root.attributes.get("xmlns") === sheetNs &&
        !root.children.some(
          (node) => node.name === "sheetProtection" || (index === 0 && node.name === "tableParts"),
        ),
    );
    const edits: OfficeEdit[] = index === 0 ? firstEdits : [];
    let lastRow = 0;
    for (const row of officeChild(root, "sheetData").children) {
      const y = Number(officeAttribute(row, "r"));
      requireOffice(row.name === "row" && Number.isInteger(y) && y > lastRow && y <= 1_048_576);
      lastRow = y;
      let lastColumn = -1;
      for (const cell of row.children) {
        const ref = parseCellRef(officeAttribute(cell, "r"));
        requireOffice(
          cell.name === "c" && ref && ref.row === y && ref.col > lastColumn && ref.col < 16_384,
        );
        lastColumn = ref.col;
        const key = `${y - 1}:${ref.col}`;
        const formula = cell.children.find((child) => child.name === "f");
        if (formula) {
          // Without a dependency graph, every stored formula result may be stale.
          // Array and data-table results can also occupy cells without an f node.
          const type = cell.attributes.get("t") ?? "n";
          requireOffice(
            (formula.attributes.get("t") ?? "normal") === "normal" &&
              officeText(formula).length &&
              ["n", "b", "d", "e", "str"].includes(type) &&
              !cell.attributes.has("vm") &&
              !cell.attributes.has("cm") &&
              cell.children.filter((child) => child.name === "f").length === 1,
          );
          formulas = true;
          const cached = cell.children.filter((child) => child.name === "v");
          requireOffice(
            cached.length <= 1 &&
              !cached[0]?.children.length &&
              cell.children.every((child) => child === formula || child === cached[0]),
          );
          // The type describes the old result. Leaving t="e" behind would report
          // an error even with no cached value and a now-valid formula.
          if (type !== "n") edits.push(editOfficeAttribute(cell, "t", null));
          if (cached[0])
            edits.push({ start: cached[0].start, end: cached[0].end, replacement: "" });
          if (index === 0) {
            const values = after[y - 1];
            requireOffice(values && ref.col < values.length && !changed.has(key));
            values[ref.col] = "";
          }
          continue;
        }
        const replacement =
          index === 0 && changed.delete(key) ? after[y - 1]?.[ref.col] : undefined;
        if (replacement !== undefined)
          requireOffice(
            cell.children.length === 1 && !cell.attributes.has("cm") && !cell.attributes.has("vm"),
          );
        if (cell.attributes.get("t") === "s") shared.push({ cell, replacement });
        else if (replacement !== undefined) edits.push(editInput(cell, replacement));
      }
    }
    if (index > 0) file.edit(path, edits);
  }
  // A CSV value for a sparse hole has no existing cell to own its format or type.
  requireOffice(!changed.size);
  editSharedStrings(file, shared, firstEdits);
  file.edit(firstSheetPath, firstEdits);
  if (formulas) file.edit(workbookPath, [recalculate(workbook)]);
  return csv(after);
}
