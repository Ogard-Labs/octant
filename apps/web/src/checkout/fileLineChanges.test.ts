import { describe, expect, it } from "vitest";
import { lineChangesOf, lineCountOf } from "./fileLineChanges";

const patch = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,5 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 export { a };
 // end
@@ -20,2 +21,3 @@ function last() {
   return a;
+  // unreachable
 }
diff --git a/src/other.ts b/src/other.ts
index 3333333..4444444 100644
--- a/src/other.ts
+++ b/src/other.ts
@@ -1 +1 @@
-old
+new
`;

describe("what a patch says about one file", () => {
  it("counts its lines and joins the changed ones that stand together", () => {
    expect(lineChangesOf(patch, "src/a.ts")).toEqual({
      kind: "modified",
      additions: 3,
      deletions: 1,
      lines: [
        { start: 2, end: 3 },
        { start: 22, end: 22 },
      ],
    });
  });

  it("marks no line where lines only went away", () => {
    const removed = `diff --git a/a.txt b/a.txt
index 1111111..2222222 100644
--- a/a.txt
+++ b/a.txt
@@ -1,2 +1 @@
 kept
-gone
`;
    expect(lineChangesOf(removed, "a.txt")).toEqual({
      kind: "modified",
      additions: 0,
      deletions: 1,
      lines: [],
    });
  });

  it("says nothing of a file the patch does not hold, or a binary one", () => {
    expect(lineChangesOf(patch, "src/missing.ts")).toBeUndefined();
    const binary = `diff --git a/logo.png b/logo.png
index 1111111..2222222 100644
Binary files a/logo.png and b/logo.png differ
`;
    expect(lineChangesOf(binary, "logo.png")).toBeUndefined();
  });
});

describe("how many lines a new file has", () => {
  it.each([
    ["", 0],
    ["one", 1],
    ["one\n", 1],
    ["one\ntwo", 2],
    ["one\n\n", 2],
    ["one\r\ntwo\r\n", 2],
  ])("counts %j as Git does", (text, count) => {
    expect(lineCountOf(text)).toBe(count);
  });
});
