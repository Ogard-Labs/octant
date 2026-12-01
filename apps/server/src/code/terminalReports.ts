/**
 * Whether a write to a shell is nothing but a terminal's own answers to a
 * program's questions: where the cursor is, which terminal this is, what a
 * colour or a mode is set to, whether the view has focus. A terminal view
 * sends those by itself, as typed input, with nobody at the keys.
 *
 * A shell shown on several of the person's windows and devices is asked once
 * and answered by every view, so the host tells an answer from typing here:
 * a shell must get one answer, and a view that is only watching must not take
 * the shell's size by answering. (Observed with one shell shown on a window
 * and a phone: the phone's answer to a prompt's cursor question resized the
 * shell to the phone, and the program read the second answer as keys.)
 */
export function isTerminalReport(data: string): boolean {
  return data !== "" && ONLY_REPORTS.test(data) && !MODIFIED_F3.test(data);
}

const ESC = "\\u001b";
const REPORTS = [
  // Cursor position, device status, device attributes, mode and window reports.
  `${ESC}\\[[?>=]?[0-9;:]*(?:\\$y|[cRnt])`,
  // A keyboard-protocol query's answer, which always carries the question mark.
  `${ESC}\\[\\?[0-9;:]*u`,
  // Focus gained and lost.
  `${ESC}\\[[IO]`,
  // Device control strings: terminal name and version, settings, capabilities.
  `${ESC}P[^${ESC}]*${ESC}\\\\`,
  // Colour and clipboard answers.
  `${ESC}\\][0-9]+;[^\\u0007${ESC}]*(?:\\u0007|${ESC}\\\\)`,
];
const ONLY_REPORTS = new RegExp(`^(?:${REPORTS.join("|")})+$`, "u");
/**
 * Shift, Alt or Control with F3 is sent as a cursor report for row 1 would be.
 * A key must never be dropped, so that one shape counts as typing.
 */
const MODIFIED_F3 = new RegExp(`^${ESC}\\[1;[2-8]R$`, "u");
