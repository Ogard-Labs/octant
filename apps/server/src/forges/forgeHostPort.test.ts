import { describe, expect, it, vi } from "vitest";
import type { ForgeHost } from "@octant/plugin-host/ports/forge";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-host/ports/integration";
import {
  decodeForgeHost,
  decodeForgeKind,
  decodeForgeRepositoryPath,
} from "@octant/contracts/forge-identity";
import { gitlabForgeAdapter } from "../plugins/gitlab/gitlabForgeAdapter";
import {
  createForgeHostPort,
  type ForgeRequestCredential,
  type ForgeWriteReach,
} from "./forgeHostPort";
import { GITLAB_GRAPHQL_READS, GITLAB_WRITES } from "./gitlabSignIn";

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
      "/api/v4/groups/acme/members/all/34",
      `/api/v4/projects/${encodeURIComponent("acme/platform/other")}/members/all/34`,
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
    const member = `https://gitlab.example/api/v4/projects/${encoded}/members/all/34`;
    await expect(port.fetch(signedIn(port, member, { method: "POST" }))).rejects.toThrow(/refused/);
    await port.fetch(signedIn(port, member));
    await port.fetch(
      signedIn(
        port,
        `https://gitlab.example/api/v4/projects/${encodeURIComponent("ACME/Platform/App")}/merge_requests?state=opened`,
      ),
    );
    expect(fetch).toHaveBeenCalledTimes(3);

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
          sha: "a".repeat(40),
          head_pipeline: { id: 1, sha: "a".repeat(40), project_id: 7, status: "success" },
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

describe("forge write call's port", () => {
  const project = "acme/platform/app";
  const encoded = encodeURIComponent(project);
  const api = `https://gitlab.example/api/v4/projects/${encoded}`;
  const mergeRequest = `${api}/merge_requests/12`;
  const headSha = "a".repeat(40);
  const writeCredential = (
    options: Parameters<typeof credential>[0] = {},
  ): ReturnType<typeof credential> => ({ ...credential(options), writes: GITLAB_WRITES });
  const writePort = (
    write: ForgeWriteReach,
    fetch: (request: Request) => Promise<Response>,
    held: ForgeRequestCredential = writeCredential(),
  ) =>
    createForgeHostPort({
      host,
      effective: () => true,
      fetch,
      readScope: { repositoryPath: project },
      write,
      credential: held,
    });
  const json = (
    port: { readonly signIn?: string },
    url: string,
    method: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Request =>
    signedIn(port, url, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const okFetch = () =>
    vi.fn(async (request: Request) =>
      request.method === "POST" && request.url.endsWith("/draft_notes")
        ? Response.json({ id: 900 + Math.floor(Math.random() * 99) }, { status: 201 })
        : Response.json({}),
    );
  const sent = (fetch: ReturnType<typeof okFetch>) =>
    fetch.mock.calls.map(([request]) => `${request.method} ${new URL(request.url).pathname}`);
  const path = (url: string) => new URL(url).pathname;

  it("a write call admits only its own action's requests", async () => {
    const cases: ReadonlyArray<{
      readonly reach: ForgeWriteReach;
      readonly admitted: readonly [string, string, unknown];
    }> = [
      {
        reach: { action: "create", head: "feature/x", base: "main" },
        admitted: [
          "POST",
          `${api}/merge_requests`,
          { source_branch: "feature/x", target_branch: "main", title: "Add x", description: "" },
        ],
      },
      {
        reach: { action: "edit", number: 12 },
        admitted: ["PUT", mergeRequest, { title: "Draft: New", description: "Body" }],
      },
      { reach: { action: "draft", number: 12 }, admitted: ["PUT", mergeRequest, { title: "New" }] },
      {
        reach: { action: "state", number: 12, state: "closed" },
        admitted: ["PUT", mergeRequest, { state_event: "close" }],
      },
      {
        reach: { action: "comment", number: 12 },
        admitted: ["POST", `${mergeRequest}/notes`, { body: "Thanks." }],
      },
      {
        reach: { action: "reply", number: 12, threadId: "abc123" },
        admitted: ["POST", `${mergeRequest}/discussions/abc123/notes`, { body: "Fixed." }],
      },
      {
        reach: { action: "resolve", number: 12, threadId: "abc123", resolved: true },
        admitted: ["PUT", `${mergeRequest}/discussions/abc123`, { resolved: true }],
      },
      {
        reach: { action: "unapprove", number: 12 },
        admitted: ["POST", `${mergeRequest}/unapprove`, undefined],
      },
      {
        reach: { action: "reviewers", number: 12 },
        admitted: ["PUT", mergeRequest, { reviewer_ids: [4, 7] }],
      },
    ];
    for (const { reach, admitted } of cases) {
      const fetch = okFetch();
      const { port } = writePort(reach, fetch);
      const [method, url, body] = admitted;
      await port.fetch(json(port, url, method, body));
      // Reads of the project stay open to every write call.
      await port.fetch(signedIn(port, `${mergeRequest}/diffs?page=2`));
      expect(sent(fetch), reach.action).toEqual([
        `${method} ${path(url)}`,
        `GET ${path(mergeRequest)}/diffs`,
      ]);
      // Every other case's write is refused here, and the same write is sent once.
      for (const other of cases) {
        const [otherMethod, otherUrl, otherBody] = other.admitted;
        await expect(
          port.fetch(json(port, otherUrl, otherMethod, otherBody)),
          `${reach.action} sending ${other.reach.action}`,
        ).rejects.toThrow(/refused/);
      }
      expect(fetch, reach.action).toHaveBeenCalledTimes(2);
    }
  });

  it("a request-changes review may add one draft without a position and no more", async () => {
    const position = { position_type: "text", head_sha: headSha, new_path: "a.ts", new_line: 3 };
    const fetch = okFetch();
    const { port } = writePort(
      {
        action: "review",
        number: 12,
        event: "request-changes",
        headSha,
        lineComments: 1,
        generalDraft: true,
      },
      fetch,
    );
    await port.fetch(json(port, `${mergeRequest}/draft_notes`, "POST", { note: "Needs work" }));
    await expect(
      port.fetch(json(port, `${mergeRequest}/draft_notes`, "POST", { note: "And this" })),
    ).rejects.toThrow(/refused/);
    await port.fetch(json(port, `${mergeRequest}/draft_notes`, "POST", { note: "a", position }));
    await port.fetch(
      json(port, `${mergeRequest}/draft_notes/bulk_publish`, "POST", {
        reviewer_state: "requested_changes",
      }),
    );
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("a request-changes review with no message cannot add a draft without a position", async () => {
    const fetch = okFetch();
    const { port } = writePort(
      {
        action: "review",
        number: 12,
        event: "request-changes",
        headSha,
        lineComments: 0,
        generalDraft: false,
      },
      fetch,
    );
    await expect(
      port.fetch(json(port, `${mergeRequest}/draft_notes`, "POST", { note: "Needs work" })),
    ).rejects.toThrow(/refused/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a comment review cannot add a draft without a position", async () => {
    const fetch = okFetch();
    const { port } = writePort(
      {
        action: "review",
        number: 12,
        event: "comment",
        headSha,
        lineComments: 0,
        generalDraft: false,
      },
      fetch,
    );
    await expect(
      port.fetch(json(port, `${mergeRequest}/draft_notes`, "POST", { note: "Looks fine" })),
    ).rejects.toThrow(/refused/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a review call sends its drafts, then one publish or one approval guarded by the head", async () => {
    const position = { position_type: "text", head_sha: headSha, new_path: "a.ts", new_line: 3 };
    const commentFetch = okFetch();
    const commenting = writePort(
      {
        action: "review",
        number: 12,
        event: "comment",
        headSha,
        lineComments: 2,
        generalDraft: false,
      },
      commentFetch,
    ).port;
    await commenting.fetch(
      json(commenting, `${mergeRequest}/draft_notes`, "POST", { note: "a", position }),
    );
    await commenting.fetch(
      json(commenting, `${mergeRequest}/draft_notes`, "POST", { note: "b", position }),
    );
    await expect(
      commenting.fetch(
        json(commenting, `${mergeRequest}/draft_notes`, "POST", { note: "c", position }),
      ),
    ).rejects.toThrow(/refused/);
    await expect(
      commenting.fetch(
        json(commenting, `${mergeRequest}/draft_notes`, "POST", { note: "general" }),
      ),
    ).rejects.toThrow(/refused/);
    await expect(
      commenting.fetch(
        json(commenting, `${mergeRequest}/draft_notes/bulk_publish`, "POST", {
          note: "Summary",
          reviewer_state: "requested_changes",
        }),
      ),
    ).rejects.toThrow(/refused/);
    await expect(
      commenting.fetch(json(commenting, `${mergeRequest}/approve`, "POST", { sha: headSha })),
    ).rejects.toThrow(/refused/);
    await commenting.fetch(
      json(commenting, `${mergeRequest}/draft_notes/bulk_publish`, "POST", { note: "Summary" }),
    );
    await expect(
      commenting.fetch(json(commenting, `${mergeRequest}/draft_notes/bulk_publish`, "POST", {})),
    ).rejects.toThrow(/refused/);
    expect(commentFetch).toHaveBeenCalledTimes(3);

    const changesFetch = okFetch();
    const requesting = writePort(
      {
        action: "review",
        number: 12,
        event: "request-changes",
        headSha,
        lineComments: 0,
        generalDraft: false,
      },
      changesFetch,
    ).port;
    await requesting.fetch(
      json(requesting, `${mergeRequest}/draft_notes/bulk_publish`, "POST", {
        note: "Needs work",
        reviewer_state: "requested_changes",
      }),
    );
    expect(changesFetch).toHaveBeenCalledOnce();

    const approveFetch = okFetch();
    const approving = writePort(
      {
        action: "review",
        number: 12,
        event: "approve",
        headSha,
        lineComments: 1,
        generalDraft: true,
      },
      approveFetch,
    ).port;
    await expect(
      approving.fetch(
        json(approving, `${mergeRequest}/draft_notes`, "POST", {
          note: "a",
          position: { ...position, head_sha: "b".repeat(40) },
        }),
      ),
    ).rejects.toThrow(/refused/);
    await approving.fetch(
      json(approving, `${mergeRequest}/draft_notes`, "POST", { note: "a", position }),
    );
    await approving.fetch(
      json(approving, `${mergeRequest}/draft_notes`, "POST", { note: "Approved" }),
    );
    await expect(
      approving.fetch(json(approving, `${mergeRequest}/draft_notes/bulk_publish`, "POST", {})),
    ).rejects.toThrow(/refused/);
    for (const body of [
      { sha: "b".repeat(40), publish_review: true },
      { sha: headSha, publish_review: false },
      { sha: headSha, approval_password: "x" },
      { publish_review: true },
    ]) {
      await expect(
        approving.fetch(json(approving, `${mergeRequest}/approve`, "POST", body)),
        JSON.stringify(body),
      ).rejects.toThrow(/refused/);
    }
    await approving.fetch(
      json(approving, `${mergeRequest}/approve`, "POST", { sha: headSha, publish_review: true }),
    );
    await expect(
      approving.fetch(json(approving, `${mergeRequest}/approve`, "POST", { sha: headSha })),
    ).rejects.toThrow(/refused/);
    expect(sent(approveFetch)).toEqual([
      `POST ${path(mergeRequest)}/draft_notes`,
      `POST ${path(mergeRequest)}/draft_notes`,
      `POST ${path(mergeRequest)}/approve`,
    ]);
  });

  it("a comment call cannot approve, merge, change state or name another project", async () => {
    const fetch = okFetch();
    const { port } = writePort({ action: "comment", number: 12 }, fetch);
    const other = `https://gitlab.example/api/v4/projects/${encodeURIComponent("acme/other")}`;
    for (const [method, url, body] of [
      ["POST", `${mergeRequest}/approve`, { sha: headSha }],
      ["PUT", `${mergeRequest}/merge`, {}],
      ["POST", `${mergeRequest}/merge`, {}],
      ["PUT", `${mergeRequest}/rebase`, {}],
      ["POST", `${mergeRequest}/merge_when_pipeline_succeeds`, {}],
      ["PUT", mergeRequest, { state_event: "close" }],
      ["POST", `${api}/merge_requests/13/notes`, { body: "x" }],
      ["POST", `${other}/merge_requests/12/notes`, { body: "x" }],
      ["POST", `${api}/approvals`, { approvals_before_merge: 0 }],
      ["POST", "https://gitlab.example/api/v4/projects/1/merge_requests/12/notes", { body: "x" }],
      ["POST", `${mergeRequest}/notes/../approve`, { sha: headSha }],
    ] as const) {
      await expect(port.fetch(json(port, url, method, body)), `${method} ${url}`).rejects.toThrow(
        /refused/,
      );
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a write call refuses an extra body key, a query string, a method-override header and a GraphQL mutation before the login is attached", async () => {
    const fetch = okFetch();
    const { port } = writePort({ action: "comment", number: 12 }, fetch);
    const notes = `${mergeRequest}/notes`;
    const refusedRequests = [
      json(port, notes, "POST", { body: "x", merge_request_diff_head_sha: headSha }),
      json(port, notes, "POST", { body: "x", internal: true }),
      json(port, `${notes}?body=x`, "POST", { body: "x" }),
      json(port, notes, "POST", { body: "x" }, { "x-http-method-override": "PUT" }),
      json(port, notes, "POST", { body: "x" }, { "x-http-method": "DELETE" }),
      json(port, notes, "POST", { body: "x" }, { "x-method-override": "PUT" }),
      json(port, notes, "POST", { body: "x" }, { "content-encoding": "gzip" }),
      json(port, notes, "POST", { body: 7 }),
      json(port, notes, "POST", ["body"]),
      signedIn(port, notes, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "body=x",
      }),
      signedIn(port, notes, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
      json(port, "https://gitlab.example/api/graphql", "POST", {
        query: `mutation { mergeRequestAccept(input: {projectPath: "${project}", iid: "12"}) { errors } }`,
        variables: {},
      }),
      json(port, `${mergeRequest}/diffs`, "GET", undefined, { "x-http-method-override": "POST" }),
    ];
    for (const request of refusedRequests) {
      await expect(port.fetch(request), `${request.method} ${request.url}`).rejects.toThrow(
        /refused/,
      );
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a discussion id that is not letters and digits is refused before any request", async () => {
    for (const threadId of ["../approve", "abc/def", "abc.def", "", "a".repeat(65), "ab%2Fc"]) {
      const fetch = okFetch();
      const { port } = writePort({ action: "reply", number: 12, threadId }, fetch);
      await expect(
        port.fetch(
          json(port, `${mergeRequest}/discussions/${threadId}/notes`, "POST", { body: "x" }),
        ),
        threadId,
      ).rejects.toThrow(/refused/);
      expect(fetch, threadId).not.toHaveBeenCalled();
    }
  });

  it("a create, state change or reviewer change sends only the values the router fixed", async () => {
    const createFetch = okFetch();
    const creating = writePort(
      { action: "create", head: "feature/x", base: "main" },
      createFetch,
    ).port;
    for (const body of [
      { source_branch: "feature/y", target_branch: "main", title: "x" },
      { source_branch: "feature/x", target_branch: "release", title: "x" },
      { source_branch: "feature/x", target_branch: "main", title: "x", target_project_id: 9 },
      { source_branch: "feature/x", target_branch: "main", title: "x", reviewer_ids: [1] },
      { source_branch: "feature/x", target_branch: "main" },
    ]) {
      await expect(
        creating.fetch(json(creating, `${api}/merge_requests`, "POST", body)),
        JSON.stringify(body),
      ).rejects.toThrow(/refused/);
    }
    expect(createFetch).not.toHaveBeenCalled();

    const stateFetch = okFetch();
    const reopening = writePort({ action: "state", number: 12, state: "open" }, stateFetch).port;
    await expect(
      reopening.fetch(json(reopening, mergeRequest, "PUT", { state_event: "close" })),
    ).rejects.toThrow(/refused/);
    await reopening.fetch(json(reopening, mergeRequest, "PUT", { state_event: "reopen" }));
    expect(stateFetch).toHaveBeenCalledOnce();

    const reviewersFetch = okFetch();
    const reviewers = writePort({ action: "reviewers", number: 12 }, reviewersFetch).port;
    for (const body of [
      { reviewer_ids: ["4"] },
      { reviewer_ids: [4.5] },
      { reviewer_ids: [-1] },
      { reviewer_ids: [4], title: "x" },
      { reviewer_ids: 4 },
    ]) {
      await expect(
        reviewers.fetch(json(reviewers, mergeRequest, "PUT", body)),
        JSON.stringify(body),
      ).rejects.toThrow(/refused/);
    }
    expect(reviewersFetch).not.toHaveBeenCalled();

    const resolveFetch = okFetch();
    const resolving = writePort(
      { action: "resolve", number: 12, threadId: "abc123", resolved: false },
      resolveFetch,
    ).port;
    await expect(
      resolving.fetch(
        json(resolving, `${mergeRequest}/discussions/abc123`, "PUT", { resolved: true }),
      ),
    ).rejects.toThrow(/refused/);
    expect(resolveFetch).not.toHaveBeenCalled();
  });

  it("a line that would run a GitLab quick action is refused before it is sent", async () => {
    const position = { position_type: "text", head_sha: headSha, new_path: "a.ts", new_line: 3 };
    for (const text of ["/merge", "\r/merge", "x\n\r/approve", "Fine.\n/rebase"]) {
      const attempts: ReadonlyArray<readonly [ForgeWriteReach, string, string, unknown]> = [
        [{ action: "comment", number: 12 }, "POST", `${mergeRequest}/notes`, { body: text }],
        [
          { action: "reply", number: 12, threadId: "abc123" },
          "POST",
          `${mergeRequest}/discussions/abc123/notes`,
          { body: text },
        ],
        [
          {
            action: "review",
            number: 12,
            event: "comment",
            headSha,
            lineComments: 1,
            generalDraft: false,
          },
          "POST",
          `${mergeRequest}/draft_notes`,
          { note: text, position },
        ],
        [
          {
            action: "review",
            number: 12,
            event: "approve",
            headSha,
            lineComments: 0,
            generalDraft: true,
          },
          "POST",
          `${mergeRequest}/draft_notes`,
          { note: text },
        ],
        [
          {
            action: "review",
            number: 12,
            event: "comment",
            headSha,
            lineComments: 1,
            generalDraft: false,
          },
          "POST",
          `${mergeRequest}/draft_notes/bulk_publish`,
          { note: text },
        ],
        [{ action: "edit", number: 12 }, "PUT", mergeRequest, { description: text }],
        [
          { action: "create", head: "feature/x", base: "main" },
          "POST",
          `${api}/merge_requests`,
          { source_branch: "feature/x", target_branch: "main", title: "x", description: text },
        ],
      ];
      for (const [reach, method, url, body] of attempts) {
        const fetch = okFetch();
        const { port } = writePort(reach, fetch);
        await expect(
          port.fetch(json(port, url, method, body)),
          `${reach.action} ${JSON.stringify(text)}`,
        ).rejects.toThrow(/quick action/);
        expect(fetch).not.toHaveBeenCalled();
      }
    }
  });

  it("a redirect of a write is refused", async () => {
    const fetch = vi.fn(async (_request: Request) =>
      redirect(`/api/v4/projects/${encoded}/merge_requests/12/notes`, 307),
    );
    const { port } = writePort({ action: "comment", number: 12 }, fetch);
    await expect(
      port.fetch(json(port, `${mergeRequest}/notes`, "POST", { body: "x" })),
    ).rejects.toThrow(/refused/);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("a write retried after a renewed sign-in is sent once more", async () => {
    const answers = [new Response(null, { status: 401 }), Response.json({}, { status: 201 })];
    const seen: string[] = [];
    const fetch = vi.fn(async (request: Request) => {
      seen.push(request.headers.get("authorization") ?? "");
      return answers.shift() ?? Response.json({});
    });
    const held = writeCredential();
    const { port } = writePort({ action: "comment", number: 12 }, fetch, held);
    const response = await port.fetch(json(port, `${mergeRequest}/notes`, "POST", { body: "x" }));
    expect(response.status).toBe(201);
    expect(seen).toEqual([`Bearer ${TOKEN}`, `Bearer ${RENEWED}`]);
    expect(held.renewals()).toBe(1);
    // The retry belonged to the one comment: a second comment is still refused.
    await expect(
      port.fetch(json(port, `${mergeRequest}/notes`, "POST", { body: "y" })),
    ).rejects.toThrow(/refused/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("a draft note can be deleted only when this call created it", async () => {
    let next = 500;
    const fetch = vi.fn(async (request: Request) =>
      request.method === "POST"
        ? Response.json({ id: next++ }, { status: 201 })
        : new Response(null, { status: 204 }),
    );
    const position = { position_type: "text", head_sha: headSha, new_path: "a.ts", new_line: 3 };
    const { port } = writePort(
      {
        action: "review",
        number: 12,
        event: "comment",
        headSha,
        lineComments: 2,
        generalDraft: false,
      },
      fetch,
    );
    await port.fetch(json(port, `${mergeRequest}/draft_notes`, "POST", { note: "a", position }));
    for (const id of ["499", "501", "500/../../approve", "abc"]) {
      await expect(
        port.fetch(signedIn(port, `${mergeRequest}/draft_notes/${id}`, { method: "DELETE" })),
        id,
      ).rejects.toThrow(/refused/);
    }
    await port.fetch(signedIn(port, `${mergeRequest}/draft_notes/500`, { method: "DELETE" }));
    await expect(
      port.fetch(signedIn(port, `${mergeRequest}/draft_notes/500`, { method: "DELETE" })),
    ).rejects.toThrow(/refused/);
    expect(sent(fetch)).toEqual([
      `POST ${path(mergeRequest)}/draft_notes`,
      `DELETE ${path(mergeRequest)}/draft_notes/500`,
    ]);
  });

  it("a refused approval does not sign the host out", async () => {
    for (const [reach, url, body] of [
      [
        {
          action: "review",
          number: 12,
          event: "approve",
          headSha,
          lineComments: 0,
          generalDraft: false,
        },
        `${mergeRequest}/approve`,
        { sha: headSha },
      ],
      [{ action: "unapprove", number: 12 }, `${mergeRequest}/unapprove`, undefined],
    ] as const) {
      const fetch = vi.fn(async (_request: Request) => new Response(null, { status: 401 }));
      const refusedAgain = vi.fn();
      const held = { ...writeCredential(), refusedAgain };
      const { port } = writePort(reach, fetch, held);
      const response = await port.fetch(json(port, url, "POST", body));
      expect(response.status, reach.action).toBe(401);
      expect(fetch, reach.action).toHaveBeenCalledOnce();
      expect(held.renewals(), reach.action).toBe(0);
      expect(refusedAgain, reach.action).not.toHaveBeenCalled();
    }
  });

  it("a write call refuses every write without a sign-in that holds GitLab's write rules", async () => {
    const fetch = okFetch();
    const { port } = writePort({ action: "comment", number: 12 }, fetch, credential());
    await expect(
      port.fetch(json(port, `${mergeRequest}/notes`, "POST", { body: "x" })),
    ).rejects.toThrow(/refused/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("forge merge call's port", () => {
  const project = "acme/platform/app";
  const encoded = encodeURIComponent(project);
  const api = `https://gitlab.example/api/v4/projects/${encoded}`;
  const mergeRequest = `${api}/merge_requests/12`;
  const headSha = "a".repeat(40);
  const otherSha = "b".repeat(40);
  type MergeReach = Extract<ForgeWriteReach, { readonly action: "merge" }>;
  const mergeReach = (overrides: Partial<Omit<MergeReach, "action">> = {}): MergeReach => ({
    action: "merge",
    number: 12,
    headSha,
    squash: false,
    autoMerge: false,
    rebase: false,
    ...overrides,
  });
  /** GitLab's answers: the merge request and project reads, and every write. */
  const gitlab = (
    options: {
      readonly mergeRequest?: Readonly<Record<string, unknown>>;
      readonly project?: Readonly<Record<string, unknown>>;
      readonly write?: () => Response;
    } = {},
  ) =>
    vi.fn(async (request: Request) => {
      const at = new URL(request.url).pathname;
      if (request.method === "GET" && at === new URL(mergeRequest).pathname) {
        return Response.json({
          iid: 12,
          sha: headSha,
          source_project_id: 7,
          target_project_id: 7,
          rebase_in_progress: false,
          ...options.mergeRequest,
        });
      }
      if (request.method === "GET" && at === new URL(api).pathname) {
        return Response.json({ id: 7, merge_method: "ff", ...options.project });
      }
      if (request.method === "GET") return Response.json([]);
      return options.write?.() ?? Response.json({ state: "merged" });
    });
  const port = (
    write: ForgeWriteReach,
    fetch: (request: Request) => Promise<Response>,
    held: ForgeRequestCredential = { ...credential(), writes: GITLAB_WRITES },
  ) =>
    createForgeHostPort({
      host,
      effective: () => true,
      fetch,
      readScope: { repositoryPath: project },
      write,
      credential: held,
    });
  const request = (
    to: { readonly signIn?: string },
    url: string,
    method: string,
    body?: unknown,
  ): Request =>
    signedIn(to, url, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const writes = (fetch: ReturnType<typeof gitlab>) =>
    fetch.mock.calls
      .map(([sent]) => sent)
      .filter((sent) => sent.method !== "GET")
      .map((sent) => `${sent.method} ${new URL(sent.url).pathname}`);
  const path = (url: string) => new URL(url).pathname;

  it("a merge call sends only the head it was fixed to", async () => {
    const fetch = gitlab();
    const call = port(mergeReach(), fetch).port;
    for (const body of [{ sha: otherSha }, {}, { sha: headSha.toUpperCase() }, { sha: 1 }]) {
      await expect(
        call.fetch(request(call, `${mergeRequest}/merge`, "PUT", body)),
        JSON.stringify(body),
      ).rejects.toThrow(/refused/);
    }
    await call.fetch(request(call, `${mergeRequest}/merge`, "PUT", { sha: headSha }));
    await expect(
      call.fetch(request(call, `${mergeRequest}/merge`, "PUT", { sha: headSha })),
    ).rejects.toThrow(/refused/);
    expect(writes(fetch)).toEqual([`PUT ${path(mergeRequest)}/merge`]);
  });

  it("a squash merge call cannot leave out squash, and a non-squash call cannot send it", async () => {
    const squashing = gitlab();
    const squash = port(mergeReach({ squash: true }), squashing).port;
    for (const body of [{ sha: headSha }, { sha: headSha, squash: false }]) {
      await expect(
        squash.fetch(request(squash, `${mergeRequest}/merge`, "PUT", body)),
        JSON.stringify(body),
      ).rejects.toThrow(/refused/);
    }
    await squash.fetch(
      request(squash, `${mergeRequest}/merge`, "PUT", { sha: headSha, squash: true }),
    );
    expect(writes(squashing)).toEqual([`PUT ${path(mergeRequest)}/merge`]);

    const plain = gitlab();
    const merge = port(mergeReach(), plain).port;
    for (const body of [
      { sha: headSha, squash: true },
      { sha: headSha, squash: false },
    ]) {
      await expect(
        merge.fetch(request(merge, `${mergeRequest}/merge`, "PUT", body)),
        JSON.stringify(body),
      ).rejects.toThrow(/refused/);
    }
    expect(plain).not.toHaveBeenCalled();
  });

  it("a merge call cannot rebase, cancel, retarget, close, approve, add a commit message or remove the source branch", async () => {
    const fetch = gitlab();
    const call = port(mergeReach(), fetch).port;
    await call.fetch(signedIn(call, `${mergeRequest}?include_rebase_in_progress=true`));
    await call.fetch(signedIn(call, api));
    for (const [method, url, body] of [
      ["PUT", `${mergeRequest}/rebase`, undefined],
      ["POST", `${mergeRequest}/cancel_merge_when_pipeline_succeeds`, undefined],
      ["PUT", mergeRequest, { target_branch: "release" }],
      ["PUT", mergeRequest, { state_event: "close" }],
      ["POST", `${mergeRequest}/approve`, { sha: headSha }],
      ["PUT", `${mergeRequest}/merge`, { sha: headSha, merge_commit_message: "x" }],
      ["PUT", `${mergeRequest}/merge`, { sha: headSha, squash_commit_message: "x" }],
      ["PUT", `${mergeRequest}/merge`, { sha: headSha, should_remove_source_branch: true }],
      ["PUT", `${mergeRequest}/merge`, { sha: headSha, merge_when_pipeline_succeeds: true }],
      ["PUT", `${mergeRequest}/merge`, { sha: headSha, skip_merge_train: true }],
      ["POST", `${mergeRequest}/merge`, { sha: headSha }],
      ["PUT", `${api}/merge_requests/13/merge`, { sha: headSha }],
      ["POST", `${api}/merge_trains/merge_requests/12`, { sha: headSha }],
    ] as const) {
      await expect(
        call.fetch(request(call, url, method, body)),
        `${method} ${url} ${JSON.stringify(body)}`,
      ).rejects.toThrow(/refused/);
    }
    expect(writes(fetch)).toEqual([]);
  });

  it("a merge call that is not a rebase merge cannot rebase, and a cancel call cannot merge", async () => {
    const merging = gitlab();
    const merge = port(mergeReach(), merging).port;
    await merge.fetch(signedIn(merge, `${mergeRequest}?include_rebase_in_progress=true`));
    await merge.fetch(signedIn(merge, api));
    await expect(merge.fetch(request(merge, `${mergeRequest}/rebase`, "PUT"))).rejects.toThrow(
      /refused/,
    );
    expect(writes(merging)).toEqual([]);

    const cancelling = gitlab();
    const cancel = port({ action: "auto-merge-off", number: 12 }, cancelling).port;
    for (const [method, url, body] of [
      ["PUT", `${mergeRequest}/merge`, { sha: headSha }],
      ["PUT", `${mergeRequest}/merge`, { sha: headSha, auto_merge: true }],
      ["PUT", `${mergeRequest}/rebase`, undefined],
      ["POST", `${mergeRequest}/cancel_merge_when_pipeline_succeeds`, {}],
    ] as const) {
      await expect(
        cancel.fetch(request(cancel, url, method, body)),
        `${method} ${url}`,
      ).rejects.toThrow(/refused/);
    }
    await cancel.fetch(
      request(cancel, `${mergeRequest}/cancel_merge_when_pipeline_succeeds`, "POST"),
    );
    expect(writes(cancelling)).toEqual([
      `POST ${path(mergeRequest)}/cancel_merge_when_pipeline_succeeds`,
    ]);
  });

  it("an auto-merge call asks for auto-merge at the head it was fixed to and nothing else", async () => {
    const fetch = gitlab();
    const call = port({ action: "auto-merge", number: 12, headSha, squash: true }, fetch).port;
    for (const body of [
      { sha: headSha, squash: true },
      { sha: headSha, squash: true, auto_merge: false },
      { sha: otherSha, squash: true, auto_merge: true },
      { sha: headSha, auto_merge: true },
      { sha: headSha, squash: true, auto_merge: true, should_remove_source_branch: true },
    ]) {
      await expect(
        call.fetch(request(call, `${mergeRequest}/merge`, "PUT", body)),
        JSON.stringify(body),
      ).rejects.toThrow(/refused/);
    }
    await expect(
      call.fetch(request(call, `${mergeRequest}/cancel_merge_when_pipeline_succeeds`, "POST")),
    ).rejects.toThrow(/refused/);
    await call.fetch(
      request(call, `${mergeRequest}/merge`, "PUT", {
        sha: headSha,
        squash: true,
        auto_merge: true,
      }),
    );
    expect(writes(fetch)).toEqual([`PUT ${path(mergeRequest)}/merge`]);
  });

  it("auto_merge on a merge call is refused unless the port saw merge trains on", async () => {
    const body = { sha: headSha, auto_merge: true };
    // The router fixed no auto-merge: refused even on a train project.
    const fixedOff = gitlab({ project: { merge_trains_enabled: true } });
    const off = port(mergeReach(), fixedOff).port;
    await off.fetch(signedIn(off, api));
    await expect(off.fetch(request(off, `${mergeRequest}/merge`, "PUT", body))).rejects.toThrow(
      /refused/,
    );
    // Fixed on, but the port has not read the project, or read trains off.
    for (const project of [undefined, { merge_trains_enabled: false }, {}]) {
      const fetch = gitlab(project === undefined ? {} : { project });
      const call = port(mergeReach({ autoMerge: true }), fetch).port;
      if (project !== undefined) await call.fetch(signedIn(call, api));
      await expect(
        call.fetch(request(call, `${mergeRequest}/merge`, "PUT", body)),
        JSON.stringify(project),
      ).rejects.toThrow(/refused/);
      expect(writes(fetch)).toEqual([]);
    }
    // A read that is not exactly the project's own does not count.
    const sideways = gitlab({ project: { merge_trains_enabled: true } });
    const aside = port(mergeReach({ autoMerge: true }), sideways).port;
    await aside.fetch(signedIn(aside, `${api}/merge_trains`));
    await expect(aside.fetch(request(aside, `${mergeRequest}/merge`, "PUT", body))).rejects.toThrow(
      /refused/,
    );
    const trains = gitlab({ project: { merge_trains_enabled: true } });
    const call = port(mergeReach({ autoMerge: true }), trains).port;
    await call.fetch(signedIn(call, api));
    await call.fetch(request(call, `${mergeRequest}/merge`, "PUT", body));
    expect(writes(trains)).toEqual([`PUT ${path(mergeRequest)}/merge`]);
  });

  it("a rebase is refused when the port has not seen the expected head", async () => {
    for (const [label, mergeRequestAnswer, reads] of [
      ["no read of the merge request", {}, [api]],
      ["another head", { sha: otherSha }, [mergeRequest, api]],
      ["a rebase in progress", { rebase_in_progress: true }, [mergeRequest, api]],
      ["no read of the project", {}, [mergeRequest]],
    ] as const) {
      const fetch = gitlab({ mergeRequest: mergeRequestAnswer });
      const call = port(mergeReach({ rebase: true }), fetch).port;
      for (const url of reads) await call.fetch(signedIn(call, url));
      await expect(
        call.fetch(request(call, `${mergeRequest}/rebase`, "PUT")),
        label,
      ).rejects.toThrow(/refused/);
      expect(writes(fetch), label).toEqual([]);
    }
    // A later read showing another head takes back what an earlier one showed.
    let sha = headSha;
    const moving = vi.fn(async (sent: Request) =>
      sent.method === "GET" && path(sent.url) === path(mergeRequest)
        ? Response.json({ sha, source_project_id: 7, target_project_id: 7 })
        : Response.json({}),
    );
    const call = port(mergeReach({ rebase: true }), moving).port;
    await call.fetch(signedIn(call, api));
    await call.fetch(signedIn(call, mergeRequest));
    sha = otherSha;
    await call.fetch(signedIn(call, mergeRequest));
    await expect(call.fetch(request(call, `${mergeRequest}/rebase`, "PUT"))).rejects.toThrow(
      /refused/,
    );
  });

  it("a read of the merge request's commits does not count as the merge request's own read", async () => {
    const fetch = vi.fn(async (sent: Request) =>
      sent.method === "GET"
        ? Response.json({ sha: headSha, source_project_id: 7, target_project_id: 7 })
        : Response.json({}),
    );
    const call = port(mergeReach({ rebase: true }), fetch).port;
    await call.fetch(signedIn(call, api));
    await call.fetch(signedIn(call, `${mergeRequest}/commits`));
    await call.fetch(signedIn(call, `${mergeRequest}/approvals`));
    await expect(call.fetch(request(call, `${mergeRequest}/rebase`, "PUT"))).rejects.toThrow(
      /refused/,
    );
    await call.fetch(signedIn(call, `${mergeRequest}?include_rebase_in_progress=true`));
    await call.fetch(request(call, `${mergeRequest}/rebase`, "PUT"));
    expect(fetch.mock.calls.filter(([sent]) => sent.method === "PUT")).toHaveLength(1);
  });

  it("a rebase is refused for a merge request from a fork or on a merge train project", async () => {
    for (const [label, answers] of [
      ["from a fork", { mergeRequest: { source_project_id: 9 } }],
      ["with no source project", { mergeRequest: { source_project_id: null } }],
      ["on a merge train project", { project: { merge_trains_enabled: true } }],
    ] as const) {
      const fetch = gitlab(answers);
      const call = port(mergeReach({ rebase: true }), fetch).port;
      await call.fetch(signedIn(call, mergeRequest));
      await call.fetch(signedIn(call, api));
      await expect(
        call.fetch(request(call, `${mergeRequest}/rebase`, "PUT")),
        label,
      ).rejects.toThrow(/refused/);
      expect(writes(fetch), label).toEqual([]);
    }
  });

  it("a call that rebased cannot merge, and the router can tell it rebased", async () => {
    const fetch = gitlab({
      write: () => Response.json({ rebase_in_progress: true }, { status: 202 }),
    });
    const created = port(mergeReach({ rebase: true }), fetch);
    const call = created.port;
    expect(created.sentWrites("rebase")).toBe(0);
    await call.fetch(signedIn(call, `${mergeRequest}?include_rebase_in_progress=true`));
    await call.fetch(signedIn(call, api));
    await expect(
      call.fetch(request(call, `${mergeRequest}/rebase`, "PUT", { skip_ci: true })),
    ).rejects.toThrow(/refused/);
    await call.fetch(request(call, `${mergeRequest}/rebase`, "PUT"));
    expect(created.sentWrites("rebase")).toBe(1);
    // The rebased head is not one anybody saw: this call merges nothing.
    await call.fetch(signedIn(call, `${mergeRequest}?include_rebase_in_progress=true`));
    await expect(call.fetch(request(call, `${mergeRequest}/rebase`, "PUT"))).rejects.toThrow(
      /refused/,
    );
    await expect(
      call.fetch(request(call, `${mergeRequest}/merge`, "PUT", { sha: headSha })),
    ).rejects.toThrow(/refused/);
    expect(writes(fetch)).toEqual([`PUT ${path(mergeRequest)}/rebase`]);
    expect(created.sentWrites("merge")).toBe(0);
  });

  it("a retarget call sends only the base it was fixed to", async () => {
    const fetch = gitlab();
    const call = port({ action: "retarget", number: 12, base: "main" }, fetch).port;
    for (const body of [
      { target_branch: "release" },
      { target_branch: "main", title: "x" },
      { target_branch: "main", squash: true },
      {},
    ]) {
      await expect(
        call.fetch(request(call, mergeRequest, "PUT", body)),
        JSON.stringify(body),
      ).rejects.toThrow(/refused/);
    }
    await expect(
      call.fetch(request(call, `${mergeRequest}/merge`, "PUT", { sha: headSha })),
    ).rejects.toThrow(/refused/);
    await call.fetch(request(call, mergeRequest, "PUT", { target_branch: "main" }));
    expect(writes(fetch)).toEqual([`PUT ${path(mergeRequest)}`]);
  });

  it("a merge GitLab refuses with 401 does not sign the host out", async () => {
    for (const [reach, method, url, body] of [
      [mergeReach(), "PUT", `${mergeRequest}/merge`, { sha: headSha }],
      [
        { action: "auto-merge", number: 12, headSha, squash: false },
        "PUT",
        `${mergeRequest}/merge`,
        { sha: headSha, auto_merge: true },
      ],
      [
        { action: "auto-merge-off", number: 12 },
        "POST",
        `${mergeRequest}/cancel_merge_when_pipeline_succeeds`,
        undefined,
      ],
      [mergeReach({ rebase: true }), "PUT", `${mergeRequest}/rebase`, undefined],
    ] as const) {
      const fetch = gitlab({ write: () => new Response(null, { status: 401 }) });
      const refusedAgain = vi.fn();
      const held = { ...credential(), writes: GITLAB_WRITES, refusedAgain };
      const call = port(reach, fetch, held).port;
      await call.fetch(signedIn(call, mergeRequest));
      await call.fetch(signedIn(call, api));
      const response = await call.fetch(request(call, url, method, body));
      expect(response.status, reach.action).toBe(401);
      expect(writes(fetch), reach.action).toHaveLength(1);
      expect(held.renewals(), reach.action).toBe(0);
      expect(refusedAgain, reach.action).not.toHaveBeenCalled();
    }
  });

  it("a merge write never carries the login when it is refused", async () => {
    const fetch = gitlab();
    const call = port(mergeReach(), fetch).port;
    await expect(
      call.fetch(request(call, `${mergeRequest}/merge`, "PUT", { sha: otherSha })),
    ).rejects.toThrow(/refused/);
    expect(fetch).not.toHaveBeenCalled();
    await call.fetch(request(call, `${mergeRequest}/merge`, "PUT", { sha: headSha }));
    const [sent] = fetch.mock.calls.map(([request]) => request);
    expect(sent?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(sent?.headers.has(INTEGRATION_CREDENTIAL_REF_HEADER)).toBe(false);
  });
});
