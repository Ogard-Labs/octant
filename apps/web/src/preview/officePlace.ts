import {
  officeFields,
  sameField,
  slideBreak,
  type Field,
  type OfficeSelection,
} from "./officeSelection";

/** A place in one copy of the file: what the preview would select, and its field. */
export interface OfficePlace {
  readonly selection: OfficeSelection;
  readonly field: Field;
}

/** What stands at the same number in another copy of the file. It may be another text. */
export function officePlaceAt(
  source: string,
  { selection, field }: OfficePlace,
): OfficePlace | undefined {
  const fields = officeFields(source, selection);
  const there = fields.find((entry) => sameField(entry, field));
  if (!there) return undefined;
  switch (selection.kind) {
    case "document":
      return { selection: { ...selection, text: there.value }, field: there };
    case "workbook":
      return { selection, field: there };
    case "slides":
      return { selection: { ...selection, notes: fields.at(-1)?.value ?? "" }, field: there };
  }
}

/**
 * How many paragraphs after one belong with it. A row of a Word table has 63
 * cells at most, the text shows no tables, and what names a cell can stand to
 * its right.
 */
const PARAGRAPHS_AFTER = 62;

/** The rest of the place's row or slide, or the paragraphs after it. */
function rest(source: string, { selection, field }: OfficePlace): readonly string[] {
  const after = source.slice(field.end);
  switch (selection.kind) {
    case "document":
      // The first part is what follows on the place's own line: nothing.
      return after.split("\n", PARAGRAPHS_AFTER + 1);
    case "workbook": {
      // A row goes on past a line break inside quotes.
      let end = 0;
      for (let quoted = false; end < after.length; end++) {
        if (after[end] === '"') quoted = !quoted;
        else if (after[end] === "\n" && !quoted) break;
      }
      return [after.slice(0, end)];
    }
    case "slides":
      return after.split(slideBreak, 1);
  }
}

/**
 * Where a change belongs in a newer copy of the file, or undefined when that is
 * not certain. What names a place, such as a column heading or a label, can
 * stand anywhere above it or beside it, and nobody would see a save land in
 * another row. So nothing is recognized or followed: the place keeps its
 * number, and apart from its own words the file must read as it did from the
 * start to the end of the place's row, slide or paragraphs.
 *
 * The place itself must hold the words the change was made to, or the change
 * already, after a save nobody heard the answer to. With nothing typed the
 * change is those words, and the place may hold any.
 */
export function officePlaceNow(
  before: string,
  after: string,
  place: OfficePlace,
  change: string,
): OfficePlace | undefined {
  const there = officePlaceAt(after, place);
  if (!there) return undefined;
  if (before.slice(0, place.field.start) !== after.slice(0, there.field.start)) return undefined;
  // A document that ended sooner may go on now.
  const now = rest(after, there);
  if (!rest(before, place).every((part, index) => part === now[index])) return undefined;
  const { value } = place.field;
  return change === value || [value, change].includes(there.field.value) ? there : undefined;
}
