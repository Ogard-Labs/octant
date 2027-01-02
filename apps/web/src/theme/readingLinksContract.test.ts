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

const READING_TEXT = /thread-rich-text|prose|markdown|reading-link|inline-reference/;

describe("links and references in reading text", () => {
  it("draws every link in reading text with the one shared rule", () => {
    expect(rule("ui/inline-reference.css", ".reading-link")).not.toBe("");
    const ownCopies = RULES.filter((each) =>
      each.selector.split(",").some((part) => READING_TEXT.test(part) && targetsAnAnchor(part)),
    ).map((each) => `${each.file} ${each.selector}`);
    expect(ownCopies).toEqual([]);
  });

  it("underlines a link at rest wherever a style gives it the ink of the text around it", () => {
    // With neither a hue nor a line, a link reads as the sentence around it
    // until the pointer crosses it.
    const atRest = /text-decoration:\s*underline;/;
    const sharedLine = atRest.test(rule("ui/inline-reference.css", ".reading-link"));
    const inkStyles = RULES.filter((each) => /--oct-link:\s*var\(--oct-fg\);/.test(each.body));
    for (const { selector } of inkStyles) {
      // The side panels name a style's ink again, under the style's own rule.
      const style = selector.replace(/^html/, "").split(/\s/)[0];
      const own = RULES.find((each) => each.selector === `${style} .reading-link`)?.body ?? "";
      expect(sharedLine || atRest.test(own), selector).toBe(true);
    }
  });

  it("draws every kind of reference with the one shared reference", () => {
    expect(rule("ui/inline-reference.css", ".inline-reference")).not.toBe("");
    const copies = RULES.filter((each) =>
      /\.pr-mention-chip|\.tracker-reference-chip(?!__tooltip|__title|__state)/.test(each.selector),
    ).map((each) => `${each.file} ${each.selector}`);
    expect(copies).toEqual([]);
  });
});
