/**
 * A printed landscape as a picture file: one colour a cell in, and a PNG at the
 * screen's own pixels out, each cell a square dot with a hairline of nothing
 * between it and the next. React Native can neither draw pixels from code nor
 * scale a picture up with hard edges, so the dots themselves are in the file.
 *
 * A screenful is three million pixels that nearly all repeat, and this is the
 * thread that answers touches. So nothing here reads pixels to find out what
 * repeats: a dot's second row is its first, and a colour was last seen a few
 * dots back.
 */

/** One colour for each cell, row by row, as the landscapes print them. */
export interface DotCells {
  readonly columns: number;
  readonly rows: number;
  /** Red, green, blue and alpha. A cell with no alpha is not drawn. */
  readonly rgba: Uint8ClampedArray;
}

/** From one dot to the next, and how much of that is the hairline, in pixels of the screen. */
export interface DotPixels {
  readonly size: number;
  readonly gap: number;
}

/** Bytes that grow as they are written. */
class Bytes {
  #held = new Uint8Array(1 << 16);
  #length = 0;

  push(byte: number): void {
    if (this.#length === this.#held.length) {
      const wider = new Uint8Array(this.#held.length * 2);
      wider.set(this.#held);
      this.#held = wider;
    }
    this.#held[this.#length] = byte;
    this.#length += 1;
  }

  word(value: number): void {
    for (const shift of [24, 16, 8, 0]) this.push((value >>> shift) & 0xff);
  }

  all(bytes: Iterable<number>): void {
    for (const byte of bytes) this.push(byte);
  }

  taken(): Uint8Array {
    return this.#held.slice(0, this.#length);
  }
}

/** Deflate's fixed codes, each turned round, since a code goes in from its highest bit. */
function turnedCodes() {
  const turned = (code: number, length: number): number => {
    let out = 0;
    for (let bit = 0; bit < length; bit += 1) out = (out << 1) | ((code >>> bit) & 1);
    return out;
  };
  const symbols = Array.from({ length: 288 }, (_, symbol) => {
    const [code, length] =
      symbol < 144
        ? [0x30 + symbol, 8]
        : symbol < 256
          ? [0x190 + symbol - 144, 9]
          : symbol < 280
            ? [symbol - 256, 7]
            : [0xc0 + symbol - 280, 8];
    return { code: turned(code, length), length };
  });
  return { symbols, far: Array.from({ length: 30 }, (_, code) => turned(code, 5)) };
}

/** Where each of deflate's length or distance codes starts, and how many bits follow it. */
function spans(from: number, each: number, count: number) {
  let start = from;
  return Array.from({ length: count }, (_, at) => {
    const bits = Math.max(0, Math.floor(at / each) - 1);
    const span = { start, bits };
    start += 1 << bits;
    return span;
  });
}

const LENGTHS = spans(3, 4, 28);
const DISTANCES = spans(1, 2, 30);
const SHORTEST = 3;
const LONGEST = 258;
/** The prime Adler-32 counts in. */
const ADLER = 65_521;

function spanOf(table: ReturnType<typeof spans>, value: number): number {
  let at = table.length - 1;
  while (at > 0 && (table[at]?.start ?? 0) > value) at -= 1;
  return at;
}

/** A zlib stream in deflate's fixed codes that is told what repeats instead of looking for it. */
class Packer {
  readonly #out = new Bytes();
  readonly #codes = turnedCodes();
  #held = 0;
  #bits = 0;
  #low = 1;
  #high = 0;

  constructor() {
    this.#out.all([0x78, 0x01]);
    // One block, the last there is, in the fixed codes.
    this.#write(1, 1);
    this.#write(1, 2);
  }

  /** The same byte so many times over. */
  run(byte: number, times: number): void {
    if (times <= 0) return;
    this.counted(byte, times);
    this.#symbol(byte);
    if (times - 1 >= SHORTEST) this.copy(times - 1, 1);
    else for (let left = times - 1; left > 0; left -= 1) this.#symbol(byte);
  }

  /** What was written `distance` bytes ago, for `length` bytes. Its bytes are `counted` apart. */
  copy(length: number, distance: number): void {
    const far = spanOf(DISTANCES, distance);
    let left = length;
    while (left > 0) {
      let take = Math.min(left, LONGEST);
      // No copy is shorter than three bytes, so none may leave one or two over.
      if (left > take && left - take < SHORTEST) take -= SHORTEST;
      left -= take;
      if (take === LONGEST) this.#symbol(285);
      else {
        const at = spanOf(LENGTHS, take);
        this.#symbol(257 + at);
        this.#write(take - (LENGTHS[at]?.start ?? 0), LENGTHS[at]?.bits ?? 0);
      }
      this.#write(this.#codes.far[far] ?? 0, 5);
      this.#write(distance - (DISTANCES[far]?.start ?? 0), DISTANCES[far]?.bits ?? 0);
    }
  }

  /** Adler-32 over a run of one byte, worked out at once. */
  counted(byte: number, times: number): void {
    this.#high = (this.#high + times * this.#low + (byte * times * (times + 1)) / 2) % ADLER;
    this.#low = (this.#low + byte * times) % ADLER;
  }

  finish(): Uint8Array {
    this.#symbol(256);
    if (this.#bits > 0) this.#out.push(this.#held & 0xff);
    this.#out.word(this.#high * 65_536 + this.#low);
    return this.#out.taken();
  }

  #symbol(symbol: number): void {
    const code = this.#codes.symbols[symbol];
    if (code !== undefined) this.#write(code.code, code.length);
  }

  #write(value: number, length: number): void {
    this.#held |= value << this.#bits;
    this.#bits += length;
    while (this.#bits >= 8) {
      this.#out.push(this.#held & 0xff);
      this.#held >>>= 8;
      this.#bits -= 8;
    }
  }
}

/** How many dots back a colour is looked for: the print's pattern repeats every eight. */
const LOOK_BACK = 16;

/**
 * One row of dots, as the pixels of its first line. Each cell is its colour and
 * then the hairline, so cells that repeat are bytes that repeat.
 */
function packDots(packer: Packer, inks: Uint8Array, { gap, size }: DotPixels): void {
  const inked = size - gap;
  for (let column = 0; column < inks.length;) {
    let length = 0;
    let back = 0;
    for (let away = 1; away <= Math.min(LOOK_BACK, column); away += 1) {
      let same = 0;
      while (column + same < inks.length && inks[column + same] === inks[column + same - away])
        same += 1;
      if (same > length) [length, back] = [same, away];
    }
    if (length * size >= SHORTEST) {
      for (let at = column; at < column + length; at += 1) {
        packer.counted(inks[at] ?? 0, inked);
        packer.counted(0, gap);
      }
      packer.copy(length * size, back * size);
      column += length;
    } else {
      packer.run(inks[column] ?? 0, inked);
      packer.run(0, gap);
      column += 1;
    }
  }
}

function crcTable(): Uint32Array {
  return Uint32Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1)
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value;
  });
}

/** The size of a dot picture in pixels of the screen. The last hairlines are part of it. */
export function dotPictureSize(
  { columns, rows }: Pick<DotCells, "columns" | "rows">,
  size: number,
) {
  return { width: columns * size, height: rows * size };
}

/** The colours a picture holds, of which the first is nothing at all: what the hairlines are made of. */
class Palette {
  readonly colours: Array<number> = [0];
  readonly #inks = new Map<number, number>();

  inkOf(colour: number): number {
    const known = this.#inks.get(colour);
    if (known !== undefined) return known;
    const ink = this.colours.length < 256 ? this.colours.push(colour) - 1 : this.#nearest(colour);
    this.#inks.set(colour, ink);
    return ink;
  }

  /** A picture whose ink changes across it can have a few more than there is room for. */
  #nearest(colour: number): number {
    let best = 1;
    let least = Number.POSITIVE_INFINITY;
    for (let ink = 1; ink < this.colours.length; ink += 1) {
      const other = this.colours[ink] ?? 0;
      let away = 0;
      for (const shift of [0, 8, 16, 24])
        away += (((colour >>> shift) & 0xff) - ((other >>> shift) & 0xff)) ** 2;
      if (away < least) [least, best] = [away, ink];
    }
    return best;
  }
}

/**
 * The PNG of a print: a palette, since a landscape has few colours, and a whole
 * byte a pixel, since what repeats then repeats at once.
 */
export function dotPicture(cells: DotCells, dot: DotPixels): Uint8Array {
  const { columns, rows } = cells;
  const { height, width } = dotPictureSize(cells, dot.size);
  const colours = new Uint32Array(
    cells.rgba.buffer as ArrayBuffer,
    cells.rgba.byteOffset,
    columns * rows,
  );
  const palette = new Palette();
  const inkOf = (at: number): number =>
    cells.rgba[at * 4 + 3] === 0 ? 0 : palette.inkOf(colours[at] ?? 0);

  const packer = new Packer();
  const inks = new Uint8Array(columns);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1)
      inks[column] = inkOf(row * columns + column);
    // Every line of the file starts with how it is written: 0 for as it is, and
    // 2 for what has changed since the line over it, which here is nothing.
    packer.run(0, 1);
    packDots(packer, inks, dot);
    for (let line = 1; line < dot.size - dot.gap; line += 1) {
      packer.run(2, 1);
      packer.run(0, width);
    }
    packer.run(0, dot.gap * (width + 1));
  }

  const file = new Bytes();
  const table = crcTable();
  const chunk = (name: string, body: Uint8Array) => {
    const named = Uint8Array.from([...name].map((letter) => letter.charCodeAt(0)));
    let crc = 0xffffffff;
    for (const part of [named, body])
      for (const byte of part) crc = (table[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
    file.word(body.length);
    file.all(named);
    file.all(body);
    file.word((crc ^ 0xffffffff) >>> 0);
  };
  const inPalette = (from: number, to: number) =>
    palette.colours.flatMap((colour) =>
      Array.from({ length: to - from }, (_, part) => (colour >>> ((from + part) * 8)) & 0xff),
    );
  file.all([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const size = new Bytes();
  size.word(width);
  size.word(height);
  size.all([8, 3, 0, 0, 0]);
  chunk("IHDR", size.taken());
  chunk("PLTE", Uint8Array.from(inPalette(0, 3)));
  chunk("tRNS", Uint8Array.from(inPalette(3, 4)));
  chunk("IDAT", packer.finish());
  chunk("IEND", new Uint8Array(0));
  return file.taken();
}
