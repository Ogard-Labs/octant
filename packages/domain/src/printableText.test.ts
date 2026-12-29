import { describe, expect, it } from "vitest";
import { printableText } from "./printableText";

describe("Text that draws as it reads", () => {
  it.each([
    ["a direction mark", "cat a\u202etxt.sh", "cat a\\u202etxt.sh"],
    ["an Arabic letter mark", "rm a\u061cb", "rm a\\u061cb"],
    ["a carriage return", "npm test\rls", "npm test\\u000dls"],
    ["an escape sequence", "npm test\u001b[2Kls", "npm test\\u001b[2Kls"],
    ["a space nobody sees", "r\u200bm -rf a", "r\\u200bm -rf a"],
    ["a line break only some programs draw", "ls\u2028rm a", "ls\\u2028rm a"],
    ["the line break of another system", "cd app\r\nnpm test", "cd app\nnpm test"],
  ])("writes out %s", (_name, text, shown) => {
    expect(printableText(text)).toBe(shown);
    // Written out once, it holds nothing more to write out.
    expect(printableText(shown)).toBe(shown);
  });

  it("leaves line breaks, tabs and other languages alone", () => {
    const text = "cat <<'EOF'\n\tblåbær — 你好 👩‍👩‍👧\nEOF";
    expect(printableText(text)).toBe(text);
  });
});
