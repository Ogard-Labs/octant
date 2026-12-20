/** What is wrong with a branch name a person typed, and whether typing on can still mend it. */
export interface BranchNameProblem {
  readonly message: string;
  /**
   * A name that stops at a slash or a dot may simply not be finished
   * ("feature/"), so the field says so only once the person leaves it.
   */
  readonly unfinished: boolean;
}

const FORBIDDEN = /[~^:?*[\\]/u;

/**
 * The rules `git check-ref-format --branch` applies, said in plain words, so
 * a name Git would refuse is caught under its field before anything is sent.
 * An empty name is not a problem here: the caller decides whether a name is
 * needed at all.
 */
export function branchNameProblem(name: string): BranchNameProblem | undefined {
  if (name === "") return undefined;
  const now = (message: string): BranchNameProblem => ({ message, unfinished: false });
  if (/\s/u.test(name)) return now("A branch name cannot contain spaces.");
  for (const character of name) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f)
      return now("A branch name cannot contain control characters.");
  }
  const forbidden = FORBIDDEN.exec(name);
  if (forbidden !== null) return now(`A branch name cannot contain “${forbidden[0]}”.`);
  if (name.startsWith("-")) return now("A branch name cannot start with a hyphen.");
  if (name === "@" || name === "HEAD") return now(`“${name}” cannot be a branch name.`);
  if (name.includes("..")) return now("A branch name cannot have two dots in a row.");
  if (name.includes("@{")) return now("A branch name cannot contain “@{”.");
  if (name.startsWith("/") || name.includes("//")) {
    return now("A branch name cannot start with a slash or have two in a row.");
  }
  if (name.split("/").some((part) => part.startsWith("."))) {
    return now("No part of a branch name can start with a dot.");
  }
  if (name.endsWith("/")) {
    return { message: "A branch name cannot end with a slash.", unfinished: true };
  }
  if (name.endsWith("."))
    return { message: "A branch name cannot end with a dot.", unfinished: true };
  if (name.split("/").some((part) => part.endsWith(".lock"))) {
    return now("No part of a branch name can end with “.lock”.");
  }
  return undefined;
}
