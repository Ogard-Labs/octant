import type { OfficePackage } from "./workOfficePackage";
import {
  type OfficeEdit,
  type OfficeNode,
  editText,
  officeAttribute,
  officeChild,
  officeText,
  requireOffice,
} from "./workOfficeXml";
import { parseCellRef, parseCsv, quoteCsvField } from "./workXlsxAdapter";

const workbookPath = "xl/workbook.xml";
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

function editInput(cell: OfficeNode, value: string): OfficeEdit {
  requireOffice(
    cell.children.length === 1 && !cell.attributes.has("cm") && !cell.attributes.has("vm"),
  );
  const type = cell.attributes.get("t") ?? "n";
  if (type === "inlineStr") {
    const inline = officeChild(cell, "is");
    const text = officeChild(inline, "t");
    requireOffice(
      inline.children.length === 1 &&
        value.length <= 32767 &&
        !/_x[\da-f]{4}_/i.test(value) &&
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
  const tag = node.xml.slice(node.start, node.openEnd);
  const replacement = node.attributes.has("fullCalcOnLoad")
    ? tag.replace(/(\sfullCalcOnLoad\s*=\s*)(["'])(?:true|false|1|0)\2/, '$1"1"')
    : tag.replace(/(\/?>)$/, ' fullCalcOnLoad="1"$1');
  requireOffice(/\sfullCalcOnLoad\s*=\s*["']1["']/.test(replacement));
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
  let shared: readonly OfficeNode[] | undefined;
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
        (path === "xl/worksheets/sheet1.xml" &&
          (sheet.attributes.get("state") ?? "visible") === "visible"),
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
    const edits: OfficeEdit[] = [];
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
        if (cell.attributes.get("t") === "s") {
          if (!shared) {
            const strings = file.singleTarget(workbookPath, "sharedStrings");
            requireOffice(strings === "xl/sharedStrings.xml");
            const table = file.part(strings, "spreadsheetml.sharedStrings", "sst");
            requireOffice(table.attributes.get("xmlns") === sheetNs);
            shared = table.children.filter((child) => child.name === "si");
          }
          const value = officeText(officeChild(cell, "v"));
          requireOffice(/^\d+$/.test(value) && Number(value) < shared.length);
        }
        const formula = cell.children.find((child) => child.name === "f");
        if (formula) {
          // Without a dependency graph, every stored formula result may be stale.
          // Array and data-table results can also occupy cells without an f node.
          requireOffice(
            (formula.attributes.get("t") ?? "normal") === "normal" &&
              officeText(formula).length &&
              cell.attributes.get("t") !== "s" &&
              cell.children.filter((child) => child.name === "f").length === 1,
          );
          formulas = true;
          const cached = cell.children.filter((child) => child.name === "v");
          requireOffice(
            cached.length <= 1 &&
              !cached[0]?.children.length &&
              cell.children.every((child) => child === formula || child === cached[0]),
          );
          if (cached[0])
            edits.push({ start: cached[0].start, end: cached[0].end, replacement: "" });
          if (index === 0) {
            const values = after[y - 1];
            requireOffice(values && ref.col < values.length && !changed.has(key));
            values[ref.col] = "";
          }
        } else if (index === 0 && changed.delete(key)) {
          const value = after[y - 1]?.[ref.col];
          requireOffice(value !== undefined);
          edits.push(editInput(cell, value));
        }
      }
    }
    file.edit(path, edits);
  }
  // A CSV value for a sparse hole has no existing cell to own its format or type.
  requireOffice(!changed.size);
  if (formulas) file.edit(workbookPath, [recalculate(workbook)]);
  return csv(after);
}
