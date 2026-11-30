import type { ProjectShellOpenedFrom } from "@octant/contracts/project-terminals";

/**
 * Where a running Project shell was opened, in the words that follow "opened":
 * "in this window", "in another window", "on Pocket phone". A paired browser
 * is not a window on the computer, so it says "in this browser" for its own
 * and "at the computer" for a window's.
 */
export function projectShellOpenedWhere(
  openedFrom: ProjectShellOpenedFrom,
  asker: "window" | "paired-browser",
): string {
  switch (openedFrom.kind) {
    case "here":
      return asker === "window" ? "in this window" : "in this browser";
    case "window":
      return asker === "window" ? "in another window" : "at the computer";
    case "device":
      return `on ${openedFrom.name}`;
  }
}
