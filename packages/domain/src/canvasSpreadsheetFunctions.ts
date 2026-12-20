import type { CanvasScalar, CanvasSpreadsheetErrorCode } from "@octant/contracts/canvas";
import {
  ACOS,
  ASIN,
  ATAN,
  ATAN2,
  AVEDEV,
  AVERAGEIFS,
  CHAR,
  CLEAN,
  CODE,
  CONCATENATE,
  CORREL,
  COS,
  COUNTBLANK,
  COUNTIFS,
  DATE,
  DAY,
  DEGREES,
  DEVSQ,
  EDATE,
  EFFECT,
  EOMONTH,
  EVEN,
  EXACT,
  EXP,
  FACT,
  FIND,
  FORECAST,
  FV,
  GCD,
  GEOMEAN,
  HARMEAN,
  HLOOKUP,
  INT,
  INTERCEPT,
  IPMT,
  IRR,
  ISBLANK,
  ISEVEN,
  ISLOGICAL,
  ISNUMBER,
  ISODD,
  ISTEXT,
  LARGE,
  LCM,
  LN,
  LOG,
  LOG10,
  LOOKUP,
  LOWER,
  MAXIFS,
  MEDIAN,
  MID,
  MINIFS,
  MODESNGL,
  MONTH,
  MROUND,
  NOMINAL,
  NPER,
  NPV,
  ODD,
  PERCENTILEINC,
  PI,
  PMT,
  PPMT,
  PRODUCT,
  PROPER,
  PV,
  QUARTILEINC,
  QUOTIENT,
  RADIANS,
  RANKEQ,
  RATE,
  REPLACE,
  REPT,
  ROUNDDOWN,
  ROUNDUP,
  SEARCH,
  SIGN,
  SIN,
  SLN,
  SLOPE,
  SMALL,
  SQRT,
  STDEVP,
  STDEVS,
  SUBSTITUTE,
  SUMIFS,
  SUMPRODUCT,
  SUMSQ,
  SYD,
  TAN,
  TEXTJOIN,
  TRUNC,
  UNICHAR,
  UNICODE,
  UPPER,
  VARP,
  VARS,
  WEEKDAY,
  XOR,
  YEAR,
} from "@formulajs/formulajs";

/**
 * The spreadsheet functions Octant adopts from formula.js.
 *
 * Each one is pure and deterministic: it reads neither the clock, randomness,
 * the host's time zone, nor anything outside its arguments, and none calls
 * `eval` or `Function`. The host keeps its own parser, step and depth caps,
 * error values, and cycle detection; this table only says how an adopted
 * function takes its arguments and what it may return. COMBIN is the host's
 * own, because the library's goes through factorials that overflow long before
 * the answer does. A function that reads
 * the clock or randomness (TODAY, NOW, RAND, RANDBETWEEN), counts working days
 * through the host's time zone (NETWORKDAYS, WORKDAY), or counts days through
 * serial numbers the host's zone can shift (DATEDIF, YEARFRAC), is not adopted.
 */

/** A value an adopted function receives: a scalar, or a range as rows of scalars. */
export type SpreadsheetFunctionArgument = CanvasScalar | ReadonlyArray<ReadonlyArray<CanvasScalar>>;

export type SpreadsheetFunctionResult =
  | { readonly kind: "value"; readonly value: CanvasScalar }
  | { readonly kind: "error"; readonly code: CanvasSpreadsheetErrorCode };

/**
 * How a function takes a range.
 *
 * - `numbers`: a range flattens to the numbers it holds, as the spreadsheet
 *   statistics do; its blanks, text, and logical values are skipped.
 * - `paired`: like `numbers`, but every range argument keeps only the
 *   positions where all of them hold a number, so pairs stay aligned.
 * - `values`: a range passes as rows of its values, a blank as null.
 */
type ArgumentShape = "numbers" | "paired" | "values";

type FormulaFunction = (...args: Array<unknown>) => unknown;

interface AdoptedFunction {
  readonly run: FormulaFunction;
  readonly shape: ArgumentShape;
  readonly arity: readonly [minimum: number, maximum: number];
  /** Checks the arguments before the call; an error code refuses it. */
  readonly guard?: (
    args: ReadonlyArray<SpreadsheetFunctionArgument>,
  ) => CanvasSpreadsheetErrorCode | undefined;
  /** Date arguments must be ISO dates (YYYY-MM-DD) or serial numbers. */
  readonly dates?: boolean;
}

const MAX_RESULT_TEXT = 512;
/** Past this a factorial is no longer a finite number, so the call is refused before it recurses. */
const MAX_FACTORIAL_ARGUMENT = 170;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const ANY = Number.POSITIVE_INFINITY;

function adopt(
  run: FormulaFunction,
  shape: ArgumentShape,
  minimum: number,
  maximum: number,
  extra: Pick<AdoptedFunction, "guard" | "dates"> = {},
): AdoptedFunction {
  return { run, shape, arity: [minimum, maximum], ...extra };
}

function scalarNumber(arg: SpreadsheetFunctionArgument | undefined): number | undefined {
  if (typeof arg === "number") return arg;
  if (typeof arg === "string" && arg.trim() !== "") {
    const parsed = Number(arg);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function scalarText(arg: SpreadsheetFunctionArgument | undefined): string {
  if (arg === undefined || arg === null) return "";
  if (Array.isArray(arg)) return "";
  if (typeof arg === "boolean") return arg ? "TRUE" : "FALSE";
  return String(arg);
}

function textLength(arg: SpreadsheetFunctionArgument): number {
  if (Array.isArray(arg)) {
    let total = 0;
    for (const row of arg) for (const value of row) total += scalarText(value).length;
    return total;
  }
  return scalarText(arg).length;
}

/** A factorial past 170 is not finite; refusing it first keeps the library from recursing that deep. */
const factorialGuard = (
  args: ReadonlyArray<SpreadsheetFunctionArgument>,
): CanvasSpreadsheetErrorCode | undefined => {
  const value = scalarNumber(args[0]);
  return value !== undefined && Math.abs(value) > MAX_FACTORIAL_ARGUMENT ? "#NUM!" : undefined;
};

/** Joined text must fit the result cap; checking first keeps a large range from being joined at all. */
const joinedTextGuard = (
  args: ReadonlyArray<SpreadsheetFunctionArgument>,
): CanvasSpreadsheetErrorCode | undefined =>
  args.reduce<number>((total, arg) => total + textLength(arg), 0) > MAX_RESULT_TEXT
    ? "#VALUE!"
    : undefined;

/** A repeat must fit the result cap before it is built. */
const repeatGuard = (
  args: ReadonlyArray<SpreadsheetFunctionArgument>,
): CanvasSpreadsheetErrorCode | undefined => {
  const times = scalarNumber(args[1]);
  if (times === undefined || times < 0) return "#VALUE!";
  return scalarText(args[0]).length * Math.trunc(times) > MAX_RESULT_TEXT ? "#VALUE!" : undefined;
};

const ADOPTED: ReadonlyMap<string, AdoptedFunction> = new Map<string, AdoptedFunction>([
  // Mathematics
  ["INT", adopt(INT, "numbers", 1, 1)],
  ["TRUNC", adopt(TRUNC, "numbers", 1, 2)],
  ["ROUNDUP", adopt(ROUNDUP, "numbers", 2, 2)],
  ["ROUNDDOWN", adopt(ROUNDDOWN, "numbers", 2, 2)],
  ["MROUND", adopt(MROUND, "numbers", 2, 2)],
  ["SIGN", adopt(SIGN, "numbers", 1, 1)],
  ["SQRT", adopt(SQRT, "numbers", 1, 1)],
  ["EXP", adopt(EXP, "numbers", 1, 1)],
  ["LN", adopt(LN, "numbers", 1, 1)],
  ["LOG", adopt(LOG, "numbers", 1, 2)],
  ["LOG10", adopt(LOG10, "numbers", 1, 1)],
  ["PI", adopt(PI, "numbers", 0, 0)],
  ["PRODUCT", adopt(PRODUCT, "numbers", 1, ANY)],
  ["SUMPRODUCT", adopt(SUMPRODUCT, "values", 1, ANY)],
  ["SUMSQ", adopt(SUMSQ, "numbers", 1, ANY)],
  ["QUOTIENT", adopt(QUOTIENT, "numbers", 2, 2)],
  ["GCD", adopt(GCD, "numbers", 1, ANY)],
  ["LCM", adopt(LCM, "numbers", 1, ANY)],
  ["EVEN", adopt(EVEN, "numbers", 1, 1)],
  ["ODD", adopt(ODD, "numbers", 1, 1)],
  ["FACT", adopt(FACT, "numbers", 1, 1, { guard: factorialGuard })],
  ["DEGREES", adopt(DEGREES, "numbers", 1, 1)],
  ["RADIANS", adopt(RADIANS, "numbers", 1, 1)],
  ["SIN", adopt(SIN, "numbers", 1, 1)],
  ["COS", adopt(COS, "numbers", 1, 1)],
  ["TAN", adopt(TAN, "numbers", 1, 1)],
  ["ASIN", adopt(ASIN, "numbers", 1, 1)],
  ["ACOS", adopt(ACOS, "numbers", 1, 1)],
  ["ATAN", adopt(ATAN, "numbers", 1, 1)],
  ["ATAN2", adopt(ATAN2, "numbers", 2, 2)],
  // Statistics
  ["MEDIAN", adopt(MEDIAN, "numbers", 1, ANY)],
  ["MODE.SNGL", adopt(MODESNGL, "numbers", 1, ANY)],
  ["STDEV.S", adopt(STDEVS, "numbers", 1, ANY)],
  ["STDEV.P", adopt(STDEVP, "numbers", 1, ANY)],
  ["VAR.S", adopt(VARS, "numbers", 1, ANY)],
  ["VAR.P", adopt(VARP, "numbers", 1, ANY)],
  ["LARGE", adopt(LARGE, "numbers", 2, 2)],
  ["SMALL", adopt(SMALL, "numbers", 2, 2)],
  ["RANK.EQ", adopt(RANKEQ, "numbers", 2, 3)],
  ["PERCENTILE.INC", adopt(PERCENTILEINC, "numbers", 2, 2)],
  ["QUARTILE.INC", adopt(QUARTILEINC, "numbers", 2, 2)],
  ["CORREL", adopt(CORREL, "paired", 2, 2)],
  ["SLOPE", adopt(SLOPE, "paired", 2, 2)],
  ["INTERCEPT", adopt(INTERCEPT, "paired", 2, 2)],
  ["FORECAST.LINEAR", adopt(FORECAST, "paired", 3, 3)],
  ["GEOMEAN", adopt(GEOMEAN, "numbers", 1, ANY)],
  ["HARMEAN", adopt(HARMEAN, "numbers", 1, ANY)],
  ["AVEDEV", adopt(AVEDEV, "numbers", 1, ANY)],
  ["DEVSQ", adopt(DEVSQ, "numbers", 1, ANY)],
  ["COUNTBLANK", adopt(COUNTBLANK, "values", 1, 1)],
  ["SUMIFS", adopt(SUMIFS, "values", 3, ANY)],
  ["COUNTIFS", adopt(COUNTIFS, "values", 2, ANY)],
  ["AVERAGEIFS", adopt(AVERAGEIFS, "values", 3, ANY)],
  ["MAXIFS", adopt(MAXIFS, "values", 3, ANY)],
  ["MINIFS", adopt(MINIFS, "values", 3, ANY)],
  // Logic and information
  ["XOR", adopt(XOR, "values", 1, ANY)],
  ["ISBLANK", adopt(ISBLANK, "values", 1, 1)],
  ["ISNUMBER", adopt(ISNUMBER, "values", 1, 1)],
  ["ISTEXT", adopt(ISTEXT, "values", 1, 1)],
  ["ISLOGICAL", adopt(ISLOGICAL, "values", 1, 1)],
  ["ISEVEN", adopt(ISEVEN, "numbers", 1, 1)],
  ["ISODD", adopt(ISODD, "numbers", 1, 1)],
  // Text
  ["MID", adopt(MID, "values", 3, 3)],
  ["UPPER", adopt(UPPER, "values", 1, 1)],
  ["LOWER", adopt(LOWER, "values", 1, 1)],
  ["PROPER", adopt(PROPER, "values", 1, 1)],
  ["SUBSTITUTE", adopt(SUBSTITUTE, "values", 3, 4)],
  ["REPLACE", adopt(REPLACE, "values", 4, 4)],
  ["REPT", adopt(REPT, "values", 2, 2, { guard: repeatGuard })],
  ["FIND", adopt(FIND, "values", 2, 3)],
  ["SEARCH", adopt(SEARCH, "values", 2, 3)],
  ["EXACT", adopt(EXACT, "values", 2, 2)],
  ["TEXTJOIN", adopt(TEXTJOIN, "values", 3, ANY, { guard: joinedTextGuard })],
  ["CONCATENATE", adopt(CONCATENATE, "values", 1, ANY, { guard: joinedTextGuard })],
  ["CHAR", adopt(CHAR, "numbers", 1, 1)],
  ["CODE", adopt(CODE, "values", 1, 1)],
  ["CLEAN", adopt(CLEAN, "values", 1, 1)],
  ["UNICHAR", adopt(UNICHAR, "numbers", 1, 1)],
  ["UNICODE", adopt(UNICODE, "values", 1, 1)],
  // Lookup
  ["HLOOKUP", adopt(HLOOKUP, "values", 3, 4)],
  ["LOOKUP", adopt(LOOKUP, "values", 2, 3)],
  // Finance
  ["PMT", adopt(PMT, "numbers", 3, 5)],
  ["IPMT", adopt(IPMT, "numbers", 4, 6)],
  ["PPMT", adopt(PPMT, "numbers", 4, 6)],
  ["FV", adopt(FV, "numbers", 3, 5)],
  ["PV", adopt(PV, "numbers", 3, 5)],
  ["NPV", adopt(NPV, "numbers", 2, ANY)],
  ["NPER", adopt(NPER, "numbers", 3, 5)],
  ["RATE", adopt(RATE, "numbers", 3, 6)],
  ["IRR", adopt(IRR, "numbers", 1, 2)],
  ["EFFECT", adopt(EFFECT, "numbers", 2, 2)],
  ["NOMINAL", adopt(NOMINAL, "numbers", 2, 2)],
  ["SLN", adopt(SLN, "numbers", 3, 3)],
  ["SYD", adopt(SYD, "numbers", 4, 4)],
  // Dates, which read and write calendar fields only
  ["DATE", adopt(DATE, "numbers", 3, 3)],
  ["YEAR", adopt(YEAR, "values", 1, 1, { dates: true })],
  ["MONTH", adopt(MONTH, "values", 1, 1, { dates: true })],
  ["DAY", adopt(DAY, "values", 1, 1, { dates: true })],
  ["EDATE", adopt(EDATE, "values", 2, 2, { dates: true })],
  ["EOMONTH", adopt(EOMONTH, "values", 2, 2, { dates: true })],
  ["WEEKDAY", adopt(WEEKDAY, "values", 1, 2, { dates: true })],
]);

/** Spreadsheet names that mean an adopted function under its current name. */
const ALIASES: ReadonlyMap<string, string> = new Map([
  ["MODE", "MODE.SNGL"],
  ["STDEV", "STDEV.S"],
  ["STDEVP", "STDEV.P"],
  ["VAR", "VAR.S"],
  ["VARP", "VAR.P"],
  ["RANK", "RANK.EQ"],
  ["PERCENTILE", "PERCENTILE.INC"],
  ["QUARTILE", "QUARTILE.INC"],
  ["FORECAST", "FORECAST.LINEAR"],
]);

/** Every name an adopted function answers to, aliases included. */
export const ADOPTED_SPREADSHEET_FUNCTION_NAMES: ReadonlyArray<string> = [
  ...ADOPTED.keys(),
  ...ALIASES.keys(),
];

/** How many arguments an adopted function takes, by any name it answers to. */
export function adoptedSpreadsheetFunctionArity(
  name: string,
): readonly [minimum: number, maximum: number] | undefined {
  return adoptedFunction(name)?.arity;
}

function adoptedFunction(name: string): AdoptedFunction | undefined {
  return ADOPTED.get(ALIASES.get(name) ?? name);
}

/** Whether a name is an adopted function or one of its aliases. */
export function isAdoptedSpreadsheetFunction(name: string): boolean {
  return adoptedFunction(name) !== undefined;
}

const ERROR_CODES: ReadonlySet<string> = new Set<CanvasSpreadsheetErrorCode>([
  "#REF!",
  "#DIV/0!",
  "#CYCLE!",
  "#VALUE!",
  "#NAME?",
  "#N/A",
  "#NUM!",
]);

function isErrorCode(message: string): message is CanvasSpreadsheetErrorCode {
  return ERROR_CODES.has(message);
}

function errorResult(code: CanvasSpreadsheetErrorCode): SpreadsheetFunctionResult {
  return { kind: "error", code };
}

function isFiniteNumber(value: CanvasScalar): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function freshRows(range: ReadonlyArray<ReadonlyArray<CanvasScalar>>): Array<Array<CanvasScalar>> {
  return range.map((row) => [...row]);
}

function numbersIn(range: ReadonlyArray<ReadonlyArray<CanvasScalar>>): Array<number> {
  return range.flat().filter(isFiniteNumber);
}

function pairedRanges(args: ReadonlyArray<SpreadsheetFunctionArgument>): Array<unknown> {
  const flattened = args.map((arg) => (Array.isArray(arg) ? arg.flat() : undefined));
  const lengths = flattened.flatMap((values) => (values === undefined ? [] : [values.length]));
  const length = lengths.length === 0 ? 0 : Math.min(...lengths);
  const keep: Array<number> = [];
  for (let index = 0; index < length; index += 1) {
    if (
      flattened.every((values) => values === undefined || isFiniteNumber(values[index] ?? null))
    ) {
      keep.push(index);
    }
  }
  return args.map((arg, position) => {
    const values = flattened[position];
    if (values === undefined) return arg;
    return keep.map((index) => values[index]);
  });
}

function dateArgument(arg: SpreadsheetFunctionArgument): SpreadsheetFunctionArgument | undefined {
  if (typeof arg !== "string") return arg;
  const match = ISO_DATE.exec(arg.trim());
  if (match === null) return undefined;
  return arg.trim();
}

function prepareArguments(
  adopted: AdoptedFunction,
  args: ReadonlyArray<SpreadsheetFunctionArgument>,
): Array<unknown> | CanvasSpreadsheetErrorCode {
  const given: Array<SpreadsheetFunctionArgument> = [];
  for (const arg of args) {
    const value = adopted.dates === true ? dateArgument(arg) : arg;
    if (value === undefined) return "#VALUE!";
    given.push(value);
  }
  if (adopted.shape === "paired") return pairedRanges(given);
  return given.map((arg) => {
    if (!Array.isArray(arg)) return arg;
    return adopted.shape === "numbers" ? numbersIn(arg) : freshRows(arg);
  });
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

function resultValue(result: unknown): SpreadsheetFunctionResult {
  if (result instanceof Error) {
    return errorResult(isErrorCode(result.message) ? result.message : "#VALUE!");
  }
  if (result instanceof Date) {
    if (Number.isNaN(result.getTime())) return errorResult("#VALUE!");
    // Calendar fields are read as the library wrote them, so the date is the
    // same on every host whatever its time zone.
    const year = result.getFullYear();
    if (year < 0 || year > 9999) return errorResult("#NUM!");
    return {
      kind: "value",
      value: `${pad(year, 4)}-${pad(result.getMonth() + 1, 2)}-${pad(result.getDate(), 2)}`,
    };
  }
  if (Array.isArray(result)) {
    const flat: ReadonlyArray<unknown> = result.flat();
    return flat.length === 1 ? resultValue(flat[0]) : errorResult("#VALUE!");
  }
  if (result === null || result === undefined) return { kind: "value", value: null };
  if (typeof result === "number") {
    return Number.isFinite(result) ? { kind: "value", value: result } : errorResult("#NUM!");
  }
  if (typeof result === "string") {
    return result.length > MAX_RESULT_TEXT
      ? errorResult("#VALUE!")
      : { kind: "value", value: result };
  }
  if (typeof result === "boolean") return { kind: "value", value: result };
  return errorResult("#VALUE!");
}

/**
 * Calls an adopted function on evaluated arguments.
 *
 * The caller has already turned each argument into a value or a range of
 * values and stopped on the first error, so the library never sees one. A
 * name that is not adopted reads as `#NAME?`; a call outside the function's
 * arity, a guard that refuses it, or a library that throws, as `#VALUE!` or
 * the guard's code.
 */
export function callAdoptedSpreadsheetFunction(
  name: string,
  args: ReadonlyArray<SpreadsheetFunctionArgument>,
): SpreadsheetFunctionResult {
  const adopted = adoptedFunction(name);
  if (adopted === undefined) return errorResult("#NAME?");
  const [minimum, maximum] = adopted.arity;
  if (args.length < minimum || args.length > maximum) return errorResult("#VALUE!");
  const refused = adopted.guard?.(args);
  if (refused !== undefined) return errorResult(refused);
  const prepared = prepareArguments(adopted, args);
  if (typeof prepared === "string") return errorResult(prepared);
  try {
    return resultValue(adopted.run(...prepared));
  } catch {
    return errorResult("#VALUE!");
  }
}
