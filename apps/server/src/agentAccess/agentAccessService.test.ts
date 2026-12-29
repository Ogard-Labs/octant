import { generateKeyPairSync, randomUUID, sign, createHash, type KeyObject } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_CONNECTION_CODE_PREFIX,
  DEFAULT_AGENT_GRANT_LIMITS,
  decodeAgentConnectionCode,
  type AgentAccessResult,
  type AgentGrantScope,
} from "@octant/contracts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { agentProofPayload } from "@octant/domain";
import {
  createAgentAccessListenerRouteHandler,
  type AgentAccessListenerRouteOptions,
} from "./agentAccessRoutes";
import { AgentEventRoutes } from "./agentEventRoutes";
import { AgentEventWebhooks } from "./agentEventWebhooks";
import { AgentMilestoneEvents } from "./agentMilestoneEvents";
import { AGENT_ACCESS_LOCAL_ACTOR, AgentAccessService } from "./agentAccessService";
import type { AgentSessionDependencies } from "./agentAccessSession";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const codeProject = "20000000-0000-4000-8000-000000000001";
const hostId = "30000000-0000-4000-8000-000000000001";
const origin = "https://192.168.1.20:8443";
const pin = `sha256-${"A".repeat(43)}`;

function harness(options: { readonly listenerOn?: boolean } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "octant-agent-access-"));
  directories.push(directory);
  const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };
  const connection = openSqlite(join(directory, "store.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => new Date(clock.now).toISOString());
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => new Date(clock.now).toISOString(),
  });
  const service = new AgentAccessService({
    connection,
    journal,
    uuid: randomUUID,
    now: () => clock.now,
    listener: () => (options.listenerOn === false ? undefined : { origin, pin, hostId }),
    projectType: (id) => (id === codeProject ? "code" : undefined),
  });
  return { service, clock, journal };
}

function scope(overrides: Partial<AgentGrantScope> = {}): AgentGrantScope {
  return {
    projects: [codeProject as AgentGrantScope["projects"][number]],
    modes: ["code"],
    highestLevel: "ask-first",
    threads: "own",
    tools: ["start_work", "read_thread"],
    limits: DEFAULT_AGENT_GRANT_LIMITS,
    direct: false,
    ...overrides,
  };
}

function created(result: AgentAccessResult): string {
  if (result.kind !== "grant") throw new Error(`expected a grant, got ${result.kind}`);
  return String(result.grant.grant.grantId);
}

function enroll(service: AgentAccessService, grantId: string) {
  const ticket = service.execute(
    { kind: "issue-ticket", grantId: grantId as never },
    AGENT_ACCESS_LOCAL_ACTOR,
  );
  if (ticket.kind !== "ticket") throw new Error(`expected a ticket, got ${ticket.kind}`);
  const code = decodeAgentConnectionCode(
    JSON.parse(
      Buffer.from(
        ticket.connectionCode.slice(AGENT_CONNECTION_CODE_PREFIX.length),
        "base64url",
      ).toString(),
    ),
  );
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicKey = pair.publicKey.export({ format: "pem", type: "spki" }).toString().trim();
  const fingerprint = createHash("sha256")
    .update(pair.publicKey.export({ format: "der", type: "spki" }))
    .digest("hex");
  return { code, pair, publicKey, fingerprint };
}

function proof(input: {
  readonly grantId: string;
  readonly fingerprint: string;
  readonly privateKey: KeyObject;
  readonly at: number;
  readonly nonce: string;
  readonly body: Uint8Array;
}): string {
  const payload = agentProofPayload({
    method: "POST",
    pathWithQuery: "/api/agent-access/mcp",
    bodyDigest: createHash("sha256").update(input.body).digest("hex"),
    timestamp: String(input.at),
    nonce: input.nonce,
    hostId,
    grantId: input.grantId,
    fingerprint: input.fingerprint,
  });
  const signature = sign("sha256", Buffer.from(payload), {
    key: input.privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `v1.${input.grantId}.${input.fingerprint}.${input.at}.${input.nonce}.${signature}`;
}

describe("agent grants", () => {
  it("enrolls a bridge key only after the person confirms it, then accepts its signed requests once each", () => {
    const { service, clock } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Home bot", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const { code, pair, publicKey, fingerprint } = enroll(service, grantId);
    expect(code).toMatchObject({ origin, hostId, grantId, pin });

    const body = new TextEncoder().encode('{"jsonrpc":"2.0","id":1,"method":"tools/list"}');
    const request = (nonce: string) => ({
      method: "POST",
      pathWithQuery: "/api/agent-access/mcp",
      body,
      proof: proof({
        grantId,
        fingerprint,
        privateKey: pair.privateKey,
        at: clock.now,
        nonce,
        body,
      }),
      authorization: null,
      sourceClass: "tailscale" as const,
    });

    expect(
      service.claim({
        ticketId: code.ticketId,
        ticketProof: code.ticketProof,
        publicKey,
        fingerprint,
        label: "home-server",
      }),
    ).toEqual({ kind: "pending", grantId });
    // A claimed but unconfirmed key proves nothing yet.
    expect(service.authenticate(request("nonce-aaaaaaaaaaaa1")).kind).toBe("unauthorized");

    expect(
      service.execute(
        { kind: "confirm-key", grantId: grantId as never, fingerprint },
        AGENT_ACCESS_LOCAL_ACTOR,
      ).kind,
    ).toBe("grant");
    expect(service.authenticate(request("nonce-aaaaaaaaaaaa2")).kind).toBe("authenticated");
    // The same signed request again is a replay.
    expect(service.authenticate(request("nonce-aaaaaaaaaaaa2")).kind).toBe("unauthorized");
    // A ticket is single-use.
    expect(
      service.claim({
        ticketId: code.ticketId,
        ticketProof: code.ticketProof,
        publicKey,
        fingerprint,
        label: "again",
      }),
    ).toEqual({ kind: "refused" });
  });

  it("lets an unconfirmed claim lapse with its connection code", () => {
    const { service, clock } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Home bot", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const { code, publicKey, fingerprint } = enroll(service, grantId);
    expect(
      service.claim({
        ticketId: code.ticketId,
        ticketProof: code.ticketProof,
        publicKey,
        fingerprint,
        label: "laptop",
      }).kind,
    ).toBe("pending");
    expect(service.list()[0]?.pendingClaims).toHaveLength(1);

    clock.now += 6 * 60 * 1_000;
    expect(service.list()[0]?.pendingClaims).toEqual([]);
    expect(
      service.execute(
        { kind: "confirm-key", grantId: grantId as never, fingerprint },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    ).toMatchObject({ kind: "refused", reason: "not-pending" });
    expect(service.read(grantId)?.keys).toEqual([]);
  });

  it("ends the agent's sessions and refuses its key the moment the grant is revoked", () => {
    const { service, clock } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Bot", scope: scope({ direct: true }), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const key = service.execute(
      { kind: "rotate-direct-key", grantId: grantId as never },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    if (key.kind !== "direct-key") throw new Error(key.kind);
    expect(key.endpoint).toBe(`${origin}/api/agent-access/mcp`);
    const bearer = {
      method: "POST",
      pathWithQuery: "/api/agent-access/mcp",
      body: new Uint8Array(),
      proof: null,
      authorization: `Bearer ${key.key}`,
      sourceClass: "lan-private" as const,
    };
    const first = service.authenticate(bearer);
    if (first.kind !== "authenticated") throw new Error(first.kind);
    expect(first.credential).toBe("direct");
    // Changes the key's last character, whatever it is; replacing it with a
    // fixed "A" left the key unchanged whenever it already ended in one.
    const wrongKey = `${key.key.slice(0, -1)}${key.key.endsWith("A") ? "B" : "A"}`;
    expect(service.authenticate({ ...bearer, authorization: `Bearer ${wrongKey}` }).kind).toBe(
      "unauthorized",
    );

    clock.now += 1_000;
    expect(
      service.execute(
        { kind: "revoke", grantId: grantId as never, stopRunningTurns: false },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    ).toEqual({ kind: "done" });
    expect(first.signal.aborted).toBe(true);
    expect(service.authenticate(bearer).kind).toBe("unauthorized");
    expect(service.read(grantId)?.state).toBe("revoked");
  });

  it("names the agent on each turn it sent, by the id the turn keeps, under its current name", () => {
    const { service } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Home bot", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const turnKey = "62000000-0000-4000-8000-000000000001";
    service.recordTurnSent({ grantId, threadId: "thread-1", mode: "code", turnKey });
    expect(service.turnAttributions()).toEqual([
      { threadId: "thread-1", turnKey, agentName: "Home bot" },
    ]);
    const grant = service.read(grantId);
    if (grant === undefined) throw new Error("grant missing");
    service.execute(
      {
        kind: "change",
        grantId: grantId as never,
        expectedGeneration: grant.generation,
        name: "Studio bot",
        scope: grant.scope,
      },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    expect(service.turnAttributions()[0]?.agentName).toBe("Studio bot");
  });

  it("keeps the first sender of a turn when another grant records the same turn", () => {
    const { service } = harness();
    const first = created(
      service.execute(
        { kind: "create", draft: { name: "Home bot", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const second = created(
      service.execute(
        { kind: "create", draft: { name: "Other bot", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const turnKey = "62000000-0000-4000-8000-000000000002";
    service.recordTurnSent({ grantId: first, threadId: "thread-1", mode: "code", turnKey });
    service.recordTurnSent({ grantId: second, threadId: "thread-1", mode: "code", turnKey });
    expect(service.turnAttributions()).toEqual([
      { threadId: "thread-1", turnKey, agentName: "Home bot" },
    ]);
  });

  it("holds a grant's turn starts until each is released, once", () => {
    const { service } = harness();
    const first = service.holdTurnStart("g");
    const second = service.holdTurnStart("g");
    expect([first.startingAlready, second.startingAlready]).toEqual([0, 1]);
    expect(service.holdTurnStart("other").startingAlready).toBe(0);
    first.release();
    first.release();
    second.release();
    expect(service.holdTurnStart("g").startingAlready).toBe(0);
  });

  it("retains every tracked turn thread beyond twenty until explicitly forgotten once inactive", () => {
    const { service } = harness();
    for (let index = 0; index < 22; index += 1) service.noteTurnThread("g", `t-${index}`, "code");
    service.noteTurnThread("g", "t-5", "work");
    const threads = service.turnThreadsOf("g");
    expect(threads).toHaveLength(22);
    expect(threads.at(-1)).toEqual({ threadId: "t-5", mode: "work" });
    expect(threads.some((thread) => thread.threadId === "t-0")).toBe(true);
    service.forgetTurnThread("g", "t-0");
    expect(service.turnThreadsOf("g")).toHaveLength(21);
    expect(service.turnThreadsOf("g").some((thread) => thread.threadId === "t-0")).toBe(false);
  });

  it("refuses a grant for a Project that is not there, and one without the Project's mode", () => {
    const { service } = harness();
    const unknown = service.execute(
      {
        kind: "create",
        draft: {
          name: "Bot",
          scope: scope({ projects: ["40000000-0000-4000-8000-000000000009" as never] }),
          days: 30,
        },
      },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    expect(unknown).toMatchObject({ kind: "refused", reason: "invalid" });
    const wrongMode = service.execute(
      { kind: "create", draft: { name: "Bot", scope: scope({ modes: ["work"] }), days: 30 } },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    expect(wrongMode).toMatchObject({ kind: "refused", reason: "invalid" });
  });

  it("cannot issue a connection code or direct key while remote access is off, and guides both GUI and CLI users", () => {
    const { service } = harness({ listenerOn: false });
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Bot", scope: scope({ direct: true }), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const ticket = service.execute(
      { kind: "issue-ticket", grantId: grantId as never },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    expect(ticket).toMatchObject({ kind: "refused", reason: "listener-off" });
    if (ticket.kind !== "refused") throw new Error(ticket.kind);
    expect(ticket.message).toContain("Settings › Computers & devices");
    expect(ticket.message).toContain("octant listener enable");

    const direct = service.execute(
      { kind: "rotate-direct-key", grantId: grantId as never },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    expect(direct).toMatchObject({ kind: "refused", reason: "listener-off" });
    if (direct.kind !== "refused") throw new Error(direct.kind);
    expect(direct.message).toContain("Settings › Computers & devices");
    expect(direct.message).toContain("octant listener enable");
  });

  it("revokes a grant past its end date instead of accepting it", () => {
    const { service, clock } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Bot", scope: scope({ direct: true }), days: 1 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const key = service.execute(
      { kind: "rotate-direct-key", grantId: grantId as never },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    if (key.kind !== "direct-key") throw new Error(key.kind);
    clock.now += 2 * 24 * 60 * 60 * 1_000;
    expect(
      service.authenticate({
        method: "POST",
        pathWithQuery: "/api/agent-access/mcp",
        body: new Uint8Array(),
        proof: null,
        authorization: `Bearer ${key.key}`,
        sourceClass: "lan-private",
      }).kind,
    ).toBe("unauthorized");
    expect(service.read(grantId)?.state).toBe("revoked");
  });

  it("counts turns against the grant's daily limit", () => {
    const { service } = harness();
    const grantId = created(
      service.execute(
        {
          kind: "create",
          draft: {
            name: "Bot",
            scope: scope({ limits: { ...DEFAULT_AGENT_GRANT_LIMITS, turnsPerDay: 2 } }),
            days: 30,
          },
        },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    expect([
      service.takeTurn(grantId),
      service.takeTurn(grantId),
      service.takeTurn(grantId),
    ]).toEqual([true, true, false]);
  });
});

describe("the agent endpoint for an MCP client on this computer", () => {
  function endpoint(
    service: AgentAccessService,
    options?: Pick<AgentAccessListenerRouteOptions, "remoteAccessPaused" | "events">,
    threadProject: AgentSessionDependencies["threadProject"] = () => undefined,
  ) {
    const dispatched: Array<string> = [];
    const session: AgentSessionDependencies = {
      service,
      dispatch: async (handoff) => {
        dispatched.push(new URL(handoff.request.url).pathname);
        return undefined;
      },
      hostId: () => hostId,
      threadProject,
      threadAccess: () => undefined,
      markOutsideContent: () => undefined,
    };
    const routes = createAgentAccessListenerRouteHandler({
      service,
      session,
      version: "test",
      ...options,
    });
    return { routes, dispatched };
  }

  function confirmedKey(service: AgentAccessService, grantId: string) {
    const enrolled = enroll(service, grantId);
    service.claim({
      ticketId: enrolled.code.ticketId,
      ticketProof: enrolled.code.ticketProof,
      publicKey: enrolled.publicKey,
      fingerprint: enrolled.fingerprint,
      label: "editor",
    });
    service.execute(
      { kind: "confirm-key", grantId: grantId as never, fingerprint: enrolled.fingerprint },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    return enrolled;
  }

  let nonce = 0;
  function loopbackCall(
    key: { readonly grantId: string; readonly fingerprint: string; readonly privateKey: KeyObject },
    at: number,
    message: Readonly<Record<string, unknown>>,
    headers: Readonly<Record<string, string>> = {},
  ): Request {
    const text = JSON.stringify({ jsonrpc: "2.0", ...message });
    const body = new TextEncoder().encode(text);
    nonce += 1;
    return new Request("http://127.0.0.1:4800/api/agent-access/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...headers,
        "x-octant-agent-proof": proof({
          ...key,
          at,
          nonce: `loopback-nonce-${String(nonce).padStart(4, "0")}`,
          body,
        }),
      },
      body: text,
    });
  }

  it("advertises milestones only to a confirmed grant with thread-read access", async () => {
    const { service, clock, journal } = harness();
    const source = new AgentMilestoneEvents(journal, () => Buffer.alloc(32, 7));
    const { routes } = endpoint(service, {
      events: new AgentEventRoutes(source, new AgentEventWebhooks(source, new Map()), false),
    });
    for (const canRead of [true, false]) {
      const grantId = created(
        service.execute(
          {
            kind: "create",
            draft: {
              name: "Editor",
              scope: scope({ tools: canRead ? ["read_thread"] : ["list_projects"] }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const { pair, fingerprint } = confirmedKey(service, grantId);
      const request = loopbackCall(
        { grantId, fingerprint, privateKey: pair.privateKey },
        clock.now,
        {
          id: 4,
          method: "server/discover",
          params: {
            _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
          },
        },
        { "mcp-method": "server/discover", "mcp-protocol-version": "2026-07-28" },
      );
      const result = await (await routes(request, { sourceClass: "loopback" }))?.json();
      expect(result?.result?.capabilities).toEqual({
        tools: {},
        ...(canRead ? { extensions: { "io.modelcontextprotocol/events": {} } } : {}),
      });
    }
  });

  it("lists only the tools the grant ticks to a client that reaches it over loopback", async () => {
    const { service, clock } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Editor", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const { pair, fingerprint } = confirmedKey(service, grantId);
    const { routes } = endpoint(service);

    const response = await routes(
      loopbackCall({ grantId, fingerprint, privateKey: pair.privateKey }, clock.now, {
        id: 1,
        method: "tools/list",
      }),
      { sourceClass: "loopback" },
    );

    expect(response?.status).toBe(200);
    const answer = (await response?.json()) as {
      readonly result: { readonly tools: ReadonlyArray<{ readonly name: string }> };
    };
    expect(answer.result.tools.map((tool) => tool.name).sort()).toEqual([
      "read_thread",
      "start_work",
    ]);
    expect(service.list()[0]?.lastSourceClass).toBe("loopback");
  });

  it("refuses start_work from a local client whose key holds no grant, or whose grant does not tick it, before anything is dispatched", async () => {
    const { service, clock } = harness();
    const unconfirmed = created(
      service.execute(
        { kind: "create", draft: { name: "Unconfirmed", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const stray = enroll(service, unconfirmed);
    service.claim({
      ticketId: stray.code.ticketId,
      ticketProof: stray.code.ticketProof,
      publicKey: stray.publicKey,
      fingerprint: stray.fingerprint,
      label: "editor",
    });
    const readOnly = created(
      service.execute(
        {
          kind: "create",
          draft: { name: "Reader", scope: scope({ tools: ["read_thread"] }), days: 30 },
        },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const reader = confirmedKey(service, readOnly);
    const { routes, dispatched } = endpoint(service);
    const startWork = {
      id: 7,
      method: "tools/call",
      params: { name: "start_work", arguments: { prompt: "Fix the build", mode: "code" } },
    };

    const ungranted = await routes(
      loopbackCall(
        { grantId: unconfirmed, fingerprint: stray.fingerprint, privateKey: stray.pair.privateKey },
        clock.now,
        startWork,
      ),
      { sourceClass: "loopback" },
    );
    expect(ungranted?.status).toBe(401);
    expect(await ungranted?.json()).toEqual({ error: "unauthorized" });

    const unticked = await routes(
      loopbackCall(
        { grantId: readOnly, fingerprint: reader.fingerprint, privateKey: reader.pair.privateKey },
        clock.now,
        startWork,
      ),
      { sourceClass: "loopback" },
    );
    expect(await unticked?.json()).toMatchObject({
      jsonrpc: "2.0",
      id: 7,
      result: {
        isError: true,
        structuredContent: {
          error: { category: "forbidden" },
        },
      },
    });
    const unknownTool = await routes(
      loopbackCall(
        { grantId: readOnly, fingerprint: reader.fingerprint, privateKey: reader.pair.privateKey },
        clock.now,
        { id: 8, method: "tools/call", params: { name: "not_a_real_tool", arguments: {} } },
      ),
      { sourceClass: "loopback" },
    );
    expect(await unknownTool?.json()).toEqual({
      jsonrpc: "2.0",
      id: 8,
      error: { code: -32602, message: "Unknown tool: not_a_real_tool" },
    });
    expect(dispatched).toEqual([]);
  });

  it("refuses a call whose body was still uploading when access was paused, before its tool runs", async () => {
    const { service, clock } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Editor", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const { pair, fingerprint } = confirmedKey(service, grantId);
    let paused = false;
    const { routes, dispatched } = endpoint(service, {
      remoteAccessPaused: () => paused,
    });

    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "read_thread", arguments: { threadId: crypto.randomUUID() } },
    });
    const body = new TextEncoder().encode(text);
    // The pause lands while the route pulls the rest of the body: the
    // gateway's check ran before this request began, so only a recheck after
    // the body read can refuse it.
    const streamed = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(body.subarray(0, 10));
      },
      pull(controller) {
        paused = true;
        controller.enqueue(body.subarray(10));
        controller.close();
      },
    });
    nonce += 1;
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-agent-proof": proof({
          grantId,
          fingerprint,
          privateKey: pair.privateKey,
          at: clock.now,
          nonce: `paused-${String(nonce).padStart(4, "0")}`,
          body,
        }),
      },
      body: streamed,
      duplex: "half",
    };
    const response = await routes(new Request("http://127.0.0.1:4800/api/agent-access/mcp", init), {
      sourceClass: "lan-private",
    });
    expect(response?.status).toBe(403);
    expect(dispatched).toEqual([]);
  });

  it("refuses a call whose pause epoch ended while its body uploaded, before any session opens", async () => {
    const { service, clock } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Editor", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const { pair, fingerprint } = confirmedKey(service, grantId);
    // No remoteAccessPaused port: the request's own epoch alone refuses it.
    const { routes, dispatched } = endpoint(service);
    const epoch = new AbortController();

    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "read_thread", arguments: { threadId: crypto.randomUUID() } },
    });
    const body = new TextEncoder().encode(text);
    // The epoch ends while the route pulls the rest of the body: the signal
    // handed in at the call's entry is the check that refuses it.
    const streamed = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(body.subarray(0, 10));
      },
      pull(controller) {
        epoch.abort();
        controller.enqueue(body.subarray(10));
        controller.close();
      },
    });
    nonce += 1;
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-agent-proof": proof({
          grantId,
          fingerprint,
          privateKey: pair.privateKey,
          at: clock.now,
          nonce: `paused-epoch-${String(nonce).padStart(4, "0")}`,
          body,
        }),
      },
      body: streamed,
      duplex: "half",
    };
    const response = await routes(
      new Request("http://127.0.0.1:4800/api/agent-access/mcp", init),
      { sourceClass: "lan-private" },
      epoch.signal,
    );
    expect(response?.status).toBe(403);
    expect(dispatched).toEqual([]);
  });

  it("ends a call's held step when its pause epoch ends, and nothing further runs", async () => {
    const { service, clock } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Editor", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const { pair, fingerprint } = confirmedKey(service, grantId);
    const threadId = crypto.randomUUID();
    service.recordThreadStarted({ grantId, threadId, mode: "code" });
    const epoch = new AbortController();
    const dispatched: Array<string> = [];
    let abortReached = false;
    const session: AgentSessionDependencies = {
      service,
      // The step a signed call is waiting on when the epoch ends: the epoch
      // reaches it through the signal the session passes every dispatch.
      dispatch: async (handoff) => {
        dispatched.push(new URL(handoff.request.url).pathname);
        const abortSignal = handoff.abortSignal;
        if (abortSignal === undefined) return undefined;
        await new Promise<void>((resolve) => {
          abortSignal.addEventListener(
            "abort",
            () => {
              abortReached = true;
              resolve();
            },
            { once: true },
          );
        });
        return undefined;
      },
      hostId: () => hostId,
      threadProject: () => ({ projectId: codeProject }),
      threadAccess: () => undefined,
      markOutsideContent: () => undefined,
    };
    const routes = createAgentAccessListenerRouteHandler({ service, session, version: "test" });

    const call = routes(
      loopbackCall({ grantId, fingerprint, privateKey: pair.privateKey }, clock.now, {
        id: 11,
        method: "tools/call",
        params: { name: "read_thread", arguments: { threadId } },
      }),
      { sourceClass: "lan-private" },
      epoch.signal,
    );
    await vi.waitFor(() => expect(dispatched).toHaveLength(1));
    epoch.abort();
    const response = await call;
    expect(abortReached).toBe(true);
    expect(response?.status).toBe(200);
    const answer = (await response?.json()) as {
      readonly result?: { readonly isError?: boolean };
    };
    expect(answer.result?.isError).toBe(true);
    expect(dispatched).toHaveLength(1);
  });

  it("closes a remote milestone stream on pause while leaving the grant active", async () => {
    const { service, clock, journal } = harness();
    const grantId = created(
      service.execute(
        { kind: "create", draft: { name: "Reader", scope: scope(), days: 30 } },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const { pair, fingerprint } = confirmedKey(service, grantId);
    const threadId = crypto.randomUUID();
    service.recordThreadStarted({ grantId, threadId, mode: "code" });
    const source = new AgentMilestoneEvents(journal, () => Buffer.alloc(32, 7));
    const { routes } = endpoint(
      service,
      { events: new AgentEventRoutes(source, new AgentEventWebhooks(source, new Map()), false) },
      () => ({ projectId: codeProject }),
    );
    const epoch = new AbortController();
    const response = await routes(
      loopbackCall(
        { grantId, fingerprint, privateKey: pair.privateKey },
        clock.now,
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
      { sourceClass: "lan-private" },
      epoch.signal,
    );
    expect(response?.headers.get("content-type")).toBe("text/event-stream");
    const reader = response?.body?.getReader();
    if (reader === undefined) throw new Error("Expected an event stream");
    try {
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(
        "notifications/events/active",
      );
      epoch.abort();
      const closed = vi.fn();
      void reader.read().then(closed);
      await vi.waitFor(() => expect(closed).toHaveBeenCalledWith({ done: true, value: undefined }));
      expect(service.readActive(grantId)).toBeDefined();
    } finally {
      await reader.cancel();
    }
  });

  it("lets a local read-only client list threads, resume milestone events after disconnect, link to Octant for decisions, refuse writes, and lose access on revoke", async () => {
    const { service, clock, journal } = harness();
    const grantId = created(
      service.execute(
        {
          kind: "create",
          draft: {
            name: "Local Dashboard",
            scope: scope({
              threads: "project",
              tools: ["list_projects", "list_threads", "list_waiting", "read_thread"],
            }),
            days: 30,
          },
        },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const { pair, fingerprint } = confirmedKey(service, grantId);
    const threadId = "64000000-0000-4000-8000-000000000055";
    const approvalId = "64000000-0000-4000-8000-000000000066";
    const at = new Date(clock.now).toISOString();
    const source = new AgentMilestoneEvents(journal, () => Buffer.alloc(32, 9));
    const events = new AgentEventRoutes(source, new AgentEventWebhooks(source, new Map()), false);

    const routes = createAgentAccessListenerRouteHandler({
      service,
      events,
      version: "0.0.0-test",
      session: {
        service,
        hostId: () => hostId,
        threadProject: (id) => (id === threadId ? { projectId: codeProject } : undefined),
        threadAccess: (id) =>
          id === threadId
            ? {
                kind: "code",
                modelId: "model",
                executionPolicy: "approval-gated",
                autoApprove: false,
                fullAccessSandbox: false,
              }
            : undefined,
        markOutsideContent: () => undefined,
        dispatch: async ({ request }) => {
          const path = new URL(request.url).pathname;
          if (path === "/api/projects/bootstrap") {
            return Response.json({
              active: [
                {
                  id: codeProject,
                  name: "Repo",
                  type: "code",
                  lifecycle: "active",
                  pinned: false,
                  rank: "1/2",
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                  binding: { canonicalRoot: "/tmp/repo" },
                  bindingRevisionId: "30000000-0000-4000-8000-000000000001",
                  codeAccessPersistence: "current-session",
                },
              ],
              archived: [],
              availability: [],
              memory: [],
            });
          }
          if (path === "/api/code/navigation") {
            return Response.json({
              threads: [
                {
                  id: threadId,
                  projectId: codeProject,
                  bindingRevisionId: "30000000-0000-4000-8000-000000000001",
                  repositoryId: `repo_${"a".repeat(64)}`,
                  checkoutId: "30000000-0000-4000-8000-000000000002",
                  title: "Deploy check",
                  lifecycle: "active",
                  providerInstanceId: "30000000-0000-4000-8000-000000000003",
                  modelId: "model",
                  executionPolicy: "approval-gated",
                  permissionPersistence: "current-session",
                  deliveryTarget: {
                    branchIntent: "feature/dashboard",
                    remoteName: "origin",
                    proposedBaseRepository: "acme/repo",
                    proposedBaseBranch: "main",
                    outcomeKind: "local-implementation",
                    confirmedAt: at,
                  },
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                },
              ],
              activity: [],
              runtime: [
                {
                  threadId,
                  executing: false,
                  awaitingInput: true,
                  awaitingKind: "approval",
                },
              ],
            });
          }
          return Response.json({ message: "Not found" }, { status: 404 });
        },
      },
    });

    const callLoopback = (body: Record<string, unknown>, extraHeaders?: Record<string, string>) =>
      routes(
        loopbackCall(
          { grantId, fingerprint, privateKey: pair.privateKey },
          clock.now,
          body,
          extraHeaders,
        ),
        { sourceClass: "loopback" },
      );

    // 1. Only read-only tools are advertised; no mutations, approvals, or Project binding exist.
    const listedTools = (await (
      await callLoopback({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    )?.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listedTools.result.tools.map((t) => t.name)).toEqual([
      "read_thread",
      "list_projects",
      "list_waiting",
      "list_threads",
    ]);

    // 2. List work returns status + safe local Octant deep link for decisions.
    const listedThreads = (await (
      await callLoopback({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_threads", arguments: {} },
      })
    )?.json()) as {
      result: {
        structuredContent: {
          threads: Array<{ threadId: string; status: string; openInOctant?: string }>;
        };
      };
    };
    expect(listedThreads.result.structuredContent.threads).toEqual([
      expect.objectContaining({
        threadId,
        status: "waiting-for-person",
        openInOctant: `octant://code/thread/${threadId}`,
      }),
    ]);

    // 3. Follow milestone events via poll cursor, disconnect, append an approval ask, and resume without missing it.
    const pollHeaders = {
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "events/poll",
      "mcp-name": "thread.input_required",
    };
    const bootPoll = (await (
      await callLoopback(
        {
          jsonrpc: "2.0",
          id: 3,
          method: "events/poll",
          params: {
            name: "thread.input_required",
            arguments: { threadId },
            _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
          },
        },
        pollHeaders,
      )
    )?.json()) as { result: { cursor: string; events: ReadonlyArray<unknown> } };
    expect(bootPoll.result.events).toEqual([]);

    // Append an approval request while the client is disconnected.
    const operationId = randomUUID();
    journal.append({
      aggregate: {
        aggregateType: "code-operation",
        aggregateId: operationId as never,
      },
      expectedVersion: 0 as never,
      events: [
        {
          eventId: randomUUID() as never,
          eventName: "thread.checkout.operation-event-recorded@1" as never,
          eventVersion: 1,
          correlationId: randomUUID() as never,
          actor: AGENT_ACCESS_LOCAL_ACTOR,
          occurredAt: at as never,
          payload: {
            threadId,
            operationId,
            cursor: 1,
            occurredAt: at,
            event: {
              kind: "approval-requested",
              approvalId,
              action: "terminal",
              summary: "Run deploy check",
            },
          },
        },
      ],
    });

    // Client reconnects and resumes from saved cursor.
    const resumedPoll = (await (
      await callLoopback(
        {
          jsonrpc: "2.0",
          id: 4,
          method: "events/poll",
          params: {
            name: "thread.input_required",
            arguments: { threadId },
            cursor: bootPoll.result.cursor,
            _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
          },
        },
        pollHeaders,
      )
    )?.json()) as {
      result: { events: Array<{ data: { threadId: string; requestId: string; kind: string } }> };
    };
    expect(resumedPoll.result.events).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          threadId,
          requestId: approvalId,
          kind: "approval",
        }),
      }),
    ]);

    // 4. Write, question-answer, and Project-binding tools are refused with structured forbidden.
    for (const forbiddenTool of ["start_work", "send_message", "answer_question", "add_project"]) {
      const denied = (await (
        await callLoopback({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: forbiddenTool, arguments: {} },
        })
      )?.json()) as {
        result?: {
          isError?: boolean;
          structuredContent?: { error?: { category?: string } };
        };
      };
      expect(denied.result?.isError).toBe(true);
      expect(denied.result?.structuredContent?.error?.category).toBe("forbidden");
    }

    // 5. Revoking the grant immediately terminates both tool and event access.
    service.execute(
      { kind: "revoke", grantId: grantId as never, stopRunningTurns: false },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    const afterRevokeTools = await callLoopback({ jsonrpc: "2.0", id: 6, method: "tools/list" });
    expect(afterRevokeTools?.status).toBe(401);
    const afterRevokeEvents = await callLoopback(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "events/poll",
        params: {
          name: "thread.input_required",
          arguments: { threadId },
          cursor: bootPoll.result.cursor,
          _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
        },
      },
      pollHeaders,
    );
    expect(afterRevokeEvents?.status).toBe(401);
  });
});
