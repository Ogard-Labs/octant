import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = join(process.cwd(), "src");

function cssFiles(directory: string): ReadonlyArray<string> {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...cssFiles(path));
    else if (entry.endsWith(".css")) found.push(path);
  }
  return found;
}

interface Rule {
  readonly file: string;
  readonly selector: string;
  readonly body: string;
}

/** Every innermost rule of every stylesheet, comments removed. */
const RULES: ReadonlyArray<Rule> = cssFiles(webRoot).flatMap((path) => {
  const css = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    file: relative(webRoot, path),
    selector: (match[1] ?? "").trim(),
    body: match[2] ?? "",
  }));
});

function rule(file: string, selector: string): string {
  const found = RULES.find((each) => each.file === file && each.selector === selector);
  if (found === undefined) throw new Error(`${file} has no rule for ${selector}`);
  return found.body;
}

/** A selector part whose last compound is an anchor, such as `.prose a:hover`. */
function targetsAnAnchor(part: string): boolean {
  const last =
    part
      .trim()
      .split(/[\s>+~]+/)
      .at(-1) ?? "";
  return /^a(?:$|[:.[])/.test(last);
}

const READING_TEXT = /chat-rich-text|prose|markdown|reading-link|inline-reference/;

describe("links and references in reading text", () => {
  it("draws a link in a reply and in a pull request's description with one rule", () => {
    // Replies drew links in the ink with a faint underline while a pull
    // request's description drew them in the accent, so one URL looked like
    // two kinds of thing depending on where it stood.
    const atRest = rule("ui/inline-reference.css", ".reading-link");
    expect(atRest).toMatch(/color:\s*var\(--oct-link\);/);
    expect(atRest).toMatch(/text-decoration:\s*none;/);
    const approached = rule(
      "ui/inline-reference.css",
      ".reading-link:hover,\n.reading-link:focus-visible",
    );
    expect(approached).toMatch(/text-decoration:\s*underline;/);

    const ownCopies = RULES.filter((each) =>
      each.selector.split(",").some((part) => READING_TEXT.test(part) && targetsAnAnchor(part)),
    ).map((each) => `${each.file} ${each.selector}`);
    expect(ownCopies).toEqual([]);
  });

  it("underlines a link at rest under Mono, where no hue sets it apart", () => {
    // Mono maps the link blue to the ink, so a link with no underline at rest
    // read as the sentence around it until the pointer crossed it.
    const mono = rule("ui/inline-reference.css", ':root[data-octant-style="mono"] .reading-link');
    expect(mono).toMatch(/text-decoration:\s*underline;/);
    expect(rule("styles/octant.css", ':root[data-octant-style="mono"]')).toMatch(
      /--oct-link:\s*var\(--oct-fg\);/,
    );
  });

  it("never colours a hyperlink or a reference in reading text with the accent", () => {
    const accented = RULES.filter(
      (each) =>
        (each.selector.split(",").some(targetsAnAnchor) ||
          /reading-link|inline-reference|markdown-cited-file/.test(each.selector)) &&
        /accent/.test(each.body),
    ).map((each) => `${each.file} ${each.selector}`);
    expect(accented).toEqual([]);
  });

  it("draws every reference in a sentence unboxed, with its state on the glyph alone", () => {
    const reference = rule("ui/inline-reference.css", ".inline-reference");
    expect(reference).toMatch(/border:\s*0;/);
    expect(reference).toMatch(/background:\s*none;/);
    expect(reference).toMatch(/box-shadow:\s*none;/);
    expect(reference).toMatch(/vertical-align:\s*baseline;/);
    expect(rule("ui/inline-reference.css", ".inline-reference__label")).not.toMatch(/color:/);
    expect(
      rule("ui/inline-reference.css", '.inline-reference__glyph[data-pr-state="open"]'),
    ).toMatch(/color:\s*var\(--oct-pr-open\);/);

    // The boxed copies each kind once carried are gone, so the kinds cannot drift.
    const copies = RULES.filter((each) =>
      /\.pr-mention-chip|\.tracker-reference-chip(?!__tooltip|__title|__state)/.test(each.selector),
    ).map((each) => `${each.file} ${each.selector}`);
    expect(copies).toEqual([]);
  });
});
