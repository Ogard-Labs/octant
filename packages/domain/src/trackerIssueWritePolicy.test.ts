import { describe, expect, it } from "vitest";
import type { LinearWorkflowState, LinkedIssueRef } from "@octant/contracts";
import {
  chooseLinearIssueState,
  decideAgentIssueUpdate,
  decideGithubIssueMoment,
  parseLinkedIssueReference,
  parseLinkedPullRequestReference,
  withLinkedIssueReferences,
} from "./trackerIssueWritePolicy";

const state = (id: string, name: string, type: string, position: number): LinearWorkflowState => ({
  id,
  name,
  type,
  position,
});
const backlog = state("s-backlog", "Backlog", "backlog", 0);
const todo = state("s-todo", "Todo", "unstarted", 1);
const progress = state("s-progress", "In Progress", "started", 2);
const review = state("s-review", "In Review", "started", 3);
const done = state("s-done", "Done", "completed", 4);
const canceled = state("s-canceled", "Canceled", "canceled", 5);
const team = [backlog, todo, progress, review, done, canceled];

describe("chooseLinearIssueState", () => {
  it("moves an unstarted issue to In Progress, then In Review, then Done", () => {
    expect(chooseLinearIssueState({ moment: "in-progress", current: todo, states: team })).toEqual({
      kind: "set",
      state: progress,
    });
    expect(
      chooseLinearIssueState({ moment: "in-review", current: progress, states: team }),
    ).toEqual({ kind: "set", state: review });
    expect(chooseLinearIssueState({ moment: "done", current: review, states: team })).toEqual({
      kind: "set",
      state: done,
    });
  });

  it("never moves an issue backwards", () => {
    expect(
      chooseLinearIssueState({ moment: "in-progress", current: review, states: team }),
    ).toEqual({ kind: "skip", reason: "already-there" });
    expect(chooseLinearIssueState({ moment: "in-review", current: done, states: team })).toEqual({
      kind: "skip",
      reason: "already-there",
    });
    expect(chooseLinearIssueState({ moment: "done", current: canceled, states: team })).toEqual({
      kind: "skip",
      reason: "already-there",
    });
  });

  it("skips In Review on a team with no review state", () => {
    expect(
      chooseLinearIssueState({
        moment: "in-review",
        current: progress,
        states: [todo, progress, done],
      }),
    ).toEqual({ kind: "skip", reason: "no-matching-state" });
  });

  it("falls back to the first started and completed states by position", () => {
    const doing = state("s-doing", "Doing", "started", 7);
    const shipped = state("s-shipped", "Shipped", "completed", 9);
    expect(
      chooseLinearIssueState({ moment: "in-progress", current: todo, states: [todo, doing] }),
    ).toEqual({ kind: "set", state: doing });
    expect(
      chooseLinearIssueState({ moment: "done", current: doing, states: [doing, shipped] }),
    ).toEqual({ kind: "set", state: shipped });
  });
});

describe("decideGithubIssueMoment", () => {
  it("closes on done and skips the moments GitHub has no state for", () => {
    expect(decideGithubIssueMoment({ moment: "in-progress", open: true })).toEqual({
      kind: "skip",
      reason: "no-state-on-github",
    });
    expect(decideGithubIssueMoment({ moment: "in-review", open: true })).toEqual({
      kind: "skip",
      reason: "no-state-on-github",
    });
    expect(decideGithubIssueMoment({ moment: "done", open: true })).toEqual({ kind: "close" });
    expect(decideGithubIssueMoment({ moment: "done", open: false })).toEqual({
      kind: "already-closed",
    });
  });
});

describe("decideAgentIssueUpdate", () => {
  const linear: LinkedIssueRef = { forge: "linear", identifier: "ENG-1", issueId: "abc" };
  const base = {
    posture: "approval-gated" as const,
    issue: linear,
    linked: [linear],
    projectAllowsUpdates: false,
    readOutsideContent: false,
  };

  it("refuses in Plan and refuses an issue the thread is not linked to", () => {
    expect(decideAgentIssueUpdate({ ...base, posture: "plan" })).toEqual({
      decision: "refuse",
      reason: "plan",
    });
    expect(decideAgentIssueUpdate({ ...base, posture: "full-access", linked: [] })).toEqual({
      decision: "refuse",
      reason: "not-linked",
    });
  });

  it("does not ask at Full access, and asks below it unless the Project allows", () => {
    expect(decideAgentIssueUpdate({ ...base, posture: "full-access" })).toEqual({
      decision: "write",
    });
    expect(decideAgentIssueUpdate(base)).toEqual({ decision: "ask" });
    expect(decideAgentIssueUpdate({ ...base, projectAllowsUpdates: true })).toEqual({
      decision: "write-on-project-choice",
    });
    expect(
      decideAgentIssueUpdate({ ...base, projectAllowsUpdates: true, readOutsideContent: true }),
    ).toEqual({ decision: "ask" });
  });

  it("gates an unlinked issue the caller allows as a linked one outside Strict, on the Project's switch below Full access", () => {
    const unlinked = { ...base, linked: [], allowUnlinked: true, strict: false };
    expect(decideAgentIssueUpdate({ ...unlinked, projectAllowsUpdates: true })).toEqual({
      decision: "write-on-project-choice",
    });
    expect(decideAgentIssueUpdate(unlinked)).toEqual({ decision: "ask" });
    expect(decideAgentIssueUpdate({ ...unlinked, posture: "full-access" })).toEqual({
      decision: "write",
    });
    expect(decideAgentIssueUpdate({ ...unlinked, posture: "plan" })).toMatchObject({
      decision: "refuse",
    });
  });

  it("asks before an unlinked issue under Strict below Full access, or when Strict is not given, whatever the Project's switch says", () => {
    const unlinked = { ...base, linked: [], allowUnlinked: true, projectAllowsUpdates: true };
    expect(decideAgentIssueUpdate({ ...unlinked, strict: true })).toEqual({ decision: "ask" });
    expect(decideAgentIssueUpdate(unlinked)).toEqual({ decision: "ask" });
    expect(decideAgentIssueUpdate({ ...unlinked, strict: true, posture: "full-access" })).toEqual({
      decision: "write",
    });
  });
});

describe("withLinkedIssueReferences", () => {
  const github: LinkedIssueRef = {
    forge: "github",
    owner: "acme",
    repository: "app",
    number: 12,
  };
  const other: LinkedIssueRef = {
    forge: "github",
    owner: "acme",
    repository: "docs",
    number: 3,
  };
  const linear: LinkedIssueRef = { forge: "linear", identifier: "ENG-7", issueId: "abc" };

  it("adds a closing reference for each linked issue the body does not name", () => {
    expect(
      withLinkedIssueReferences({
        body: "Adds the thing.",
        issues: [github, other, linear],
        baseRepository: "acme/app",
        baseHost: "github.com",
      }),
    ).toBe("Adds the thing.\n\nFixes #12\nFixes acme/docs#3\nFixes ENG-7");
  });

  it("leaves a body that already names the issue alone", () => {
    expect(
      withLinkedIssueReferences({
        body: "Closes #12 and ENG-7.",
        issues: [github, linear],
        baseRepository: "acme/app",
        baseHost: "github.com",
      }),
    ).toBe("Closes #12 and ENG-7.");
    expect(
      withLinkedIssueReferences({
        body: "",
        issues: [linear],
        baseRepository: "a/b",
        baseHost: "github.com",
      }),
    ).toBe("Fixes ENG-7");
  });

  it("names no linked issue on another host as fixed, so the merge closes nothing of that name there", () => {
    const enterprise = { ...github, host: "ghe.example.com" };
    expect(
      withLinkedIssueReferences({
        body: "Adds the thing.",
        issues: [github, enterprise, linear],
        baseRepository: "acme/app",
        baseHost: "ghe.example.com",
      }),
    ).toBe("Adds the thing.\n\nFixes #12\nFixes ENG-7");
    expect(
      withLinkedIssueReferences({
        body: "Adds the thing.",
        issues: [github, enterprise],
        baseRepository: "acme/app",
        baseHost: undefined,
      }),
    ).toBe("Adds the thing.");
  });
});

describe("parseLinkedIssueReference", () => {
  it("reads a pasted issue link on its own host, github.com included", () => {
    expect(
      parseLinkedIssueReference("https://ghe.example.com:8443/acme/app/issues/7", undefined),
    ).toEqual({
      forge: "github",
      owner: "acme",
      repository: "app",
      number: 7,
      host: "ghe.example.com:8443",
    });
    expect(
      parseLinkedIssueReference("https://github.com/acme/app/issues/7#issuecomment-1", undefined),
    ).toEqual({
      forge: "github",
      owner: "acme",
      repository: "app",
      number: 7,
      host: "github.com",
    });
    for (const text of [
      "http://github.com/acme/app/issues/7",
      "https://token@github.com/acme/app/issues/7",
      "https://github.com/acme/app/pull/7",
      "https://github.com/acme/app/issues/0",
      "https://127.0.0.1/acme/app/issues/7",
    ]) {
      expect(parseLinkedIssueReference(text, undefined)).toBeUndefined();
    }
  });

  it("reads a number in the delivery repository, a full GitHub reference, and a Linear identifier", () => {
    expect(parseLinkedIssueReference("#12", "acme/app")).toEqual({
      forge: "github",
      owner: "acme",
      repository: "app",
      number: 12,
    });
    expect(parseLinkedIssueReference("other/lib#4", undefined)).toEqual({
      forge: "github",
      owner: "other",
      repository: "lib",
      number: 4,
    });
    expect(parseLinkedIssueReference("eng-42", undefined)).toEqual({
      forge: "linear",
      identifier: "ENG-42",
    });
    expect(parseLinkedIssueReference("#12", undefined)).toBeUndefined();
    expect(parseLinkedIssueReference("not an issue", "acme/app")).toBeUndefined();
  });
});

describe("parseLinkedPullRequestReference", () => {
  const own = { repository: "acme/app" };

  it("reads an address, a full reference and a number in the thread's own repository", () => {
    const wanted = { owner: "acme", repository: "app", number: 12 };
    for (const text of [
      "https://github.com/acme/app/pull/12",
      " https://github.com/acme/app/pull/12/files?w=1#diff ",
      "acme/app#12",
      "#12",
    ]) {
      expect(parseLinkedPullRequestReference(text, own)).toEqual(wanted);
    }
  });

  it("reads an address on the Project's own host only", () => {
    const enterprise = { ...own, host: "ghe.example.com" };
    const address = "https://ghe.example.com/acme/app/pull/12";
    expect(parseLinkedPullRequestReference(address, enterprise)).toMatchObject({ number: 12 });
    expect(parseLinkedPullRequestReference(address, own)).toBeUndefined();
    expect(
      parseLinkedPullRequestReference("https://github.com/acme/app/pull/12", enterprise),
    ).toBeUndefined();
  });

  it("reads nothing else as a pull request", () => {
    for (const text of [
      "https://github.com/acme/app/issues/12",
      "https://github.com/acme/app",
      "ENG-12",
      "#0",
      "12",
      "the login one",
    ]) {
      expect(parseLinkedPullRequestReference(text, own)).toBeUndefined();
    }
    expect(parseLinkedPullRequestReference("#12", {})).toBeUndefined();
    expect(
      parseLinkedPullRequestReference("#12", { repository: "local/0123456789ab" }),
    ).toBeUndefined();
  });
});
