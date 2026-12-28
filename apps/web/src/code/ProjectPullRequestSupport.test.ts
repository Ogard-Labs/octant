import { decodeUtcTimestamp, type CodeThreadId } from "@octant/contracts";
import { expect, it } from "vitest";
import { autoFixCopy } from "./ProjectPullRequestSupport";

it("counts one try as one", () => {
  const stopped = {
    status: "stopped",
    threadId: "thread-1" as CodeThreadId,
    reason: "attempt-limit",
    stoppedAt: decodeUtcTimestamp("2026-08-10T12:00:00.000Z"),
  } as const;
  expect(autoFixCopy({ status: "off" }, "Fix checks", 1)).toMatch(/up to 1 try each\.$/);
  expect(autoFixCopy({ status: "off" }, "Fix checks", 3)).toMatch(/up to 3 tries each\.$/);
  expect(autoFixCopy(stopped, "Fix checks", 1)).toMatch(/^Stopped after 1 try on the same/);
  expect(autoFixCopy(stopped, "Fix checks", 3)).toMatch(/^Stopped after 3 tries on the same/);
});
