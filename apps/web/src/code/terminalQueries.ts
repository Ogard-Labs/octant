/**
 * A shell's past output with the questions to the terminal taken out: where
 * the cursor is, which terminal this is and its version, what a mode, a
 * setting, a colour or the window size is. The terminal engine answers each
 * question it draws by sending the answer to the shell as typed input, so a
 * view that draws output again from the start would answer, long after,
 * questions asked of whoever was watching then; the program reads those late
 * answers as keys. Every other sequence and all text are left as they are,
 * and so is a sequence cut off at the end of the text, since only what
 * completes it says whether it draws or asks.
 */
export function withoutTerminalQueries(text: string): string {
  if (!text.includes("\u001b")) return text;
  return text.replace(
    SEQUENCE,
    (
      sequence: string,
      csiParameters: string | undefined,
      csiIntermediates: string | undefined,
      csiFinal: string | undefined,
      osc: string | undefined,
      dcs: string | undefined,
    ) =>
      (csiFinal !== undefined &&
        isCsiQuery(csiParameters ?? "", csiIntermediates ?? "", csiFinal)) ||
      (osc !== undefined && isColourQuery(osc)) ||
      (dcs !== undefined && DCS_QUERY.test(dcs))
        ? ""
        : sequence,
  );
}

/**
 * One whole control sequence, matched from its start so a question is never
 * found inside another sequence's text (a title that reads `[6n`):
 * CSI parameters, intermediates and final byte; an OSC string; or a device
 * control string, each string ending in BEL or ST.
 */
const ESC = "\\u001b";
const SEQUENCE = new RegExp(
  [
    `${ESC}\\[([0-?]*)([ -/]*)([@-~])`,
    `${ESC}\\]([^\\u0007${ESC}]*)(?:\\u0007|${ESC}\\\\)`,
    `${ESC}P([^\\u0007${ESC}]*)(?:\\u0007|${ESC}\\\\)`,
  ].join("|"),
  "gu",
);

/** Report requests to the window: its state, place and size, the cell size, the title. */
const WINDOW_REPORTS = new Set(["11", "13", "14", "15", "16", "18", "19", "20", "21"]);

function isCsiQuery(parameters: string, intermediates: string, final: string): boolean {
  if (intermediates === "$") {
    // Mode report request, ANSI or private.
    return final === "p" && /^\??[0-9;]*$/u.test(parameters);
  }
  if (intermediates !== "") return false;
  switch (final) {
    case "c":
      // Primary, secondary and tertiary device attributes.
      return /^[>=]?0?$/u.test(parameters);
    case "n":
      // Device status and cursor position.
      return /^\??[0-9;]*$/u.test(parameters);
    case "t":
      return WINDOW_REPORTS.has(parameters.split(";")[0] ?? "");
    case "q":
      // Terminal name and version.
      return /^>0?$/u.test(parameters);
    case "u":
      // The keyboard protocol's flags; `CSI u` alone restores the cursor.
      return parameters === "?";
    default:
      return false;
  }
}

/**
 * A palette or dynamic colour query with every colour asked (`4;1;?`,
 * `10;?;?`). One that also sets a colour stays whole, since dropping it would
 * lose the colour it sets.
 */
function isColourQuery(payload: string): boolean {
  const [command, ...fields] = payload.split(";");
  if (command === "4") {
    return (
      fields.length > 0 &&
      fields.length % 2 === 0 &&
      fields.every((field, index) => index % 2 === 0 || field === "?")
    );
  }
  return (
    command !== undefined &&
    /^1[0-9]$/u.test(command) &&
    fields.length > 0 &&
    fields.every((field) => field === "?")
  );
}

/** A setting (`$q`) or capability (`+q`) request. */
const DCS_QUERY = /^[0-9;]*[$+]q/u;
