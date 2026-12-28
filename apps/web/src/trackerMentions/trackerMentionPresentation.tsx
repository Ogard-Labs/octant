import type { TrackerMention } from "@octant/contracts";
import { pullRequestStateMark } from "../checkout/pullRequestState";
import { issueForgeState } from "../ui/forgeState";
import { Issue } from "../ui/icons";

export const TRACKER_MENTION_KIND_LABEL: Readonly<Record<TrackerMention["kind"], string>> = {
  "pull-request": "Pull request",
  "github-issue": "GitHub issue",
  "linear-issue": "Linear issue",
};

export function trackerMentionMark(kind: TrackerMention["kind"], state: string | undefined) {
  if (kind !== "pull-request") return { Icon: Issue, forgeState: issueForgeState(state) };
  const mark = pullRequestStateMark(
    state === "open" || state === "draft" || state === "merged" || state === "closed"
      ? state
      : "unknown",
  );
  return { Icon: mark.Icon, forgeState: mark.tone };
}

const GITHUB_STATES: Readonly<Record<string, string>> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

/** A GitHub state as a word; a Linear workflow state already is its own. */
export function trackerMentionStateText(state: string): string {
  return GITHUB_STATES[state] ?? state;
}

/** `owner/name` on GitHub, the team's key on Linear: what the URL or id alone can say. */
export function trackerMentionContainer(mention: TrackerMention): string {
  if (mention.source === "linear") return mention.id.slice(0, mention.id.lastIndexOf("-"));
  return new URL(mention.url).pathname.split("/").slice(1, 3).join("/");
}
