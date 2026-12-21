import { runInNewContext } from "node:vm";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import {
  CANVAS_DESIGN_DATA_MAX_BYTES,
  canvasDesignDataScript,
  canvasDesignPageData,
  canvasSharedDesignPageData,
  type CanvasDesignPageData,
} from "./canvasDesignData";

function block(input: Record<string, unknown>): CanvasBlock {
  return decodeCanvasBlock({ schemaVersion: CANVAS_SCHEMA_VERSION, ...input });
}

const sales = block({
  blockId: "sales",
  kind: "table",
  columns: [
    { id: "month", label: "Month", type: "text" },
    { id: "revenue", label: "Revenue", type: "number" },
  ],
  rows: [["May", 120], { id: "june", cells: ["June", 140] }],
});

const plan = block({
  blockId: "plan",
  kind: "spreadsheet",
  title: "Plan",
  sheets: [
    {
      sheetId: "costs",
      name: "Costs",
      columns: [
        { id: "item", label: "Item", type: "text" },
        { id: "amount", label: "Amount", type: "number" },
      ],
      rows: [
        { id: "r1", cells: ["Rent", 900] },
        { id: "r2", cells: ["Food", 300] },
        { id: "total", cells: ["Total", { formula: "=SUM(B1:B2)" }] },
      ],
    },
  ],
});

const notes = block({ blockId: "notes", kind: "heading", level: 2, text: "Notes" });

function reader(data: ReadonlyArray<{ readonly name: string; readonly blockId: string }>) {
  const design = block({
    blockId: "calculator",
    kind: "design",
    title: "Calculator",
    size: "phone",
    runsScript: true,
    data,
    frames: [{ frameId: "start", title: "Start", html: "<output></output>" }],
  });
  if (design.kind !== "design") throw new Error("Expected a design.");
  return design;
}

/** Runs the page's data script the way a page would, and returns what it saw. */
function runInPage(data: CanvasDesignPageData) {
  const warnings: string[] = [];
  const window: Record<string, unknown> = {};
  runInNewContext(canvasDesignDataScript(data), {
    window,
    console: { warn: (message: string) => warnings.push(message) },
  });
  const octant = window.octant as { readonly data: (name: unknown) => unknown };
  return { octant, warnings };
}

describe("the data a running design reads", () => {
  it("gives a table's rows by column id and a sheet's worked-out values", () => {
    const data = canvasDesignPageData(
      reader([
        { name: "sales", blockId: "sales" },
        { name: "budget", blockId: "plan" },
      ]),
      [sales, plan, notes],
    );
    expect(data.leftOut).toEqual([]);
    expect(data.sources.sales).toEqual({
      kind: "table",
      columns: [
        { id: "month", label: "Month", type: "text" },
        { id: "revenue", label: "Revenue", type: "number" },
      ],
      rows: [
        { month: "May", revenue: 120 },
        { month: "June", revenue: 140 },
      ],
    });
    expect(data.sources.budget).toMatchObject({
      kind: "sheet",
      title: "Plan",
      sheets: [
        {
          name: "Costs",
          rows: [
            { item: "Rent", amount: 900 },
            { item: "Food", amount: 300 },
            { item: "Total", amount: 1200 },
          ],
        },
      ],
    });
  });

  it("leaves out a source whose block is gone or is not a table or a sheet", () => {
    const data = canvasDesignPageData(
      reader([
        { name: "sales", blockId: "sales" },
        { name: "gone", blockId: "missing" },
        { name: "notes", blockId: "notes" },
      ]),
      [sales, notes],
    );
    expect(Object.keys(data.sources)).toEqual(["sales"]);
    expect(data.leftOut).toEqual(["gone", "notes"]);
  });

  it("leaves out a source that would carry the page past its data limit", () => {
    const wide = "x".repeat(4_000);
    const big = block({
      blockId: "big",
      kind: "table",
      columns: [{ id: "text", label: "Text", type: "text" }],
      rows: Array.from({ length: 1_000 }, () => [wide]),
    });
    const data = canvasDesignPageData(
      reader([
        { name: "big", blockId: "big" },
        { name: "sales", blockId: "sales" },
      ]),
      [big, sales],
    );
    expect(4_000 * 1_000).toBeGreaterThan(CANVAS_DESIGN_DATA_MAX_BYTES);
    expect(data.leftOut).toEqual(["big"]);
    expect(Object.keys(data.sources)).toEqual(["sales"]);
  });

  it("reads a shared snapshot's own tables and the values its sheets carry", () => {
    const data = canvasSharedDesignPageData(
      {
        blockId: "calculator",
        kind: "design",
        title: "Calculator",
        size: "phone",
        runsScript: true,
        data: [
          { name: "sales", blockId: "sales" },
          { name: "budget", blockId: "plan" },
        ],
        frames: [{ frameId: "start", title: "Start", html: "<output></output>" }],
      } as never,
      [
        {
          blockId: "sales",
          kind: "table",
          columns: [{ id: "month", label: "Month", type: "text" }],
          rows: [["May"]],
        },
        {
          blockId: "plan",
          kind: "spreadsheet",
          title: "Plan",
          sheets: [
            {
              sheetId: "costs",
              name: "Costs",
              columns: [{ id: "total", label: "Total", type: "number" }],
              rows: [{ id: "r1", cells: [{ formula: "=1+1", cached: 2 }] }],
            },
          ],
        },
      ] as never,
    );
    expect(data.sources.sales).toMatchObject({ rows: [{ month: "May" }] });
    expect(data.sources.budget).toMatchObject({ sheets: [{ rows: [{ total: 2 }] }] });
  });
});

describe("the page's data script", () => {
  it("reads only declared names and hands back frozen values", () => {
    const { octant, warnings } = runInPage(
      canvasDesignPageData(reader([{ name: "sales", blockId: "sales" }]), [sales]),
    );
    const table = octant.data("sales") as { rows: Array<Record<string, unknown>> };
    expect(table.rows[0]).toEqual({ month: "May", revenue: 120 });
    expect(Object.isFrozen(table)).toBe(true);
    expect(Object.isFrozen(table.rows[0])).toBe(true);
    expect(octant.data("other")).toBeUndefined();
    expect(octant.data("toString")).toBeUndefined();
    expect(octant.data(undefined)).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it("keeps a cell's text as text, whatever it holds", () => {
    const hostile = "</script><script>window.taken = true</script>\u2028\"'\\";
    const tricky = block({
      blockId: "tricky",
      kind: "table",
      columns: [{ id: "constructor", label: "Odd", type: "text" }],
      rows: [[hostile]],
    });
    const data = canvasDesignPageData(reader([{ name: "tricky", blockId: "tricky" }]), [tricky]);
    const script = canvasDesignDataScript(data);
    expect(script).not.toContain("</script");
    expect(script).not.toContain("\u2028");
    const { octant } = runInPage(data);
    const row = (octant.data("tricky") as { rows: Array<Record<string, unknown>> }).rows[0];
    expect(Object.getOwnPropertyDescriptor(row, "constructor")?.value).toBe(hostile);
  });

  it("tells the page's console which sources it left out", () => {
    const { octant, warnings } = runInPage(
      canvasDesignPageData(reader([{ name: "gone", blockId: "missing" }]), [sales]),
    );
    expect(octant.data("gone")).toBeUndefined();
    expect(warnings).toEqual([
      "Octant left out the data source gone: its table or sheet is missing, or it is over the size a page can hold.",
    ]);
  });
});
