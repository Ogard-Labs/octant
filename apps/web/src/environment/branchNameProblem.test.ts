import { describe, expect, it } from "vitest";
import { branchNameProblem } from "./branchNameProblem";

describe("branchNameProblem", () => {
  it("accepts the names Git accepts, and an empty name", () => {
    for (const name of ["", "main", "feature/scroll-position", "fix/ÆØÅ-tegn", "v1.2", "a@b"]) {
      expect(branchNameProblem(name)).toBeUndefined();
    }
  });

  it("names the character Git refuses", () => {
    expect(branchNameProblem("my branch")?.message).toBe("A branch name cannot contain spaces.");
    expect(branchNameProblem("fix~1")?.message).toBe("A branch name cannot contain “~”.");
    expect(branchNameProblem("fix^")?.message).toBe("A branch name cannot contain “^”.");
    expect(branchNameProblem("a:b")?.message).toBe("A branch name cannot contain “:”.");
    expect(branchNameProblem("a\\b")?.message).toBe("A branch name cannot contain “\\”.");
  });

  it("refuses the shapes Git refuses", () => {
    expect(branchNameProblem("-x")?.message).toBe("A branch name cannot start with a hyphen.");
    expect(branchNameProblem("a..b")?.message).toBe("A branch name cannot have two dots in a row.");
    expect(branchNameProblem("a@{b")?.message).toBe("A branch name cannot contain “@{”.");
    expect(branchNameProblem("HEAD")?.message).toBe("“HEAD” cannot be a branch name.");
    expect(branchNameProblem("a//b")?.message).toBe(
      "A branch name cannot start with a slash or have two in a row.",
    );
    expect(branchNameProblem("a/.b")?.message).toBe(
      "No part of a branch name can start with a dot.",
    );
    expect(branchNameProblem("x.lock/y")?.message).toBe(
      "No part of a branch name can end with “.lock”.",
    );
  });

  it("waits for the person to leave the field before calling a name that stops short wrong", () => {
    expect(branchNameProblem("feature/")).toEqual({
      message: "A branch name cannot end with a slash.",
      unfinished: true,
    });
    expect(branchNameProblem("v1.")).toEqual({
      message: "A branch name cannot end with a dot.",
      unfinished: true,
    });
    expect(branchNameProblem("my branch")?.unfinished).toBe(false);
  });
});
