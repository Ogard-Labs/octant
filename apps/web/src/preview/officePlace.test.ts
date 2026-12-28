import { describe, expect, it } from "vitest";
import { officePlaceNow } from "./officePlace";
import { officeFields, replaceOfficeField, type OfficeSelection } from "./officeSelection";
import { cellAddress } from "./workbookSelection";

/** What the preview would select and, on a slide, which of its texts. */
type Place = readonly [selection: OfficeSelection, label?: string];

const paragraph = (index: number): Place => [{ kind: "document", index, text: "" }];
const cell = (row: number, column: number): Place => [
  {
    kind: "workbook",
    address: cellAddress(row, column),
    workbookCell: { worksheet: 1, sheetId: 7, worksheetName: "Costs", row, column },
  },
];
const slide = (number: number, label: string): Place => [
  { kind: "slides", slide: number, notes: "", slideText: "", tables: [] },
  label,
];

function placeIn(source: string, [selection, label]: Place) {
  const field = officeFields(source, selection).find((entry) => !label || entry.label === label);
  if (field === undefined) throw new Error("The place to edit is missing.");
  return { selection, field };
}

const unsure = "not offered";
const landed = "already there";

/** The whole file as Save would write it after a reload, or why Save is not offered. */
function saved(before: string, place: Place, after: string, change = "Mine"): string {
  const now = officePlaceNow(before, after, placeIn(before, place), change);
  if (now === undefined) return unsure;
  if (now.field.value === change) return landed;
  return replaceOfficeField(after, now.selection, now.field, change);
}

/** The words the dialog shows after a reload with nothing typed. */
function shown(before: string, place: Place, after: string): string | undefined {
  const edited = placeIn(before, place);
  return officePlaceNow(before, after, edited, edited.field.value)?.field.value;
}

/** The place, a text that belongs with it, and whole rows, slides or paragraphs around them. */
interface Copy {
  readonly above: readonly string[];
  readonly value: string;
  readonly beside: string;
  readonly below: readonly string[];
}
// The same word stands above and below: only the number tells the places apart.
const first: Copy = { above: ["Open"], value: "Open", beside: "May", below: ["Open"] };

const deck =
  (own: (value: string, beside: string) => string) =>
  ({ above, value, beside, below }: Copy) =>
    [
      ...above.map((text) => `# ${text}`),
      own(value, beside),
      ...below.map((text) => `# ${text}`),
    ].join("\n---\n");
const kinds: readonly { kind: string; place: Place; write: (copy: Copy) => string }[] = [
  {
    kind: "paragraph",
    place: paragraph(1),
    write: ({ above, value, beside, below }) =>
      [...above, value, ...Array<string>(61).fill("Text"), beside, ...below].join("\n"),
  },
  {
    kind: "sheet cell",
    place: cell(2, 2),
    write: ({ above, value, beside, below }) =>
      [...above, `Rent,${value},${beside}`, ...below].join("\n"),
  },
  {
    kind: "slide title",
    place: slide(2, "Title"),
    write: deck((value, beside) => `# ${value}\n- ${beside}`),
  },
  {
    kind: "slide line",
    place: slide(2, "Line 1"),
    write: deck((value, beside) => `# Plan\n- ${value}\n> ${beside}`),
  },
  {
    kind: "text box line",
    place: slide(2, "Text box 1, line 1"),
    write: deck((value, beside) => `@1.1/257.2 ${value}\n@2.1/257.3 ${beside}`),
  },
  {
    kind: "slide table cell",
    place: slide(2, "Table 1, row 1, column 1"),
    write: deck((value, beside) => `|1.1.1/257.7 ${value}\n|1.1.2/257.7 ${beside}`),
  },
  {
    kind: "speaker notes",
    place: slide(2, "Speaker notes"),
    write: deck((value, beside) => `# ${beside}\n> ${value}`),
  },
];

describe.each(kinds)("a change to a $kind after the file changed", ({ place, write }) => {
  const before = write(first);
  const after = (now: Partial<Copy>) => write({ ...first, ...now });

  it("is offered at its number whatever changed after its row, slide or paragraphs", () => {
    for (const below of [["Kim"], ["Kim", "Open"], ["Open", "Kim"], []])
      expect(saved(before, place, after({ below }))).toBe(after({ below, value: "Mine" }));
  });

  it("is not offered once its own words, a text beside it or anything above changed", () => {
    for (const now of [
      { value: "Done" },
      { beside: "June" },
      { above: ["Kim"] },
      { above: ["Kim", "Open"] },
      { above: [] },
    ])
      expect(saved(before, place, after(now))).toBe(unsure);
  });

  it("has nothing to save only where the same place holds it already", () => {
    expect(saved(before, place, after({ value: "Mine", below: [] }))).toBe(landed);
    expect(saved(before, place, after({ value: "Mine", beside: "June" }))).toBe(unsure);
    expect(saved(before, place, after({ value: "Mine", above: ["Kim"] }))).toBe(unsure);
  });

  it("shows the new words of the same place, and none of another, while nothing is typed", () => {
    expect(shown(before, place, after({ value: "Done", below: [] }))).toBe("Done");
    expect(shown(before, place, after({ beside: "June" }))).toBeUndefined();
    expect(shown(before, place, after({ above: ["Kim"] }))).toBeUndefined();
  });
});

const sales = "Region,Product,Status,Sold\nNorth,Apples,Open,118\nSouth,Apples,Open,131";
const people = (one: string, two: string) =>
  [
    `@1.1/256.2 ${one}\n@2.1/256.3 Open\n@3.1/256.4 Weekly status`,
    `@1.1/257.2 ${two}\n@2.1/257.3 Closed\n@3.1/257.4 Weekly status`,
  ].join("\n---\n");

it.each<{ what: string; before: string; place: Place; after: string; change?: string }>([
  {
    what: "a sheet sorted by another column",
    before: sales,
    place: cell(2, 3),
    after: "Region,Product,Status,Sold\nSouth,Apples,Open,140\nNorth,Apples,Open,121",
  },
  {
    what: "a sort that put a row there which holds the same change",
    before: sales,
    place: cell(2, 3),
    after: "Region,Product,Status,Sold\nSouth,Apples,Closed,140\nNorth,Apples,Open,121",
    change: "Closed",
  },
  {
    what: "a sheet whose months rolled on",
    before: "Item,May,June\nRent,1200,1200\nFood,410,395",
    place: cell(2, 2),
    after: "Item,June,July\nRent,1200,1200\nFood,395,420",
  },
  {
    what: "a Word table whose rows changed order",
    before: "Region\nProduct\nStatus\nNorth\nApples\nOpen\nSouth\nApples\nOpen",
    place: paragraph(5),
    after: "Region\nProduct\nStatus\nSouth\nApples\nOpen\nNorth\nApples\nOpen",
  },
  {
    what: "a Word table where one name took another's place",
    before: "Name\nStatus\nKim\nOpen\nOla\nDone",
    place: paragraph(3),
    after: "Name\nStatus\nEva\nOpen\nOla\nDone",
  },
  {
    what: "text boxes made again in another order",
    before: people("Kim", "Ola"),
    place: slide(1, "Text box 2, line 1"),
    after: people("Ola", "Kim"),
  },
  {
    what: "text boxes made again under new notes",
    before: people("Kim", "Ola"),
    place: slide(1, "Speaker notes"),
    after: people("Ola", "Kim"),
  },
  {
    what: "another name beside a long status",
    before: "Name,Status\nKim,Ready for review\nOla,Open",
    place: cell(2, 2),
    after: "Name,Status\nEva,Ready for review\nOla,Open",
  },
  {
    what: "a row put in above a status that stands many times",
    before: "Task,Status\nDesign,Open\nTest,Open",
    place: cell(3, 2),
    after: "Task,Status\nPlan,Done\nDesign,Open\nTest,Open",
  },
  {
    what: "a heading and a paragraph put in above a sentence that stands once",
    before: "Plan\nThe launch checklist names an owner and a date for every open item.\nEnd",
    place: paragraph(1),
    after:
      "Plan\nRisks\nTwo suppliers are late.\nThe launch checklist names an owner and a date for every open item.\nEnd",
  },
])("offers no Save after $what", ({ before, place, after, change }) => {
  expect(saved(before, place, after, change)).toBe(unsure);
});

it("counts the 62 paragraphs after one with it, and lets a document that ended sooner go on", () => {
  const lines = ["Open", ...Array.from({ length: 63 }, (_, index) => `Text ${index + 1}`)];
  const reworded = (index: number) => lines.map((line, at) => (at === index ? "New" : line));
  const save = (after: readonly string[]) =>
    saved(lines.join("\n"), paragraph(0), after.join("\n"));
  expect(save(reworded(62))).toBe(unsure);
  expect(save(reworded(63))).toBe(["Mine", ...reworded(63).slice(1)].join("\n"));

  expect(saved("Plan\nOpen", paragraph(1), "Plan\nOpen\nKim")).toBe("Plan\nMine\nKim");
  expect(saved("Plan\nOpen\nKim", paragraph(1), "Plan\nOpen")).toBe(unsure);
});

it("reads a sheet's row past commas, quotes and line breaks inside its cells", () => {
  const sheet = 'Rent,12,"May, June\nand ""July"""\nFood,14';
  const save = (after: string, change?: string) => saved(sheet, cell(1, 2), after, change);
  expect(save(`${sheet}\nFuel,9`)).toBe(`${sheet.replace("12", "Mine")}\nFuel,9`);
  expect(save(sheet.replace("July", "Juli"))).toBe(unsure);
  expect(save(sheet.replace("12", '"12, paid"'), "12, paid")).toBe(landed);
});

it("counts a slide's notes with the slide, also the first ones", () => {
  const plan = "# Plan\n- Goals\n---\n# Costs";
  const noted = "# Plan\n- Goals\n> Kim\n---\n# Costs";
  expect(saved(plan, slide(1, "Line 1"), noted)).toBe(unsure);
  expect(saved(plan, slide(1, "Speaker notes"), noted)).toBe(unsure);
  expect(saved(plan, slide(1, "Speaker notes"), noted, "Kim")).toBe(landed);
  expect(saved(plan, slide(1, "Speaker notes"), `${plan}\n> Kim`)).toBe(
    "# Plan\n- Goals\n> Mine\n---\n# Costs\n> Kim",
  );
});
