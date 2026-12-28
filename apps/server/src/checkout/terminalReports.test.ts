import { describe, expect, it } from "vitest";
import { isTerminalReport } from "./terminalReports";

const ESC = "\u001b";

describe("telling a terminal's own answers from typing", () => {
  it.each([
    ["a cursor position", `${ESC}[12;40R`],
    ["a device status", `${ESC}[0n`],
    ["the terminal's attributes", `${ESC}[?62;4;22c`],
    ["the terminal's version", `${ESC}[>0;276;0c`],
    ["a mode's state", `${ESC}[?2026;2$y`],
    ["the window's size", `${ESC}[8;40;120t`],
    ["a keyboard-protocol query", `${ESC}[?1u`],
    ["focus gained", `${ESC}[I`],
    ["the terminal's name", `${ESC}P>|xterm.js(5.5.0)${ESC}\\`],
    [
      "a colour, ended either way",
      `${ESC}]11;rgb:1111/2222/3333\u0007${ESC}]10;rgb:ffff/ffff/ffff${ESC}\\`,
    ],
    ["several answers at once", `${ESC}[12;1R${ESC}[?62;4c`],
  ])("counts %s as an answer", (_, data) => {
    expect(isTerminalReport(data)).toBe(true);
  });

  it.each([
    ["a letter", "l"],
    ["Return", "\r"],
    ["an arrow key", `${ESC}[A`],
    ["Control-C", "\u0003"],
    ["a key under the keyboard protocol", `${ESC}[97;5u`],
    ["Shift+F3, which is shaped like a cursor report", `${ESC}[1;2R`],
    ["a mouse press", `${ESC}[<0;10;5M`],
    ["a paste", `${ESC}[200~ls${ESC}[201~`],
    ["an answer followed by a key", `${ESC}[12;1Rl`],
    ["nothing", ""],
  ])("counts %s as typing", (_, data) => {
    expect(isTerminalReport(data)).toBe(false);
  });
});
