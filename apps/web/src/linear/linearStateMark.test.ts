import { describe, expect, it } from "vitest";
import { Circle, CircleCheck, CircleDashed, CircleSlash, Issue } from "../ui/icons";
import { linearStateMark } from "./linearStateMark";

describe("the mark of a Linear issue's state", () => {
  it.each([
    ["triage", CircleDashed, "unknown"],
    ["backlog", CircleDashed, "unknown"],
    ["unstarted", Circle, "unknown"],
    ["started", Issue, "open"],
    ["completed", CircleCheck, "completed"],
    ["canceled", CircleSlash, "not-planned"],
    ["duplicate", CircleSlash, "not-planned"],
    ["something-new", Circle, "unknown"],
  ])("draws %s", (type, Icon, forgeState) => {
    expect(linearStateMark(type)).toEqual({ Icon, forgeState });
  });
});
