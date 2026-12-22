import { officeRelationships, visitOfficeXml } from "./previewOfficeXml";

export type WorkbookDateSystem = 1900 | 1904 | "unknown";
type CellFormat = "number" | "date" | "dateTime" | "unknown";
const DAY_MS = 86_400_000;

function builtInFormat(id: number): CellFormat {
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
    .trim()
    .toLowerCase();
  const tokens = pattern.replace(/\[[^[\]]*\]/g, "");
  if (!/[yd]/.test(tokens)) return "number";
  const calendar = pattern
    .replace(/^\[\$-[\da-f]+\]/, "")
    .replace(/am\/pm/g, "")
    .replace(/;@$/, "");
  if (!/^[ymdhs\s,./:-]+(?:\.0{1,3})?$/.test(calendar) || !calendar.includes("m")) {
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
  const custom = new Map<number, CellFormat>();
  const formats: CellFormat[] = [];
  let sawCellFormats = false;
  let ambiguous = false;
  visitOfficeXml(bytes, "x:styleSheet", {
    open(name, attrs, parent) {
      if (name === "x:numFmts" && (parent !== "x:styleSheet" || sawCellFormats))
        ambiguous = true;
      if (name === "x:numFmt" && parent === "x:numFmts") {
        const id = index(attrs.get("numFmtId") ?? "");
        const code = attrs.get("formatCode");
        const format = code ? customFormat(code) : "unknown";
        const conflict = id < 164 && builtInFormat(id) !== format;
        custom.set(id, custom.has(id) || conflict ? "unknown" : format);
      }
      if (name === "x:cellXfs") {
        if (sawCellFormats || parent !== "x:styleSheet") ambiguous = true;
        sawCellFormats = true;
      }
      if (name !== "x:xf" || parent !== "x:cellXfs") return;
      const apply = attrs.get("applyNumberFormat");
      const id = index(attrs.get("numFmtId") ?? "0");
      if (apply === "0" || apply === "false") formats.push("number");
      else if (id < 0 || (apply !== undefined && apply !== "1" && apply !== "true"))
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

/** Only for numeric cells. Keep the original spelling whenever a date is uncertain. */
export function workbookDateDisplay(
  formats: readonly CellFormat[],
  system: WorkbookDateSystem,
  style: string | undefined,
  raw: string,
  value: unknown,
): string | undefined {
  const format = formats[index(style ?? "0")];
  if (format === "number" || !raw) return undefined;
  if (!format || format === "unknown") return raw + " (unknown format)";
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
