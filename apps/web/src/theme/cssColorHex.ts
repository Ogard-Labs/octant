/**
 * A CSS colour as #rrggbb, read the way the page's own canvas paints it, so a
 * named, rgb, hsl or oklch colour all come out as hex. A colour the canvas
 * cannot read gives none: it leaves the fill as it was, so it painted as black
 * when the fill started black and passed for a real colour. A fully
 * transparent one gives none too, rather than the black its pixel reads as.
 */
export function cssColorToHex(css: string): string | undefined {
  if (css.trim() === "") return undefined;
  const scratch = document.createElement("canvas");
  scratch.width = 1;
  scratch.height = 1;
  const context = scratch.getContext("2d");
  if (context === null) return undefined;
  // Two different starting fills: a colour the canvas reads replaces both alike.
  context.fillStyle = "#000000";
  context.fillStyle = css;
  const fromBlack = String(context.fillStyle);
  context.fillStyle = "#ffffff";
  context.fillStyle = css;
  if (String(context.fillStyle) !== fromBlack) return undefined;
  context.fillRect(0, 0, 1, 1);
  const data = context.getImageData(0, 0, 1, 1).data;
  // A fully transparent colour paints nothing, so it has no colour to give.
  if (data[3] === 0) return undefined;
  const hex = (channel: number) => channel.toString(16).padStart(2, "0");
  return `#${hex(data[0] ?? 0)}${hex(data[1] ?? 0)}${hex(data[2] ?? 0)}`;
}
