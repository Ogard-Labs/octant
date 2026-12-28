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
import { parseSync, Visitor } from "vite";
import { join, relative, resolve } from "node:path";

const repository = resolve(import.meta.dirname, "..");
const phone = join(repository, "apps/mobile");

/** Vite's parser handles the TS and TSX sources even when the compiler is native. */
export function phrasesIn(source: string, fileName: string): ReadonlyArray<string> {
  const phrases: string[] = [];
  const parsed = parseSync(fileName, source);
  const visitor = new Visitor({
    CallExpression(node) {
      if (node.callee.type !== "Identifier") return;
      const words = node.callee.name;
      if (words !== "t" && words !== "tSense") return;
      const [word, sense] = node.arguments.map((arg) => {
        if (arg.type === "Literal" && typeof arg.value === "string") return arg.value;
        if (arg.type === "TemplateLiteral" && arg.expressions.length === 0)
          return arg.quasis[0]?.value.cooked;
        return undefined;
      });
      if (word == null) return;
      if (words === "t") phrases.push(word);
      else if (sense != null) phrases.push(`${word} (${sense})`);
    },
    TaggedTemplateExpression(node) {
      if (node.tag.type !== "Identifier" || (node.tag.name !== "t" && node.tag.name !== "say"))
        return;
      phrases.push(
        node.quasi.quasis
          .map(
            (part, index) =>
              (index === 0 ? "" : `{${index - 1}}`) + (part.value.cooked ?? part.value.raw),
          )
          .join(""),
      );
    },
  });
  visitor.visit(parsed.program);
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
