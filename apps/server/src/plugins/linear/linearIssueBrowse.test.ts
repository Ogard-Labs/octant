import type { IntegrationHostPort } from "@octant/plugin-host/ports/integration";
import { describe, expect, it, vi } from "vitest";
import { decodeLinearIssueListPage } from "@octant/contracts/linear-issues";
import { executeLinearIssueOperation } from "./linearIssueBrowse";

const issuesPage = {
  data: {
    issues: {
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          identifier: "OCT-188",
          title: "Inbox",
          url: "https://linear.app/octant/issue/OCT-188/inbox",
          state: { name: "Backlog", type: "backlog" },
          assignee: { name: "Henrik" },
        },
      ],
    },
  },
};

function hostPort(page: unknown = issuesPage) {
  const fetch = vi.fn(
    async (_input: Request) => new Response(JSON.stringify(page), { status: 200 }),
  );
  const port: IntegrationHostPort = {
    fetch,
    requestCredential: vi.fn(async () => ({ kind: "granted", reference: "ref-1" }) as never),
    beginPkceAuthorization: vi.fn(),
    refreshPkceAuthorization: vi.fn(),
    revokeCredential: vi.fn(),
  } as unknown as IntegrationHostPort;
  return { port, fetch };
}

describe("linear issue browse", () => {
  it("translates the reserved viewer assignee into an isMe filter, never an id lookup", async () => {
    const { port, fetch } = hostPort();
    const result = await executeLinearIssueOperation(port, "list-issues", {
      filter: { assigneeId: "me" },
    });
    expect(result).toMatchObject({ kind: "ok" });
    const request = fetch.mock.calls[0]?.[0];
    if (request === undefined) throw new Error("Linear GraphQL was never fetched");
    const body = JSON.parse(await request.text()) as {
      variables?: { filter?: unknown };
    };
    expect(body.variables?.filter).toEqual({ assignee: { isMe: { eq: true } } });
  });

  it("resolves a single issue directly by public identifier with team and project metadata", async () => {
    const fetch = vi.fn(
      async (_input: Request) =>
        new Response(
          JSON.stringify({
            data: {
              issues: {
                nodes: [
                  {
                    id: "11111111-1111-4111-8111-111111111111",
                    identifier: "OCT-188",
                    title: "Inbox",
                    description: "Scoped details",
                    url: "https://linear.app/octant/issue/OCT-188/inbox",
                    team: { id: "team-oct", key: "OCT" },
                    project: { id: "proj-1" },
                    state: { name: "Backlog", type: "backlog" },
                    assignee: { name: "Henrik" },
                    priority: 2,
                    comments: { nodes: [] },
                  },
                ],
              },
            },
          }),
          { status: 200 },
        ),
    );
    const port: IntegrationHostPort = {
      fetch,
      requestCredential: vi.fn(async () => ({ kind: "granted", reference: "ref-1" }) as never),
      beginPkceAuthorization: vi.fn(),
      refreshPkceAuthorization: vi.fn(),
      revokeCredential: vi.fn(),
    } as unknown as IntegrationHostPort;

    const result = await executeLinearIssueOperation(port, "get-issue-by-identifier", {
      identifier: "OCT-188",
    });
    expect(result).toMatchObject({
      kind: "ok",
      value: {
        identifier: "OCT-188",
        teamId: "team-oct",
        teamKey: "OCT",
        projectId: "proj-1",
        assignee: "Henrik",
        priority: "high",
      },
    });
    const request = fetch.mock.calls[0]?.[0];
    if (request === undefined) throw new Error("Linear GraphQL was never fetched");
    const body = JSON.parse(await request.text()) as {
      query?: string;
      variables?: { teamKey?: string; number?: number };
    };
    expect(body.query).toContain("issues(first: 1");
    expect(body.variables).toEqual({ teamKey: "OCT", number: 188 });
  });

  it("lists exactly the issue an identifier names, within the team, whatever titles hold it", async () => {
    const { port, fetch } = hostPort();
    const result = await executeLinearIssueOperation(port, "list-issues", {
      identifier: "OCT-188",
      filter: { teamId: "team-oct" },
    });
    expect(result).toMatchObject({ kind: "ok" });
    const request = fetch.mock.calls[0]?.[0];
    if (request === undefined) throw new Error("Linear GraphQL was never fetched");
    const body = JSON.parse(await request.text()) as {
      query?: string;
      variables?: { filter?: unknown };
    };
    // No title clause: recently updated titles cannot take the issue's place in the page.
    expect(body.variables?.filter).toEqual({
      and: [
        { number: { eq: 188 }, team: { key: { eqIgnoreCase: "OCT" } } },
        { team: { id: { eq: "team-oct" } } },
      ],
    });
    expect(body.query).not.toContain("comments");
    expect(body.query).not.toContain("description");
  });

  it("reads when each listed issue was opened from the list it already asks Linear for", async () => {
    const [node] = issuesPage.data.issues.nodes;
    const { port, fetch } = hostPort({
      data: {
        issues: {
          pageInfo: { hasNextPage: false },
          nodes: [
            { ...node, createdAt: "2026-12-01T08:15:00.000Z" },
            {
              ...node,
              id: "22222222-2222-4222-8222-222222222222",
              identifier: "OCT-189",
              createdAt: "a while ago",
            },
            { ...node, id: "33333333-3333-4333-8333-333333333333", identifier: "OCT-190" },
          ],
        },
      },
    });
    const result = await executeLinearIssueOperation(port, "list-issues", {});
    if (result.kind !== "ok") throw new Error(result.kind);
    const page = decodeLinearIssueListPage(result.value);
    expect(page.rows.map((row) => row.identifier)).toEqual(["OCT-188", "OCT-189", "OCT-190"]);
    expect(page.rows.map((row) => row.createdAt)).toEqual([
      "2026-12-01T08:15:00.000Z",
      undefined,
      undefined,
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const request = fetch.mock.calls[0]?.[0];
    if (request === undefined) throw new Error("Linear GraphQL was never fetched");
    const body = JSON.parse(await request.text()) as { query?: string };
    expect(body.query).toContain("query BrowseIssues");
    expect(body.query).toContain("createdAt");
  });

  it("translates stateCategory into workflow state type filters", async () => {
    const { port, fetch } = hostPort();
    const result = await executeLinearIssueOperation(port, "list-issues", {
      filter: { stateCategory: "open", teamId: "team-oct" },
    });
    expect(result).toMatchObject({ kind: "ok" });
    const request = fetch.mock.calls[0]?.[0];
    if (request === undefined) throw new Error("Linear GraphQL was never fetched");
    const body = JSON.parse(await request.text()) as {
      variables?: { filter?: unknown };
    };
    expect(body.variables?.filter).toEqual({
      and: [
        { team: { id: { eq: "team-oct" } } },
        { state: { type: { nin: ["completed", "canceled"] } } },
      ],
    });
  });
});
