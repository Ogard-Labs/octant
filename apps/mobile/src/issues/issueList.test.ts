import type { MobileRemoteTransport } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import { createMobileMockScenario } from "../dev/mobileMockScenario";
import {
  readGithubIssues,
  readLinearIssues,
  readLinearTeams,
  readLinearWorkspaces,
  readRecentRepositories,
  searchRepositories,
} from "./issueList";

type Send = Parameters<MobileRemoteTransport["authenticatedFetch"]>[0];

function sample(): MobileRemoteTransport {
  const transport = createMobileMockScenario("full").transports[0];
  if (transport === undefined) throw new Error("Expected a sample computer.");
  return transport;
}
/** A computer that answers one path by itself and the rest as the sample does. */
function answering(path: string, answer: (request: Send) => Response): MobileRemoteTransport {
  const transport = sample();
  return {
    ...transport,
    authenticatedFetch: async (request: Send) =>
      request.path === path ? answer(request) : transport.authenticatedFetch(request),
  } as MobileRemoteTransport;
}
const value = <Value>(answer: { readonly status: string; readonly value?: Value }): Value => {
  if (answer.status !== "read") throw new Error(`Expected a read, not ${JSON.stringify(answer)}`);
  return answer.value as Value;
};
const catalogue = "/api/github/catalogue/reads";
const octant = { owner: "acme", name: "octant" };

describe("the phone's issue lists", () => {
  it("puts the recent repositories' issues in one list, newest change first", async () => {
    const transport = sample();
    const repositories = value(await readRecentRepositories(transport));
    expect(repositories.map(({ name }) => name)).toEqual(["octant", "octant-site"]);
    const page = value(
      await readGithubIssues(transport, { state: "open", query: "", repositories, merged: true }),
    );
    expect(page.rows.map((row) => `${row.place}${row.number}`)).toEqual([
      "acme/octant#412",
      "acme/octant#409",
      "acme/octant-site#77",
    ]);
    expect(page.cursor).toBeUndefined();
  });

  it("asks one repository for the chosen state and search, and goes on from its cursor", async () => {
    const asked: unknown[] = [];
    const transport = answering(catalogue, (request) => {
      asked.push(JSON.parse(String(request.body)));
      return Response.json({
        kind: "issues",
        page: {
          rows: [],
          sort: "updated-desc",
          hasNextPage: true,
          endCursor: "next",
          freshness: { status: "stale", staleReason: "refresh-failed" },
        },
      });
    });
    const page = await readGithubIssues(transport, {
      state: "closed",
      query: "  sleep ",
      repositories: [octant],
      merged: false,
      cursor: "here",
    });
    expect(asked).toEqual([
      {
        kind: "issues",
        ...octant,
        pageSize: 30,
        state: "closed",
        search: "sleep",
        cursor: "here",
      },
    ]);
    expect(value(page)).toMatchObject({ cursor: "next", notices: [{ key: "stale" }] });
  });

  it("keeps the repositories that answered when another did not", async () => {
    const working = sample();
    const transport = {
      ...working,
      authenticatedFetch: async (request: Send) =>
        String(request.body).includes("octant-site")
          ? Response.json({
              kind: "unavailable",
              capability: "issues-read",
              reason: "rate-limited",
            })
          : working.authenticatedFetch(request),
    } as MobileRemoteTransport;
    const page = value(
      await readGithubIssues(transport, {
        state: "open",
        query: "",
        repositories: [octant, { owner: "acme", name: "octant-site" }],
        merged: true,
      }),
    );
    expect(page.rows).toHaveLength(2);
    expect(page.notices).toEqual([
      expect.objectContaining({
        tone: "failed",
        text: expect.stringMatching(/^acme\/octant-site: /),
      }),
    ]);
  });

  it("says what to do when GitHub or this pairing gives no issues", async () => {
    const unread = async (response: Response) =>
      readGithubIssues(
        answering(catalogue, () => response),
        { state: "open", query: "", repositories: [octant], merged: false },
      );
    expect(await unread(new Response("no", { status: 403 }))).toEqual({
      status: "unread",
      again: false,
      text: expect.stringContaining("Full access"),
    });
    expect(
      await unread(
        Response.json({ kind: "unavailable", capability: "issues-read", reason: "unauthorized" }),
      ),
    ).toMatchObject({ text: "GitHub is not connected on this computer.", again: false });
    expect(await unread(new Response("busy", { status: 503 }))).toMatchObject({ again: true });
  });

  it("searches every repository the account reaches", async () => {
    const found = value(await searchRepositories(sample(), "docs"));
    expect(found).toMatchObject({ rows: [{ owner: "acme", name: "octant-docs" }], more: false });
  });

  it("lists Linear by workspace, team, state and words", async () => {
    const transport = sample();
    const [workspace] = value(await readLinearWorkspaces(transport));
    expect(workspace).toEqual({ accountRef: undefined, label: "Acme" });
    expect(value(await readLinearTeams(transport, undefined))).toEqual([
      { id: "team-app", label: "App" },
    ]);
    const list = async (state: "open" | "closed" | "all", query = "") =>
      value(
        await readLinearIssues(transport, {
          state,
          query,
          accountRef: undefined,
          teamId: "team-app",
        }),
      ).rows.map((row) => row.number);
    expect(await list("open")).toEqual(["APP-31", "APP-28"]);
    expect(await list("closed")).toEqual(["APP-19"]);
    expect(await list("all", "unread mark")).toEqual(["APP-28"]);
  });

  it("says Linear is not connected where the computer has it off or signed out", async () => {
    const accounts = "/api/integrations/linear/accounts";
    for (const response of [
      new Response("missing", { status: 404 }),
      Response.json({ accounts: [], oauthConfigured: true }),
    ])
      expect(await readLinearWorkspaces(answering(accounts, () => response))).toMatchObject({
        status: "unread",
        text: expect.stringContaining("Linear is not connected"),
      });
  });
});
