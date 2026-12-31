import { describe, expect, it } from "vitest";
import {
  decodeLinearIssueDetail,
  decodeLinearIssueFilterOptions,
  decodeLinearIssueGetInput,
  decodeLinearIssueListInput,
  decodeLinearIssueListPage,
  linearIssueBrowseAvailable,
  LinearIssueListPage,
} from "./linearIssues";
import { decodeHostAnswer } from "./hostAnswer";

const row = {
  id: "11111111-1111-4111-8111-111111111111",
  identifier: "ENG-12",
  title: "Browse issues in the workspace",
  state: { name: "In Progress", type: "started" },
  assignee: "Ada",
  url: "https://linear.app/ogard-labs/issue/ENG-12",
} as const;

describe("Linear issue contracts", () => {
  it("accepts a bounded issue list page with identifier, title, state, and assignee", () => {
    const decoded = decodeLinearIssueListPage({
      rows: [row],
      hasNextPage: true,
      endCursor: "eyJwYWdlIjoyfQ==",
    });
    expect(decoded.rows).toHaveLength(1);
    expect(decoded.rows[0]?.identifier).toBe("ENG-12");
    expect(decoded.hasNextPage).toBe(true);
  });

  it("carries when an issue was opened, and still reads a page from a host that predates it", () => {
    const opened = decodeLinearIssueListPage({
      rows: [{ ...row, createdAt: "2026-12-01T08:15:00.000Z" }],
      hasNextPage: false,
    });
    expect(opened.rows[0]?.createdAt).toBe("2026-12-01T08:15:00.000Z");
    expect(() =>
      decodeLinearIssueListPage({ rows: [{ ...row, createdAt: "yesterday" }], hasNextPage: false }),
    ).toThrow();

    const older = decodeHostAnswer(LinearIssueListPage)({ rows: [row], hasNextPage: false });
    expect(older.rows[0]).toMatchObject({ identifier: "ENG-12" });
    expect(older.rows[0]).not.toHaveProperty("createdAt");
  });

  it("accepts the reserved viewer assignee so a client can ask for its own issues", () => {
    expect(decodeLinearIssueListInput({ filter: { assigneeId: "me" } })).toMatchObject({
      filter: { assigneeId: "me" },
    });
  });

  it("accepts search and basic filters on a list request", () => {
    expect(
      decodeLinearIssueListInput({
        search: "browse",
        filter: {
          teamId: "22222222-2222-4222-8222-222222222222",
          stateId: "33333333-3333-4333-8333-333333333333",
          assigneeId: "unassigned",
          projectId: "44444444-4444-4444-8444-444444444444",
        },
        pageSize: 25,
      }),
    ).toMatchObject({ search: "browse", pageSize: 25 });
  });

  it("bounds page size between 1 and 50", () => {
    expect(decodeLinearIssueListInput({ pageSize: 50 }).pageSize).toBe(50);
    expect(() => decodeLinearIssueListInput({ pageSize: 0 })).toThrow();
    expect(() => decodeLinearIssueListInput({ pageSize: 51 })).toThrow();
  });

  it("rejects token-like text and Linear URLs that could smuggle credentials", () => {
    expect(() => decodeLinearIssueListInput({ search: "lin_api_abcdefghijklmnop" })).toThrow();
    expect(() =>
      decodeLinearIssueListPage({
        rows: [
          {
            ...row,
            url: "https://user:lin_api_secret@linear.app/ogard-labs/issue/ENG-12",
          },
        ],
        hasNextPage: false,
      }),
    ).toThrow();
    expect(() =>
      decodeLinearIssueDetail({
        ...row,
        description: "bearer abcdefghijklmnopqrst",
        descriptionTruncated: false,
        comments: [],
      }),
    ).toThrow();
  });

  it("accepts ordinary issue text that uses the word authorization", () => {
    expect(
      decodeLinearIssueListPage({
        rows: [{ ...row, title: "Fix authorization for the settings card" }],
        hasNextPage: false,
      }).rows[0]?.title,
    ).toBe("Fix authorization for the settings card");
    expect(decodeLinearIssueListInput({ search: "authorization" }).search).toBe("authorization");
  });

  it("accepts ordinary titles and searches that mention a bearer token", () => {
    expect(
      decodeLinearIssueListPage({
        rows: [{ ...row, title: "Rotate the bearer token before the next cutover" }],
        hasNextPage: false,
      }).rows[0]?.title,
    ).toBe("Rotate the bearer token before the next cutover");
    expect(decodeLinearIssueListInput({ search: "bearer token" }).search).toBe("bearer token");
    expect(
      decodeLinearIssueDetail({
        ...row,
        description: "bearer abcdef",
        descriptionTruncated: false,
        comments: [],
      }).description,
    ).toBe("bearer abcdef");
  });

  it("carries an issue's priority, and still reads an issue from a host that sends none", () => {
    const detail = { ...row, description: "", descriptionTruncated: false, comments: [] };
    expect(decodeLinearIssueDetail({ ...detail, priority: "high" }).priority).toBe("high");
    expect(decodeLinearIssueDetail(detail).priority).toBeUndefined();
    expect(() => decodeLinearIssueDetail({ ...detail, priority: "soon" })).toThrow();
  });

  it("accepts a bounded issue detail and filter options", () => {
    expect(
      decodeLinearIssueDetail({
        ...row,
        description: "Read-only browse.",
        descriptionTruncated: false,
        comments: [
          {
            author: "Ada",
            createdAt: "2026-08-11T10:00:00Z",
            body: "Looks good",
            truncated: false,
          },
        ],
      }).comments,
    ).toHaveLength(1);
    expect(decodeLinearIssueGetInput({ id: row.id }).id).toBe(row.id);
    expect(linearIssueBrowseAvailable([])).toBe(false);
    expect(linearIssueBrowseAvailable([{ operationId: "list-issues", available: false }])).toBe(
      false,
    );
    expect(linearIssueBrowseAvailable([{ operationId: "list-issues", available: true }])).toBe(
      true,
    );
    expect(
      decodeLinearIssueFilterOptions({
        teams: [{ id: "22222222-2222-4222-8222-222222222222", label: "Engineering" }],
        states: [{ id: "33333333-3333-4333-8333-333333333333", label: "In Progress" }],
        assignees: [{ id: "unassigned", label: "Unassigned" }],
        projects: [{ id: "44444444-4444-4444-8444-444444444444", label: "Octant" }],
      }).assignees[0]?.id,
    ).toBe("unassigned");
  });
});
