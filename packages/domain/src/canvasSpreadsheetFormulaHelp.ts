import { SUPPORTED_SPREADSHEET_FUNCTIONS, parseRangeRef } from "./canvasSpreadsheetFormula";
import { adoptedSpreadsheetFunctionArity } from "./canvasSpreadsheetFunctions";
import type { SpreadsheetCellRange } from "./canvasSpreadsheetSheetTools";

/**
 * What the formula bar offers while a formula is typed: the functions whose
 * names start with what is typed, the arguments of the function the caret is
 * in, and the cells the formula reads, so the grid can outline them. All of
 * it reads the text alone and changes nothing.
 */

/** The function names a typed prefix completes to, and the span they replace. */
export interface SpreadsheetFormulaCompletion {
  readonly start: number;
  readonly end: number;
  readonly names: ReadonlyArray<string>;
}

/** How many names the bar lists at once. */
export const SPREADSHEET_FORMULA_COMPLETION_LIMIT = 8;

const NAME_TAIL = /(^|[=(,+\-*/^&<>:\s])([A-Za-z][A-Za-z0-9.]*)$/;

/**
 * The functions the name being typed before the caret may become, in
 * alphabetical order. Nothing is offered outside a formula, inside a quoted
 * string, or where the word already reads as a cell, such as `B12`.
 */
export function spreadsheetFormulaCompletion(
  text: string,
  caret: number,
): SpreadsheetFormulaCompletion | undefined {
  if (!text.startsWith("=") || caret < 1 || caret > text.length) return undefined;
  const before = text.slice(0, caret);
  if (insideString(before)) return undefined;
  const match = NAME_TAIL.exec(before);
  const word = match?.[2];
  if (match === null || word === undefined) return undefined;
  if (/^\$?[A-Za-z]{1,3}\$?\d+$/.test(word)) return undefined;
  if (/^[A-Za-z0-9.]/.test(text.slice(caret, caret + 1))) return undefined;
  const prefix = word.toUpperCase();
  const names = [...SUPPORTED_SPREADSHEET_FUNCTIONS]
    .filter((name) => name.startsWith(prefix))
    .sort()
    .slice(0, SPREADSHEET_FORMULA_COMPLETION_LIMIT);
  if (names.length === 0) return undefined;
  return { start: caret - word.length, end: caret, names };
}

/** The text with a completion taken: the name and its opening parenthesis. */
export function applySpreadsheetFormulaCompletion(
  text: string,
  completion: SpreadsheetFormulaCompletion,
  name: string,
): { readonly text: string; readonly caret: number } {
  const inserted = `${name}(`;
  const nextIsParen = text.slice(completion.end, completion.end + 1) === "(";
  const written = nextIsParen ? name : inserted;
  return {
    text: `${text.slice(0, completion.start)}${written}${text.slice(completion.end)}`,
    caret: completion.start + written.length + (nextIsParen ? 1 : 0),
  };
}

/** The innermost function call whose parentheses hold the caret, by name. */
export function spreadsheetFormulaCallAt(text: string, caret: number): string | undefined {
  if (!text.startsWith("=")) return undefined;
  const open: Array<string | undefined> = [];
  let quoted = false;
  for (let index = 0; index < Math.min(caret, text.length); index += 1) {
    const char = text[index];
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === "(") {
      const name = /([A-Za-z][A-Za-z0-9.]*)$/.exec(text.slice(0, index))?.[1];
      open.push(name?.toUpperCase());
    } else if (char === ")") {
      open.pop();
    }
  }
  const name = open[open.length - 1];
  return name !== undefined && SUPPORTED_SPREADSHEET_FUNCTIONS.has(name) ? name : undefined;
}

/**
 * The host's own functions, with their arguments named as a spreadsheet
 * names them. A bracketed argument may be left out.
 */
const HOST_FUNCTION_ARGUMENTS: ReadonlyMap<string, string> = new Map([
  ["SUM", "number1, [number2], …"],
  ["AVERAGE", "number1, [number2], …"],
  ["MIN", "number1, [number2], …"],
  ["MAX", "number1, [number2], …"],
  ["COUNT", "value1, [value2], …"],
  ["COUNTA", "value1, [value2], …"],
  ["ROUND", "number, [digits]"],
  ["FLOOR", "number, [significance]"],
  ["CEILING", "number, [significance]"],
  ["ABS", "number"],
  ["POWER", "number, power"],
  ["MOD", "number, divisor"],
  ["IF", "test, if_true, [if_false]"],
  ["IFERROR", "value, if_error"],
  ["AND", "test1, [test2], …"],
  ["OR", "test1, [test2], …"],
  ["NOT", "test"],
  ["SUMIF", "range, criterion, [sum_range]"],
  ["COUNTIF", "range, criterion"],
  ["AVERAGEIF", "range, criterion, [average_range]"],
  ["INDEX", "range, row, [column]"],
  ["MATCH", "value, range, [match_type]"],
  ["VLOOKUP", "value, range, column, [approximate]"],
  ["XLOOKUP", "value, lookup_range, return_range, [if_not_found]"],
  ["CONCAT", "text1, [text2], …"],
  ["LEN", "text"],
  ["LEFT", "text, [count]"],
  ["RIGHT", "text, [count]"],
  ["TRIM", "text"],
  ["IFNA", "value, if_na"],
  ["IFS", "test1, value1, [test2, value2], …"],
  ["SWITCH", "value, case1, result1, [case2, result2], …, [default]"],
  ["CHOOSE", "index, value1, [value2], …"],
  ["DAYS", "end_date, start_date"],
  ["COMBIN", "number, chosen"],
]);

/**
 * A function's arguments as the bar shows them: named for the host's own
 * functions, and counted for the ones adopted from formula.js, whose
 * declared bounds the evaluator holds them to.
 */
export function spreadsheetFunctionArguments(name: string): string | undefined {
  const named = HOST_FUNCTION_ARGUMENTS.get(name);
  if (named !== undefined) return `${name}(${named})`;
  const arity = adoptedSpreadsheetFunctionArity(name);
  if (arity === undefined) return undefined;
  const [minimum, maximum] = arity;
  const count =
    minimum === maximum
      ? `${String(minimum)} ${minimum === 1 ? "argument" : "arguments"}`
      : maximum === Number.POSITIVE_INFINITY
        ? `${String(minimum)} or more arguments`
        : `${String(minimum)} to ${String(maximum)} arguments`;
  return minimum === 0 && maximum === 0 ? `${name}()` : `${name}(${count})`;
}

const REFERENCE =
  /(^|[^A-Za-z0-9_!$.'"])(\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?)(?![A-Za-z0-9_(!])/g;

const NAME = /(^|[^A-Za-z0-9_!$.'"])([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_(!.])/g;

/**
 * The cells a formula reads on its own sheet, as rectangles counted from 0.
 * A reference to another sheet, or inside a quoted string, is left out.
 * `names` maps each name of a range on the same sheet, in lower case, to its
 * range, so a name the formula reads is outlined as its range is.
 */
export function spreadsheetFormulaReads(
  formula: string,
  names: ReadonlyMap<string, string> = new Map(),
): ReadonlyArray<SpreadsheetCellRange> {
  if (!formula.startsWith("=")) return [];
  const text = formula.replace(/"[^"]*"?/g, (quoted) => " ".repeat(quoted.length));
  const references = [...text.matchAll(REFERENCE)].flatMap((match) =>
    match[2] === undefined ? [] : [match[2]],
  );
  const named =
    names.size === 0
      ? []
      : [...text.matchAll(NAME)].flatMap((match) => {
          const range = match[2] === undefined ? undefined : names.get(match[2].toLowerCase());
          return range === undefined ? [] : [range];
        });
  const reads: SpreadsheetCellRange[] = [];
  for (const reference of [...references, ...named]) {
    const parsed = parseRangeRef(reference);
    if (parsed === undefined) continue;
    reads.push({
      top: parsed.startRow,
      left: parsed.startCol,
      bottom: parsed.endRow,
      right: parsed.endCol,
    });
  }
  return reads;
}

function insideString(text: string): boolean {
  let quoted = false;
  for (const char of text) if (char === '"') quoted = !quoted;
  return quoted;
}
