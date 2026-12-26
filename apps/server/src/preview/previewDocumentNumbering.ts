import { Schema } from "effect";
import { DocumentListMarker } from "@octant/contracts/previews";
import { officeRelationships, visitOfficeXml } from "./previewOfficeXml";

export function wordNumber(value: string | undefined): number | undefined {
  return value && /^\d{1,10}$/.test(value) ? Number(value) : undefined;
}

const isMarker = Schema.is(DocumentListMarker);
const formats = new Map<string, DocumentListMarker["format"]>([
  ["decimal", "decimal"],
  ["decimalZero", "decimal-leading-zero"],
  ["lowerLetter", "lower-alpha"],
  ["upperLetter", "upper-alpha"],
  ["lowerRoman", "lower-roman"],
  ["upperRoman", "upper-roman"],
]);

interface Level {
  readonly index: number;
  format?: DocumentListMarker["format"];
  punctuation?: DocumentListMarker["punctuation"];
  start?: number;
  restart?: number;
  invalid?: boolean;
}

interface Override {
  readonly index: number;
  start?: number;
  level?: Level;
  invalid?: boolean;
}

interface Instance {
  definition?: number;
  readonly overrides: Map<number, Override>;
  readonly counters: Map<number, { readonly value: number; readonly restart: number }>;
  invalid?: boolean;
}

interface Definition {
  readonly levels: Map<number, Level>;
  invalid?: boolean;
}

// Duplicates invalidate the original too. Keep even invalid keys bounded.
function register<T extends { invalid?: boolean }>(
  records: Map<number, T>,
  id: number,
  limit: number,
  record: T,
): T | undefined {
  const previous = records.get(id);
  if (previous) previous.invalid = true;
  else if (records.size < limit) {
    records.set(id, record);
    return record;
  }
  return undefined;
}

function readLevelProperty(level: Level, name: string, attrs: ReadonlyMap<string, string>) {
  const value = attrs.get("w:val");
  switch (name) {
    case "w:start":
      if (level.start !== undefined) level.invalid = true;
      level.start = wordNumber(value) ?? -1;
      break;
    case "w:lvlRestart":
      if (level.restart !== undefined) level.invalid = true;
      level.restart = wordNumber(value) ?? -1;
      break;
    case "w:numFmt": {
      const format = formats.get(value ?? "");
      if (!format || level.format || attrs.has("w:format")) level.invalid = true;
      else level.format = format;
      break;
    }
    case "w:lvlText": {
      const token = "%" + String(level.index + 1);
      if (level.punctuation !== undefined || attrs.has("w:null")) level.invalid = true;
      if (value === token + ".") level.punctuation = ".";
      else if (value === token + ")") level.punctuation = ")";
      else if (value === "(" + token + ")") level.punctuation = "()";
      else if (value === token) level.punctuation = "";
      else level.invalid = true;
      break;
    }
    case "w:lvlJc":
    case "w:pPr":
    case "w:rPr":
    case "w:pStyle":
    case "w:suff":
      break;
    default:
      // Picture bullets, legal numbering and compatibility branches are not simple counters.
      level.invalid = true;
  }
}

function readNumbering(bytes: Uint8Array, limit: number) {
  const definitions = new Map<number, Definition>();
  const instances = new Map<number, Instance>();
  let definition: Definition | undefined;
  let instance: Instance | undefined;
  let override: Override | undefined;
  let level: Level | undefined;
  visitOfficeXml(bytes, "w:numbering", {
    open(name, attrs, parent, depth) {
      // Only direct children of the expected part, definition and level count.
      if (depth === 1) {
        definition = undefined;
        instance = undefined;
        if (name === "w:abstractNum") {
          const id = wordNumber(attrs.get("w:abstractNumId"));
          if (id !== undefined)
            definition = register(definitions, id, limit, { levels: new Map() });
        } else if (name === "w:num") {
          const id = wordNumber(attrs.get("w:numId"));
          if (id)
            instance = register(instances, id, limit, {
              overrides: new Map(),
              counters: new Map(),
            });
        }
      }
      if (depth === 2) {
        level = undefined;
        override = undefined;
        const index = wordNumber(attrs.get("w:ilvl"));
        if (definition && name === "w:numStyleLink") definition.invalid = true;
        if (definition && name === "w:lvl" && index !== undefined && index <= 8)
          level = register(definition.levels, index, 9, { index });
        if (instance && name === "w:abstractNumId") {
          if (instance.definition !== undefined) instance.invalid = true;
          instance.definition = wordNumber(attrs.get("w:val")) ?? -1;
        }
        if (instance && name === "w:lvlOverride") {
          if (index === undefined || index > 8) instance.invalid = true;
          else override = register(instance.overrides, index, 9, { index });
        }
      }
      if (depth === 3 && override) {
        if (name === "w:startOverride" && override.start === undefined)
          override.start = wordNumber(attrs.get("w:val")) ?? -1;
        else if (
          name === "w:lvl" &&
          !override.level &&
          wordNumber(attrs.get("w:ilvl")) === override.index
        ) {
          override.level = { index: override.index };
          level = override.level;
        } else override.invalid = true;
      }
      if (level && parent === "w:lvl" && depth === (override ? 4 : 3))
        readLevelProperty(level, name, attrs);
    },
  });
  return { definitions, instances };
}

/** Count in body order, independently of chunk delivery or whether the block
 * has room for a marker. A new numId starts its own copy of the definition. */
export function documentNumbering(entries: ReadonlyMap<string, Uint8Array>, limit: number) {
  const paths = officeRelationships(entries, "word/document.xml", "numbering");
  const path = paths.size === 1 ? paths.values().next().value : undefined;
  const bytes = path && entries.get(path);
  const numbering = bytes ? readNumbering(bytes, limit) : undefined;
  return (id: number, index: number): DocumentListMarker | undefined => {
    const instance = numbering?.instances.get(id);
    if (!instance || instance.invalid) return undefined;
    const definition = numbering?.definitions.get(instance.definition ?? -1);
    if (!definition || definition.invalid) return undefined;

    // Even an unnumbered bullet can restart a numbered child. Word uses
    // one-based restart triggers and zero to keep counting across parents.
    for (const [child, counter] of instance.counters) {
      if (counter.restart === index + 1) instance.counters.delete(child);
    }
    const override = instance.overrides.get(index);
    const level = override?.level ?? definition.levels.get(index);
    if (!level?.format || level.invalid || override?.invalid) return undefined;
    const restart = level.restart ?? index;
    const start = override?.start ?? level.start ?? 1;
    if (restart < 0 || restart > index || start < 0) return undefined;
    const previous = instance.counters.get(index);
    const value = previous ? previous.value + 1 : start;
    const marker = { value, format: level.format, punctuation: level.punctuation ?? "." };
    // Zero has no letter or Roman glyph, but still consumes a counter.
    instance.counters.set(index, { value, restart });
    return isMarker(marker) ? marker : undefined;
  };
}
