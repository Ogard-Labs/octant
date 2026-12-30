import { expect, it } from "vitest";
import {
  failureOf,
  reportMarkdown,
  reportPage,
  type PictureReport,
} from "./pictureReport.test-support";

const report: PictureReport = {
  part: "1 of 2",
  comparison: "Compared with the base.",
  broken: [],
  changes: [
    { name: "home-page-light-1280", kind: "changed", detail: "12 pixels differ" },
    { name: "board-light-1280", kind: "new", detail: "the base has no such scene" },
    { name: "old-light-1280", kind: "removed", detail: "only the base draws it" },
  ],
};

it("fails on a broken screen, and never on one that looks different", () => {
  expect(failureOf(report)).toBeUndefined();
  const broken = ["home-page-light-1280: never became ready to picture"];
  const failure = failureOf({ ...report, broken });
  expect(failure).toContain(broken[0]);
  expect(failure).not.toContain("12 pixels differ");
});

it("lists changed, new and removed pictures in the job summary", () => {
  const summary = reportMarkdown(report);
  expect(summary).toContain("## Visual check, part 1 of 2");
  expect(summary).toContain("| `home-page-light-1280` | changed | 12 pixels differ |");
  expect(summary).toContain("| `board-light-1280` | new | the base has no such scene |");
  expect(summary).toContain("| `old-light-1280` | removed | only the base draws it |");
  expect(reportMarkdown({ ...report, changes: [] })).not.toContain("Pictures that changed");
});

it("shows each side a picture has, by the file it is kept in", () => {
  const page = reportPage({
    ...report,
    changes: report.changes.map((change) => ({ ...change, detail: `${change.detail} <b>` })),
  });
  expect([...page.matchAll(/src="([^"]+)"/g)].map((match) => match[1])).toEqual([
    "home-page-light-1280.before.png",
    "home-page-light-1280.after.png",
    "home-page-light-1280.difference.png",
    "board-light-1280.after.png",
    "old-light-1280.before.png",
  ]);
  expect(page).not.toContain("<b>");
});
