import { describe, expect, it } from "vitest";
import { hasGitlabQuickActionLine } from "./gitlabQuickActions";

describe("GitLab quick-action lines", () => {
  it("finds a line GitLab would run as a quick action, wherever it sits in the text", () => {
    for (const text of [
      "/merge",
      "Looks good.\n/approve",
      "First\n\n/assign_reviewer @someone\nlast",
      "/Merge",
    ]) {
      expect(hasGitlabQuickActionLine(text), JSON.stringify(text)).toBe(true);
    }
  });

  it("removes every carriage return first, as GitLab does, so one cannot hide a command", () => {
    for (const text of [
      "\r/merge",
      "x\n\r/approve",
      "x\r\n/rebase",
      "/\rmerge",
      "x\r\r\n\r/ready",
    ]) {
      expect(hasGitlabQuickActionLine(text), JSON.stringify(text)).toBe(true);
    }
  });

  it("leaves text alone when no line starts with a slash and a letter", () => {
    for (const text of [
      "",
      "Use the /merge endpoint later.",
      " /merge",
      "\t/approve",
      "// a comment",
      "/1 is not a command",
      "/",
      "a/b\nc/d",
    ]) {
      expect(hasGitlabQuickActionLine(text), JSON.stringify(text)).toBe(false);
    }
  });
});
