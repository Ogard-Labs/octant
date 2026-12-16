import { describe, expect, it, vi } from "vitest";
import type { ForgeHost } from "@octant/plugin-api/forge";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-api/integration";
import { createForgeHostPort, type ForgeRequestCredential } from "./forgeHostPort";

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

  it("a read call's port admits a GraphQL query about its own project and nothing else", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response("{}"));
    const { port } = readPort(fetch);
    await port.fetch(graphql(port, { query, variables: { fullPath: project, iids: ["1", "12"] } }));
    expect(fetch).toHaveBeenCalledOnce();
    for (const [label, body] of [
      [
        "a mutation",
        {
          query:
            "mutation($fullPath: ID!) { mergeRequestAccept(input: {projectPath: $fullPath}) { errors } }",
          variables: { fullPath: project },
        },
      ],
      [
        "a subscription",
        { query: "subscription { mergeRequestMergeStatusUpdated { iid } }", variables: {} },
      ],
      [
        "a string literal",
        {
          query: 'query { project(fullPath: "acme/other") { mergeRequests { nodes { iid } } } }',
          variables: {},
        },
      ],
      ["a foreign variable", { query, variables: { fullPath: "acme/other", iids: ["1"] } }],
      [
        "a foreign variable in a list",
        { query, variables: { fullPath: project, iids: ["1", "x"] } },
      ],
      ["another field", { query, variables: { fullPath: project }, operationName: "Other" }],
      ["no query", { variables: { fullPath: project } }],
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
