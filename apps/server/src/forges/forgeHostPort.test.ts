import { describe, expect, it, vi } from "vitest";
import type { ForgeHost } from "@octant/plugin-api/forge";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-api/integration";
import {
  decodeForgeHost,
  decodeForgeKind,
  decodeForgeRepositoryPath,
} from "@octant/contracts/forge-identity";
import { gitlabForgeAdapter } from "../plugins/gitlab/gitlabForgeAdapter";
import { createForgeHostPort, type ForgeRequestCredential } from "./forgeHostPort";
import { GITLAB_GRAPHQL_READS } from "./gitlabSignIn";

const host = "gitlab.example" as ForgeHost;

function redirect(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

describe("forge host port", () => {
  it("reaches only its request's forge host, over HTTPS", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("ok"));
    const { port } = createForgeHostPort({ host, effective: () => true, fetch });
    await expect(
      port.fetch(new Request("https://gitlab.example/api/v4/version")),
    ).resolves.toBeInstanceOf(Response);
    for (const url of [
      "https://elsewhere.example/api/v4/version",
      "http://gitlab.example/api/v4/version",
      "https://gitlab.example:8443/api/v4/version",
      "https://gitlab.example.evil.example/api/v4/version",
    ]) {
      await expect(port.fetch(new Request(url)), url).rejects.toThrow(/refused/);
    }
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("stops when the call settles or the plugin stops being effective", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("ok"));
    let effective = true;
    const first = createForgeHostPort({ host, effective: () => effective, fetch });
    first.settle();
    await expect(
      first.port.fetch(new Request("https://gitlab.example/api/v4/user")),
    ).rejects.toThrow(/refused/);
    const second = createForgeHostPort({ host, effective: () => effective, fetch });
    effective = false;
    await expect(
      second.port.fetch(new Request("https://gitlab.example/api/v4/user")),
    ).rejects.toThrow(/refused/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("follows at most three redirects on the same origin and refuses one to another origin", async () => {
    const answers = [
      redirect("/api/v4/a"),
      redirect("https://gitlab.example/api/v4/b", 301),
      redirect("/api/v4/c", 307),
      new Response("done"),
    ];
    const fetch = vi.fn(async (_request: Request) => answers.shift() ?? new Response("extra"));
    const { port } = createForgeHostPort({ host, effective: () => true, fetch });
    const response = await port.fetch(new Request("https://gitlab.example/api/v4/start"));
    await expect(response.text()).resolves.toBe("done");
    expect(fetch.mock.calls.map(([request]) => new URL(request.url).pathname)).toEqual([
      "/api/v4/start",
      "/api/v4/a",
      "/api/v4/b",
      "/api/v4/c",
    ]);

    const loop = vi.fn(async (_request: Request) => redirect("/api/v4/again"));
    const looping = createForgeHostPort({ host, effective: () => true, fetch: loop });
    await expect(
      looping.port.fetch(new Request("https://gitlab.example/api/v4/x")),
    ).rejects.toThrow(/refused/);
    expect(loop).toHaveBeenCalledTimes(4);

    const away = vi.fn(async (_request: Request) => redirect("https://elsewhere.example/steal"));
    const leaving = createForgeHostPort({ host, effective: () => true, fetch: away });
    await expect(
      leaving.port.fetch(new Request("https://gitlab.example/api/v4/x")),
    ).rejects.toThrow(/refused/);
    expect(away).toHaveBeenCalledOnce();
  });

  it("follows a 307 that repeats a POST with its body on the same origin", async () => {
    const answers = [redirect("/api/v4/moved", 307), new Response("done")];
    const bodies: string[] = [];
    const fetch = vi.fn(async (request: Request) => {
      bodies.push(await request.text());
      return answers.shift() ?? new Response("extra");
    });
    const { port } = createForgeHostPort({ host, effective: () => true, fetch });
    const response = await port.fetch(
      new Request("https://gitlab.example/api/v4/start", { method: "POST", body: '{"a":1}' }),
    );
    await expect(response.text()).resolves.toBe("done");
    expect(fetch.mock.calls.map(([request]) => request.method)).toEqual(["POST", "POST"]);
    expect(bodies).toEqual(['{"a":1}', '{"a":1}']);
  });
});

const TOKEN = `glpat-${"Zq9Xw8Vt".repeat(4)}`;
const RENEWED = `glpat-${"Rn7Yu6Ts".repeat(4)}`;

function credential(
  options: { readonly origin?: string; readonly prefix?: string; readonly renewed?: boolean } = {},
): ForgeRequestCredential & { readonly renewals: () => number; readonly released: () => boolean } {
  let token = TOKEN;
  let renewals = 0;
  let released = false;
  return {
    origin: options.origin ?? "https://gitlab.example",
    prefix: options.prefix ?? "",
    apiPaths: ["/api/v4/", "/api/graphql"],
    graphqlReads: GITLAB_GRAPHQL_READS,
    authorization: () => `Bearer ${token}`,
    renew: async () => {
      renewals += 1;
      if (options.renewed === false) return false;
      token = RENEWED;
      return true;
    },
    release: () => {
      released = true;
    },
    renewals: () => renewals,
    released: () => released,
  };
}

function signedIn(
  port: { readonly signIn?: string },
  url: string,
  init: RequestInit = {},
): Request {
  const headers = new Headers(init.headers);
  if (port.signIn !== undefined) headers.set(INTEGRATION_CREDENTIAL_REF_HEADER, port.signIn);
  return new Request(url, { ...init, headers });
}

describe("forge host port with a host-attached sign-in", () => {
  it("a GitLab request carries the host's login, which the adapter never sees", async () => {
    const seen: Request[] = [];
    const fetch = vi.fn(async (request: Request) => {
      seen.push(request);
      return new Response("{}");
    });
    const held = credential();
    const { port, settle } = createForgeHostPort({
      host,
      effective: () => true,
      fetch,
      credential: held,
    });
    expect(port.signIn).toEqual(expect.any(String));
    expect(JSON.stringify(port)).not.toContain(TOKEN);
    expect(port.signIn).not.toContain(TOKEN);
    await port.fetch(signedIn(port, "https://gitlab.example/api/v4/user"));
    expect(seen[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(seen[0]?.headers.has(INTEGRATION_CREDENTIAL_REF_HEADER)).toBe(false);
    // A request without the reference goes out without the login.
    await port.fetch(new Request("https://gitlab.example/api/v4/version"));
    expect(seen[1]?.headers.has("authorization")).toBe(false);
    settle();
    expect(held.released()).toBe(true);
  });

  it("the adapter's fetch refuses any host but the request's forge host", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("{}"));
    const { port } = createForgeHostPort({
      host,
      effective: () => true,
      fetch,
      credential: credential(),
    });
    for (const url of [
      "https://elsewhere.example/api/v4/user",
      "https://gitlab.example.evil.example/api/v4/user",
      "https://gitlab.example:8443/api/v4/user",
      "https://gitlab.example/users/sign_in",
      "https://gitlab.example/api/v4",
      "https://gitlab.example/api/graphql/extra",
    ]) {
      await expect(port.fetch(signedIn(port, url)), url).rejects.toThrow(/refused/);
    }
    for (const header of [
      "authorization",
      "private-token",
      "job-token",
      "cookie",
      "host",
      "forwarded",
      "x-forwarded-host",
      "proxy-authorization",
    ]) {
      await expect(
        port.fetch(
          new Request("https://gitlab.example/api/v4/user", { headers: { [header]: "x" } }),
        ),
        header,
      ).rejects.toThrow(/refused/);
    }
    await expect(
      port.fetch(
        new Request("https://gitlab.example/api/v4/user", {
          headers: { [INTEGRATION_CREDENTIAL_REF_HEADER]: "someone-elses" },
        }),
      ),
    ).rejects.toThrow(/refused/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("maps the request onto the address glab names, a subfolder included", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("{}"));
    const { port } = createForgeHostPort({
      host,
      effective: () => true,
      fetch,
      credential: credential({ prefix: "/gitlab" }),
    });
    await port.fetch(signedIn(port, "https://gitlab.example/api/v4/projects?search=a"));
    expect(fetch.mock.calls[0]?.[0].url).toBe(
      "https://gitlab.example/gitlab/api/v4/projects?search=a",
    );
    // A same-origin redirect out of the subfolder is refused, even onto another API path.
    const away = vi.fn(async (_request: Request) => redirect("/public/api/v4/user"));
    const subfolder = createForgeHostPort({
      host,
      effective: () => true,
      fetch: away,
      credential: credential({ prefix: "/gitlab" }),
    });
    await expect(
      subfolder.port.fetch(signedIn(subfolder.port, "https://gitlab.example/api/v4/user")),
    ).rejects.toThrow(/refused/);
    expect(away).toHaveBeenCalledOnce();
  });

  it("a redirect to another host is refused without sending the credential", async () => {
    const away = vi.fn(async (_request: Request) =>
      redirect("https://elsewhere.example/api/v4/user"),
    );
    const { port } = createForgeHostPort({
      host,
      effective: () => true,
      fetch: away,
      credential: credential(),
    });
    await expect(port.fetch(signedIn(port, "https://gitlab.example/api/v4/user"))).rejects.toThrow(
      /refused/,
    );
    expect(away).toHaveBeenCalledOnce();
    expect(
      away.mock.calls.every(([request]) => new URL(request.url).host === "gitlab.example"),
    ).toBe(true);

    const outside = vi.fn(async (_request: Request) => redirect("/users/sign_in"));
    const leaving = createForgeHostPort({
      host,
      effective: () => true,
      fetch: outside,
      credential: credential(),
    });
    await expect(
      leaving.port.fetch(signedIn(leaving.port, "https://gitlab.example/api/v4/user")),
    ).rejects.toThrow(/refused/);
    expect(outside).toHaveBeenCalledOnce();
  });

  it("reads the login again once on a 401 and retries that call once", async () => {
    const answers = [new Response(null, { status: 401 }), new Response("{}")];
    const seen: string[] = [];
    const fetch = vi.fn(async (request: Request) => {
      seen.push(request.headers.get("authorization") ?? "");
      return answers.shift() ?? new Response(null, { status: 401 });
    });
    const held = credential();
    const { port } = createForgeHostPort({ host, effective: () => true, fetch, credential: held });
    const first = await port.fetch(signedIn(port, "https://gitlab.example/api/v4/user"));
    expect(first.status).toBe(200);
    expect(seen).toEqual([`Bearer ${TOKEN}`, `Bearer ${RENEWED}`]);
    // A second refusal in the same call is the answer: the login is not read a third time.
    const second = await port.fetch(signedIn(port, "https://gitlab.example/api/v4/user"));
    expect(second.status).toBe(401);
    expect(held.renewals()).toBe(1);
  });
});

describe("forge read call's port", () => {
  const project = "acme/platform/app";
  const encoded = encodeURIComponent(project);
  const readPort = (
    fetch: (request: Request) => Promise<Response>,
    held: ForgeRequestCredential | undefined = credential(),
  ) =>
    createForgeHostPort({
      host,
      effective: () => true,
      fetch,
      readScope: { repositoryPath: project },
      ...(held === undefined ? {} : { credential: held }),
    });
  const graphql = (port: { readonly signIn?: string }, body: unknown) =>
    signedIn(port, "https://gitlab.example/api/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const query =
    "query($fullPath: ID!, $iids: [String!]) { project(fullPath: $fullPath) { mergeRequests(iids: $iids) { nodes { iid } } } }";

  it("a read call's port refuses a write method", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("{}"));
    const { port } = readPort(fetch);
    const url = `https://gitlab.example/api/v4/projects/${encoded}/merge_requests/12`;
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      await expect(
        port.fetch(signedIn(port, url, { method, body: method === "DELETE" ? null : "{}" })),
        method,
      ).rejects.toThrow(/refused/);
    }
    expect(fetch).not.toHaveBeenCalled();
    await port.fetch(signedIn(port, url));
    await port.fetch(signedIn(port, url, { method: "HEAD" }));
    expect(fetch.mock.calls.map(([request]) => request.method)).toEqual(["GET", "HEAD"]);
  });

  it("a read call's port refuses another project's path on the same host", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("{}"));
    const { port } = readPort(fetch);
    for (const path of [
      "/api/v4/user",
      "/api/v4/projects",
      "/api/v4/projects/42",
      `/api/v4/projects/${encodeURIComponent("acme/platform/other")}`,
      `/api/v4/projects/${encodeURIComponent("acme/platform/app-two")}/merge_requests`,
      `/api/v4/projects/${encodeURIComponent("acme/platform/app/../other")}/merge_requests`,
      `/api/v4/projects/${encoded}/../${encodeURIComponent("acme/other")}/merge_requests`,
      "/api/v4/groups/acme/merge_requests",
    ]) {
      await expect(
        port.fetch(signedIn(port, `https://gitlab.example${path}`)),
        path,
      ).rejects.toThrow(/refused/);
    }
    expect(fetch).not.toHaveBeenCalled();
    await port.fetch(signedIn(port, `https://gitlab.example/api/v4/projects/${encoded}`));
    await port.fetch(
      signedIn(
        port,
        `https://gitlab.example/api/v4/projects/${encodeURIComponent("ACME/Platform/App")}/merge_requests?state=opened`,
      ),
    );
    expect(fetch).toHaveBeenCalledTimes(2);

    const away = vi.fn(async (_request: Request) =>
      redirect(`/api/v4/projects/${encodeURIComponent("acme/other")}`),
    );
    const redirected = readPort(away);
    await expect(
      redirected.port.fetch(
        signedIn(redirected.port, `https://gitlab.example/api/v4/projects/${encoded}`),
      ),
    ).rejects.toThrow(/refused/);
    expect(away).toHaveBeenCalledOnce();
  });

  it("a read call's port admits the GitLab adapter's own list and detail queries", async () => {
    const graphqlBodies: string[] = [];
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === "POST") {
        graphqlBodies.push(await request.text());
        return Response.json({ data: { project: {} } });
      }
      if (url.pathname.endsWith("/merge_requests")) {
        return Response.json([
          {
            iid: 12,
            web_url: `https://gitlab.example/${project}/-/merge_requests/12`,
            title: "Search",
            state: "opened",
            author: { username: "ada" },
            target_branch: "main",
            source_branch: "search",
            updated_at: "2026-12-16T10:00:00.000Z",
          },
        ]);
      }
      if (url.pathname.endsWith("/merge_requests/12")) {
        return Response.json({
          iid: 12,
          web_url: `https://gitlab.example/${project}/-/merge_requests/12`,
          title: "Search",
          state: "opened",
          author: { username: "ada" },
          target_branch: "main",
          source_branch: "search",
          updated_at: "2026-12-16T10:00:00.000Z",
          target_project_id: 7,
          head_pipeline: { id: 1, project_id: 7, status: "success" },
        });
      }
      return Response.json([]);
    });
    const repository = {
      forge: decodeForgeKind("gitlab"),
      host: decodeForgeHost("gitlab.example"),
      path: decodeForgeRepositoryPath(project),
    };
    const adapter = gitlabForgeAdapter();
    const callSignal = new AbortController().signal;
    await adapter.listChangeRequests(
      { repository, state: "open", limit: 5 },
      readPort(fetch).port,
      callSignal,
    );
    await adapter.readChangeRequest(
      { repository, changeRequest: { number: 12 }, sections: ["checks"], maxDiffBytes: 0 },
      readPort(fetch).port,
      callSignal,
    );
    // The list enrichment, and the detail query with the pipeline's id and jobs.
    expect(graphqlBodies).toHaveLength(2);
    const detail = JSON.parse(graphqlBodies[1] ?? "{}") as { readonly query?: string };
    expect(detail.query).toMatch(/headPipeline \{\s+id\s+status\s+jobs/);
  });

  it("a read call's port refuses any GraphQL that leaves the project or the allowlist, before it sends the login", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("{}"));
    const { port } = readPort(fetch);
    await port.fetch(graphql(port, { query, variables: { fullPath: project, iids: ["1", "12"] } }));
    expect(fetch).toHaveBeenCalledOnce();
    const head = "query($fullPath: ID!)";
    const rooted = (selection: string) =>
      `${head} { project(fullPath: $fullPath) { ${selection} } }`;
    const refusedQueries: ReadonlyArray<readonly [string, string]> = [
      ["projects at the root", "{ projects(membership: true) { nodes { fullPath } } }"],
      [
        "a second root field",
        `${head} { project(fullPath: $fullPath) { mergeRequests { nodes { iid } } } currentUser { username } }`,
      ],
      ["the current user", "{ currentUser { username } }"],
      ["a merge request by id at the root", "{ mergeRequest(id: 1) { iid } }"],
      ["a group below the project", rooted("group { projects { nodes { fullPath } } }")],
      ["the fork the project came from", rooted("forkedFrom { fullPath }")],
      [
        "a fragment spread",
        `${rooted("...Fields")} fragment Fields on Project { mergeRequests { nodes { iid } } }`,
      ],
      ["an inline fragment", rooted("... on Project { mergeRequests { nodes { iid } } }")],
      ["a directive", rooted("mergeRequests @include(if: true) { nodes { iid } }")],
      ["an alias to a field off the allowlist", rooted("mergeRequests: group { fullPath }")],
      [
        "an alias at the root",
        `${head} { other: project(fullPath: $fullPath) { mergeRequests { nodes { iid } } } }`,
      ],
      ["introspection", "{ __schema { types { name } } }"],
      ["a type name", rooted("__typename")],
      [
        "an operation name",
        `query Named($fullPath: ID!) { project(fullPath: $fullPath) { mergeRequests { nodes { iid } } } }`,
      ],
      [
        "a mutation",
        "mutation($fullPath: ID!) { mergeRequestAccept(input: {projectPath: $fullPath}) { errors } }",
      ],
      ["a subscription", "subscription { mergeRequestMergeStatusUpdated { iid } }"],
      [
        "a string literal",
        'query { project(fullPath: "acme/other") { mergeRequests { nodes { iid } } } }',
      ],
      [
        "a default value",
        `query($fullPath: ID! = $fullPath) { project(fullPath: $fullPath) { mergeRequests { nodes { iid } } } }`,
      ],
      [
        "an argument off the allowlist",
        rooted("mergeRequests(authorUsername: $fullPath) { nodes { iid } }"),
      ],
      ["a selection under a leaf", rooted("mergeRequests { nodes { iid { id } } }")],
    ];
    for (const [label, refusedQuery] of refusedQueries) {
      await expect(
        port.fetch(
          graphql(port, { query: refusedQuery, variables: { fullPath: project, iid: project } }),
        ),
        label,
      ).rejects.toThrow(/refused/);
    }
    for (const [label, body] of [
      ["a foreign variable", { query, variables: { fullPath: "acme/other", iids: ["1"] } }],
      [
        "a foreign variable in a list",
        { query, variables: { fullPath: project, iids: ["1", "x"] } },
      ],
      ["another field", { query, variables: { fullPath: project }, operationName: "Other" }],
      ["no query", { variables: { fullPath: project } }],
      ["no variables", { query }],
      ["not JSON", "query { currentUser { username } }"],
    ] as const) {
      await expect(port.fetch(graphql(port, body)), label).rejects.toThrow(/refused/);
    }
    await expect(
      port.fetch(
        signedIn(port, `https://gitlab.example/api/graphql?query=${encodeURIComponent(query)}`),
      ),
    ).rejects.toThrow(/refused/);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("a read call's port refuses a GraphQL body GitLab would not read as JSON", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("{}"));
    const { port } = readPort(fetch);
    const body = JSON.stringify({ query, variables: { fullPath: project, iids: ["1"] } });
    for (const contentType of [
      "application/x-www-form-urlencoded",
      "text/plain;charset=UTF-8",
      "multipart/form-data; boundary=x",
      "application/json, application/x-www-form-urlencoded",
    ]) {
      await expect(
        port.fetch(
          signedIn(port, "https://gitlab.example/api/graphql", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
          }),
        ),
        contentType,
      ).rejects.toThrow(/refused/);
    }
    // A body with no Content-Type of its own is sent as text/plain.
    await expect(
      port.fetch(signedIn(port, "https://gitlab.example/api/graphql", { method: "POST", body })),
    ).rejects.toThrow(/refused/);
    expect(fetch).not.toHaveBeenCalled();
    for (const contentType of ["Application/JSON", "application/json; charset=utf-8"]) {
      await port.fetch(
        signedIn(port, "https://gitlab.example/api/graphql", {
          method: "POST",
          headers: { "content-type": contentType },
          body,
        }),
      );
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("a read call's port sends no GraphQL with a sign-in that holds no GraphQL allowlist", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("{}"));
    const { graphqlReads: _dropped, ...withoutAllowlist } = credential();
    const { port } = readPort(fetch, withoutAllowlist);
    await expect(
      port.fetch(graphql(port, { query, variables: { fullPath: project, iids: ["1"] } })),
    ).rejects.toThrow(/refused/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("an allowed GraphQL request carries only the opaque sign-in reference to the host", async () => {
    const seen: Request[] = [];
    const fetch = vi.fn(async (request: Request) => {
      seen.push(request);
      return new Response("{}");
    });
    const { port } = readPort(fetch);
    expect(port.signIn).toEqual(expect.any(String));
    expect(port.signIn).not.toContain(TOKEN);
    const asked = graphql(port, { query, variables: { fullPath: project } });
    expect(asked.headers.get(INTEGRATION_CREDENTIAL_REF_HEADER)).toBe(port.signIn);
    await port.fetch(asked);
    const sent = seen[0];
    expect(sent?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(sent?.headers.has(INTEGRATION_CREDENTIAL_REF_HEADER)).toBe(false);
    await expect(sent?.text()).resolves.not.toContain(TOKEN);
  });

  it("a redirect of a POST with a body to another address is refused without the credential", async () => {
    const away = vi.fn(async (_request: Request) =>
      redirect("https://elsewhere.example/api/graphql", 307),
    );
    const { port } = readPort(away);
    await expect(
      port.fetch(graphql(port, { query, variables: { fullPath: project } })),
    ).rejects.toThrow(/refused/);
    expect(away).toHaveBeenCalledOnce();
    expect(
      away.mock.calls.every(([request]) => new URL(request.url).host === "gitlab.example"),
    ).toBe(true);
  });
});
