import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import {
  AGENT_GRANT_ROUTES,
  AGENT_OAUTH_ROUTES,
  DEFAULT_AGENT_GRANT_LIMITS,
  decodeWindowId,
  type AgentAccessResult,
  type AgentGrantScope,
  type EventActor,
} from "@octant/contracts";
import { createRemoteDevicePrincipal } from "../clientPrincipal";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createAgentAccessListenerRouteHandler } from "./agentAccessRoutes";
import { AGENT_ACCESS_LOCAL_ACTOR, AgentAccessService } from "./agentAccessService";
import type { AgentSessionDependencies } from "./agentAccessSession";
import { AgentEventRoutes } from "./agentEventRoutes";
import { AgentEventWebhooks } from "./agentEventWebhooks";
import { createAgentGrantRouteHandler } from "./agentGrantRoutes";
import { AgentMilestoneEvents } from "./agentMilestoneEvents";
import { AGENT_SIGN_IN_ORIGIN_REFUSAL, createAgentOAuthRouteHandler } from "./agentOAuthRoutes";
import { AgentOAuthService } from "./agentOAuthService";
import { AGENT_SIGN_IN_PAGE_POLICY, isAgentSignInPagePolicy } from "./agentSignInPage";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const codeProject = "20000000-0000-4000-8000-000000000001";
const hostId = "30000000-0000-4000-8000-000000000001";
const LOOPBACK = "http://127.0.0.1:4800";
const TAILSCALE = "https://studio.tail1234.ts.net:8443";
const LAN = "https://192.168.1.20:8443";
const RETURN = "http://127.0.0.1:53682/callback";
const DAY_MS = 24 * 60 * 60 * 1_000;

type Source = "loopback" | "tailscale" | "lan-private" | "unknown";

function harness(options: { readonly tailscale?: boolean } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "octant-agent-oauth-"));
  directories.push(directory);
  const clock = { now: Date.parse("2026-12-14T10:00:00.000Z") };
  const connection = openSqlite(join(directory, "store.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => new Date(clock.now).toISOString());
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => new Date(clock.now).toISOString(),
  });
  const listener = { on: true };
  const access = new AgentAccessService({
    connection,
    journal,
    uuid: randomUUID,
    now: () => clock.now,
    listener: () => (listener.on ? { origin: LAN, hostId } : undefined),
    projectType: (id) => (id === codeProject ? "code" : undefined),
  });
  const oauth = new AgentOAuthService({ access, now: () => clock.now });
  const routes = createAgentOAuthRouteHandler({
    service: oauth,
    remoteAccessOn: () => access.listenerOn(),
    tailscaleOrigin: () => (options.tailscale === false ? undefined : TAILSCALE),
  });
  const session: AgentSessionDependencies = {
    service: access,
    dispatch: async () => undefined,
    hostId: () => hostId,
    threadProject: () => ({ projectId: codeProject }),
    threadAccess: () => undefined,
    markOutsideContent: () => undefined,
  };
  const source = new AgentMilestoneEvents(journal, () => Buffer.alloc(32, 7));
  const mcp = createAgentAccessListenerRouteHandler({
    service: access,
    session,
    version: "test",
    events: new AgentEventRoutes(source, new AgentEventWebhooks(source, new Map()), false),
  });
  const grant = (days = 30, name = "Editor"): string => {
    const result: AgentAccessResult = access.execute(
      { kind: "create", draft: { name, scope: scope(), days } },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    if (result.kind !== "grant") throw new Error(`expected a grant, got ${result.kind}`);
    return String(result.grant.grant.grantId);
  };
  const signInCode = (grantId: string): string => {
    const result = access.execute(
      { kind: "issue-sign-in-code", grantId: grantId as never },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    if (result.kind !== "sign-in-code") throw new Error(`expected a code, got ${result.kind}`);
    return result.code;
  };
  return { access, oauth, routes, mcp, clock, connection, journal, listener, grant, signInCode };
}

type Harness = ReturnType<typeof harness>;

function scope(): AgentGrantScope {
  return {
    projects: [codeProject as AgentGrantScope["projects"][number]],
    modes: ["code"],
    highestLevel: "ask-first",
    threads: "own",
    tools: ["start_work", "read_thread"],
    limits: DEFAULT_AGENT_GRANT_LIMITS,
    direct: false,
  };
}

function sourceOf(origin: string): Source {
  return origin.startsWith("http://") ? "loopback" : "tailscale";
}

async function call(
  h: Harness,
  origin: string,
  path: string,
  init: {
    readonly method?: string;
    readonly form?: Readonly<Record<string, string>>;
    readonly json?: unknown;
    readonly sourceClass?: Source;
    readonly sourceKey?: string;
  } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  let body: string | undefined;
  if (init.form !== undefined) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(init.form).toString();
  } else if (init.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  const response = await h.routes(
    new Request(`${origin}${path}`, {
      method: init.method ?? (body === undefined ? "GET" : "POST"),
      headers,
      ...(body === undefined ? {} : { body }),
    }),
    { sourceClass: init.sourceClass ?? sourceOf(origin), sourceKey: init.sourceKey ?? "source-a" },
  );
  if (response === undefined) throw new Error(`no route answered ${path}`);
  return response;
}

async function register(
  h: Harness,
  origin = LOOPBACK,
  redirectUris = ["http://127.0.0.1/callback"],
) {
  const response = await call(h, origin, AGENT_OAUTH_ROUTES.register, {
    json: { client_name: "Test client", redirect_uris: redirectUris },
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { readonly client_id: string };
  return body.client_id;
}

function pkce() {
  const verifier = `${randomUUID()}${randomUUID()}`.replaceAll("-", "");
  return {
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
}

async function openSignIn(
  h: Harness,
  origin = LOOPBACK,
  options: { readonly clientId?: string; readonly sourceKey?: string } = {},
) {
  const clientId = options.clientId ?? (await register(h, origin));
  const { verifier, challenge } = pkce();
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: RETURN,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "state-1",
    resource: `${origin}/api/agent-access/mcp`,
    scope: "agent",
  });
  const page = await call(h, origin, `${AGENT_OAUTH_ROUTES.authorize}?${query}`, {
    ...(options.sourceKey === undefined ? {} : { sourceKey: options.sourceKey }),
  });
  const html = await page.text();
  return {
    status: page.status,
    html,
    headers: page.headers,
    clientId,
    verifier,
    requestId: /name="request" value="([^"]+)"/.exec(html)?.[1] ?? "",
    pageSecret: /name="page" value="([^"]+)"/.exec(html)?.[1] ?? "",
  };
}

async function answer(
  h: Harness,
  opened: Awaited<ReturnType<typeof openSignIn>>,
  fields: Readonly<Record<string, string>>,
  origin = LOOPBACK,
) {
  return call(h, origin, AGENT_OAUTH_ROUTES.authorize, {
    form: { request: opened.requestId, page: opened.pageSecret, ...fields },
  });
}

/** Signs an app in with a sign-in code, up to the authorization code it receives. */
async function approved(h: Harness, grantId: string, origin = LOOPBACK) {
  const opened = await openSignIn(h, origin);
  const response = await answer(
    h,
    opened,
    { action: "approve", code: h.signInCode(grantId) },
    origin,
  );
  expect(response.status).toBe(303);
  const location = new URL(response.headers.get("location") ?? "");
  expect(location.searchParams.get("state")).toBe("state-1");
  expect(location.searchParams.get("iss")).toBe(origin);
  return { ...opened, code: location.searchParams.get("code") ?? "" };
}

async function token(
  h: Harness,
  issued: { readonly code: string; readonly verifier: string; readonly clientId: string },
  origin = LOOPBACK,
  overrides: Readonly<Record<string, string>> = {},
) {
  return call(h, origin, AGENT_OAUTH_ROUTES.token, {
    form: {
      grant_type: "authorization_code",
      code: issued.code,
      code_verifier: issued.verifier,
      client_id: issued.clientId,
      redirect_uri: RETURN,
      resource: `${origin}/api/agent-access/mcp`,
      ...overrides,
    },
  });
}

async function signedIn(h: Harness, grantId: string, origin = LOOPBACK) {
  const issued = await approved(h, grantId, origin);
  const response = await token(h, issued, origin);
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    readonly access_token: string;
    readonly expires_in: number;
  };
  return { ...issued, token: body.access_token, expiresIn: body.expires_in };
}

function mcpRequest(
  origin: string,
  accessToken: string | undefined,
  message: Readonly<Record<string, unknown>> = { id: 1, method: "tools/list" },
  headers: Readonly<Record<string, string>> = {},
): Request {
  return new Request(`${origin}/api/agent-access/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` }),
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...message }),
  });
}

async function tools(h: Harness, origin: string, accessToken: string, sourceClass: Source) {
  const response = await h.mcp(mcpRequest(origin, accessToken), { sourceClass });
  return response?.status;
}

/** Sends the sign-in answers a browser the host's person paired sends, at Full unless given a level. */
function pairedBrowser(h: Harness) {
  const grants = createAgentGrantRouteHandler({
    service: h.access,
    signIns: h.oauth,
    windowAuthorityStore: new WindowAuthorityStore(),
    stopRunningTurns: async () => undefined,
    now: () => 0,
  });
  const deviceId = "61000000-0000-4000-8000-000000000002";
  const send = (path: string, body: unknown, accessLevel?: "read-only" | "approve-and-steer") => {
    const made = new Request(`http://127.0.0.1:13773${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    bindPrincipalRouteContext(made, {
      principal: createRemoteDevicePrincipal({
        admittedBy: "host-person",
        ...(accessLevel === undefined ? {} : { accessLevel }),
        hostId: "61000000-0000-4000-8000-000000000004" as StableHostId,
        deviceId: deviceId as DeviceId,
        credentialGeneration: 1,
        origin: TAILSCALE,
        protocolVersion: 1,
        capabilityDigest: "c".repeat(64),
        sessionId: "61000000-0000-4000-8000-000000000005" as RemoteSessionId,
      }),
      scopeId: decodeWindowId(deviceId),
    });
    return grants(made);
  };
  return { deviceId, send };
}

function journalRows(h: Harness) {
  return h.connection
    .prepare(
      "SELECT event_name, actor_kind, actor_id, payload_json FROM event_journal ORDER BY global_sequence",
    )
    .all() as ReadonlyArray<{
    readonly event_name: string;
    readonly actor_kind: string;
    readonly actor_id: string;
    readonly payload_json: string;
  }>;
}

describe("OAuth sign-in to Agent access", () => {
  it("an MCP endpoint request without a credential answers 401 with where to find its sign-in", async () => {
    const h = harness();
    const bare = await h.mcp(mcpRequest(LOOPBACK, undefined), { sourceClass: "loopback" });
    expect(bare?.status).toBe(401);
    expect(bare?.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${LOOPBACK}/.well-known/oauth-protected-resource/api/agent-access/mcp", scope="agent"`,
    );
    const wrong = await h.mcp(mcpRequest(LOOPBACK, `oat_${"0".repeat(32)}_${"A".repeat(43)}`), {
      sourceClass: "loopback",
    });
    expect(wrong?.status).toBe(401);
    expect(wrong?.headers.get("www-authenticate")).toBeNull();
    expect(await wrong?.json()).toEqual({ error: "unauthorized" });
  });

  it("the sign-in metadata offers only the code grant, S256, public clients and the agent scope", async () => {
    const h = harness();
    for (const path of [
      AGENT_OAUTH_ROUTES.protectedResource,
      AGENT_OAUTH_ROUTES.protectedResourceRoot,
    ]) {
      expect(await (await call(h, TAILSCALE, path)).json()).toEqual({
        resource: `${TAILSCALE}/api/agent-access/mcp`,
        authorization_servers: [TAILSCALE],
        bearer_methods_supported: ["header"],
        scopes_supported: ["agent"],
        resource_name: "Octant",
      });
    }
    const server = await (await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.authorizationServer)).json();
    expect(server).toMatchObject({
      issuer: LOOPBACK,
      authorization_endpoint: `${LOOPBACK}/oauth/agent-access/authorize`,
      token_endpoint: `${LOOPBACK}/oauth/agent-access/token`,
      registration_endpoint: `${LOOPBACK}/oauth/agent-access/register`,
      revocation_endpoint: `${LOOPBACK}/oauth/agent-access/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["agent"],
      authorization_response_iss_parameter_supported: true,
    });
    // Registration takes public clients with loopback or exact https return addresses only.
    for (const json of [
      { redirect_uris: ["myapp://callback"] },
      { redirect_uris: ["http://192.168.1.5/callback"] },
      { redirect_uris: [RETURN], token_endpoint_auth_method: "client_secret_basic" },
      { redirect_uris: [RETURN], grant_types: ["client_credentials"] },
    ]) {
      expect((await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.register, { json })).status).toBe(400);
    }
    const registered = await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.register, {
      json: {
        client_name: "Editor\u0007 assistant",
        redirect_uris: ["https://app.example/cb"],
        grant_types: ["authorization_code", "refresh_token"],
      },
    });
    expect(await registered.json()).toMatchObject({
      client_name: "Editor assistant",
      grant_types: ["authorization_code"],
      token_endpoint_auth_method: "none",
    });
  });

  it("an app signs in with a sign-in code made for a grant and can start work within that grant", async () => {
    const h = harness();
    const grantId = h.grant();
    const app = await signedIn(h, grantId);
    expect(app.token).toMatch(/^oat_[0-9a-f]{32}_[A-Za-z0-9_-]{43}$/);
    const listed = await h.mcp(mcpRequest(LOOPBACK, app.token), { sourceClass: "loopback" });
    expect(listed?.status).toBe(200);
    const names = (
      (await listed?.json()) as { result: { tools: Array<{ name: string }> } }
    ).result.tools.map((tool) => tool.name);
    expect(names).toContain("start_work");
    expect(names).not.toContain("answer_question");
    const view = h.access.list().find((entry) => String(entry.grant.grantId) === grantId);
    expect(view?.signIns).toEqual([
      expect.objectContaining({
        clientName: "Test client",
        returnHost: "127.0.0.1:53682",
        originKind: "this-computer",
        lastSourceClass: "loopback",
      }),
    ]);
  });

  it("a paired browser at Full approves a sign-in on the page, and one at Read only can only deny it", async () => {
    const h = harness();
    const grantId = h.grant();
    const { deviceId, send: fromDevice } = pairedBrowser(h);

    const watching = await openSignIn(h, TAILSCALE);
    expect(watching.html).toContain(`href="/?appSignIn=${watching.requestId}"`);
    expect(watching.html).not.toContain(`appSignIn=${watching.pageSecret}`);
    const read = await fromDevice(
      AGENT_GRANT_ROUTES.signInRead,
      { requestId: watching.requestId },
      "read-only",
    );
    expect(await read?.json()).toMatchObject({
      kind: "request",
      request: { clientName: "Test client", returnAddress: RETURN, returnsToThisComputer: true },
    });
    const refused = await fromDevice(
      AGENT_GRANT_ROUTES.signInApprove,
      { requestId: watching.requestId, grantId },
      "read-only",
    );
    expect(refused?.status).toBe(403);
    const denied = await fromDevice(
      AGENT_GRANT_ROUTES.signInDeny,
      { requestId: watching.requestId },
      "read-only",
    );
    const deniedAnswer = (await denied?.json()) as { kind: string; url: string };
    expect(deniedAnswer.kind).toBe("redirect");
    expect(new URL(deniedAnswer.url).searchParams.get("error")).toBe("access_denied");
    expect(new URL(deniedAnswer.url).searchParams.get("code")).toBeNull();

    const full = await openSignIn(h, TAILSCALE);
    const approvedAnswer = (await (
      await fromDevice(AGENT_GRANT_ROUTES.signInApprove, { requestId: full.requestId, grantId })
    )?.json()) as { kind: string; url: string };
    expect(approvedAnswer.kind).toBe("redirect");
    const code = new URL(approvedAnswer.url).searchParams.get("code") ?? "";
    const response = await token(h, { ...full, code }, TAILSCALE);
    expect(response.status).toBe(200);
    const connected = journalRows(h).find(
      (row) => row.event_name === "agent-access.oauth-connected@1",
    );
    expect(connected).toMatchObject({ actor_kind: "remote-device", actor_id: deviceId });
    expect(JSON.parse(connected?.payload_json ?? "{}")).toMatchObject({
      approval: "paired-browser",
      originKind: "tailscale",
    });
  });

  it("a sign-in code works once, only within 5 minutes, and a page ends after five wrong tries", async () => {
    const h = harness();
    const grantId = h.grant();
    const once = h.signInCode(grantId);
    expect(once).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    expect(h.access.redeemSignInCode(once.toLowerCase()).kind).toBe("redeemed");
    expect(h.access.redeemSignInCode(once).kind).toBe("wrong");

    const late = h.signInCode(grantId);
    h.clock.now += 5 * 60 * 1_000;
    expect(h.access.redeemSignInCode(late).kind).toBe("wrong");

    // Five wrong codes on one page end that sign-in.
    const opened = await openSignIn(h);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const wrong = await answer(h, opened, { action: "approve", code: "ABCD-EFGH-JKLM" });
      expect(wrong.status).toBe(400);
      expect(await wrong.text()).toContain("That sign-in code is not right");
    }
    const ended = await answer(h, opened, { action: "approve", code: "ABCD-EFGH-JKLM" });
    expect(ended.status).toBe(410);
    const after = await answer(h, opened, { action: "approve", code: h.signInCode(grantId) });
    expect(after.status).toBe(410);
  });

  it("a device at Approve and steer cannot approve a sign-in", async () => {
    const h = harness();
    const grantId = h.grant();
    const opened = await openSignIn(h, TAILSCALE);
    const refused = await pairedBrowser(h).send(
      AGENT_GRANT_ROUTES.signInApprove,
      { requestId: opened.requestId, grantId },
      "approve-and-steer",
    );
    expect(refused?.status).toBe(403);
    // The sign-in is still open for the person to finish another way.
    const finished = await answer(
      h,
      opened,
      { action: "approve", code: h.signInCode(grantId) },
      TAILSCALE,
    );
    expect(finished.status).toBe(303);
  });

  it("wrong codes on another page do not end the person's code", async () => {
    const h = harness();
    const grantId = h.grant();
    const code = h.signInCode(grantId);
    const theirs = await openSignIn(h, LOOPBACK, { sourceKey: "person" });
    // Two other addresses each spend a page's five wrong tries.
    for (const sourceKey of ["peer-1", "peer-2"]) {
      const other = await openSignIn(h, LOOPBACK, { sourceKey });
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.authorize, {
          form: {
            request: other.requestId,
            page: other.pageSecret,
            action: "approve",
            code: "ABCD-EFGH-JKLM",
          },
          sourceKey,
        });
      }
    }
    const finished = await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.authorize, {
      form: { request: theirs.requestId, page: theirs.pageSecret, action: "approve", code },
      sourceKey: "person",
    });
    expect(finished.status).toBe(303);
    expect(new URL(finished.headers.get("location") ?? "").searchParams.get("code")).not.toBeNull();
  });

  it("wrong codes from one address are budgeted across its pages", async () => {
    const h = harness();
    h.grant();
    let refused = 0;
    for (let page = 0; page < 3; page += 1) {
      const opened = await openSignIn(h, LOOPBACK, { sourceKey: "peer" });
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const wrong = await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.authorize, {
          form: {
            request: opened.requestId,
            page: opened.pageSecret,
            action: "approve",
            code: "ABCD-EFGH-JKLM",
          },
          sourceKey: "peer",
        });
        if (wrong.status === 429) refused += 1;
      }
    }
    // Ten wrong codes in fifteen minutes, then that address is refused.
    expect(refused).toBe(2);
  });

  it("rotating a key or narrowing a grant ends its open sign-in codes and authorization codes", async () => {
    const h = harness();
    const grantId = h.grant();
    const change = (next: Partial<AgentGrantScope>) => {
      const generation = h.access.read(grantId)?.generation ?? 0;
      const result = h.access.execute(
        {
          kind: "change",
          grantId: grantId as never,
          expectedGeneration: generation,
          name: "Editor",
          scope: { ...scope(), ...next },
        },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      expect(result.kind).toBe("grant");
    };

    const openCode = h.signInCode(grantId);
    const issued = await approved(h, grantId);
    change({ tools: ["read_thread"] });
    expect(h.access.redeemSignInCode(openCode).kind).toBe("wrong");
    expect(await (await token(h, issued)).json()).toEqual({ error: "invalid_grant" });

    change({ direct: true });
    const beforeRotation = h.signInCode(grantId);
    const approvedBeforeRotation = await approved(h, grantId);
    const rotated = h.access.execute(
      { kind: "rotate-direct-key", grantId: grantId as never },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    expect(rotated.kind).toBe("direct-key");
    expect(h.access.redeemSignInCode(beforeRotation).kind).toBe("wrong");
    expect((await token(h, approvedBeforeRotation)).status).toBe(400);
    // A sign-in begun after the step works as before.
    expect((await token(h, await approved(h, grantId))).status).toBe(200);
  });

  it("turning the listener off, and rotating the host identity, end every grant's sign-ins and refuse their tokens after the listener comes back", async () => {
    const h = harness();
    const first = h.grant(30, "First");
    const second = h.grant(30, "Second");
    for (const voids of ["listener-off", "host-identity-rotated"] as const) {
      const apps = [await signedIn(h, first), await signedIn(h, second)];
      const openCode = h.signInCode(first);
      const issued = await approved(h, second);
      const authenticated = h.access.authenticate({
        method: "POST",
        pathWithQuery: "/api/agent-access/mcp",
        body: new Uint8Array(),
        proof: null,
        authorization: `Bearer ${apps[0]?.token ?? ""}`,
        sourceClass: "loopback",
        origin: LOOPBACK,
      });
      if (authenticated.kind !== "authenticated") throw new Error("expected a session");
      const generations = [first, second].map((id) => h.access.read(id)?.generation ?? 0);

      // The wiring calls this when the person turns the listener off, and
      // when a host identity recovery is applied.
      if (voids === "listener-off") h.listener.on = false;
      h.access.voidEveryGrant();
      h.listener.on = true;

      expect(authenticated.signal.aborted).toBe(true);
      for (const app of apps) expect(await tools(h, LOOPBACK, app.token, "loopback")).toBe(401);
      expect(h.access.redeemSignInCode(openCode).kind).toBe("wrong");
      expect((await token(h, issued)).status).toBe(400);
      expect([first, second].map((id) => h.access.read(id)?.generation)).toEqual(
        generations.map((generation) => generation + 1),
      );
      expect([first, second].map((id) => h.access.read(id)?.state)).toEqual(["active", "active"]);
    }
    const ended = journalRows(h).filter(
      (row) => row.event_name === "agent-access.oauth-disconnected@1",
    );
    expect(ended.map((row) => JSON.parse(row.payload_json).reason)).toEqual(
      Array.from({ length: 4 }, () => "grant-ended"),
    );
    expect((await signedIn(h, first)).token).toMatch(/^oat_/);
  });

  it("held registrations are capped per source, and one source filling its cap does not block another", async () => {
    const h = harness();
    const registerFrom = (sourceKey: string) =>
      call(h, LOOPBACK, AGENT_OAUTH_ROUTES.register, {
        json: { client_name: "Flood", redirect_uris: [RETURN] },
        sourceKey,
      });
    for (let held = 0; held < 16; held += 1) {
      expect((await registerFrom("peer")).status).toBe(201);
    }
    expect((await registerFrom("peer")).status).toBe(429);
    expect((await registerFrom("person")).status).toBe(201);
  });

  it("a client asking for a token auth method other than none, or without the code grant, is refused at registration", async () => {
    const h = harness();
    const refusals: ReadonlyArray<Readonly<Record<string, unknown>>> = [
      { token_endpoint_auth_method: "client_secret_basic" },
      { token_endpoint_auth_method: "private_key_jwt" },
      { grant_types: ["refresh_token"] },
      { grant_types: ["client_credentials"] },
      { grant_types: ["authorization_code", "client_credentials"] },
    ];
    for (const metadata of refusals) {
      const response = await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.register, {
        json: { client_name: "App", redirect_uris: [RETURN], ...metadata },
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid_client_metadata" });
    }
    expect(h.oauth.held().registrations).toBe(0);
  });

  it("a token request with an unknown client id leaves no lasting state behind", async () => {
    const h = harness();
    for (let request = 0; request < 20; request += 1) {
      const refused = await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.token, {
        form: {
          grant_type: "authorization_code",
          code: "never-issued",
          code_verifier: pkce().verifier,
          client_id: `${randomUUID()}${"x".repeat(4_000)}`,
          redirect_uri: RETURN,
        },
      });
      expect(refused.status).toBe(400);
    }
    // Only the source's own budget is held, and it goes once its minute passes.
    expect(h.oauth.held().budgets).toBe(1);
    h.clock.now += 60_000;
    await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.token, {
      form: { grant_type: "authorization_code", code: "x", client_id: "y" },
      sourceKey: "source-b",
    });
    expect(h.oauth.held().budgets).toBe(1);
  });

  it("an app name with bidirectional controls is shown without them", async () => {
    const h = harness();
    const registered = await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.register, {
      json: {
        client_name: "Safe\u202Eeman\u2066 App\u200F",
        redirect_uris: [RETURN],
      },
    });
    const body = (await registered.json()) as { client_id: string; client_name: string };
    expect(body.client_name).toBe("Safeeman App");
    const page = await openSignIn(h, LOOPBACK, { clientId: body.client_id });
    expect(page.html).toContain("Safeeman App");
    expect(page.html).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/u);
  });

  it("a sign-in that is denied or never approved receives no code", async () => {
    const h = harness();
    h.grant();
    const denied = await openSignIn(h);
    const response = await answer(h, denied, { action: "deny" });
    expect(response.status).toBe(303);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(location.searchParams.get("code")).toBeNull();

    const waiting = await openSignIn(h);
    const forged = await answer(h, { ...waiting, pageSecret: "not-the-page" }, { action: "deny" });
    expect(forged.status).toBe(410);
    h.clock.now += 5 * 60 * 1_000;
    expect((await answer(h, waiting, { action: "deny" })).status).toBe(410);
    expect(
      (
        await token(h, {
          code: "never-issued",
          verifier: waiting.verifier,
          clientId: waiting.clientId,
        })
      ).status,
    ).toBe(400);
  });

  it("a code with the wrong verifier, a used code, another return address or another resource is refused", async () => {
    const h = harness();
    const grantId = h.grant();
    const cases: ReadonlyArray<Readonly<Record<string, string>>> = [
      { code_verifier: pkce().verifier },
      { redirect_uri: "http://127.0.0.1:53682/other" },
      { resource: `${TAILSCALE}/api/agent-access/mcp` },
      { client_id: "f".repeat(32) },
    ];
    for (const overrides of cases) {
      const issued = await approved(h, grantId);
      const refused = await token(h, issued, LOOPBACK, overrides);
      expect(refused.status).toBe(400);
      expect(await refused.json()).toEqual({ error: "invalid_grant" });
      // The first use spends the code, right or wrong.
      expect((await token(h, issued)).status).toBe(400);
    }
    const issued = await approved(h, grantId);
    expect((await token(h, issued)).status).toBe(200);
    expect(await (await token(h, issued)).json()).toEqual({ error: "invalid_grant" });
    const late = await approved(h, grantId);
    h.clock.now += 60_000;
    expect((await token(h, late)).status).toBe(400);
  });

  it("a token stops working at 30 days and at the grant's expiry, whichever comes first", async () => {
    const h = harness();
    const longGrant = h.grant(90, "Long");
    const app = await signedIn(h, longGrant);
    expect(app.expiresIn).toBe(30 * 24 * 60 * 60);
    // Used the day before, so the grant is not idle when the token runs out.
    h.clock.now += 29 * DAY_MS;
    expect(await tools(h, LOOPBACK, app.token, "loopback")).toBe(200);
    h.clock.now += DAY_MS;
    expect(await tools(h, LOOPBACK, app.token, "loopback")).toBe(401);
    expect(h.access.read(longGrant)?.state).toBe("active");
    const reasons = journalRows(h)
      .filter((row) => row.event_name === "agent-access.oauth-disconnected@1")
      .map((row) => JSON.parse(row.payload_json).reason);
    expect(reasons).toEqual(["expired"]);

    const shortGrant = h.grant(10, "Short");
    const short = await signedIn(h, shortGrant);
    expect(short.expiresIn).toBe(10 * 24 * 60 * 60);
    h.clock.now += 10 * DAY_MS;
    expect(await tools(h, LOOPBACK, short.token, "loopback")).toBe(401);
  });

  it("a token from a loopback sign-in is refused over Tailscale, and the reverse", async () => {
    const h = harness();
    const grantId = h.grant();
    const local = await signedIn(h, grantId, LOOPBACK);
    const remote = await signedIn(h, grantId, TAILSCALE);
    expect(await tools(h, TAILSCALE, local.token, "tailscale")).toBe(401);
    expect(await tools(h, LOOPBACK, remote.token, "loopback")).toBe(401);
    expect(await tools(h, "http://localhost:4800", local.token, "loopback")).toBe(401);
    expect(await tools(h, LOOPBACK, local.token, "loopback")).toBe(200);
    expect(await tools(h, TAILSCALE, remote.token, "tailscale")).toBe(200);
  });

  it("revoking the grant ends an OAuth sign-in's open event stream", async () => {
    const h = harness();
    const grantId = h.grant();
    const app = await signedIn(h, grantId);
    const threadId = randomUUID();
    h.access.recordThreadStarted({ grantId, threadId, mode: "code" });
    const response = await h.mcp(
      mcpRequest(
        LOOPBACK,
        app.token,
        {
          id: 12,
          method: "events/stream",
          params: {
            name: "thread.turn_settled",
            arguments: { threadId },
            _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
          },
        },
        {
          accept: "text/event-stream",
          "mcp-method": "events/stream",
          "mcp-name": "thread.turn_settled",
          "mcp-protocol-version": "2026-07-28",
        },
      ),
      { sourceClass: "loopback" },
    );
    expect(response?.headers.get("content-type")).toBe("text/event-stream");
    const reader = response?.body?.getReader();
    if (reader === undefined) throw new Error("Expected an event stream");
    try {
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(
        "notifications/events/active",
      );
      h.access.execute(
        { kind: "revoke", grantId: grantId as never, stopRunningTurns: false },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      let rest = "";
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        rest += new TextDecoder().decode(next.value);
      }
      expect(rest).toContain("notifications/events/terminated");
    } finally {
      await reader.cancel();
    }
    expect(await tools(h, LOOPBACK, app.token, "loopback")).toBe(401);
    const ended = journalRows(h).filter(
      (row) => row.event_name === "agent-access.oauth-disconnected@1",
    );
    expect(ended.map((row) => JSON.parse(row.payload_json).reason)).toEqual(["grant-ended"]);
  });

  it("signing one app out ends its token and leaves the grant's other sign-ins working", async () => {
    const h = harness();
    const grantId = h.grant();
    const first = await signedIn(h, grantId);
    const second = await signedIn(h, grantId);
    const connectionId = /^oat_([0-9a-f]{32})_/.exec(first.token)?.[1] ?? "";
    const result = h.access.execute(
      { kind: "sign-out-app", grantId: grantId as never, connectionId: connectionId as never },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    expect(result.kind).toBe("grant");
    expect(await tools(h, LOOPBACK, first.token, "loopback")).toBe(401);
    expect(await tools(h, LOOPBACK, second.token, "loopback")).toBe(200);
    // An app signing itself out (RFC 7009) ends its own sign-in only.
    const revoked = await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.revoke, {
      form: { token: second.token },
    });
    expect(revoked.status).toBe(200);
    expect(await tools(h, LOOPBACK, second.token, "loopback")).toBe(401);
    expect(h.access.read(grantId)?.state).toBe("active");
  });

  it("a LAN origin with the listener's own certificate and an unknown host refuse sign-in", async () => {
    const h = harness();
    const refusals: ReadonlyArray<readonly [string, Source]> = [
      [LAN, "lan-private"],
      ["https://evil.example:8443", "tailscale"],
      ["http://evil.example:4800", "loopback"],
      [TAILSCALE, "unknown"],
    ];
    for (const [origin, sourceClass] of refusals) {
      const metadata = await call(h, origin, AGENT_OAUTH_ROUTES.authorizationServer, {
        sourceClass,
      });
      expect(metadata.status).toBe(403);
      expect(await metadata.json()).toMatchObject({
        error_description: AGENT_SIGN_IN_ORIGIN_REFUSAL,
      });
      const page = await call(h, origin, `${AGENT_OAUTH_ROUTES.authorize}?client_id=x`, {
        sourceClass,
      });
      expect(page.status).toBe(403);
      expect(await page.text()).toContain(AGENT_SIGN_IN_ORIGIN_REFUSAL);
    }
    const withoutTailscale = harness({ tailscale: false });
    expect(
      (await call(withoutTailscale, TAILSCALE, AGENT_OAUTH_ROUTES.authorizationServer)).status,
    ).toBe(403);
  });

  it("a sixth open sign-in from one address is refused", async () => {
    const h = harness();
    const clientId = await register(h);
    for (let opened = 0; opened < 5; opened += 1) {
      expect((await openSignIn(h, LOOPBACK, { clientId, sourceKey: "one" })).status).toBe(200);
    }
    expect((await openSignIn(h, LOOPBACK, { clientId, sourceKey: "one" })).status).toBe(429);
    expect((await openSignIn(h, LOOPBACK, { clientId, sourceKey: "two" })).status).toBe(200);
  });

  it("journal events for sign-ins carry no token, code, hash or verifier", async () => {
    const h = harness();
    const grantId = h.grant();
    const app = await signedIn(h, grantId);
    h.access.execute(
      { kind: "revoke", grantId: grantId as never, stopRunningTurns: false },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    const stored = h.connection
      .prepare("SELECT COUNT(*) AS count FROM agent_access_oauth_connection_store")
      .get() as { readonly count: number };
    expect(stored.count).toBe(0);
    const rows = journalRows(h).filter((row) => row.event_name.includes("oauth"));
    expect(rows.map((row) => row.event_name)).toEqual([
      "agent-access.oauth-connected@1",
      "agent-access.oauth-disconnected@1",
    ]);
    // The secret after "oat_<connection>_" is base64url, so it can hold "_" or
    // start with one. Taking one split piece once gave "", and CI failed with
    // "expected … not to contain ''".
    const secret = app.token.split("_").slice(2).join("_");
    expect(secret).toHaveLength(43);
    for (const row of journalRows(h)) {
      for (const leaked of [app.token, secret, app.code, app.verifier, app.pageSecret]) {
        expect(row.payload_json).not.toContain(leaked);
      }
      expect(row.payload_json).not.toMatch(/"(?:hash|salt|token|code|verifier)":/);
    }
    const actor: EventActor = AGENT_ACCESS_LOCAL_ACTOR;
    expect(rows[0]).toMatchObject({ actor_kind: actor.kind });
  });

  it("the sign-in page escapes the app's name, marks a return address off this computer, and cannot be framed", async () => {
    const h = harness();
    const clientId = await register(h, LOOPBACK, ["https://app.example/cb"]);
    const registered = await call(h, LOOPBACK, AGENT_OAUTH_ROUTES.register, {
      json: { client_name: '<script>alert("x")</script>', redirect_uris: [RETURN] },
    });
    const hostile = ((await registered.json()) as { client_id: string }).client_id;
    const page = await openSignIn(h, LOOPBACK, { clientId: hostile });
    expect(page.html).not.toContain("<script>");
    expect(page.html).toContain("calls itself <strong>&lt;script&gt;alert(&quot;x&quot;)");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    const policy = page.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("default-src 'none'");
    expect(policy.endsWith("form-action 'self' http://127.0.0.1:53682")).toBe(true);
    expect(isAgentSignInPagePolicy(policy)).toBe(true);
    expect(isAgentSignInPagePolicy(`${AGENT_SIGN_IN_PAGE_POLICY} *; script-src *`)).toBe(false);

    const { challenge } = pkce();
    const query = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: "https://app.example/cb",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: `${LOOPBACK}/api/agent-access/mcp`,
    });
    const elsewhere = await (
      await call(h, LOOPBACK, `${AGENT_OAUTH_ROUTES.authorize}?${query}`)
    ).text();
    expect(elsewhere).toContain("It returns to another website");

    // A return address the app did not register shows on the page and is never followed.
    query.set("redirect_uri", "https://attacker.example/cb");
    const unregistered = await call(h, LOOPBACK, `${AGENT_OAUTH_ROUTES.authorize}?${query}`);
    expect(unregistered.status).toBe(400);
    expect(unregistered.headers.get("location")).toBeNull();
    // PKCE without S256 returns to the app with an error.
    query.set("redirect_uri", "https://app.example/cb");
    query.set("code_challenge_method", "plain");
    const plain = await call(h, LOOPBACK, `${AGENT_OAUTH_ROUTES.authorize}?${query}`);
    expect(plain.status).toBe(303);
    expect(new URL(plain.headers.get("location") ?? "").searchParams.get("error")).toBe(
      "invalid_request",
    );
  });
});
