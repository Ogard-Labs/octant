import type { EditorColorProjection } from "@octant/theme/editor-colors";
import {
  coloredLines,
  readColorizedCache,
  writeColorizedCache,
  type ColoredRun,
} from "../transcript/colorizedCode";

/**
 * A fenced block in the composer, coloured as a reply's code block is: by the
 * editor's engine, loaded on demand, and cached for each set of colours. A
 * fence longer than this shows uncoloured; one longer than the pause bound
 * recolours only once typing pauses. Neither bound refuses anything.
 */
export const MAX_COLORED_FENCE = 20_000;
export const PAUSED_FENCE = 2_000;
export const COLOR_PAUSE_MS = 300;

let pending: ReturnType<typeof setTimeout> | undefined;
/** Long fences waiting for the pause, with when each was last asked for. */
const waiting = new Map<string, { readonly at: number; readonly run: () => void }>();
let pauseStarted = 0;
const asked = new Set<string>();

/**
 * The fence's lines in colour when they are ready for exactly this code; else
 * `undefined`, and the colouring starts, calling `ready` when it lands. A
 * language the editor does not know, or an engine that fails to load, stays
 * uncoloured.
 */
export function fenceColors(
  code: string,
  language: string,
  colors: EditorColorProjection,
  ready: () => void,
): ReadonlyArray<ReadonlyArray<ColoredRun>> | undefined {
  if (language === "" || code.length === 0 || code.length > MAX_COLORED_FENCE) return undefined;
  const key = `${language}\0${code}`;
  const hit = readColorizedCache(colors, key);
  if (hit !== undefined) return matchesLines(hit, code) ? hit : undefined;
  if (asked.has(key)) return undefined;
  const run = () => {
    asked.add(key);
    void import("../code/monacoRuntime")
      .then((runtime) => runtime.colorizeCode(code, language, colors))
      .then((html) => {
        if (html === undefined) return;
        writeColorizedCache(colors, key, coloredLines(html));
        ready();
      })
      .catch(() => undefined)
      .finally(() => asked.delete(key));
  };
  if (code.length <= PAUSED_FENCE) {
    run();
    return undefined;
  }
  // Every redraw asks again for the fences it shows, so once typing pauses
  // only the fences of the last redraw are coloured, not each version typed.
  const now = Date.now();
  if (pending !== undefined) clearTimeout(pending);
  if (now - pauseStarted > 50) pauseStarted = now;
  waiting.set(key, { at: now, run });
  pending = setTimeout(() => {
    pending = undefined;
    const latest = [...waiting.values()].filter((entry) => entry.at >= pauseStarted);
    waiting.clear();
    for (const entry of latest) entry.run();
  }, COLOR_PAUSE_MS);
  return undefined;
}

/** Colours are used only when their text is the code's, line for line. */
function matchesLines(lines: ReadonlyArray<ReadonlyArray<ColoredRun>>, code: string): boolean {
  const codeLines = code.split("\n");
  if (lines.length !== codeLines.length) return false;
  return lines.every((line, index) => line.map((run) => run.text).join("") === codeLines[index]);
}
