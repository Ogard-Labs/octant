import { expect, it } from "vitest";
import { newTestSkips } from "./newTestSkips";

function patch(path: string, changes: string) {
  return (
    "diff --git a/" +
    path +
    " b/" +
    path +
    "\n--- a/" +
    path +
    "\n+++ b/" +
    path +
    "\n" +
    changes +
    "\n"
  );
}

it("reports named JS and TS skips with their destination line, including a newly skipped suite", () => {
  expect(
    newTestSkips(
      patch(
        "src/check.spec.tsx",
        [
          "@@ -7,2 +7,4 @@",
          " it.skip('old', run);",
          "-test('café', run);",
          '+test.skip("café", run);',
          "+test.describe.skip('account', () => {",
          "+  xit(`shows total`, run);",
        ].join("\n"),
      ),
    ),
  ).toEqual([
    { path: "src/check.spec.tsx", line: 8, title: "café" },
    { path: "src/check.spec.tsx", line: 9, title: "account" },
    { path: "src/check.spec.tsx", line: 10, title: "shows total" },
  ]);
});

it("pairs moved skips across hunks only once and only in the same file", () => {
  const changes = patch(
    "one.mjs",
    [
      "@@ -1 +1,2 @@",
      "+it.skip('again', first);",
      "+it.skip('again', second);",
      "-it.skip('other', third);",
      "@@ -30 +31,0 @@",
      '-xit("again", first);',
    ].join("\n"),
  );
  expect(
    newTestSkips(changes + patch("two.js", "@@ -0,0 +1 @@\n+it.skip('other', third);")),
  ).toEqual([
    { path: "one.mjs", line: 2, title: "again" },
    { path: "two.js", line: 1, title: "other" },
  ]);
});

it("ignores comments, dynamic names, annotations, documentation, and removals", () => {
  expect(
    newTestSkips(
      patch(
        "one.ts",
        [
          "@@ -1 +1,6 @@",
          "-test.skip('old', run);",
          "+// it.skip('comment', run);",
          "+test.skip(condition, 'details');",
          "+test.skip('name' + value, run);",
          "+describe.skip(`dynamic ${value}`, run);",
          "+query.skip('first', run);",
          "+test.skip('reason');",
        ].join("\n"),
      ) + patch("guide.md", "@@ -0,0 +1 @@\n+it.skip('example', run);"),
    ),
  ).toEqual([]);
});

it("uses the title on the same side of a multiline change, including unchanged context", () => {
  const changes = patch(
    "save.ts",
    ["@@ -1,3 +1,3 @@", "-it(", "+it.skip(", "  'saves the file',", "  run);"].join("\n"),
  );
  expect(newTestSkips(changes)).toEqual([{ title: "saves the file", path: "save.ts", line: 1 }]);
  expect(newTestSkips(changes.replace("-it(", "-xit("))).toEqual([]);
});

it("pairs raw declarations and only reports projected titles", () => {
  const changes = patch("save.ts", "@@ -1 +1 @@\n-it.skip('old', run);\n+it.skip('new', run);");
  expect(
    newTestSkips(
      changes,
      (files) =>
        new Map(
          files.flatMap((file) =>
            file.hunks.flatMap((hunk) =>
              hunk.lines.map((line) => [line, "it.skip('hidden', run);"] as const),
            ),
          ),
        ),
    ),
  ).toEqual([{ title: "hidden", path: "save.ts", line: 1 }]);
});
