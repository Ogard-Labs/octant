import { expect, it } from "vitest";
import { forgeLink, reviewRunsUrl } from "./forgeLink";
it("only opens the matching run list without carrying query values or fragments", () => {
  expect(reviewRunsUrl("https://github.com/acme/repo/pull/12?from=list#details")).toBe(
    "https://github.com/acme/repo/pull/12/checks",
  );
  expect(reviewRunsUrl("https://git.example.org/group/folder/repo/-/merge_requests/8/")).toBe(
    "https://git.example.org/group/folder/repo/-/merge_requests/8/pipelines",
  );
  expect(reviewRunsUrl("https://example.org/org/issues/123")).toBeUndefined();
  expect(reviewRunsUrl("http://github.com/acme/repo/pull/12")).toBeUndefined();
  expect(forgeLink("https://guest@example.org/org/issues/123")).toBeUndefined();
  expect(forgeLink("file:///folder/report.pdf", true)).toBeUndefined();
});
