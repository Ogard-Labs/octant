import type { EditorColorProjection } from "@octant/theme/editor-colors";

/**
 * Code in the Files editor's syntax colours, shared by a reply's code block
 * and a fenced block in the composer: the editor's colorized HTML read back as
 * lines of runs, and a small cache of them for each set of colours.
 */

export interface ColoredRun {
  readonly className: string;
  readonly text: string;
}

const MAX_COLORIZED_CACHE = 128;
const colorizedCacheByTheme = new WeakMap<
  EditorColorProjection,
  Map<string, ReadonlyArray<ReadonlyArray<ColoredRun>>>
>();

export function readColorizedCache(
  colors: EditorColorProjection,
  key: string,
): ReadonlyArray<ReadonlyArray<ColoredRun>> | undefined {
  const bucket = colorizedCacheByTheme.get(colors);
  const hit = bucket?.get(key);
  if (bucket !== undefined && hit !== undefined) {
    bucket.delete(key);
    bucket.set(key, hit);
  }
  return hit;
}

export function writeColorizedCache(
  colors: EditorColorProjection,
  key: string,
  lines: ReadonlyArray<ReadonlyArray<ColoredRun>>,
): void {
  let bucket = colorizedCacheByTheme.get(colors);
  if (bucket === undefined) {
    bucket = new Map();
    colorizedCacheByTheme.set(colors, bucket);
  }
  bucket.delete(key);
  bucket.set(key, lines);
  while (bucket.size > MAX_COLORIZED_CACHE) {
    const oldest = bucket.keys().next().value;
    if (oldest === undefined) break;
    bucket.delete(oldest);
  }
}

export /** Monaco's colorized HTML as lines of runs: its `<br>` ends a line, a `mtkN` span is a run. */
function coloredLines(html: string): ReadonlyArray<ReadonlyArray<ColoredRun>> {
  const root = new DOMParser().parseFromString(html, "text/html").body;
  const lines: Array<Array<ColoredRun>> = [[]];
  const visit = (node: Node, className: string) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeName === "BR") {
        lines.push([]);
      } else if (child.nodeType === Node.TEXT_NODE) {
        // Monaco draws spaces as no-break spaces so they keep their width.
        const text = (child.textContent ?? "").replaceAll("\u00a0", " ");
        if (text.length > 0) lines[lines.length - 1]?.push({ className, text });
      } else if (child instanceof Element) {
        const token = Array.from(child.classList).filter((name) => /^mtk[0-9a-z]+$/.test(name));
        visit(child, token.length === 0 ? className : token.join(" "));
      }
    }
  };
  visit(root, "");
  // The colorizer ends the last line with a break of its own.
  if (lines.length > 1 && lines[lines.length - 1]?.length === 0) lines.pop();
  return lines;
}
