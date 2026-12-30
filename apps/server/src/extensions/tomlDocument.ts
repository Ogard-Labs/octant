/** A TOML document or table: its keys own, with no prototype to reach through. */
export type TomlTable = { [key: string]: unknown };

/** Arrays and inline tables nested deeper than this are refused, not followed. */
const MAX_DEPTH = 64;

const BARE_KEY = /[A-Za-z0-9_-]+/y;
const NUMBER_WORD = /[+-]?[0-9A-Za-z_.+:-]+/y;
const INTEGER = /^[+-]?(?:0|[1-9](?:_?[0-9])*)$/;
const PREFIXED_INTEGER =
  /^0(?:x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|o[0-7](?:_?[0-7])*|b[01](?:_?[01])*)$/;
const FLOAT =
  /^[+-]?(?:0|[1-9](?:_?[0-9])*)(?:\.[0-9](?:_?[0-9])*)?(?:[eE][+-]?[0-9](?:_?[0-9])*)?$/;
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}/;
const TIME = /^[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]+)?)?(?:[Zz]|[+-][0-9]{2}:[0-9]{2})?$/;

const ESCAPES: Readonly<Record<string, string>> = {
  b: "\b",
  t: "\t",
  n: "\n",
  f: "\f",
  r: "\r",
  e: "\u001b",
  '"': '"',
  "\\": "\\",
};

/**
 * Reads a TOML 1.0 document, and throws on one it cannot read. The shipped
 * host runs under Node, where Bun's own parser is not there, and no TOML
 * package is a dependency of the server. Dates and times come back as the
 * text they were written as: nothing that reads these files computes with one.
 */
export function parseToml(text: string): TomlTable {
  return new TomlReader(text.replace(/^\uFEFF/, "")).document();
}

class TomlReader {
  readonly #text: string;
  #at = 0;
  readonly #root = table();
  /** Tables a `[header]` has named; the same header twice is an error. */
  readonly #named = new Set<TomlTable>();
  /** Inline tables and the arrays of plain values, which nothing later may add to. */
  readonly #closed = new Set<unknown>();

  constructor(text: string) {
    this.#text = text;
  }

  document(): TomlTable {
    let current = this.#root;
    for (;;) {
      this.#skipBlank();
      if (this.#at >= this.#text.length) return this.#root;
      if (this.#peek() === "[") {
        current = this.#header();
      } else {
        this.#pair(current, 0);
      }
      this.#endOfLine();
    }
  }

  #header(): TomlTable {
    this.#at += 1;
    const list = this.#take("[");
    this.#skipSpaces();
    const path = this.#key();
    this.#skipSpaces();
    this.#expect("]");
    if (list) this.#expect("]");
    const parent = this.#walk(this.#root, path.slice(0, -1));
    const last = path.at(-1) ?? "";
    const existing = own(parent, last);
    if (list) {
      const entry = table();
      if (existing === undefined) set(parent, last, [entry]);
      else if (Array.isArray(existing) && !this.#closed.has(existing)) existing.push(entry);
      else throw this.#error(`${last} is not a list of tables`);
      return entry;
    }
    if (existing === undefined) {
      const entry = table();
      set(parent, last, entry);
      this.#named.add(entry);
      return entry;
    }
    if (!isTable(existing) || this.#closed.has(existing) || this.#named.has(existing)) {
      throw this.#error(`${last} is set twice`);
    }
    this.#named.add(existing);
    return existing;
  }

  /** The table at `path`, made where it is missing; a list stands for its last entry. */
  #walk(from: TomlTable, path: ReadonlyArray<string>): TomlTable {
    let current = from;
    for (const name of path) {
      const next = own(current, name);
      if (next === undefined) {
        const made = table();
        set(current, name, made);
        current = made;
        continue;
      }
      const target: unknown = Array.isArray(next) ? next.at(-1) : next;
      if (this.#closed.has(next) || !isTable(target)) {
        throw this.#error(`${name} is not a table`);
      }
      current = target;
    }
    return current;
  }

  #pair(target: TomlTable, depth: number): void {
    const path = this.#key();
    this.#skipSpaces();
    this.#expect("=");
    this.#skipSpaces();
    const value = this.#value(depth);
    const parent = this.#walk(target, path.slice(0, -1));
    const last = path.at(-1) ?? "";
    if (own(parent, last) !== undefined) throw this.#error(`${last} is set twice`);
    set(parent, last, value);
  }

  #key(): ReadonlyArray<string> {
    const path: string[] = [];
    for (;;) {
      this.#skipSpaces();
      const char = this.#peek();
      if (char === '"' || char === "'") {
        if (this.#text.startsWith(char.repeat(3), this.#at)) throw this.#error("a key is one line");
        path.push(this.#string());
      } else {
        const bare = this.#match(BARE_KEY);
        if (bare === undefined) throw this.#error("a key was expected");
        path.push(bare);
      }
      this.#skipSpaces();
      if (!this.#take(".")) return path;
    }
  }

  #value(depth: number): unknown {
    if (depth > MAX_DEPTH) throw this.#error("nested too deep");
    const char = this.#peek();
    if (char === '"' || char === "'") return this.#string();
    if (char === "[") return this.#array(depth);
    if (char === "{") return this.#inlineTable(depth);
    return this.#plain();
  }

  #array(depth: number): ReadonlyArray<unknown> {
    this.#at += 1;
    const values: unknown[] = [];
    this.#closed.add(values);
    for (;;) {
      this.#skipBlank();
      if (this.#take("]")) return values;
      values.push(this.#value(depth + 1));
      this.#skipBlank();
      if (this.#take(",")) continue;
      this.#expect("]");
      return values;
    }
  }

  #inlineTable(depth: number): TomlTable {
    this.#at += 1;
    const values = table();
    for (;;) {
      this.#skipBlank();
      if (this.#take("}")) break;
      this.#pair(values, depth + 1);
      this.#skipBlank();
      if (this.#take(",")) continue;
      this.#expect("}");
      break;
    }
    this.#closed.add(values);
    return values;
  }

  #string(): string {
    const quote = this.#peek();
    if (this.#text.startsWith(quote.repeat(3), this.#at)) return this.#longString(quote);
    this.#at += 1;
    let value = "";
    for (;;) {
      const char = this.#next();
      if (char === "\n" || char === "\r") throw this.#error("a string was not closed");
      if (char === quote) return value;
      value += char === "\\" && quote === '"' ? this.#escape() : char;
    }
  }

  #longString(quote: string): string {
    this.#at += 3;
    // A line break right after the opening quotes is not part of the text.
    if (this.#text.startsWith("\r\n", this.#at)) this.#at += 2;
    else this.#take("\n");
    let value = "";
    for (;;) {
      if (this.#text.startsWith(quote.repeat(3), this.#at)) {
        this.#at += 3;
        // Up to two quotes may stand right before the closing three.
        for (let extra = 0; extra < 2 && this.#take(quote); extra += 1) value += quote;
        return value;
      }
      const char = this.#next();
      if (char !== "\\" || quote !== '"') {
        value += char;
        continue;
      }
      // A backslash at the end of a line joins it with the next word.
      const joined = /[ \t]*\r?\n[ \t\r\n]*/y;
      if (this.#match(joined) === undefined) value += this.#escape();
    }
  }

  #escape(): string {
    const char = this.#next();
    const plain = Object.hasOwn(ESCAPES, char) ? ESCAPES[char] : undefined;
    if (plain !== undefined) return plain;
    const length = char === "x" ? 2 : char === "u" ? 4 : char === "U" ? 8 : 0;
    const digits = this.#text.slice(this.#at, this.#at + length);
    const point = Number.parseInt(digits, 16);
    if (
      length === 0 ||
      digits.length !== length ||
      !/^[0-9A-Fa-f]+$/.test(digits) ||
      point > 0x10ffff ||
      (point >= 0xd800 && point <= 0xdfff)
    ) {
      throw this.#error("an unknown escape");
    }
    this.#at += length;
    return String.fromCodePoint(point);
  }

  #plain(): unknown {
    let word = this.#match(NUMBER_WORD) ?? "";
    if (word === "true") return true;
    if (word === "false") return false;
    if (/^[+-]?inf$/.test(word)) return word.startsWith("-") ? -Infinity : Infinity;
    if (/^[+-]?nan$/.test(word)) return Number.NaN;
    if (PREFIXED_INTEGER.test(word)) return Number(word.replaceAll("_", ""));
    if (INTEGER.test(word) || FLOAT.test(word)) return Number(word.replaceAll("_", ""));
    if (DATE.test(word)) {
      // A date and its time may be parted by one space.
      if (word.length === 10 && /^ [0-9]{2}:/.test(this.#text.slice(this.#at, this.#at + 4))) {
        this.#at += 1;
        word = `${word} ${this.#match(NUMBER_WORD) ?? ""}`;
      }
      const time = word.slice(11);
      if (word.length === 10 || (/^[Tt ]$/.test(word.charAt(10)) && TIME.test(time))) return word;
    }
    if (TIME.test(word)) return word;
    throw this.#error("a value was expected");
  }

  #endOfLine(): void {
    this.#skipSpaces();
    this.#skipComment();
    if (this.#at >= this.#text.length) return;
    if (this.#text.startsWith("\r\n", this.#at)) this.#at += 2;
    else this.#expect("\n");
  }

  /** Passes spaces, line breaks and comments. */
  #skipBlank(): void {
    for (;;) {
      this.#match(/[ \t\r\n]+/y);
      if (this.#peek() !== "#") return;
      this.#skipComment();
    }
  }

  #skipSpaces(): void {
    this.#match(/[ \t]+/y);
  }

  #skipComment(): void {
    this.#match(/#[^\r\n]*/y);
  }

  #match(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.#at;
    const found = pattern.exec(this.#text)?.[0];
    if (found !== undefined) this.#at += found.length;
    return found;
  }

  #peek(): string {
    return this.#text.charAt(this.#at);
  }

  #next(): string {
    if (this.#at >= this.#text.length) throw this.#error("the file ends too early");
    const char = this.#text.charAt(this.#at);
    this.#at += 1;
    return char;
  }

  #take(char: string): boolean {
    if (this.#peek() !== char) return false;
    this.#at += 1;
    return true;
  }

  #expect(char: string): void {
    if (!this.#take(char)) throw this.#error(`${JSON.stringify(char)} was expected`);
  }

  #error(what: string): Error {
    const line = this.#text.slice(0, this.#at).split("\n").length;
    return new Error(`TOML line ${line}: ${what}.`);
  }
}

function table(): TomlTable {
  return Object.create(null) as TomlTable;
}

function own(target: TomlTable, name: string): unknown {
  return Object.hasOwn(target, name) ? target[name] : undefined;
}

function set(target: TomlTable, name: string, value: unknown): void {
  Object.defineProperty(target, name, {
    value,
    configurable: true,
    enumerable: true,
    writable: true,
  });
}

function isTable(value: unknown): value is TomlTable {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
