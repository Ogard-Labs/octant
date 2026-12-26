/**
 * Compares the phone's English with its catalogues in
 * `apps/mobile/src/language/catalogs`.
 *
 *   bun scripts/mobile-language.ts                 what each language lacks or no longer needs
 *   bun scripts/mobile-language.ts --missing nb    the phrases to translate, as JSON
 *
 * A phrase without a translation shows in English, so nothing here fails a
 * build. A sentence shared packages write is in the catalogues too; it counts
 * as in use while its wording stands in their source.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import type * as TypeScript from "typescript";

const repository = resolve(import.meta.dirname, "..");
const phone = join(repository, "apps/mobile");
// The phone's own compiler; the repository's newer one has no parser API.
const ts = createRequire(join(phone, "package.json"))("typescript") as typeof TypeScript;

export function phrasesIn(source: string, fileName: string): ReadonlyArray<string> {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const phrases: Array<string> = [];
  const visit = (node: TypeScript.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText(file) === "t") {
      const [phrase] = node.arguments;
      if (phrase !== undefined && ts.isStringLiteralLike(phrase)) phrases.push(phrase.text);
    } else if (ts.isCallExpression(node) && node.expression.getText(file) === "tSense") {
      const [word, sense] = node.arguments;
      if (word !== undefined && sense !== undefined)
        phrases.push(
          `${ts.isStringLiteralLike(word) ? word.text : ""} (${ts.isStringLiteralLike(sense) ? sense.text : ""})`,
        );
    } else if (
      ts.isTaggedTemplateExpression(node) &&
      ["t", "say"].includes(node.tag.getText(file))
    ) {
      const { template } = node;
      phrases.push(
        ts.isNoSubstitutionTemplateLiteral(template)
          ? template.text
          : template.templateSpans.reduce(
              (phrase, span, index) => `${phrase}{${index}}${span.literal.text}`,
              template.head.text,
            ),
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return phrases;
}

function sources(directory: string): ReadonlyArray<string> {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /(?<!\.test)\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

function main(): void {
  // A shared label that takes the client's words marks its phrases with `say`.
  const inPhone = new Set(
    ["apps/mobile/src", "packages/domain/src", "packages/client-runtime/src"]
      .flatMap((directory) => sources(join(repository, directory)))
      .flatMap((path) => phrasesIn(readFileSync(path, "utf8"), path)),
  );
  const shared = ["packages/client-runtime/src", "packages/domain/src", "packages/theme/src"]
    .flatMap((directory) => sources(join(repository, directory)))
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  const inShared = (phrase: string) =>
    phrase.split(/\{\d+\}/).every((part) => shared.includes(part.trim()));

  const folder = join(phone, "src/language/catalogs");
  const wanted = process.argv.at(process.argv.indexOf("--missing") + 1);
  for (const name of readdirSync(folder)) {
    const known = Object.keys(JSON.parse(readFileSync(join(folder, name), "utf8")) as object);
    const missing = [...inPhone].filter((phrase) => !known.includes(phrase));
    if (process.argv.includes("--missing")) {
      if (name === `${wanted}.json`) console.log(JSON.stringify(missing, null, 2));
      continue;
    }
    const unused = known.filter((phrase) => !inPhone.has(phrase) && !inShared(phrase));
    console.log(
      `${relative(phone, join(folder, name))}: ${missing.length} to translate, ${unused.length} no longer used`,
    );
    for (const phrase of unused) console.log(`  unused: ${phrase}`);
  }
}

if (import.meta.main) main();
