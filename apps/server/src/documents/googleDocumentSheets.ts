import {
  googleSheets,
  object,
  records,
  type GoogleApi,
  type JsonObject,
} from "./googleDocumentApi";
import type { CloudDocumentAccess } from "./cloudDocumentTypes";

function column(letters: string) {
  let value = 0;
  for (const letter of letters) value = value * 26 + letter.charCodeAt(0) - 64;
  return value - 1;
}

/** A single bounded A1 rectangle. Never a named range, union, entire row or column. */
function rectangle(anchor: string) {
  const match =
    /^(?:(?:'((?:''|[^'])+)'|([A-Za-z0-9_]+))!)?([A-Z]{1,3})([1-9]\d{0,6})(?::([A-Z]{1,3})([1-9]\d{0,6}))?$/.exec(
      anchor,
    );
  if (!match?.[3] || !match[4] || anchor.length > 256) return undefined;
  const name = match[1]?.replaceAll("''", "'") ?? match[2];
  if (
    name !== undefined &&
    (!name.trim() || name.length > 100 || name.includes("\0") || /[\r\n\\/?*:[\]]/.test(name))
  )
    return undefined;
  const row = Number(match[4]) - 1;
  const col = column(match[3]);
  const height = Number(match[6] ?? match[4]) - row;
  const width = column(match[5] ?? match[3]) - col + 1;
  if (height <= 0 || width <= 0 || width * height > 4096) return undefined;
  return { name, row, col, height, width };
}

function cellText(value: unknown) {
  if (value === undefined) return "";
  const entered = object(value);
  if (!entered || Object.keys(entered).length !== 1) return undefined;
  if (typeof entered.formulaValue === "string") return entered.formulaValue;
  if (typeof entered.stringValue === "string") return entered.stringValue;
  if (typeof entered.numberValue === "number") return String(entered.numberValue);
  if (typeof entered.boolValue === "boolean") return entered.boolValue ? "TRUE" : "FALSE";
  return undefined;
}

export async function readRange(api: GoogleApi, access: CloudDocumentAccess, anchor = "A1") {
  const area = rectangle(anchor);
  if (!area) return undefined;
  const url = new URL(googleSheets + "/" + access.source.item);
  url.searchParams.set("ranges", anchor);
  url.searchParams.set(
    "fields",
    "spreadsheetId,sheets(properties(title,gridProperties(rowCount,columnCount)),data(startRow,startColumn,rowData(values(userEnteredValue))))",
  );
  const book = await api.get(access, url);
  const sheets = records(book?.sheets);
  const properties = object(sheets?.[0]?.properties);
  const bounds = object(properties?.gridProperties);
  const data = records(sheets?.[0]?.data);
  const block = data?.[0];
  if (
    book?.spreadsheetId !== access.source.item ||
    sheets?.length !== 1 ||
    !properties ||
    (area.name !== undefined && properties.title !== area.name) ||
    typeof bounds?.rowCount !== "number" ||
    typeof bounds.columnCount !== "number" ||
    area.row + area.height > bounds.rowCount ||
    area.col + area.width > bounds.columnCount ||
    !block ||
    data?.length !== 1 ||
    (block.startRow ?? 0) !== area.row ||
    (block.startColumn ?? 0) !== area.col
  )
    return undefined;
  const rows = records(block.rowData ?? []);
  if (!rows || rows.length > area.height) return undefined;
  const lines: string[] = [];
  for (let row = 0; row < area.height; row++) {
    const cells = records(rows[row]?.values ?? []);
    if (!cells || cells.length > area.width) return undefined;
    const values: string[] = [];
    for (let col = 0; col < area.width; col++) {
      const value = cellText(cells[col]?.userEnteredValue);
      if (value === undefined || /[\t\r\n]/.test(value)) return undefined;
      values.push(value);
    }
    lines.push(values.join("\t"));
  }
  return { kind: "formula" as const, anchor, text: lines.join("\n") };
}

function enteredValue(text: string) {
  if (text.startsWith("=")) return { formulaValue: text };
  if (text === "TRUE" || text === "FALSE") return { boolValue: text === "TRUE" };
  if (text.trim() !== "" && Number.isFinite(Number(text)) && String(Number(text)) === text)
    return { numberValue: Number(text) };
  return { stringValue: text };
}

function only(value: JsonObject, fields: ReadonlyArray<string>) {
  return Object.keys(value).every((key) => fields.includes(key));
}

/** Preserve plain grids only. Never flatten protected cells, charts, pivots or linked data. */
function copySheet(sheet: JsonObject) {
  if (!only(sheet, ["properties", "data"])) return undefined;
  const properties = object(sheet.properties);
  const grid = records(sheet.data);
  if (
    !properties ||
    typeof properties.title !== "string" ||
    (properties.sheetType ?? "GRID") !== "GRID" ||
    grid?.length !== 1
  )
    return undefined;
  const block = grid[0];
  if (
    !block ||
    !only(block, ["startRow", "startColumn", "rowData", "rowMetadata", "columnMetadata"]) ||
    (block.startRow ?? 0) !== 0 ||
    (block.startColumn ?? 0) !== 0
  )
    return undefined;
  const input = records(block.rowData ?? []);
  if (!input) return undefined;
  const rowData: Array<{ values: JsonObject[] }> = [];
  for (const row of input) {
    const cells = records(row.values ?? []);
    if (!cells) return undefined;
    const values: JsonObject[] = [];
    for (const cell of cells) {
      if (
        !only(cell, [
          "userEnteredValue",
          "userEnteredFormat",
          "note",
          "effectiveValue",
          "effectiveFormat",
          "formattedValue",
          "hyperlink",
        ]) ||
        cellText(cell.userEnteredValue) === undefined
      )
        return undefined;
      const { userEnteredValue, userEnteredFormat, note } = cell;
      values.push({ userEnteredValue, userEnteredFormat, note });
    }
    rowData.push({ values });
  }
  return {
    properties,
    data: [{ rowData, rowMetadata: block.rowMetadata, columnMetadata: block.columnMetadata }],
  };
}

/** Initialize all values with spreadsheets.create. No unconditional update, even on the copy. */
export function newWorkbook(name: string, anchor: string, text: string, original?: JsonObject) {
  const area = rectangle(anchor);
  if (!area || text.includes("\r") || (area.row + area.height) * (area.col + area.width) > 100000)
    return undefined;
  const lines = text.split("\n").map((row) => row.split("\t"));
  if (lines.length !== area.height || lines.some((row) => row.length !== area.width))
    return undefined;
  if (
    original &&
    !only(original, ["spreadsheetId", "spreadsheetUrl", "properties", "sheets", "commentsViewMode"])
  )
    return undefined;
  const properties = object(original?.properties);
  if (original && !properties) return undefined;
  const source = original
    ? records(original.sheets)
    : [
        {
          properties: {
            title: area.name ?? "Sheet1",
            gridProperties: {
              rowCount: Math.max(1000, area.row + area.height),
              columnCount: Math.max(26, area.col + area.width),
            },
          },
          data: [{}],
        },
      ];
  if (!source?.length) return undefined;
  const sheets = source.map(copySheet);
  if (!sheets.every((sheet) => sheet !== undefined)) return undefined;
  const sheet =
    area.name === undefined
      ? sheets.find((item) => item.properties.hidden !== true)
      : sheets.find((item) => item.properties.title === area.name);
  const rows = sheet?.data[0]?.rowData;
  const bounds = object(sheet?.properties.gridProperties);
  if (
    !rows ||
    typeof bounds?.rowCount !== "number" ||
    typeof bounds.columnCount !== "number" ||
    bounds.rowCount < area.row + area.height ||
    bounds.columnCount < area.col + area.width
  )
    return undefined;
  for (const [i, line] of lines.entries()) {
    const rowIndex = area.row + i;
    while (rows.length <= rowIndex) rows.push({ values: [] });
    const row = rows[rowIndex];
    if (!row) return undefined;
    for (const [j, value] of line.entries()) {
      const index = area.col + j;
      while (row.values.length <= index) row.values.push({});
      const current = row.values[index];
      if (cellText(current?.userEnteredValue) !== value)
        row.values[index] = {
          ...current,
          userEnteredValue: value === "" ? undefined : enteredValue(value),
        };
    }
  }
  return {
    properties: {
      title: name,
      locale: properties?.locale,
      timeZone: properties?.timeZone,
      autoRecalc: properties?.autoRecalc,
      iterativeCalculationSettings: properties?.iterativeCalculationSettings,
      spreadsheetTheme: properties?.spreadsheetTheme,
    },
    sheets,
  };
}
