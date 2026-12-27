import { describe, expect, it } from "vitest";
import {
  GitMerge,
  GitMergeQueue,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
} from "../ui/icons";
import { pullRequestRowStateMark, pullRequestStateMark } from "./pullRequestState";

describe("pull request state mark", () => {
  it("gives each state its own glyph, words and colour role", () => {
    expect(pullRequestStateMark("open")).toEqual({
      label: "Open",
      tone: "open",
      statusTone: "positive",
      glyph: "pull-request",
      Icon: GitPullRequest,
    });
    expect(pullRequestStateMark("merged")).toEqual({
      label: "Merged",
      tone: "merged",
      statusTone: "positive",
      glyph: "pull-request-merged",
      Icon: GitMerge,
    });
    expect(pullRequestStateMark("queued")).toEqual({
      label: "Queued",
      tone: "queued",
      statusTone: "progress",
      glyph: "pull-request-queued",
      Icon: GitMergeQueue,
    });
    expect(pullRequestStateMark("closed")).toEqual({
      label: "Closed",
      tone: "closed",
      statusTone: "negative",
      glyph: "pull-request-closed",
      Icon: GitPullRequestClosed,
    });
    expect(pullRequestStateMark("draft")).toEqual({
      label: "Draft",
      tone: "draft",
      statusTone: "neutral",
      glyph: "pull-request-draft",
      Icon: GitPullRequestDraft,
    });
  });

  it("reads a draft row as a draft only while it is open", () => {
    expect(pullRequestRowStateMark({ state: "open", draft: true }).tone).toBe("draft");
    expect(pullRequestRowStateMark({ state: "merged", draft: true }).tone).toBe("merged");
    expect(pullRequestRowStateMark({ state: "closed", draft: false }).tone).toBe("closed");
  });
});
