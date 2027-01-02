import { describe, expect, it } from "vitest";
import { homeListMetaLine } from "./homeListModel";
import { pullRequestListRow } from "./homeListRows";
import { linearStateMark } from "../linear/linearStateMark";
import { openLinearListRow } from "./useStartListRows";
import type { PullRequestCardRow } from "./pullRequests";

const NOW = Date.parse("2026-11-14T12:00:00Z");

function pullRequest(overrides: Partial<PullRequestCardRow> = {}): PullRequestCardRow {
  return {
    key: "k",
    group: "yours",
    projectId: "p" as PullRequestCardRow["projectId"],
    repositoryOwner: "acme" as PullRequestCardRow["repositoryOwner"],
    repositoryName: "app" as PullRequestCardRow["repositoryName"],
    number: 12,
    title: "Make the list calm",
    reference: "app#12",
    ci: "passed",
    review: "in review",
    author: "henrik",
    updatedAt: "2026-11-14T11:55:00Z",
    ...overrides,
  };
}

describe("a row of Home's lists", () => {
  it("says repository, number and age for the person's own pull request, and not who wrote it", () => {
    const row = pullRequestListRow(pullRequest(), NOW, () => undefined);
    expect(homeListMetaLine(row.meta)).toBe("app · #12 · 5m");
    expect(row.title).toBe("Make the list calm");
    expect(JSON.stringify(row)).not.toContain("Your pull request");
  });

  it("names the author of a pull request that waits on the person's review", () => {
    const row = pullRequestListRow(
      pullRequest({ group: "waiting", author: "rista" }),
      NOW,
      () => undefined,
    );
    expect(homeListMetaLine(row.meta)).toBe("app · #12 · rista · 5m");
  });

  it("puts a failing check at the title's edge and says nothing for a plain row in review", () => {
    const failing = pullRequestListRow(pullRequest({ ci: "failed" }), NOW, () => undefined);
    expect(failing.trailing).toBe("Failing");
    expect(failing.tone).toBe("negative");
    const plain = pullRequestListRow(pullRequest({ ci: "none" }), NOW, () => undefined);
    expect(plain.trailing).toBeUndefined();
  });

  it("scopes multi-account Linear rows by accountRef and labels the workspace", () => {
    const base = {
      id: "issue-1" as Parameters<typeof openLinearListRow>[0]["id"],
      identifier: "ENG-42",
      title: "Fix queue stall",
      state: { id: "s1", name: "In Progress", type: "started" as const },
      team: { id: "t1", key: "ENG", name: "Engineering" },
      priority: 2,
      url: "https://linear.app/acme/issue/ENG-42",
    };
    const acme = openLinearListRow(
      { ...base, accountRef: "lin_acme", workspaceLabel: "Acme" },
      undefined,
    );
    const beta = openLinearListRow(
      { ...base, accountRef: "lin_beta", workspaceLabel: "Beta" },
      undefined,
    );
    expect(acme.id).not.toBe(beta.id);
    expect(homeListMetaLine(acme.meta)).toBe("Acme · ENG-42 · In Progress");
    expect(homeListMetaLine(beta.meta)).toBe("Beta · ENG-42 · In Progress");
  });

  it("draws a Linear issue's state as the Issues page does", () => {
    const issue = {
      id: "issue-1" as Parameters<typeof openLinearListRow>[0]["id"],
      identifier: "ENG-42",
      title: "Fix queue stall",
      state: { id: "s1", name: "Todo", type: "unstarted" as const },
      team: { id: "t1", key: "ENG", name: "Engineering" },
      priority: 2,
      url: "https://linear.app/acme/issue/ENG-42",
    };
    const row = openLinearListRow(issue, undefined);
    expect(row.Icon).toBe(linearStateMark("unstarted").Icon);
    expect(row.label).toBe("Open issue");
    expect(row.meta).toContainEqual({ reference: "ENG-42", state: "unknown" });
  });
});
