import { MAX_PREVIEW_WORKBOOK_MERGES, type PreviewWorkbookCell } from "@octant/contracts/previews";
import { indexWorkbookMerges } from "@octant/domain/preview-policy";
import { readMerge } from "./workWorkbookRange";
import { MAX_WORK_OUTPUT_BYTES } from "./workBudget";
import type { OfficePackage } from "./workOfficePackage";
import { editRun, editRuns } from "./workOfficeTextRevision";
import {
  type OfficeEdit,
  type OfficeNode,
  editOfficeAttribute,
  editText,
  editXml,
  escapeOfficeText,
  officeAttribute,
  officeChild,
  officeText,
  requireOffice,
  requireOfficeParents,
} from "./workOfficeXml";
import {
  decodeWorkbookWorksheet,
  parseCellRef,
  parseCsv,
  quoteCsvField,
  workbookText,
} from "./workXlsxAdapter";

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

function editInput(cell: OfficeNode, value: string, edits: OfficeEdit[]): void {
  const type = cell.attributes.get("t") ?? "n";
  if (type === "inlineStr") {
    const inline = officeChild(cell, "is");
    requireOffice(supportedText(value));
    const text = inline.children[0];
    if (text?.name !== "t") {
      edits.push({
        start: inline.start,
        end: inline.end,
        replacement: editRichString(inline, value),
      });
      return;
    }
    requireOffice(
      !inline.attributes.size &&
        inline.children.length === 1 &&
        onlyElements(inline) &&
        textValue(text, value) !== undefined,
    );
    editRun(text, value, edits);
    return;
  }
  const stored = officeChild(cell, "v");
  if (type === "b") {
    requireOffice(value === "TRUE" || value === "FALSE");
    edits.push(editText(stored, value === "TRUE" ? "1" : "0"));
    return;
  }
  requireOffice(type === "n" && supportedNumber(value));
  edits.push(editText(stored, value));
}

interface SharedCell {
  readonly cell: OfficeNode;
  readonly replacement: string | undefined;
}

function textValue(text: OfficeNode, replacement?: string): string | undefined {
  const space = text.attributes.get("xml:space");
  if (
    text.name !== "t" ||
    text.children.length ||
    text.attributes.size !== (space === undefined ? 0 : 1) ||
    (space !== undefined && space !== "preserve" && space !== "default")
  )
    return undefined;
  const value = workbookText(text.xml.slice(text.openEnd, text.closeStart));
  // With unmarked edge spaces the original display is ambiguous. Permit
  // replacing them outright, but never silently reinterpret them as preserved.
  if (
    space !== "preserve" &&
    value.trim() !== value &&
    (replacement === undefined || replacement.trim() !== replacement)
  )
    return undefined;
  return supportedText(value) ? value : undefined;
}

function onlyElements(node: OfficeNode): boolean {
  let start = node.openEnd;
  for (const child of node.children) {
    if (node.xml.slice(start, child.start).trim()) return false;
    start = child.end;
  }
  return !node.xml.slice(start, node.closeStart).trim();
}

/** Only a single plain text node can be reused by value alone. */
function plainString(item: OfficeNode): string | undefined {
  const text = item.children[0];
  return !item.attributes.size && item.children.length === 1 && text && onlyElements(item)
    ? textValue(text)
    : undefined;
}

const booleanValue = /^(?:0|1|true|false)$/;
const decimalValue = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function supportedColor(attributes: ReadonlyMap<string, string>): boolean {
  if (attributes.size > (attributes.has("tint") ? 2 : 1)) return false;
  for (const [name, value] of attributes) {
    switch (name) {
      case "auto":
        if (!booleanValue.test(value)) return false;
        break;
      case "indexed":
      case "theme":
        if (!/^\d+$/.test(value) || Number(value) > 0xffffffff) return false;
        break;
      case "rgb":
        if (!/^[a-f0-9]{8}$/i.test(value)) return false;
        break;
      case "tint":
        if (!decimalValue.test(value) || Math.abs(Number(value)) > 1) return false;
        break;
      default:
        return false;
    }
  }
  return true;
}

function supportedRunProperty(node: OfficeNode): boolean {
  if (node.children.length || !onlyElements(node)) return false;
  const { name, attributes } = node;
  if (name === "color") return supportedColor(attributes);
  const value = attributes.get("val");
  if (attributes.size !== (value === undefined ? 0 : 1)) return false;
  switch (name) {
    case "b":
    case "i":
    case "strike":
    case "outline":
    case "shadow":
    case "condense":
    case "extend":
      return value === undefined || booleanValue.test(value);
    case "u":
      return (
        value === undefined ||
        /^(?:single|double|singleAccounting|doubleAccounting|none)$/.test(value)
      );
    case "rFont":
      return !!value;
    case "charset":
    case "family":
      return value !== undefined && /^\d+$/.test(value) && Number(value) <= 0x7fffffff;
    case "sz":
      return (
        value !== undefined &&
        decimalValue.test(value) &&
        Number.isFinite(Number(value)) &&
        Number(value) > 0
      );
    case "vertAlign":
      return value === "baseline" || value === "superscript" || value === "subscript";
    case "scheme":
      return value === "major" || value === "minor" || value === "none";
    default:
      return false;
  }
}

function richString(item: OfficeNode) {
  if (item.attributes.size || !item.children.length || !onlyElements(item)) return undefined;
  let text = "";
  const runs = [];
  for (const run of item.children) {
    if (run.name !== "r" || run.attributes.size || !onlyElements(run)) return undefined;
    const node = run.children.at(-1);
    if (!node || run.children.length > 2) return undefined;
    const value = textValue(node);
    if (value === undefined) return undefined;
    const properties = run.children.length === 2 ? run.children[0] : undefined;
    if (
      properties &&
      (properties.name !== "rPr" ||
        properties.attributes.size ||
        !onlyElements(properties) ||
        !properties.children.every(supportedRunProperty))
    )
      return undefined;
    const format = properties ? properties.xml.slice(properties.start, properties.end) : "";
    const start = text.length;
    text += value;
    runs.push({ node, format, start, end: text.length });
  }
  return supportedText(text) ? { text, runs } : undefined;
}

function editRichString(item: OfficeNode, next: string): string {
  const rich = richString(item);
  requireOffice(rich);
  const edits: OfficeEdit[] = [];
  editRuns(rich.text, rich.runs, next, edits);
  return editXml(item, edits);
}

function editSharedStrings(
  file: OfficePackage,
  cells: readonly SharedCell[],
  sheetEdits: OfficeEdit[],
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
  const byXml = new Map<string, number>();
  for (const [index, item] of items.entries()) {
    const text = plain[index];
    if (text !== undefined) byText.set(text, index);
    else byXml.set(item.xml.slice(item.start, item.end), index);
  }
  // Many cells can point to one large formatted item. Bound the work before
  // copying its runs, including when the finished package would be too large.
  let copied = 0;
  const updates = changes.map(({ stored, index, value }) => {
    if (plain[index] !== undefined) return { stored, index, value, rich: false };
    const item = items[index];
    requireOffice(item);
    copied += Buffer.byteLength(item.xml.slice(item.start, item.end));
    requireOffice(copied <= MAX_WORK_OUTPUT_BYTES);
    return { stored, index, value: editRichString(item, value), rich: true };
  });
  // Reserve existing destinations too, including swaps in a single revision.
  for (const { value, rich } of updates) {
    const destination = (rich ? byXml : byText).get(value);
    if (destination !== undefined) retained.add(destination);
  }
  // Joining labels can leave unused slots. Reuse them on subsequent splits.
  const availablePlain: number[] = [];
  for (const [index, text] of plain.entries())
    if (text !== undefined && !retained.has(index)) availablePlain.push(index);
  // Keep a formatted edit in place when possible. Scan the table at most once
  // for other slots, leaving unsupported strings intact even if unreferenced.
  let nextRich = 0;
  function availableRich(source: number): number | undefined {
    if (!retained.has(source)) return source;
    while (nextRich < items.length) {
      const index = nextRich++;
      if (retained.has(index) || plain[index] !== undefined) continue;
      const item = items[index];
      if (item && richString(item)) return index;
    }
    return undefined;
  }
  const edits: OfficeEdit[] = [];
  const additions: string[] = [];
  for (const { stored, index, value, rich } of updates) {
    const destinations = rich ? byXml : byText;
    let destination = destinations.get(value);
    if (destination === undefined) {
      const free = rich ? availableRich(index) : availablePlain.pop();
      destination = free ?? items.length + additions.length;
      destinations.set(value, destination);
      retained.add(destination);
      const item = items[destination];
      const text = item?.children[0];
      if (rich) {
        if (item) edits.push({ start: item.start, end: item.end, replacement: value });
        else additions.push(value);
      } else if (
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
    if (destination !== index) sheetEdits.push(editText(stored, String(destination)));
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

/** Merge metadata can be omitted from a full preview chunk. Check the
 * worksheet itself before accepting edits, including the top-left cell. */
function requireUnmergedInputs(
  root: OfficeNode,
  rows: readonly (readonly string[])[],
  changed: ReadonlySet<string>,
) {
  const groups = root.children.filter((child) => child.name === "mergeCells");
  const group = groups[0];
  if (!group) return;
  const count = group.attributes.get("count");
  requireOffice(
    groups.length === 1 &&
      group.children.length <= MAX_PREVIEW_WORKBOOK_MERGES &&
      (count === undefined || (/^\d+$/.test(count) && Number(count) === group.children.length)),
  );
  const ranges = group.children.map((item) => {
    const range = item.name === "mergeCell" && readMerge(officeAttribute(item, "ref"));
    requireOffice(range);
    return range;
  });
  const merges = indexWorkbookMerges(ranges, rows, undefined, () => false);
  requireOffice(merges);
  for (const key of changed) requireOffice(!merges.cells.has(key));
}

/** The tab position, workbook ID and relationship target are independent. */
export function readWorkbookCellSheet(file: OfficePackage, cell: PreviewWorkbookCell) {
  const workbook = file.main(workbookPath, "spreadsheetml.sheet.main", "workbook");
  const sheet = officeChild(workbook, "sheets").children[cell.worksheet - 1];
  requireOffice(
    sheet?.name === "sheet" &&
      officeAttribute(sheet, "name") === cell.worksheetName &&
      Number(officeAttribute(sheet, "sheetId")) === cell.sheetId &&
      (sheet.attributes.get("state") ?? "visible") === "visible",
  );
  const path = file.target(workbookPath, officeAttribute(sheet, "r:id"), "worksheet");
  return decodeWorkbookWorksheet(file.entries, path);
}

/** Legacy CSV addresses only sheet1.xml. A local selection scopes the CSV to one input. */
export function reviseWorkbook(
  file: OfficePackage,
  previous: string,
  content: string,
  selection?: PreviewWorkbookCell,
): string {
  const workbook = file.main(workbookPath, "spreadsheetml.sheet.main", "workbook");
  requireOffice(workbook.attributes.get("xmlns") === sheetNs);
  requireOfficeParents(workbook, { sheets: "workbook", sheet: "sheets", calcPr: "workbook" });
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
  const inspecting = previous === content;
  const selectedKey = selection && `${selection.row - 1}:${selection.column - 1}`;
  if (selection && selectedKey) {
    requireOffice(before[selection.row - 1]?.[selection.column - 1]);
    requireOffice(inspecting || (changed.size === 1 && changed.has(selectedKey)));
  }
  const ids = new Set<number>();
  const paths = new Set<string>();
  const shared: SharedCell[] = [];
  const sheetEdits: OfficeEdit[] = [];
  let selectedPath: string | undefined;
  let formulas = false;
  for (const [index, sheet] of sheets.entries()) {
    const rawId = officeAttribute(sheet, "sheetId");
    const id = Number(rawId);
    const name = officeAttribute(sheet, "name").toLowerCase();
    requireOffice(!names.has(name));
    names.add(name);
    const path = file.target(workbookPath, officeAttribute(sheet, "r:id"), "worksheet");
    requireOffice(
      sheet.name === "sheet" &&
        /^\d+$/.test(rawId) &&
        id > 0 &&
        id <= 0xffffffff &&
        !ids.has(id) &&
        !paths.has(path),
    );
    const selected = index + 1 === (selection?.worksheet ?? 1);
    if (selected) {
      requireOffice(
        (selection || path === firstSheetPath) &&
          (sheet.attributes.get("state") ?? "visible") === "visible",
      );
      selectedPath = path;
    }
    ids.add(id);
    paths.add(path);
    const root = file.part(path, "spreadsheetml.worksheet", "worksheet");
    requireOffice(
      root.attributes.get("xmlns") === sheetNs &&
        !root.children.some(
          (node) => node.name === "sheetProtection" || (selected && node.name === "tableParts"),
        ),
    );
    // A nested formula may have a direct cached value. Refuse it even on
    // another sheet, since the ordinary invalidation pass cannot clear it.
    requireOfficeParents(root, {
      sheetData: "worksheet",
      row: "sheetData",
      c: "row",
      f: "c",
      v: "c",
      is: "c",
      sheetProtection: "worksheet",
      tableParts: "worksheet",
      mergeCells: "worksheet",
      mergeCell: "mergeCells",
    });
    if (selected)
      requireUnmergedInputs(root, before, selectedKey ? new Set([selectedKey]) : changed);
    const edits: OfficeEdit[] = selected ? sheetEdits : [];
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
          if (selected) {
            const values = after[y - 1];
            requireOffice(
              values && ref.col < values.length && !changed.has(key) && key !== selectedKey,
            );
            values[ref.col] = "";
          }
          continue;
        }
        const replacement = selected && changed.delete(key) ? after[y - 1]?.[ref.col] : undefined;
        if (replacement !== undefined || (selected && key === selectedKey))
          requireOffice(
            ["s", "inlineStr", "n", "b"].includes(cell.attributes.get("t") ?? "n") &&
              cell.children.length === 1 &&
              !cell.attributes.has("cm") &&
              !cell.attributes.has("vm"),
          );
        if (cell.attributes.get("t") === "s") shared.push({ cell, replacement });
        else if (replacement !== undefined) editInput(cell, replacement, edits);
      }
    }
    if (!selected) file.edit(path, edits);
  }
  // A CSV value for a sparse hole has no existing cell to own its format or type.
  requireOffice(!changed.size && selectedPath);
  editSharedStrings(file, shared, sheetEdits);
  file.edit(selectedPath, sheetEdits);
  if (formulas) file.edit(workbookPath, [recalculate(workbook)]);
  return inspecting ? previous : csv(after);
}
