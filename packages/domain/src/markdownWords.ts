/** Stands in for text no mark may be read out of, such as a code span's own. */
const KEPT_OPEN = "\u{E000}";
const KEPT_CLOSE = "\u{E001}";
const KEPT = /\u{E000}(\d+)\u{E001}/gu;

// Each takes a run of characters in one way only. A run that two parts could
// share is tried in every split, and one long line then holds up all the rest.
const FENCE = /^\s*(?:`{3,}|~{3})[^`]*$/;
const RULE = /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|={3,})$/;
const TABLE_RULE = /^(?:\s*\|)?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+(?:\|\s*)?$/;

/** What an emphasised passage begins with: a word, or what may stand before one. */
const WORD_START = String.raw`(?=[\p{L}\p{N}\u{E000}("'“‘«¿¡\[])`;

/** Text between a pair of marks: never the mark, unless it stands alone as in "2 * 3". */
function between(mark: string, spaced: string): string {
  return `((?:[^${mark}]|${spaced})+?)(?<=\\S)`;
}

const STARS = [1, 2, 3].map(
  (count) =>
    new RegExp(
      `(?<![\\p{L}\\p{N}*])\\*{${count}}(?!\\*)${WORD_START}${between("*", "(?<= )\\*(?= )")}\\*{${count}}(?![\\p{L}\\p{N}*])`,
      "gu",
    ),
);
const UNDERSCORES = [1, 2, 3].map(
  (count) =>
    new RegExp(
      `(?<![\\p{L}\\p{N}_])_{${count}}(?!_)${WORD_START}${between("_", "(?<=[\\p{L}\\p{N}])_(?=[\\p{L}\\p{N}])")}_{${count}}(?![\\p{L}\\p{N}_])`,
      "gu",
    ),
);
const STRIKE = /(?<!~)~~(?=[^\s~])([^~]+?)(?<=\S)~~(?!~)/g;

/**
 * Where a picture or a link points, for every place that keeps only its words.
 * The address may hold parentheses in pairs, as `Foo_(bar)` does, and spaces.
 */
export const MARKDOWN_TARGET = String.raw`\((?:[^()\n]|\([^()\n]*\))*\)`;
const PICTURE = new RegExp(String.raw`!\[((?:[^\]\n!]|!(?!\[))*)\]${MARKDOWN_TARGET}`, "g");
/** A link here has no space in its address: `[Bug](it crashes)` only looks like one. */
const LINK = /(?<![\p{L}\p{N}\])])\[([^[\]\n]+)\]\((?:[^\s()]|\([^\s()]*\))+(?:\s+"[^"\n]*")?\)/gu;

/** Where the run of these marks that ends a text begins. */
function closingRun(text: string, marks: string): number {
  let start = text.length;
  while (start > 0 && marks.includes(text.charAt(start - 1))) start -= 1;
  return start;
}

/** One line without the marks that say what kind of line it is. A list's numbers are words. */
function lineWords(line: string): string {
  let rest = line;
  while (/^\s*>/.test(rest)) rest = rest.replace(/^\s*>\s?/, "");
  const heading = /^\s{0,3}#{1,6}[ \t](.*)$/s.exec(rest)?.[1]?.trim();
  if (heading !== undefined) {
    // Marks close a heading only apart from its words: `# C#` keeps its own.
    const closing = closingRun(heading, "#");
    return /[ \t]/.test(heading.charAt(closing - 1)) ? heading.slice(0, closing) : heading;
  }
  return rest.replace(/^\s*[-*+][ \t]+(?:\[[ xX]\][ \t]+)?/, "");
}

/**
 * A message's words without its Markdown marks, for a row that has one line for
 * them. Only a mark that is one goes: `snake_case`, `2 * 3`, `*.ts` and a list's
 * numbers stay as they were written, and so does everything inside code.
 */
export function markdownWords(text: string): string {
  const kept: Array<string> = [];
  const keep = (value: string) => `${KEPT_OPEN}${kept.push(value) - 1}${KEPT_CLOSE}`;
  let fenced = false;
  let table = false;
  const source = text.replace(/[\u{E000}\u{E001}]/gu, "").split(/\r?\n/);
  const lines = source.flatMap((line, index) => {
    if (FENCE.test(line)) {
      fenced = !fenced;
      return [];
    }
    if (fenced) return [keep(line)];
    table = line.includes("|") && (table || TABLE_RULE.test(source[index + 1] ?? ""));
    if (RULE.test(line) || TABLE_RULE.test(line)) return [];
    if (!table) return [lineWords(line)];
    return [
      line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim())
        .filter((cell) => cell !== "")
        .join(", "),
    ];
  });
  let words = lines
    .join("\n")
    .replace(/(?<![\\`])(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g, (_, _marks: string, code: string) =>
      keep(code.trim()),
    )
    .replace(/\\([\\`*_~#[\]])/g, (_, mark: string) => keep(mark))
    // An address may hold what looks like a mark, and never does.
    .replace(/<(https?:\/\/[^\s<>]+)>/g, (_, address: string) => keep(address))
    .replace(PICTURE, "$1")
    .replace(LINK, "$1")
    .replace(/https?:\/\/[^\s<>()]+/g, (address) => {
      const marks = closingRun(address, "*_~");
      return `${keep(address.slice(0, marks))}${address.slice(marks)}`;
    });
  for (const marks of STARS) words = words.replace(marks, "$1");
  for (const marks of UNDERSCORES) {
    // `__init__` is a name, not a word in bold.
    words = words.replace(marks, (whole: string, inner: string) =>
      whole.startsWith("__") && /^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(inner) ? whole : inner,
    );
  }
  return words
    .replace(STRIKE, "$1")
    .replace(KEPT, (_, index: string) => kept[Number(index)] ?? "")
    .replace(/\s+/gu, " ")
    .trim();
}
