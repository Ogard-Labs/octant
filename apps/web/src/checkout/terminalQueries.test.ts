import { describe, expect, it } from "vitest";
import { withoutTerminalQueries } from "./terminalQueries";

const ESC = "\u001b";
const BEL = "\u0007";
const ST = `${ESC}\\`;

describe("withoutTerminalQueries", () => {
  it("removes every question the terminal would answer and keeps the text around them", () => {
    const questions = [
      // Device attributes: primary, secondary, tertiary.
      `${ESC}[c`,
      `${ESC}[0c`,
      `${ESC}[>c`,
      `${ESC}[>0c`,
      `${ESC}[=c`,
      // Device status and cursor position.
      `${ESC}[5n`,
      `${ESC}[6n`,
      `${ESC}[?6n`,
      // Mode reports.
      `${ESC}[4$p`,
      `${ESC}[?2004$p`,
      // Window and cell size reports.
      `${ESC}[11t`,
      `${ESC}[14t`,
      `${ESC}[14;2t`,
      `${ESC}[16t`,
      `${ESC}[18t`,
      `${ESC}[21t`,
      // Terminal name and version, keyboard protocol.
      `${ESC}[>q`,
      `${ESC}[>0q`,
      `${ESC}[?u`,
      // Setting and capability requests.
      `${ESC}P$qm${ST}`,
      `${ESC}P$q"p${BEL}`,
      `${ESC}P+q544e${ST}`,
      // Colour queries.
      `${ESC}]10;?${BEL}`,
      `${ESC}]11;?${ST}`,
      `${ESC}]10;?;?${BEL}`,
      `${ESC}]4;1;?${ST}`,
      `${ESC}]4;1;?;2;?${BEL}`,
    ];
    for (const question of questions) {
      expect(withoutTerminalQueries(`fish ${question}~ $ `)).toBe("fish ~ $ ");
    }
    expect(withoutTerminalQueries(questions.join("% "))).toBe("% ".repeat(questions.length - 1));
  });

  it("leaves every drawing sequence and all text unchanged", () => {
    const drawing = [
      "plain text, [6n and ]10;? without an escape",
      `${ESC}[1;31mred${ESC}[0m`,
      `${ESC}[2;3H${ESC}[2J${ESC}[K`,
      `${ESC}[?25l${ESC}[?1049h${ESC}[?2004h`,
      // Cursor shape, cursor restore, keyboard-protocol push and pop.
      `${ESC}[2 q${ESC}[6 q${ESC}[u${ESC}[>1u${ESC}[<u${ESC}[=1;1u`,
      // Resize and title stack, which a program sets rather than asks.
      `${ESC}[8;24;80t${ESC}[22;0t${ESC}[23;0t`,
      // Titles, links and colours a program sets.
      `${ESC}]0;build ?${BEL}${ESC}]2;[6n${ST}`,
      `${ESC}]8;;https://example.com${ST}link${ESC}]8;;${ST}`,
      `${ESC}]10;#ffffff${BEL}${ESC}]4;1;rgb:ff/00/00${ST}`,
      // A colour set alongside a query still sets a colour, so it stays whole.
      `${ESC}]4;1;?;2;red${BEL}${ESC}]10;red;?${BEL}`,
      // A picture drawn by a device control string.
      `${ESC}Pq#0;2;0;0;0#0~~~~${ST}`,
    ];
    for (const text of drawing) {
      expect(withoutTerminalQueries(text)).toBe(text);
    }
  });

  it("keeps a sequence cut off at the end, since what completes it decides whether it asks or draws", () => {
    for (const cut of [`${ESC}`, `${ESC}[`, `${ESC}[6`, `${ESC}]11;?`, `${ESC}P$qm`, `${ESC}[?`]) {
      expect(withoutTerminalQueries(`% ${ESC}[6n${cut}`)).toBe(`% ${cut}`);
    }
  });
});
