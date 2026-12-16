import type { ThreadBoardPullRequestState } from "@octant/contracts";

export type IssueForgeState = "open" | "closed" | "completed" | "not-planned" | "unknown";
export type ForgeState = ThreadBoardPullRequestState | IssueForgeState;

/** GitHub may supply a closure reason. Some Linear surfaces only hold a team's own workflow name. */
export function issueForgeState(state: string | undefined, reason?: string): IssueForgeState {
  switch (state?.toLowerCase()) {
    case "closed":
      if (reason === "completed") return "completed";
      if (reason === "not-planned" || reason === "duplicate") return "not-planned";
      return "closed";
    case "completed":
    case "done":
      return "completed";
    case "canceled":
    case "cancelled":
    case "duplicate":
    case "not planned":
    case "not-planned":
      return "not-planned";
    case "open":
    case "triage":
    case "backlog":
    case "unstarted":
    case "todo":
    case "to do":
    case "started":
    case "in progress":
    case "in review":
      return "open";
    default:
      return "unknown";
  }
}
