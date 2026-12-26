import { officeRelationships, visitOfficeXml } from "./previewOfficeXml";

export type WorkbookDateSystem = 1900 | 1904 | "unknown";
type CellFormat = "number" | keyof typeof formatters | "date" | "dateTime" | "unknown";
const DAY_MS = 86_400_000;
// Excel's limits for cell formats and custom number formats. Count records
// as read, regardless of declared sizes or repeated identifiers.
const MAX_CELL_FORMATS = 65_430;
const MAX_NUMBER_FORMATS = 206;
class FormatLimitExceeded extends Error {}

function builtInFormat(id: number): CellFormat {
  if (id === 1) return "0";
  if (id === 2) return "0.00";
  if (id === 3) return "#,##0";
  if (id === 4) return "#,##0.00";
  if (id === 9) return "0%";
  if (id === 10) return "0.00%";
  if (id >= 14 && id <= 17) return "date";
  if (id === 22) return "dateTime";
  // These slots depend on the workbook locale. Missing custom formats
  // likewise give us no evidence for a particular interpretation.
  if ((id >= 27 && id <= 36) || (id >= 50 && id <= 58) || id >= 71) return "unknown";
  return "number";
}

function customFormat(code: string): CellFormat {
  // Recognize only simple calendar patterns. Literal letters, padding,
  // colours, elapsed hours and clock minutes must not turn numbers into dates.
  const pattern = code
    .replace(/"[^"]*"|[\\_*]./g, "")
    .replace(/am\/pm|a\/p/gi, "")
    .trim()
    .toLowerCase();
  const tokens = pattern.replace(/\[[^[\]]*\]/g, "");
  // Only built-in IDs establish percentage precision. A custom section
  // can change the scale, sign or meaning of the displayed value.
  if (tokens.includes("%")) return "unknown";
  // A single m or mm can mean minutes in a clock, but mmm names a month.
  const month = tokens.includes("m") && !/[hs]|\[[hms]+\]/.test(pattern);
  if (!month && !/[yd]|mmm/.test(tokens)) return "number";
  const calendar = pattern.replace(/^\[\$-[\da-f]+\]/, "").replace(/;@$/, "");
  if (!/^[ymdhs\s,./:-]+(?:\.0{1,3})?$/.test(calendar) || /m{6}|y{5}|d{5}/.test(calendar)) {
    return "unknown";
  }
  return /[hs]/.test(calendar) ? "dateTime" : "date";
}

function index(value: string): number {
  if (!/^\d+$/.test(value)) return -1;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : -1;
}

export function workbookFormats(entries: ReadonlyMap<string, Uint8Array>): readonly CellFormat[] {
  const paths = officeRelationships(entries, "xl/workbook.xml", "styles");
  if (paths.size !== 1) return paths.size ? [] : ["number"];
  const bytes = entries.get(paths.values().next().value ?? "");
  if (!bytes) return [];
  try {
    return readFormats(bytes);
  } catch (error) {
    // Discard the entire partial lookup. Later definitions could conflict.
    if (error instanceof FormatLimitExceeded) return [];
    throw error;
  }
}

function readFormats(bytes: Uint8Array): readonly CellFormat[] {
  const custom = new Map<number, CellFormat>();
  const formats: CellFormat[] = [];
  let numberFormats = 0;
  let styleFormats = 0;
  let sawNumberFormats = false;
  let sawCellFormats = false;
  let ambiguous = false;
  visitOfficeXml(bytes, "x:styleSheet", {
    open(name, attrs, parent, depth) {
      // Skipping an unfamiliar record can hide an override or shift every
      // subsequent cell style index. Discard the lookup in either case.
      if (parent === "x:cellXfs" && name !== "x:xf") ambiguous = true;
      if (parent === "x:numFmts" && name !== "x:numFmt") ambiguous = true;
      if (name === "x:numFmts") {
        if (depth !== 1 || sawNumberFormats || sawCellFormats) ambiguous = true;
        sawNumberFormats = true;
      }
      if (name === "x:numFmt" && parent === "x:numFmts") {
        if (++numberFormats > MAX_NUMBER_FORMATS) throw new FormatLimitExceeded();
        const id = index(attrs.get("numFmtId") ?? "");
        // An unreadable override could refer to a built-in format.
        if (id < 0) {
          ambiguous = true;
          return;
        }
        const code = attrs.get("formatCode");
        const format = code ? customFormat(code) : "unknown";
        const conflict = id < 164 && builtInFormat(id) !== format;
        custom.set(id, custom.has(id) || conflict ? "unknown" : format);
      }
      if (name === "x:cellXfs") {
        if (sawCellFormats || depth !== 1) ambiguous = true;
        sawCellFormats = true;
      }
      if (name !== "x:xf") return;
      if (parent === "x:cellStyleXfs" && ++styleFormats > MAX_CELL_FORMATS)
        throw new FormatLimitExceeded();
      if (parent !== "x:cellXfs") return;
      if (formats.length >= MAX_CELL_FORMATS) throw new FormatLimitExceeded();
      // In cellXfs this flag controls inheritance on future style edits.
      // The stored numFmtId still applies when the flag is false.
      const apply = attrs.get("applyNumberFormat");
      const id = index(attrs.get("numFmtId") ?? "0");
      if (id < 0 || (apply !== undefined && !/^(?:0|1|true|false)$/.test(apply)))
        formats.push("unknown");
      else formats.push(custom.get(id) ?? builtInFormat(id));
    },
  });
  return ambiguous ? [] : formats;
}

// A decimal very close to midnight can round to a different day before
// we even see its numeric value. Check the original digits in that case.
function hasFraction(raw: string): boolean {
  const [mantissa = "", exponent = "0"] = raw.split(/[eE]/);
  const dot = mantissa.indexOf(".");
  const places = (dot < 0 ? 0 : mantissa.length - dot - 1) - Number(exponent);
  return places > 0 && /[1-9]/.test(mantissa.replace(".", "").slice(-places));
}

function numberFormatter(style: "decimal" | "percent", places: 0 | 2, useGrouping = false) {
  return new Intl.NumberFormat("en-US", {
    style,
    useGrouping,
    minimumFractionDigits: places,
    maximumFractionDigits: places,
    signDisplay: "negative",
  });
}

const formatters = {
  "0": numberFormatter("decimal", 0),
  "0.00": numberFormatter("decimal", 2),
  "#,##0": numberFormatter("decimal", 0, true),
  "#,##0.00": numberFormatter("decimal", 2, true),
  "0%": numberFormatter("percent", 0),
  "0.00%": numberFormatter("percent", 2),
};

/** Only for numeric cells. Keep the original spelling when the format or value is uncertain. */
export function workbookNumberDisplay(
  formats: readonly CellFormat[],
  system: WorkbookDateSystem,
  style: string | undefined,
  raw: string,
  value: unknown,
): string | { readonly amount: string } | undefined {
  const format = formats[index(style ?? "0")];
  if (format === "number" || !raw) return undefined;
  if (!format || format === "unknown") return raw + " (unknown format)";
  if (format !== "date" && format !== "dateTime") {
    const formatter = formatters[format];
    const unavailable =
      raw + (format.endsWith("%") ? " (percentage unavailable)" : " (number format unavailable)");
    // Match the editor's input length and reject underflow. An actual zero
    // can have an arbitrarily large exponent, so format it without one.
    if (typeof value !== "number" || raw.length > 128) return unavailable;
    if (value === 0 && !hasFraction(raw)) return { amount: formatter.format(0) };
    if (Math.abs(value) < 2 ** -1022) return unavailable;
    // storedValue validated the decimal syntax. Give Intl those exact digits
    // so scaling and rounding happen once, even next to a half-way point.
    return { amount: formatter.format(raw as `${number}`) };
  }
  if (system === "unknown") return raw + " (unknown date system)";
  const unavailable = raw + " (date unavailable)";
  if (typeof value !== "number" || value < (system === 1900 ? 1 : 0)) return unavailable;
  const day = Math.floor(value);
  if (value === day && hasFraction(raw)) return unavailable;
  if (system === 1900 && day === 60) return raw + " (invalid Excel leap day)";
  // Work in UTC only to do calendar arithmetic. A workbook serial has no
  // time zone. Excel inserted a fictitious day between Feb 28 and Mar 1.
  const epoch = system === 1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, day < 60 ? 31 : 30);
  const midnight = epoch + day * DAY_MS;
  if (midnight >= Date.UTC(10000, 0, 1)) return unavailable;
  const ms = Math.round((value - day) * DAY_MS);
  if (ms === DAY_MS || (ms === 0 && value !== day)) return unavailable;
  const iso = new Date(midnight + ms).toISOString();
  if (format === "date" && ms === 0) return iso.slice(0, 10);
  return iso.slice(0, ms % 1000 === 0 ? 19 : 23).replace("T", " ");
}
