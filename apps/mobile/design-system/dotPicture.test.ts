import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { dotPicture, dotPictureSize, type DotCells } from "./dotPicture";

/** Reads a PNG back as the system would: its parts checked, and every pixel in its colour. */
function read(file: Uint8Array) {
  const bytes = Buffer.from(file);
  expect(bytes.subarray(0, 8).toString("latin1")).toBe("\u0089PNG\r\n\u001a\n");
  const chunks = new Map<string, Buffer>();
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    chunks.set(bytes.toString("latin1", at + 4, at + 8), bytes.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const part = (name: string) => chunks.get(name) ?? Buffer.alloc(0);
  const width = part("IHDR").readUInt32BE(0);
  const height = part("IHDR").readUInt32BE(4);
  // Throws where a length, a distance or the checksum is wrong.
  const raw = inflateSync(part("IDAT"));
  expect(raw.length).toBe((width + 1) * height);
  const lines = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const how = raw[y * (width + 1)];
    for (let x = 0; x < width; x += 1) {
      const over = y === 0 ? 0 : (lines[(y - 1) * width + x] ?? 0);
      lines[y * width + x] = (raw[y * (width + 1) + 1 + x] ?? 0) + (how === 2 ? over : 0);
    }
  }
  const colourAt = (x: number, y: number) => {
    const ink = lines[y * width + x] ?? 0;
    const alpha = part("tRNS")[ink] ?? 255;
    return alpha === 0 ? undefined : [...part("PLTE").subarray(ink * 3, ink * 3 + 3)];
  };
  return { chunks: [...chunks.keys()], colourAt, height, width };
}

/** Cells in a few colours with a pattern in them, and some that are not drawn. */
function cells(columns: number, rows: number): DotCells {
  const rgba = new Uint8ClampedArray(columns * rows * 4);
  for (let at = 0; at < columns * rows; at += 1) {
    const ink = (at * 7 + Math.floor(at / 13)) % 5;
    if (ink > 0) rgba.set([ink * 40, 255 - ink * 20, ink, 255], at * 4);
  }
  return { columns, rows, rgba };
}

describe("a print as a picture file", () => {
  it.each([
    { size: 9, gap: 3 },
    { size: 12, gap: 3 },
    { size: 6, gap: 2 },
    { size: 3, gap: 1 },
    { size: 2, gap: 0 },
    { size: 1, gap: 0 },
  ])("draws each cell as a dot of $size with a hairline of $gap", (dot) => {
    const print = cells(67, 23);
    const picture = read(dotPicture(print, dot));
    expect(picture.chunks).toEqual(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
    expect({ width: picture.width, height: picture.height }).toEqual(
      dotPictureSize(print, dot.size),
    );
    const wrong: Array<string> = [];
    for (let y = 0; y < picture.height; y += 1) {
      for (let x = 0; x < picture.width; x += 1) {
        const at = (Math.floor(y / dot.size) * print.columns + Math.floor(x / dot.size)) * 4;
        const inked = x % dot.size < dot.size - dot.gap && y % dot.size < dot.size - dot.gap;
        const expected =
          inked && print.rgba[at + 3] === 255 ? [...print.rgba.subarray(at, at + 3)] : undefined;
        if (String(picture.colourAt(x, y)) !== String(expected)) wrong.push(`${x},${y}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("packs a picture with nothing in it, and one wider than deflate can copy at once", () => {
    const nothing = { columns: 400, rows: 3, rgba: new Uint8ClampedArray(400 * 3 * 4) };
    const empty = read(dotPicture(nothing, { size: 9, gap: 3 }));
    expect(empty.width).toBe(3600);
    expect(empty.colourAt(0, 0)).toBeUndefined();
    const one = new Uint8ClampedArray(1500 * 2 * 4).fill(255);
    const full = read(dotPicture({ columns: 1500, rows: 2, rgba: one }, { size: 2, gap: 0 }));
    expect(full.colourAt(2999, 3)).toEqual([255, 255, 255]);
  });

  it("draws a colour it has no room for in the nearest one it has", () => {
    // 255 colours are all there is room for beside nothing at all.
    const shades = Array.from({ length: 400 }, (_, at) => [at % 256, at < 256 ? 0 : 1, 9, 255]);
    const rgba = Uint8ClampedArray.from(shades.flat());
    const picture = read(dotPicture({ columns: 400, rows: 1, rgba }, { size: 1, gap: 0 }));
    expect(picture.colourAt(254, 0)).toEqual([254, 0, 9]);
    expect(picture.colourAt(255, 0)).toEqual([254, 0, 9]);
    expect(picture.colourAt(300, 0)).toEqual([44, 0, 9]);
  });
});
