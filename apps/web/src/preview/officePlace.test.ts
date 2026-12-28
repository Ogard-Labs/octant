import { describe, expect, it } from "vitest";
import { officePlaceNow } from "./officePlace";
import { officeFields, replaceOfficeField, type OfficeSelection } from "./officeSelection";
import { cellAddress } from "./workbookSelection";

const workbookCell = { worksheet: 1, sheetId: 7, worksheetName: "Costs" };
const paragraph = (index: number): OfficeSelection => ({ kind: "document", index, text: "" });
const cell = (row: number, column: number): OfficeSelection => ({
  kind: "workbook",
  address: cellAddress(row, column),
  workbookCell: { ...workbookCell, row, column },
});
const slide = (number: number): OfficeSelection => ({
  kind: "slides",
  slide: number,
  notes: "",
  slideText: "",
  tables: [],
});

const unsure = "not offered";
const landed = "already there";

/** The whole file as Save would write it, or why Save is not offered. */
function saved(
  before: string,
  selection: OfficeSelection,
  label: string | undefined,
  after: string,
  change: string,
): string {
  const fields = officeFields(before, selection);
  const field = label === undefined ? fields[0] : fields.find((entry) => entry.label === label);
  if (field === undefined) throw new Error("The place to edit is missing.");
  const place = officePlaceNow(before, after, { selection, field }, change);
  if (place === undefined) return unsure;
  if (place.field.value === change) return landed;
  return replaceOfficeField(after, place.selection, place.field, change);
}

/** One list of texts, written as each kind of place the dialog edits. */
const kinds: readonly {
  readonly kind: string;
  readonly source: (texts: readonly string[]) => string;
  readonly place: (index: number) => readonly [OfficeSelection, string | undefined];
}[] = [
  {
    kind: "paragraph",
    source: (texts) => texts.join("\n"),
    place: (index) => [paragraph(index), undefined],
  },
  {
    kind: "sheet cell",
    source: (texts) => texts.join("\n"),
    place: (index) => [cell(index + 1, 1), undefined],
  },
  {
    kind: "slide title",
    source: (texts) => texts.map((text) => `# ${text}`).join("\n---\n"),
    place: (index) => [slide(index + 1), "Title"],
  },
  {
    kind: "bullet line",
    source: (texts) => ["# Plan", ...texts.map((text) => `- ${text}`)].join("\n"),
    place: (index) => [slide(1), `Line ${index + 1}`],
  },
  {
    kind: "text box line",
    source: (texts) => texts.map((text, index) => `@1.${index + 1}/256.3 ${text}`).join("\n"),
    place: (index) => [slide(1), `Text box 1, line ${index + 1}`],
  },
  {
    kind: "slide table cell",
    source: (texts) => texts.map((text, index) => `|1.${index + 1}.1/256.7 ${text}`).join("\n"),
    place: (index) => [slide(1), `Table 1, row ${index + 1}, column 1`],
  },
  {
    kind: "speaker notes",
    source: (texts) => texts.map((text) => `# Plan\n> ${text}`).join("\n---\n"),
    place: (index) => [slide(index + 1), "Speaker notes"],
  },
];

const twins = ["TBD", "Budget", "TBD"];
const prices = ["Intro", "Price is 10", "End"];

describe.each(kinds)("a change to a $kind after the file changed", ({ source, place }) => {
  const save = (before: readonly string[], index: number, after: readonly string[]) => {
    const [selection, label] = place(index);
    return saved(source(before), selection, label, source(after), "Mine");
  };

  it("is written where the same text still stands", () => {
    expect(save(twins, 0, ["TBD", "Budget 2026", "TBD"])).toBe(
      source(["Mine", "Budget 2026", "TBD"]),
    );
    expect(save(twins, 2, ["Kim", "Budget", "TBD"])).toBe(source(["Kim", "Budget", "Mine"]));
  });

  it("follows a text that stands once and got another number", () => {
    expect(save(prices, 1, ["Intro", "New heading", "Price is 10", "End"])).toBe(
      source(["Intro", "New heading", "Mine", "End"]),
    );
    expect(save(prices, 1, ["Intro", "End", "Price is 10"])).toBe(source(["Intro", "End", "Mine"]));
  });

  it("never lands on another one with the same words", () => {
    expect(save(twins, 0, ["Kim", "Budget", "TBD"])).toBe(unsure);
    expect(save(twins, 0, ["New", "TBD", "Budget", "TBD"])).toBe(unsure);
    expect(save(["TBD", "TBD", "End"], 1, ["TBD", "End"])).toBe(unsure);
    expect(save(["TBD", "Budget"], 0, ["Kim", "Budget", "TBD"])).toBe(unsure);
  });

  it("never lands on what took the number of a deleted or reworded one", () => {
    expect(save(prices, 1, ["Intro", "End"])).toBe(unsure);
    expect(save(prices, 1, ["Intro", "Price is 12", "End"])).toBe(unsure);
    expect(save(prices, 1, ["Intro", "New heading", "Price is 12", "End"])).toBe(unsure);
    expect(save(prices, 2, ["Intro"])).toBe(unsure);
  });

  it("is found again when a save nobody heard about had reached the file", () => {
    expect(save(twins, 0, ["Mine", "Budget", "TBD"])).toBe(landed);
    expect(save(twins, 0, ["New", "Mine", "Budget", "TBD"])).toBe(landed);
    expect(save(twins, 0, ["Kim", "Budget", "Mine"])).toBe(unsure);
  });
});

describe("a change to a value under its label", () => {
  it("never lands on the value of a row put in since", () => {
    const table = ["Rent", "12", "Total", "26"].join("\n");
    const row = ["Rent", "13", "Food", "12", "Total", "25"].join("\n");
    expect(saved(table, paragraph(1), undefined, row, "Mine")).toBe(unsure);
    expect(saved("Rent,12", cell(1, 2), undefined, "Rent,13\nFood,12", "Mine")).toBe(unsure);
    const deck = "|1.1.1/256.7 Rent\n|1.1.2/256.7 12";
    const deckRow = "|1.1.1/256.7 Rent\n|1.1.2/256.7 13\n|1.2.1/256.7 Food\n|1.2.2/256.7 12";
    expect(saved(deck, slide(1), "Table 1, row 1, column 2", deckRow, "Mine")).toBe(unsure);
  });

  it("never lands on the row that took its place with the same value", () => {
    const costs = "Rent,12,May\nFood,14,June";
    expect(saved(costs, cell(1, 2), undefined, "Food,12,June\nRent,12,May", "Mine")).toBe(unsure);
    expect(saved("Rent,TBD\nFood,TBD", cell(1, 2), undefined, "Fuel,TBD\nFood,TBD", "Mine")).toBe(
      unsure,
    );
  });

  it("never lands on another row or slide after they were sorted and refreshed", () => {
    const save = (before: string, after: string) =>
      saved(before, cell(1, 2), undefined, after, "Mine");
    expect(save("Rent,12\nFood,900", "Food,12\nRent,13")).toBe(unsure);
    expect(save("Rent,12,Open\nFood,900,Open", "Food,12,Open\nRent,13,Open")).toBe(unsure);
    // Its own words elsewhere in the row are no sign that the row is the same.
    expect(save("Rent,12,12", "Food,12,")).toBe(unsure);
    const deck = "# Goals\n- Yes\n- Kim\n---\n# Costs\n- No\n- Kim";
    const sorted = "# Costs\n- Yes\n- Kim\n---\n# Goals\n- No\n- Kim";
    expect(saved(deck, slide(1), "Line 1", sorted, "Mine")).toBe(unsure);
  });

  it("never lands on a status whose paragraph above is another now", () => {
    const tasks = "Kim\nOpen\nOla\nOpen";
    expect(saved(tasks, paragraph(1), undefined, "Eva\nOpen\nOla\nOpen", "Mine")).toBe(unsure);
    expect(saved(tasks, paragraph(1), undefined, "Kim\nOpen\nEva\nOpen", "Mine")).toBe(
      "Kim\nMine\nEva\nOpen",
    );
  });

  it("knows a label, a title and a phrase though all beside them changed", () => {
    expect(saved("Rent,12", cell(1, 1), undefined, "Rent,13", "Mine")).toBe("Mine,13");
    expect(saved("# Budget\n- Costs", slide(1), "Title", "# Budget\n- Travel", "Mine")).toBe(
      "# Mine\n- Travel",
    );
    const phrase = "Ask all three partners";
    expect(saved(`Rent,${phrase}`, cell(1, 2), undefined, `Fuel,${phrase}`, "Mine")).toBe(
      "Fuel,Mine",
    );
  });

  it("follows its row and an added column, and stays when values swap in the row", () => {
    const row = 'Rent,12,"May, June"';
    expect(saved(row, cell(1, 2), undefined, 'Costs\nRent,12,"May, June"', "Mine")).toBe(
      'Costs\nRent,Mine,"May, June"',
    );
    expect(saved(row, cell(1, 2), undefined, 'Rent,New,12,"May, June"', "Mine")).toBe(
      'Rent,New,Mine,"May, June"',
    );
    expect(saved("Rent,12,14", cell(1, 2), undefined, "Rent,14,12", "Mine")).toBe(unsure);
  });
});

it("adds notes to the slide they were written for, and to no slide put in its place", () => {
  const deck = "# Plan\n- Goals\n---\n# Budget\n- Costs";
  const notes = (after: string) => saved(deck, slide(2), "Speaker notes", after, "Mine");
  expect(notes("# Plan\n- Goals\n---\n# Budget 2026\n- Costs\n- Travel")).toBe(
    "# Plan\n- Goals\n---\n# Budget 2026\n- Costs\n- Travel\n> Mine",
  );
  expect(notes("# Plan\n- Goals\n---\n# Team\n- Kim")).toBe(unsure);
  expect(notes("# New\n---\n# Plan\n- Goals\n---\n# Budget\n- Costs")).toBe(unsure);
});
