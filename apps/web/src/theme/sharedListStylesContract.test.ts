import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { expect, it } from "vitest";

const SOURCE = resolve(import.meta.dirname, "..");

/** The list pages' shared stylesheets load with the pages, so a class works only where one does. */
const SHARED = [
  { className: "surface-toolbar--table", stylesheet: "styles/surface-table.css" },
  { className: "surface-table__row", stylesheet: "styles/surface-table.css" },
  { className: "page-row", stylesheet: "styles/page-list.css" },
] as const;

function componentFiles(directory: string): ReadonlyArray<string> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    // The scenes and the gallery load every stylesheet, which is what hid the fault.
    if (entry.isDirectory())
      return ["visualCheck", "gallery"].includes(entry.name) ? [] : componentFiles(path);
    return entry.name.endsWith(".tsx") && !entry.name.includes(".test") ? [path] : [];
  });
}

/** What a file loads itself, without a dynamic import: the stylesheets sure to be there with it. */
function stylesheetsOf(file: string): ReadonlySet<string> {
  const seen = new Set<string>([file]);
  const queue = [file];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (next.endsWith(".css")) continue;
    const text = readFileSync(next, "utf8");
    for (const match of text.matchAll(
      /^(?:import|export)\s+(?!type\b)[^;]*?["'](\.[^"']+)["'];/gm,
    )) {
      const target = resolve(dirname(next), match[1] ?? "");
      const found = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]
        .map((ending) => target + ending)
        .find((path) => existsSync(path) && statSync(path).isFile());
      if (found === undefined || seen.has(found)) continue;
      seen.add(found);
      queue.push(found);
    }
  }
  return new Set(
    [...seen].filter((path) => path.endsWith(".css")).map((path) => relative(SOURCE, path)),
  );
}

it.each(SHARED)("loads $stylesheet with every page that uses .$className", (shared) => {
  const users = componentFiles(SOURCE).filter((file) =>
    new RegExp(`["\\s]${shared.className}["\\s]`).test(readFileSync(file, "utf8")),
  );
  expect(users.length).toBeGreaterThan(0);
  expect(
    users
      .filter((file) => !stylesheetsOf(file).has(shared.stylesheet))
      .map((file) => relative(SOURCE, file)),
  ).toEqual([]);
});
