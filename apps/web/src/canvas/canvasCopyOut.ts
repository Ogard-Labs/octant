/**
 * Copying a block out of the Canvas: its readings as a Markdown table, and a
 * picture as a PNG. Both copy what the reader sees (a filtered table copies the
 * rows it shows), and both stay silent when the host offers no clipboard,
 * returning false rather than claiming a copy.
 */

/** Cells the reader does not read as data: the comment column and hidden labels. */
const SKIPPED_CELL = ".canvas-block__table-comment";

/**
 * A cell's text on one line, a backslash and then a pipe escaped, so the cell
 * reads back as written and never ends its column early. Whitespace, tabs and
 * line breaks included, folds to one space, so every line of the table begins
 * with its pipe: pasted into a spreadsheet, no line starts as a formula.
 */
function cellText(cell: Element): string {
  return (cell.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|");
}

function rowCells(row: HTMLTableRowElement): ReadonlyArray<string> {
  return [...row.cells].filter((cell) => !cell.matches(SKIPPED_CELL)).map(cellText);
}

/**
 * A drawn table as a Markdown table: its header row, a rule, then every body
 * row, each cell's text as drawn with a pipe escaped. A table with no header
 * row takes its first row as the header. Empty when it has no rows.
 */
export function canvasTableMarkdown(table: HTMLTableElement): string {
  const rows = [...table.rows];
  const headRow = table.tHead?.rows[0] ?? rows[0];
  if (headRow === undefined) return "";
  const head = rowCells(headRow);
  const width = head.length;
  if (width === 0) return "";
  const line = (cells: ReadonlyArray<string>) => {
    const padded = Array.from({ length: width }, (_unused, index) => cells[index] ?? "");
    return `| ${padded.join(" | ")} |`;
  };
  const body = rows.filter((row) => row !== headRow && row.parentElement !== table.tHead);
  return [line(head), line(head.map(() => "---")), ...body.map((row) => line(rowCells(row)))].join(
    "\n",
  );
}

/** `root` when it is a table, else every table under it, each as Markdown, a blank line between. */
export function canvasReadingsMarkdown(root: ParentNode): string {
  const tables = root instanceof HTMLTableElement ? [root] : [...root.querySelectorAll("table")];
  return tables
    .map(canvasTableMarkdown)
    .filter((markdown) => markdown !== "")
    .join("\n\n");
}

/** Writes text to the clipboard; false when the host offers none or refuses. */
export async function copyCanvasText(value: string): Promise<boolean> {
  const clipboard = globalThis.navigator?.clipboard;
  if (typeof clipboard?.writeText !== "function") return false;
  try {
    await clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

/** The drawn properties a picture keeps when it leaves its stylesheet. */
const PICTURE_PROPERTIES = [
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-opacity",
  "paint-order",
  "opacity",
  "font-family",
  "font-size",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
] as const;

/**
 * An SVG picture as standalone markup: every element's drawn colours, strokes,
 * and type written onto it from the page's computed style, since the copy no
 * longer has the Canvas's stylesheet, and its size made explicit. A `viewBox`
 * draws the copy at that view instead of the one on screen, so a board the
 * reader has zoomed into still copies whole.
 */
export function standaloneSvgMarkup(
  svg: SVGSVGElement,
  viewBox?: string,
): {
  readonly markup: string;
  readonly width: number;
  readonly height: number;
} {
  const box = svg.getBoundingClientRect();
  const width = Math.max(1, Math.round(box.width || Number(svg.getAttribute("width")) || 1));
  const height = Math.max(1, Math.round(box.height || Number(svg.getAttribute("height")) || 1));
  const copy = svg.cloneNode(true);
  if (!(copy instanceof SVGSVGElement)) return { markup: "", width, height };
  const view = svg.ownerDocument.defaultView;
  const sources = [svg, ...svg.querySelectorAll("*")];
  const targets = [copy, ...copy.querySelectorAll("*")];
  sources.forEach((source, index) => {
    const target = targets[index];
    if (target === undefined || view === null) return;
    const style = view.getComputedStyle(source);
    const inline = PICTURE_PROPERTIES.flatMap((property) => {
      const value = style.getPropertyValue(property);
      return value === "" ? [] : [`${property}:${value}`];
    }).join(";");
    if (inline !== "") target.setAttribute("style", inline);
  });
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  if (viewBox !== undefined) copy.setAttribute("viewBox", viewBox);
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  return { markup: new XMLSerializer().serializeToString(copy), width, height };
}

/** Whether this window can put a picture on the clipboard. */
function hasImageClipboard(): boolean {
  return (
    typeof globalThis.navigator?.clipboard?.write === "function" &&
    typeof ClipboardItem !== "undefined"
  );
}

/**
 * Puts a PNG on the clipboard, handing the clipboard the picture while it is
 * still being drawn, so the copy stays within the click that asked for it.
 * `draw` is asked only where the window has an image clipboard. False when it
 * has none, refuses, or the picture never arrives.
 */
export async function copyPngToClipboard(draw: () => Promise<Blob>): Promise<boolean> {
  if (!hasImageClipboard()) return false;
  try {
    await globalThis.navigator.clipboard.write([new ClipboardItem({ "image/png": draw() })]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copies an SVG picture to the clipboard as a PNG at twice its drawn size, on
 * the surface colour it was drawn on, so a dark chart stays legible, and at
 * `viewBox` when one is given. False when the host offers no image clipboard
 * or refuses.
 */
export async function copySvgAsPng(
  svg: SVGSVGElement,
  ground: string,
  viewBox?: string,
): Promise<boolean> {
  if (!hasImageClipboard()) return false;
  const { markup, width, height } = standaloneSvgMarkup(svg, viewBox);
  if (markup === "") return false;
  const scale = 2;
  const png = () =>
    new Promise<Blob>((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = width * scale;
        canvas.height = height * scale;
        const context = canvas.getContext("2d");
        if (context === null) {
          reject(new Error("No drawing context."));
          return;
        }
        context.fillStyle = ground;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => (blob === null ? reject(new Error("No picture.")) : resolve(blob)));
      };
      image.onerror = () => reject(new Error("The picture did not draw."));
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
    });
  return copyPngToClipboard(png);
}
