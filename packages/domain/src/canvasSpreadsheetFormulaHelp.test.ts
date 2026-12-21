import { describe, expect, it } from "vitest";
import {
  applySpreadsheetFormulaCompletion,
  spreadsheetFormulaCallAt,
  spreadsheetFormulaCompletion,
  spreadsheetFormulaReads,
  spreadsheetFunctionArguments,
} from "./canvasSpreadsheetFormulaHelp";

describe("formula completion", () => {
  it("offers the functions a typed name may become, and takes one with its parenthesis", () => {
    const text = "=1+sumi";
    const completion = spreadsheetFormulaCompletion(text, text.length);
    expect(completion).toEqual({ start: 3, end: 7, names: ["SUMIF", "SUMIFS"] });
    if (completion === undefined) throw new Error("expected a completion");
    expect(applySpreadsheetFormulaCompletion(text, completion, "SUMIF")).toEqual({
      text: "=1+SUMIF(",
      caret: 9,
    });
  });

  it("offers nothing outside a formula, inside a string, or for a word that reads as a cell", () => {
    expect(spreadsheetFormulaCompletion("sum", 3)).toBeUndefined();
    expect(spreadsheetFormulaCompletion('=CONCAT("su', 11)).toBeUndefined();
    expect(spreadsheetFormulaCompletion("=B12", 4)).toBeUndefined();
    expect(spreadsheetFormulaCompletion("=ZZZQ", 5)).toBeUndefined();
  });

  it("names the innermost call the caret is in, and its arguments", () => {
    const text = "=IF(SUM(A1:A3)>2, ROUND(";
    expect(spreadsheetFormulaCallAt(text, text.length)).toBe("ROUND");
    expect(spreadsheetFormulaCallAt("=IF(SUM(A1:A3)>2", 16)).toBe("IF");
    expect(spreadsheetFunctionArguments("ROUND")).toBe("ROUND(number, [digits])");
    // An adopted function is shown by the bounds the evaluator holds it to.
    expect(spreadsheetFunctionArguments("TRUNC")).toBe("TRUNC(1 to 2 arguments)");
    expect(spreadsheetFunctionArguments("SQRT")).toBe("SQRT(1 argument)");
    expect(spreadsheetFunctionArguments("PRODUCT")).toBe("PRODUCT(1 or more arguments)");
    expect(spreadsheetFunctionArguments("PI")).toBe("PI()");
  });
});

describe("cells a formula reads", () => {
  it("reads cells and ranges on its own sheet, and leaves out other sheets, strings, and names", () => {
    expect(spreadsheetFormulaReads('=SUM(A1:B3)+$C$2*Plan!D4+LOG10(E5)&"F6"')).toEqual([
      { top: 0, left: 0, bottom: 2, right: 1 },
      { top: 1, left: 2, bottom: 1, right: 2 },
      { top: 4, left: 4, bottom: 4, right: 4 },
    ]);
    expect(spreadsheetFormulaReads("12")).toEqual([]);
  });
});
