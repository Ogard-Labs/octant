import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { expect, it } from "vitest";

/**
 * A key typed, or a word that arrives in an answer, changes text and nothing
 * else. Two shapes of `:has()` made the browser look at every part of the
 * window again for each of them, 25 ms a key in a thread, and one rule is
 * enough: the browser keeps what all of them ask in one place.
 *
 * - `:has(:empty)`: any text can change the answer. The place says it itself
 *   instead, `[data-holds="nothing"]` (`ui/holds.ts`).
 * - `:has()` ahead of a part with no name of its own, `:has(.x) > *`: the
 *   browser cannot tell which parts the answer reaches. Name the part with a
 *   class, or let the element with the `:has()` hand down a custom property.
 */
const SOURCE = resolve(import.meta.dirname, "..");

/** Tags so common that naming one names nothing. */
const COMMON_TAG = /^(?:\*|a|button|div|li|p|path|span|svg)?$/;

function stylesheets(directory: string): ReadonlyArray<string> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return stylesheets(path);
    return entry.name.endsWith(".css") ? [path] : [];
  });
}

/** Cuts a selector where `cut` matches outside parentheses, brackets and quotes. */
function split(selector: string, cut: RegExp): ReadonlyArray<string> {
  const parts = [""];
  let depth = 0;
  let quote = "";
  for (const character of selector) {
    if (quote !== "") quote = character === quote ? "" : quote;
    else if (character === '"' || character === "'") quote = character;
    else if (character === "(" || character === "[") depth += 1;
    else if (character === ")" || character === "]") depth -= 1;
    if (depth === 0 && quote === "" && cut.test(character)) parts.push("");
    else parts.push((parts.pop() ?? "") + character);
  }
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}
const alternatives = (selector: string) => split(selector, /,/);
const compounds = (selector: string) => split(selector.replace(/\s*([>~+])\s*/g, "$1"), /[\s>~+]/);

/** What stands inside each `:name(…)` of a selector, at any depth. */
function inside(selector: string, name: RegExp): ReadonlyArray<string> {
  return [...selector.matchAll(new RegExp(`:(?:${name.source})\\(`, "g"))].map((match) => {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    while (depth > 0 && end < selector.length) {
      if (selector[end] === "(") depth += 1;
      if (selector[end] === ")") depth -= 1;
      end += 1;
    }
    return selector.slice(start, end - 1);
  });
}

function isNamed(compound: string): boolean {
  const own = compound.replace(/\[[^\]]*\]/g, "").replace(/\([^]*\)/, "");
  const lists = /^:(?:is|where)\(/.test(compound.replace(/^[\w*-]*/, ""));
  if (/[.#]|::/.test(own.replace(/:[\w-]+/g, ""))) return true;
  if (!COMMON_TAG.test(/^[\w*-]*/.exec(own)?.[0] ?? "")) return true;
  return (
    lists &&
    inside(compound, /is|where/)
      .slice(0, 1)
      .flatMap(alternatives)
      .every((each) => isNamed(compounds(each).at(-1) ?? ""))
  );
}

/** Whether a `:has()` in the selector decides about a part it does not name. */
function reachesUnnamed(selector: string): boolean {
  return alternatives(selector).some((each) => {
    const chain = compounds(each);
    const styled = chain.at(-1) ?? "";
    if (isNamed(styled)) return false;
    return (
      chain.slice(0, -1).some((part) => part.includes(":has(")) ||
      inside(styled, /is|where|not/).some(reachesUnnamed)
    );
  });
}

interface Rule {
  readonly at: string;
  readonly selector: string;
}

/** Every rule of a stylesheet with its parents' selectors written out. Print is drawn once. */
function rules(file: string): ReadonlyArray<Rule> {
  const text = readFileSync(file, "utf8").replace(/\/\*[^]*?\*\//g, (comment) =>
    comment.replace(/[^\n]/g, " "),
  );
  const found: Rule[] = [];
  const open: Array<{ readonly selector: string; readonly print: boolean }> = [];
  let from = 0;
  let quote = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (quote !== "") {
      if (character === quote) quote = "";
      continue;
    }
    if (character === '"' || character === "'") quote = character;
    if (!"{};".includes(character)) continue;
    const prelude = text.slice(from, index).trim().replace(/\s+/g, " ");
    from = index + 1;
    if (character === "}") open.pop();
    if (character !== "{") continue;
    const parent = open.at(-1) ?? { selector: "", print: false };
    if (prelude.startsWith("@")) {
      open.push({ ...parent, print: parent.print || /^@media print\b/.test(prelude) });
      continue;
    }
    const selector =
      parent.selector === ""
        ? prelude
        : prelude.includes("&")
          ? prelude.replaceAll("&", `:is(${parent.selector})`)
          : `:is(${parent.selector}) ${prelude}`;
    open.push({ selector, print: parent.print });
    if (parent.print || !selector.includes(":has(")) continue;
    const line = text.slice(0, index).split("\n").length;
    found.push({ at: `${relative(SOURCE, file)}:${String(line)}`, selector });
  }
  return found;
}

const asking = stylesheets(SOURCE).flatMap(rules);

it("reads the shapes it guards against", () => {
  expect(
    [".a:has(.b) > *", ".a:has(.b) span", ".a:has(.b) > [data-x]", ".a:has(~ .b) :is(.c, div)"].map(
      reachesUnnamed,
    ),
  ).toEqual([true, true, true, true]);
  expect(
    [".a:has(.b)", ".a:has(> *) .c", ".a:has(.b) > :is(.c, .d > .e)", ".a:has(.b) > h1"].map(
      reachesUnnamed,
    ),
  ).toEqual([false, false, false, false]);
  expect(asking.length).toBeGreaterThan(300);
});

it("asks no :has() whether something is :empty", () => {
  expect(
    asking.filter(({ selector }) =>
      inside(selector, /has/).some((asked) => asked.includes(":empty")),
    ),
  ).toEqual([]);
});

it("names every part that a :has() decides about", () => {
  expect(asking.filter(({ selector }) => reachesUnnamed(selector))).toEqual([]);
});
