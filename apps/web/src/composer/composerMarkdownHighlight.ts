import type { EditorColorProjection } from "@octant/theme/editor-colors";
import { coloredLines, type ColoredRun } from "../transcript/colorizedCode";

/**
 * A fenced block in the composer, coloured as a reply's code block is: by the
 * editor's engine, loaded on demand, and kept for each set of colours. A
 * fence longer than this shows uncoloured; one longer than the pause bound
 * recolours only once typing pauses. Neither bound refuses anything.
 */
export const MAX_COLORED_FENCE = 20_000;
export const PAUSED_FENCE = 2_000;
export const COLOR_PAUSE_MS = 300;

/** One line's coloured runs, or `undefined` for a line drawn plain until its colours land. */
export type FenceLineColors = ReadonlyArray<ColoredRun> | undefined;

/**
 * The composer keeps its own colourings, apart from the transcript's small
 * cache: each colouring that lands redraws the prompt, and a redraw that found
 * its fences evicted again would ask for them again without end.
 */
const MAX_KEPT = 1_024;
const kept = new WeakMap<
  EditorColorProjection,
  Map<string, ReadonlyArray<ReadonlyArray<ColoredRun>>>
>();
/** The last colouring of each language, line by line, so lines not being typed in keep their colours. */
const recentLines = new WeakMap<
  EditorColorProjection,
  Map<string, ReadonlyMap<string, ReadonlyArray<ColoredRun>>>
>();

let pending: ReturnType<typeof setTimeout> | undefined;
/** Long fences waiting for the pause, with when each was last asked for. */
const waiting = new Map<string, { readonly at: number; readonly run: () => void }>();
let pauseStarted = 0;
const asked = new Set<string>();

function keptFor(colors: EditorColorProjection) {
  let bucket = kept.get(colors);
  if (bucket === undefined) {
    bucket = new Map();
    kept.set(colors, bucket);
  }
  return bucket;
}

/**
 * The fence's lines in colour, as far as they are known for exactly this
 * code: a line whose text was coloured before keeps those colours while the
 * line being typed waits. A missing colouring starts, calling `ready` when it
 * lands. A language the editor does not know, or an engine that fails to
 * load, stays uncoloured.
 */
export function fenceColors(
  code: string,
  language: string,
  colors: EditorColorProjection,
  ready: () => void,
): ReadonlyArray<FenceLineColors> | undefined {
  if (language === "" || code.length === 0 || code.length > MAX_COLORED_FENCE) return undefined;
  const key = `${language}\0${code}`;
  const bucket = keptFor(colors);
  const hit = bucket.get(key);
  if (hit !== undefined) {
    bucket.delete(key);
    bucket.set(key, hit);
    return hit;
  }
  if (!asked.has(key)) request(key, code, language, colors, ready);
  const recent = recentLines.get(colors)?.get(language);
  if (recent === undefined) return undefined;
  return code.split("\n").map((line) => recent.get(line));
}

function request(
  key: string,
  code: string,
  language: string,
  colors: EditorColorProjection,
  ready: () => void,
): void {
  const run = () => {
    asked.add(key);
    // The engine draws a tab as spaces, so it colours the code with each tab
    // as one space, and the runs are laid back onto the code by length.
    void import("../checkout/monacoRuntime")
      .then((runtime) => runtime.colorizeCode(code.replaceAll("\t", " "), language, colors))
      .then((html) => {
        if (html === undefined) return;
        const lines = onto(coloredLines(html), code);
        if (lines === undefined) return;
        const bucket = keptFor(colors);
        bucket.set(key, lines);
        while (bucket.size > MAX_KEPT) {
          const oldest = bucket.keys().next().value;
          if (oldest === undefined) break;
          bucket.delete(oldest);
        }
        let byLanguage = recentLines.get(colors);
        if (byLanguage === undefined) {
          byLanguage = new Map();
          recentLines.set(colors, byLanguage);
        }
        const codeLines = code.split("\n");
        byLanguage.set(
          language,
          new Map(lines.map((line, index) => [codeLines[index] ?? "", line] as const)),
        );
        ready();
      })
      .catch(() => undefined)
      .finally(() => asked.delete(key));
  };
  if (code.length <= PAUSED_FENCE) {
    run();
    return;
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
}

/**
 * The coloured runs laid onto the code's own text, line for line and by
 * length; `undefined` when their shape is not the code's.
 */
function onto(
  lines: ReadonlyArray<ReadonlyArray<ColoredRun>>,
  code: string,
): ReadonlyArray<ReadonlyArray<ColoredRun>> | undefined {
  const codeLines = code.split("\n");
  // The colorizer drops an empty last line.
  const shaped =
    lines.length + 1 === codeLines.length && codeLines.at(-1) === "" ? [...lines, []] : lines;
  if (shaped.length !== codeLines.length) return undefined;
  const out: Array<ReadonlyArray<ColoredRun>> = [];
  for (const [index, line] of shaped.entries()) {
    const text = codeLines[index] ?? "";
    let at = 0;
    const runs: Array<ColoredRun> = [];
    for (const run of line) {
      runs.push({ className: run.className, text: text.slice(at, at + run.text.length) });
      at += run.text.length;
    }
    if (at !== text.length) return undefined;
    out.push(runs);
  }
  return out;
}
