import { describe, expect, it } from "vitest";
import {
  choiceChanges,
  githubIssueState,
  issueActionTarget,
  issueOutcomeNotice,
  issueReference,
  issueRouteKey,
  linearIssueState,
} from "./issuePresentation";

const github = { forge: "github", owner: "Acme", name: "octant", number: 412 } as const;
const linear = { forge: "linear", issueId: "id-31", identifier: "APP-31" } as const;

describe("an issue on the phone", () => {
  it("is one page per computer, tracker and account, however GitHub spells its name", () => {
    expect(issueRouteKey({ hostId: "studio", issue: github })).toBe(
      issueRouteKey({ hostId: "studio", issue: { ...github, owner: "acme" } }),
    );
    const keys = [
      issueRouteKey({ hostId: "studio", issue: github }),
      issueRouteKey({ hostId: "laptop", issue: github }),
      issueRouteKey({ hostId: "studio", issue: linear }),
      issueRouteKey({ hostId: "studio", issue: { ...linear, accountRef: "work" } }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect([issueReference(github), issueReference(linear)]).toEqual(["Acme/octant#412", "APP-31"]);
  });

  it("is answered by its id, never by its title or identifier", () => {
    expect(issueActionTarget(linear)).toEqual({ forge: "linear", issueId: "id-31" });
    expect(issueActionTarget({ ...linear, accountRef: "work" })).toEqual({
      forge: "linear",
      issueId: "id-31",
      accountRef: "work",
    });
    expect(issueActionTarget(github)).toEqual(github);
  });

  it("tells finished work from work nobody will do", () => {
    expect(githubIssueState({ state: "open" })).toEqual({ label: "Open", look: "open" });
    expect(githubIssueState({ state: "closed" }).look).toBe("closed");
    expect(githubIssueState({ state: "closed", stateReason: "completed" }).look).toBe("done");
    expect(githubIssueState({ state: "closed", stateReason: "not-planned" })).toEqual({
      label: "Closed as not planned",
      look: "dropped",
    });
    const looks = ["backlog", "unstarted", "started", "completed", "canceled", "triage"].map(
      (type) => linearIssueState({ name: "Name", type }).look,
    );
    expect(looks).toEqual(["waiting", "waiting", "progress", "done", "dropped", "waiting"]);
  });

  it("says what an answer came to, and never that a doubtful one failed or worked", () => {
    expect(issueOutcomeNotice({ status: "done" }, "comment", "github")).toEqual({
      tone: "done",
      text: "Comment posted.",
    });
    expect(
      issueOutcomeNotice({ status: "refused", reason: "not-connected" }, "comment", "github").text,
    ).toContain("gh auth login");
    expect(
      issueOutcomeNotice({ status: "unavailable", reason: "rate-limited" }, "close", "linear").text,
    ).toBe("Linear asks for a pause. Nothing was changed. Try again later.");
    expect(issueOutcomeNotice({ status: "unconfirmed" }, "create", "linear")).toMatchObject({
      tone: "caution",
      text: expect.stringContaining("Look in the list before you try again."),
    });
  });

  it("sends only what the person changed", () => {
    expect(choiceChanges(["bug", "sync"], new Set(["sync", "docs"]))).toEqual({
      add: ["docs"],
      remove: ["bug"],
    });
  });
});
