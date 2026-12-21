import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasSpreadsheetBlock,
  type CanvasScalar,
} from "@octant/contracts/canvas";
import {
  ADOPTED_SPREADSHEET_FUNCTION_NAMES,
  callAdoptedSpreadsheetFunction,
} from "./canvasSpreadsheetFunctions";
import {
  SUPPORTED_SPREADSHEET_FUNCTIONS,
  evaluateCanvasSpreadsheet,
  extractFormulaFunctionNames,
} from "./canvasSpreadsheetFormula";

// A fixed sheet each formula reads: A holds 1..5, B twice that, C words, D a
// mix with blanks and text, and E a run of cash flows.
const FIXTURE_ROWS: ReadonlyArray<ReadonlyArray<CanvasScalar>> = [
  [1, 2, "apple", null, -70000],
  [2, 4, "banana", 7, 12000],
  [3, 6, "cherry", null, 15000],
  [4, 8, "date", 9, 18000],
  [5, 10, "elder", "x", 21000],
  [null, null, null, null, 26000],
];

type Outcome = { readonly value: CanvasScalar } | { readonly error: string };

function evaluate(formula: string): Outcome {
  const block = decodeCanvasSpreadsheetBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "functions",
    kind: "spreadsheet",
    title: "Functions",
    sheets: [
      {
        sheetId: "data",
        name: "Data",
        columns: ["A", "B", "C", "D", "E", "F"].map((label, index) => ({
          id: `c${String(index + 1)}`,
          label,
          type: "text",
        })),
        rows: FIXTURE_ROWS.map((cells, index) => ({
          id: `r${String(index + 1)}`,
          cells: index === 0 ? [...cells, { formula }] : [...cells, null],
        })),
      },
    ],
  });
  const cell = evaluateCanvasSpreadsheet(block).sheets[0]?.rows[0]?.cells[5];
  if (typeof cell !== "object" || cell === null || !("formula" in cell)) {
    throw new Error("the formula cell did not evaluate");
  }
  if (cell.error !== undefined) return { error: cell.error };
  return { value: cell.cached ?? null };
}

// Closed forms for the finance results, so each is checked against arithmetic
// written out here rather than against the library's own output.
const annuity = (rate: number, periods: number) => (1 - (1 + rate) ** -periods) / rate;
const payment = (rate: number, periods: number, present: number) =>
  -present / annuity(rate, periods);
const growth = (rate: number, periods: number) => (1 + rate) ** periods;

// Each adopted function against a fixed result; a number is compared to ten
// places so a library's floating-point path cannot drift silently.
const FIXED_RESULTS: ReadonlyArray<readonly [formula: string, expected: CanvasScalar]> = [
  // Mathematics
  ["=INT(-2.5)", -3],
  ["=TRUNC(-2.5)", -2],
  ["=TRUNC(3.14159, 2)", 3.14],
  ["=ROUNDUP(2.341, 2)", 2.35],
  ["=ROUNDDOWN(2.349, 2)", 2.34],
  ["=MROUND(10, 3)", 9],
  ["=SIGN(-4)", -1],
  ["=SQRT(16)", 4],
  ["=EXP(0)", 1],
  ["=LN(1)", 0],
  ["=LOG(100)", 2],
  ["=LOG(8, 2)", 3],
  ["=LOG10(1000)", 3],
  ["=PI()", Math.PI],
  ["=PRODUCT(A1:A5)", 120],
  ["=SUMPRODUCT(A1:A5, B1:B5)", 110],
  ["=SUMSQ(1, 2, 3)", 14],
  ["=QUOTIENT(7, 2)", 3],
  ["=GCD(12, 18)", 6],
  ["=LCM(4, 6)", 12],
  ["=LCM(4.9, 6, 10)", 60],
  ["=LCM(0, 6)", 0],
  ["=EVEN(3)", 4],
  ["=ODD(2)", 3],
  ["=FACT(5)", 120],
  ["=FACT(0)", 1],
  // A range of one cell reads as that cell, a blank as 0.
  ["=FACT(A5:A5)", 120],
  ["=FACT(D1:D1)", 1],
  ["=COMBIN(5, 2)", 10],
  ["=COMBIN(100000, 2)", 4999950000],
  ["=DEGREES(PI())", 180],
  ["=RADIANS(180)", Math.PI],
  ["=SIN(0)", 0],
  ["=COS(0)", 1],
  ["=TAN(0)", 0],
  ["=ASIN(1)", Math.PI / 2],
  ["=ACOS(1)", 0],
  ["=ATAN(0)", 0],
  ["=ATAN2(1, 1)", Math.PI / 4],
  // Statistics, where a range's blanks and text are skipped
  ["=MEDIAN(A1:A5)", 3],
  ["=MEDIAN(D1:D5)", 8],
  ["=MODE(1, 2, 2, 3)", 2],
  ["=MODE.SNGL(1, 2, 2, 3)", 2],
  ["=STDEV(A1:A5)", 1.5811388300841898],
  ["=STDEV.S(A1:A5)", 1.5811388300841898],
  ["=STDEV.P(A1:A5)", 1.4142135623730951],
  ["=STDEVP(A1:A5)", 1.4142135623730951],
  ["=VAR(A1:A5)", 2.5],
  ["=VAR.S(A1:A5)", 2.5],
  ["=VAR.P(A1:A5)", 2],
  ["=VARP(A1:A5)", 2],
  ["=LARGE(A1:A5, 2)", 4],
  ["=SMALL(A1:A5, 2)", 2],
  ["=RANK(3, A1:A5)", 3],
  ["=RANK.EQ(4, A1:A5, 1)", 4],
  ["=PERCENTILE(A1:A5, 0.25)", 2],
  ["=PERCENTILE.INC(A1:A5, 0.5)", 3],
  ["=QUARTILE(A1:A5, 1)", 2],
  ["=QUARTILE.INC(A1:A5, 3)", 4],
  ["=CORREL(A1:A5, B1:B5)", 1],
  ["=SLOPE(B1:B5, A1:A5)", 2],
  ["=INTERCEPT(B1:B5, A1:A5)", 0],
  ["=FORECAST(6, B1:B5, A1:A5)", 12],
  ["=FORECAST.LINEAR(7, B1:B5, A1:A5)", 14],
  ["=GEOMEAN(1, 2, 4)", 2],
  ["=HARMEAN(1, 2, 4)", 1.7142857142857142],
  ["=AVEDEV(A1:A5)", 1.2],
  ["=DEVSQ(A1:A5)", 10],
  ["=COUNTBLANK(D1:D5)", 2],
  ['=SUMIFS(B1:B5, A1:A5, ">2")', 24],
  ['=COUNTIFS(A1:A5, ">1", B1:B5, "<10")', 3],
  ['=AVERAGEIFS(B1:B5, A1:A5, ">=4")', 9],
  ['=MAXIFS(B1:B5, A1:A5, "<3")', 4],
  ['=MINIFS(B1:B5, A1:A5, ">3")', 8],
  // Logic and information
  ["=XOR(TRUE, FALSE)", true],
  ["=XOR(TRUE, TRUE)", false],
  ["=ISBLANK(D1)", true],
  ["=ISBLANK(D2)", false],
  ["=ISNUMBER(A1)", true],
  ["=ISTEXT(C1)", true],
  ["=ISLOGICAL(TRUE)", true],
  ["=ISEVEN(4)", true],
  ["=ISODD(3)", true],
  // Text
  ['=MID("spreadsheet", 3, 4)', "read"],
  ['=UPPER("abc")', "ABC"],
  ['=LOWER("ABC")', "abc"],
  ['=PROPER("hello world")', "Hello World"],
  ['=SUBSTITUTE("a-b-c", "-", "+")', "a+b+c"],
  ['=SUBSTITUTE("a-b-c", "-", "+", 2)', "a-b+c"],
  ['=SUBSTITUTE("-a-b", "-", "+", 1)', "+a-b"],
  ['=REPLACE("abcdef", 2, 3, "X")', "aXef"],
  ['=REPT("ab", 3)', "ababab"],
  ['=FIND("b", "abc")', 2],
  ['=SEARCH("B", "abc")', 2],
  ['=EXACT("a", "A")', false],
  ['=TEXTJOIN(", ", TRUE, C1:C3)', "apple, banana, cherry"],
  ['=CONCATENATE("a", "b", 1)', "ab1"],
  ["=CHAR(65)", "A"],
  ['=CODE("A")', 65],
  ['=CLEAN("a" & CHAR(7) & "b")', "ab"],
  ["=UNICHAR(9731)", "☃"],
  ['=UNICODE("☃")', 9731],
  // Lookup
  ["=HLOOKUP(1, A1:B2, 2, FALSE)", 2],
  ["=LOOKUP(3, A1:A5, C1:C5)", "cherry"],
  // Finance
  ["=PMT(0.05/12, 60, 10000)", payment(0.05 / 12, 60, 10000)],
  ["=IPMT(0.1/12, 1, 36, 8000)", -8000 * (0.1 / 12)],
  ["=PPMT(0.1/12, 1, 24, 2000)", payment(0.1 / 12, 24, 2000) + 2000 * (0.1 / 12)],
  [
    "=FV(0.06/12, 10, -200, -500, 1)",
    500 * growth(0.005, 10) + 200 * 1.005 * ((growth(0.005, 10) - 1) / 0.005),
  ],
  ["=PV(0.08/12, 240, 500)", -500 * annuity(0.08 / 12, 240)],
  [
    "=NPV(0.1, -10000, 3000, 4200, 6800)",
    -10000 / 1.1 + 3000 / 1.1 ** 2 + 4200 / 1.1 ** 3 + 6800 / 1.1 ** 4,
  ],
  ["=NPER(0.12/12, -100, -1000, 10000, 1)", Math.log(201 / 111) / Math.log(1.01)],
  ["=ROUND(PMT(RATE(48, -200, 8000), 48, 8000), 6)", -200],
  // IRR stops once its rate moves less than 1e-10, which can leave a present
  // value in the tens of thousands a few millionths from zero.
  ["=ROUND(NPV(IRR(E1:E6), E2:E6) + E1, 2)", 0],
  ["=ROUND(IRR(E1:E6), 4)", 0.0866],
  ["=ROUND(IRR(E1:E2, 1E17), 9)", Math.round((12000 / 70000 - 1) * 1e9) / 1e9],
  ["=EFFECT(0.0525, 4)", (1 + 0.0525 / 4) ** 4 - 1],
  ["=ROUND(NOMINAL(EFFECT(0.0525, 4), 4), 10)", 0.0525],
  ["=SLN(30000, 7500, 10)", 2250],
  ["=SYD(30000, 7500, 10, 1)", 4090.909090909091],
  // Dates, as ISO dates on every host
  ["=DATE(2026, 1, 15)", "2026-01-15"],
  ['=YEAR("2026-03-04")', 2026],
  ['=MONTH("2026-03-04")', 3],
  ['=DAY("2026-03-04")', 4],
  ['=EDATE("2026-01-31", 1)', "2026-02-28"],
  ['=EOMONTH("2026-01-15", 1)', "2026-02-28"],
  ['=WEEKDAY("2026-12-20")', 1],
  ['=DAYS("2026-07-01", "2026-01-01")', 181],
  ['=DAYS("2026-03-30", "2026-03-28")', 2],
  // A date in arithmetic reads as its day count
  ["=DATE(2026, 3, 1) - DATE(2026, 1, 1)", 59],
  ["=DATE(2026, 1, 15) + 7", "2026-01-22"],
  ["=7 + DATE(2026, 1, 15)", "2026-01-22"],
  ["=DATE(2026, 3, 1) - 1", "2026-02-28"],
  ["=DATE(2026, 1, 15) + 0.5", 46037.5],
  // The host's own additions
  ['=IFNA(VLOOKUP("zzz", C1:C5, 1, FALSE), "none")', "none"],
  ['=IFS(A1>1, "big", TRUE, "small")', "small"],
  ['=SWITCH(2, 1, "one", 2, "two", "other")', "two"],
  ['=SWITCH(9, 1, "one", "other")', "other"],
  ['=CHOOSE(2, "a", "b", "c")', "b"],
];

describe("adopted spreadsheet functions", () => {
  it.each(FIXED_RESULTS)("%s gives its fixed result", (formula, expected) => {
    const outcome = evaluate(formula);
    expect(outcome).not.toHaveProperty("error");
    if (!("value" in outcome)) return;
    if (typeof expected === "number" && typeof outcome.value === "number") {
      expect(outcome.value).toBeCloseTo(expected, 10);
    } else {
      expect(outcome.value).toBe(expected);
    }
  });

  it("tests every function it adopts", () => {
    const tested = new Set(
      FIXED_RESULTS.flatMap(([formula]) => extractFormulaFunctionNames(formula)),
    );
    const untested = ADOPTED_SPREADSHEET_FUNCTION_NAMES.filter((name) => !tested.has(name));
    expect(untested).toEqual([]);
    for (const name of ADOPTED_SPREADSHEET_FUNCTION_NAMES) {
      expect(SUPPORTED_SPREADSHEET_FUNCTIONS.has(name)).toBe(true);
    }
  });

  it.each([
    ["=RAND()", "#NAME?"],
    ["=RANDBETWEEN(1, 6)", "#NAME?"],
    ["=TODAY()", "#NAME?"],
    ["=NOW()", "#NAME?"],
    ['=NETWORKDAYS("2026-01-01", "2026-01-31")', "#NAME?"],
    ['=DATEDIF("2026-01-01", "2026-03-01", "D")', "#NAME?"],
  ])(
    "does not adopt %s, which reads the clock, randomness, or the host's zone",
    (formula, error) => {
      expect(evaluate(formula)).toEqual({ error });
    },
  );

  it.each([
    ["=FACT(171)", "#NUM!"],
    ["=FACT(1000000)", "#NUM!"],
    ["=FACT(-1)", "#NUM!"],
    ["=FACT(-0.5)", "#NUM!"],
    ["=FACT(E1:E1)", "#NUM!"],
    ["=FACT(E2:E2)", "#NUM!"],
    ['=FACT("1e400")', "#NUM!"],
    ['=FACT(" ")', "#VALUE!"],
    ["=FACT(C1:C1)", "#VALUE!"],
    ["=FACT(A1:A2)", "#VALUE!"],
    ["=COMBIN(2, 5)", "#NUM!"],
    ['=REPT("ab", 1000)', "#VALUE!"],
    ['=REPT("ab", -1)', "#VALUE!"],
    ['=REPT("", 1000000000)', "#VALUE!"],
    ["=LCM(-4, 6)", "#NUM!"],
    ["=IRR(E1:E2, -2)", "#NUM!"],
    ["=IRR(A1:A5)", "#NUM!"],
    ["=LCM(9007199254740881, 2)", "#NUM!"],
    ["=SQRT(-1)", "#NUM!"],
    ["=LN(0)", "#NUM!"],
    ['=YEAR("5 March 2026")', "#VALUE!"],
    ['=DAYS("2026-02-30", "2026-01-01")', "#VALUE!"],
    ["=MEDIAN()", "#VALUE!"],
    ["=PI(1)", "#VALUE!"],
    ["=SUMSQ(1/0)", "#DIV/0!"],
    ['=IFS(FALSE, "never")', "#N/A"],
    ['=CHOOSE(4, "a", "b")', "#VALUE!"],
  ])("keeps the host's caps and error values: %s", (formula, error) => {
    expect(evaluate(formula)).toEqual({ error });
  });

  it("refuses joined text past the result cap before joining it", () => {
    const long = "x".repeat(300);
    expect(callAdoptedSpreadsheetFunction("CONCATENATE", [long, long])).toEqual({
      kind: "error",
      code: "#VALUE!",
    });
    expect(callAdoptedSpreadsheetFunction("TEXTJOIN", [",", true, [[long], [long]]])).toEqual({
      kind: "error",
      code: "#VALUE!",
    });
  });

  it("refuses a repeat of a range's text, or a substitution, past the result cap before building it", () => {
    const row = ["abc".repeat(100)];
    expect(callAdoptedSpreadsheetFunction("REPT", [[row, row], 2])).toEqual({
      kind: "error",
      code: "#VALUE!",
    });
    expect(callAdoptedSpreadsheetFunction("SUBSTITUTE", ["a".repeat(400), "a", "bb"])).toEqual({
      kind: "error",
      code: "#VALUE!",
    });
    expect(callAdoptedSpreadsheetFunction("SUBSTITUTE", ["abcb", "b", "xy"])).toEqual({
      kind: "value",
      value: "axycxy",
    });
    expect(callAdoptedSpreadsheetFunction("SUBSTITUTE", ["abcb", "b", "x", 2])).toEqual({
      kind: "value",
      value: "abcx",
    });
  });

  it("finds IRR in a bounded search whatever the guess, and refuses one at or below -100%", () => {
    const flows = [[-100], [110]];
    const started = performance.now();
    for (const guess of [1e17, 1e9, 1e6, 0.1, -0.99]) {
      const result = callAdoptedSpreadsheetFunction("IRR", [flows, guess]);
      expect(result).toMatchObject({ kind: "value" });
      if (result.kind === "value") expect(result.value).toBeCloseTo(0.1, 9);
    }
    for (const guess of [-2, -1, -1e17]) {
      expect(callAdoptedSpreadsheetFunction("IRR", [flows, guess])).toEqual({
        kind: "error",
        code: "#NUM!",
      });
    }
    // Ten thousand flows that change sign at every step: each search step is one pass.
    const many = Array.from({ length: 10_000 }, (_, period) => [period % 2 === 0 ? -100 : 101]);
    expect(callAdoptedSpreadsheetFunction("IRR", [many, 1e9]).kind).toBeDefined();
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("substitutes one occurrence counted from the start, none overlapping, in one pass", () => {
    expect(callAdoptedSpreadsheetFunction("SUBSTITUTE", ["-a-b", "-", "+", 1])).toEqual({
      kind: "value",
      value: "+a-b",
    });
    expect(callAdoptedSpreadsheetFunction("SUBSTITUTE", ["aaaa", "aa", "x", 2])).toEqual({
      kind: "value",
      value: "aax",
    });
    expect(callAdoptedSpreadsheetFunction("SUBSTITUTE", ["abc", "b", "x", 0])).toEqual({
      kind: "error",
      code: "#VALUE!",
    });
    expect(callAdoptedSpreadsheetFunction("SUBSTITUTE", [123, 2, "x"])).toEqual({
      kind: "value",
      value: "1x3",
    });
    const started = performance.now();
    expect(
      callAdoptedSpreadsheetFunction("SUBSTITUTE", [
        `${"a".repeat(32_767)}b`,
        "a".repeat(16_384),
        "x",
        99_999,
      ]),
    ).toEqual({ kind: "error", code: "#VALUE!" });
    expect(
      callAdoptedSpreadsheetFunction("SUBSTITUTE", ["ab".repeat(16_384), "ab", "", 16_384]),
    ).toEqual({ kind: "error", code: "#VALUE!" });
    expect(performance.now() - started).toBeLessThan(250);
  });

  it("finds a least common multiple of large primes in steps that grow with their digits", () => {
    // The largest prime below 2^53: dividing it by trial would take about
    // 47 million steps for each of the 255 arguments.
    const prime = 9007199254740881;
    const started = performance.now();
    expect(
      callAdoptedSpreadsheetFunction(
        "LCM",
        Array.from({ length: 255 }, () => prime),
      ),
    ).toEqual({ kind: "value", value: prime });
    expect(callAdoptedSpreadsheetFunction("REPT", ["", 1_000_000_000])).toEqual({
      kind: "error",
      code: "#VALUE!",
    });
    expect(performance.now() - started).toBeLessThan(250);
  });

  it("reads a name it does not adopt as #NAME?", () => {
    expect(callAdoptedSpreadsheetFunction("WEBSERVICE", ["https://example.com"])).toEqual({
      kind: "error",
      code: "#NAME?",
    });
  });
});
