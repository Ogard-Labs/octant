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
  ISBLANK,
  ISEVEN,
  ISLOGICAL,
  ISNUMBER,
  ISODD,
  ISTEXT,
  LARGE,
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
 * the answer does, and so is LCM, because the library's factors each value by
 * trial division, whose steps grow with the value rather than with the
 * arguments. IRR is the host's own, because the library's search for a rate
 * where the present value changes sign can step without end, and so is
 * SUBSTITUTE, whose library search for one occurrence steps a character at a
 * time from past the first. Every other function here costs what its
 * arguments' count and text length cost (RATE's search stops after a hundred
 * steps, and NPER is a closed form): a guard refuses, before the call, the
 * repeat or the joined text whose result would pass the result cap. A function that reads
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

/**
 * Why FACT refuses the value it reads, or `undefined` when the library may
 * take it. The library reads a blank as 0, a logical value as 0 or 1, and
 * text that is no number as #VALUE! on its own; any other value it counts
 * down by one to 0 or 1. A factorial past 170 is not finite, one below 0 has
 * no value, and blank text, which the library reads as no number at all,
 * never reaches 0 or 1, so each is refused before the library recurses that
 * deep, or without end.
 */
function factorialRefusal(value: CanvasScalar): CanvasSpreadsheetErrorCode | undefined {
  if (value === null || typeof value === "boolean") return undefined;
  if (typeof value === "string" && Number.isNaN(Number(value))) return undefined;
  const number = typeof value === "number" ? value : Number.parseFloat(value);
  if (Number.isNaN(number)) return "#VALUE!";
  return number < 0 || number > MAX_FACTORIAL_ARGUMENT ? "#NUM!" : undefined;
}

/**
 * FACT reads one value: a range of one cell reads as that cell, and a larger
 * range has no one value, which is a value's error, as a range is where any
 * other formula reads one value.
 */
const factorialGuard = (
  args: ReadonlyArray<SpreadsheetFunctionArgument>,
): CanvasSpreadsheetErrorCode | undefined => {
  const arg = args[0] ?? null;
  if (typeof arg !== "object" || arg === null) return factorialRefusal(arg);
  const cells = arg.flat();
  return cells.length === 1 ? factorialRefusal(cells[0] ?? null) : "#VALUE!";
};

/** The library's FACT on the value the guard read: a one-cell range passes its cell, as a reference to that cell does. */
function factorial(value: unknown): unknown {
  if (!Array.isArray(value)) return FACT(value);
  const [row]: ReadonlyArray<unknown> = value;
  return FACT(Array.isArray(row) ? (row[0] ?? null) : null);
}

/** Joined text must fit the result cap; checking first keeps a large range from being joined at all. */
const joinedTextGuard = (
  args: ReadonlyArray<SpreadsheetFunctionArgument>,
): CanvasSpreadsheetErrorCode | undefined =>
  args.reduce<number>((total, arg) => total + textLength(arg), 0) > MAX_RESULT_TEXT
    ? "#VALUE!"
    : undefined;

/**
 * A repeat must fit the result cap before it is built. The count is held to
 * the cap as well: the library builds an array as long as the count, so even
 * empty text repeated a billion times would cost a billion steps. A range's
 * text counts in full, never as an empty scalar.
 */
const repeatGuard = (
  args: ReadonlyArray<SpreadsheetFunctionArgument>,
): CanvasSpreadsheetErrorCode | undefined => {
  const times = scalarNumber(args[1]);
  if (times === undefined || times < 0) return "#VALUE!";
  const count = Math.trunc(times);
  if (count > MAX_RESULT_TEXT) return "#VALUE!";
  const first = args[0];
  return first === undefined || textLength(first) * count > MAX_RESULT_TEXT ? "#VALUE!" : undefined;
};

/** Past this a least common multiple is no longer an exact whole number. */
const MAX_EXACT_INTEGER = 2 ** 53;

function greatestCommonDivisor(left: number, right: number): number {
  let a = left;
  let b = right;
  while (b !== 0) {
    [a, b] = [b, a % b];
  }
  return a;
}

/**
 * The least common multiple, Octant's own: each value truncated to a whole
 * number, a negative one refused, a zero giving zero, and the running
 * multiple built from the greatest common divisor, so its steps grow with the
 * number of digits rather than with the values. A multiple at or past 2^53
 * is no longer exact and reads #NUM!.
 */
function leastCommonMultiple(...args: ReadonlyArray<unknown>): number | Error {
  const values: Array<number> = [];
  for (const arg of args) {
    if (Array.isArray(arg)) {
      // A range arrives as the numbers it holds.
      for (const value of arg) if (typeof value === "number") values.push(value);
    } else if (arg === null || arg === undefined) {
      values.push(0);
    } else if (typeof arg === "number" || typeof arg === "string") {
      const value = scalarNumber(arg);
      if (value === undefined) return new Error("#VALUE!");
      values.push(value);
    } else {
      return new Error("#VALUE!");
    }
  }
  if (values.length === 0) return new Error("#VALUE!");
  let multiple = 1;
  for (const value of values) {
    const whole = Math.trunc(value);
    if (whole < 0) return new Error("#NUM!");
    if (whole === 0) return 0;
    multiple = (multiple / greatestCommonDivisor(multiple, whole)) * whole;
    if (multiple >= MAX_EXACT_INTEGER) return new Error("#NUM!");
  }
  return multiple;
}

/** A scalar an own function received, or `undefined` for a range or anything else. */
function scalarOf(value: unknown): CanvasScalar | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? value
    : undefined;
}

/**
 * SUBSTITUTE, Octant's own. The occurrences of the old text are found left to
 * right from the start of the text, none overlapping another, so the first
 * may sit at its first character. An instance number replaces that
 * occurrence alone and the search stops there; without one, every occurrence
 * is replaced, and a result past the result cap is refused before it is
 * built. Numbers and logical values read as their text.
 */
function substitute(...args: ReadonlyArray<unknown>): string | Error {
  const [text, old, replacement, instance] = args.map(scalarOf);
  if (text === undefined || old === undefined || replacement === undefined) {
    return new Error("#VALUE!");
  }
  const within = scalarText(text);
  const found = scalarText(old);
  const replaced = scalarText(replacement);
  if (args.length > 3) {
    const wanted = instance === undefined ? undefined : scalarNumber(instance);
    if (wanted === undefined || Math.floor(wanted) < 1) return new Error("#VALUE!");
    const nth = Math.floor(wanted);
    if (within === "" || found === "") return within;
    let count = 0;
    for (let at = within.indexOf(found); at !== -1; at = within.indexOf(found, at + found.length)) {
      count += 1;
      if (count === nth) return within.slice(0, at) + replaced + within.slice(at + found.length);
    }
    return within;
  }
  if (within === "" || found === "") return within;
  const positions: Array<number> = [];
  for (let at = within.indexOf(found); at !== -1; at = within.indexOf(found, at + found.length)) {
    positions.push(at);
  }
  const length = within.length + positions.length * (replaced.length - found.length);
  if (length > MAX_RESULT_TEXT) return new Error("#VALUE!");
  let result = "";
  let cursor = 0;
  for (const at of positions) {
    result += within.slice(cursor, at) + replaced;
    cursor = at + found.length;
  }
  return result + within.slice(cursor);
}

/** The most steps each stage of IRR's search takes, each one pass over the cash flows. */
const IRR_NEWTON_STEPS = 64;
const IRR_BISECTION_STEPS = 200;
/**
 * The rates IRR looks between for a change of sign when Newton's method does
 * not settle: from just above -100% to a billion-fold return, closer together
 * near zero, where rates are.
 */
const IRR_LADDER: ReadonlyArray<number> = [
  -0.999999, -0.9999, -0.999, -0.99, -0.95, -0.9, -0.8, -0.7, -0.6, -0.5, -0.4, -0.3, -0.2, -0.1,
  -0.05, 0, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 20, 50, 100, 1e3, 1e4, 1e5, 1e6,
  1e7, 1e8, 1e9,
];

/**
 * IRR, Octant's own: Newton's method from the guess (10% when none is given)
 * for at most 64 steps, then, when that does not settle, bisection for at
 * most 200 steps between the two neighbouring rates of a fixed ladder where
 * the present value changes sign, nearest the guess. Each step is one pass
 * over the cash flows, so the search costs a few hundred passes whatever the
 * guess. Cash flows without both a payment and a receipt, a guess at or
 * below -100% or not finite, and a search that finds no rate read #NUM!.
 */
function internalRateOfReturn(...args: ReadonlyArray<unknown>): number | Error {
  const [values, guessArg] = args;
  const flows: Array<number> = [];
  if (Array.isArray(values)) {
    for (const value of values) if (typeof value === "number") flows.push(value);
  } else {
    const value = scalarNumber(scalarOf(values) ?? undefined);
    if (value === undefined) return new Error("#VALUE!");
    flows.push(value);
  }
  const guessScalar = scalarOf(guessArg);
  if (guessScalar === undefined) return new Error("#VALUE!");
  const guess = guessScalar === null ? 0.1 : scalarNumber(guessScalar);
  if (guess === undefined) return new Error("#VALUE!");
  if (!Number.isFinite(guess) || guess <= -1) return new Error("#NUM!");
  if (!flows.some((flow) => flow > 0) || !flows.some((flow) => flow < 0)) {
    return new Error("#NUM!");
  }
  /** The present value at a rate, and how it changes with the rate. */
  const presentValue = (rate: number): { readonly value: number; readonly slope: number } => {
    const growth = 1 + rate;
    let value = 0;
    let slope = 0;
    let factor = 1;
    for (const [period, flow] of flows.entries()) {
      value += flow / factor;
      slope -= (period * flow) / (factor * growth);
      factor *= growth;
    }
    return { value, slope };
  };
  let rate = guess;
  for (let step = 0; step < IRR_NEWTON_STEPS; step += 1) {
    const { value, slope } = presentValue(rate);
    if (!Number.isFinite(value) || !Number.isFinite(slope) || slope === 0) break;
    let next = rate - value / slope;
    // Below -100% the present value is not defined: go halfway there instead.
    if (!(next > -1)) next = (rate - 1) / 2;
    if (!Number.isFinite(next)) break;
    if (Math.abs(next - rate) <= 1e-12 * Math.max(1, Math.abs(rate))) return next;
    rate = next;
  }
  let bracket: readonly [number, number] | undefined;
  let distance = Number.POSITIVE_INFINITY;
  let previous: { readonly rate: number; readonly value: number } | undefined;
  for (const point of IRR_LADDER) {
    const value = presentValue(point).value;
    if (!Number.isFinite(value)) continue;
    if (value === 0) return point;
    if (previous !== undefined && Math.sign(previous.value) !== Math.sign(value)) {
      const away =
        guess < previous.rate ? previous.rate - guess : guess > point ? guess - point : 0;
      if (away < distance) {
        distance = away;
        bracket = [previous.rate, point];
      }
    }
    previous = { rate: point, value };
  }
  if (bracket === undefined) return new Error("#NUM!");
  let [low, high] = bracket;
  const lowSign = Math.sign(presentValue(low).value);
  for (let step = 0; step < IRR_BISECTION_STEPS; step += 1) {
    const middle = (low + high) / 2;
    if (middle === low || middle === high) break;
    const value = presentValue(middle).value;
    if (value === 0) return middle;
    if (Math.sign(value) === lowSign) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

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
  ["LCM", adopt(leastCommonMultiple, "numbers", 1, ANY)],
  ["EVEN", adopt(EVEN, "numbers", 1, 1)],
  ["ODD", adopt(ODD, "numbers", 1, 1)],
  ["FACT", adopt(factorial, "values", 1, 1, { guard: factorialGuard })],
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
  ["SUBSTITUTE", adopt(substitute, "values", 3, 4)],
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
  ["IRR", adopt(internalRateOfReturn, "numbers", 1, 2)],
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
