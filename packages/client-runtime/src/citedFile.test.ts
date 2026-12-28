import { describe, expect, it } from "vitest";
import { citedFileFromCode, citedFileFromHref } from "./citedFile";

describe("a file a reply links", () => {
  it("reads an absolute path, a home path, a relative path and a file URL, with their lines", () => {
    expect(citedFileFromHref("/Users/me/project/src/http.ts:42")).toEqual({
      path: "/Users/me/project/src/http.ts",
      line: 42,
    });
    expect(citedFileFromHref("~/notes/plan.md")).toEqual({ path: "~/notes/plan.md" });
    expect(citedFileFromHref("apps/web/src/App.tsx#L10-L20")).toEqual({
      path: "apps/web/src/App.tsx",
      line: 10,
    });
    expect(citedFileFromHref("file:///private/tmp/scratch/concepts.html")).toEqual({
      path: "/private/tmp/scratch/concepts.html",
    });
    expect(citedFileFromHref("README.md")).toEqual({ path: "README.md" });
    expect(citedFileFromHref("src/main.rs:7:3")).toEqual({
      path: "src/main.rs",
      line: 7,
      column: 3,
    });
  });

  it("reads a bare file name with a line as a file, not as a URI scheme", () => {
    expect(citedFileFromHref("Makefile:12")).toEqual({ path: "Makefile", line: 12 });
    expect(citedFileFromHref("README.md:42")).toEqual({ path: "README.md", line: 42 });
    expect(citedFileFromHref("package.json:3:5")).toEqual({
      path: "package.json",
      line: 3,
      column: 5,
    });
  });

  it("decodes a percent-encoded path, as a link with a space in it arrives", () => {
    expect(citedFileFromHref("/Users/me/My%20Project/app.ts")).toEqual({
      path: "/Users/me/My Project/app.ts",
    });
  });

  it("leaves web links, anchors, other schemes and folder-like targets alone", () => {
    for (const href of [
      "https://example.com/a.ts",
      "//example.com/a.ts",
      "mailto:me@example.com",
      "javascript:alert(1)",
      "data:text/html,<b>hi</b>",
      "tel:123",
      "vscode://file/Users/me/a.ts:12",
      "https://example.com/a.ts:12",
      "#heading",
      "docs/guide",
      "src/",
      "file://server/share/a.ts",
    ]) {
      expect(citedFileFromHref(href)).toBeUndefined();
    }
  });
});

describe("a file a reply names in inline code", () => {
  it("reads a path with a folder, with or without a line", () => {
    expect(citedFileFromCode("apps/server/src/checkoutThreadRoutes.ts:3217")).toEqual({
      path: "apps/server/src/checkoutThreadRoutes.ts",
      line: 3217,
    });
    expect(citedFileFromCode("/tmp/report.html")).toEqual({ path: "/tmp/report.html" });
  });

  it("keeps identifiers, commands and bare names as code", () => {
    for (const text of [
      "index.ts",
      "props.onOpenFile",
      "bun run test",
      "git diff --check",
      "https://example.com/x.ts",
      "a/b",
    ]) {
      expect(citedFileFromCode(text)).toBeUndefined();
    }
  });
});
