import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { CredentialStoreFailure, type CredentialStore } from "./credentialStore";
import { startCredentialBroker } from "./credentialBroker";
import {
  codeVerifierMatchesChallenge,
  createHostOAuthRuntime,
  handleHostOAuthBrokerRoute,
  exchangeAuthorizationCode,
  type HostOAuthDescriptor,
} from "./hostOAuth";
import { controlIssuerDeadlines, stalledAnswer } from "./stalledIssuer.test-support";

const ACCESS = "access-token-must-not-leak";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
const REFRESH = "refresh-token-must-not-leak";

function memoryStore(): CredentialStore & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    set: async (id, value) => void values.set(id, value),
    has: async (id) => values.has(id),
    resolve: async (id) => {
      const value = values.get(id);
      if (value === undefined) throw new CredentialStoreFailure("missing");
      return value;
    },
    delete: async (id) => void values.delete(id),
  };
}

function descriptor(
  endpoints: {
    readonly authorize: string;
    readonly token: string;
    readonly device?: string;
  },
  flow: HostOAuthDescriptor["flow"],
): HostOAuthDescriptor {
  return {
    descriptorId: "sample-http",
    clientId: "public-client",
    flow,
    tokenEndpoint: endpoints.token,
    scopes: ["read"],
    termsId: "terms-v1",
    ...(flow === "authorization-code-pkce" ? { authorizationEndpoint: endpoints.authorize } : {}),
    ...(endpoints.device === undefined ? {} : { deviceAuthorizationEndpoint: endpoints.device }),
  };
}

interface FakeAuthorizationServer {
  readonly url: string;
  readonly tokenHits: () => number;
  readonly close: () => Promise<void>;
}

async function startFakeAuthorizationServer(options?: {
  readonly rejectVerifier?: boolean;
  readonly scope?: string;
  readonly refresh?: { readonly status: number; readonly error?: string };
  readonly device?: {
    readonly interval?: number;
    readonly expiresIn?: number;
    readonly pendingPolls?: number;
    readonly error?: string;
  };
}): Promise<FakeAuthorizationServer> {
  let tokenHits = 0;
  let devicePolls = 0;
  const challenges = new Map<string, string>();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method === "GET" && url.pathname === "/authorize") {
      const redirect = url.searchParams.get("redirect_uri");
      const state = url.searchParams.get("state");
      const challenge = url.searchParams.get("code_challenge");
      if (redirect === null || state === null || challenge === null) {
        response.writeHead(400);
        response.end();
        return;
      }
      challenges.set(state, challenge);
      const callback = new URL(redirect);
      callback.searchParams.set("code", "auth-code");
      callback.searchParams.set("state", state);
      response.writeHead(302, { location: callback.toString() });
      response.end();
      return;
    }
    if (request.method === "POST" && url.pathname === "/device") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          device_code: "device-secret-must-not-leak",
          user_code: "ABCD-EFGH",
          verification_uri: `${baseUrl(server)}/verify`,
          expires_in: options?.device?.expiresIn ?? 60,
          interval: options?.device?.interval ?? 1,
        }),
      );
      return;
    }
    if (request.method !== "POST" || url.pathname !== "/token") {
      response.writeHead(404);
      response.end();
      return;
    }
    tokenHits += 1;
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    request.on("end", () => {
      const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      const grant = form.get("grant_type");
      if (grant === "refresh_token") {
        const refresh = options?.refresh;
        if (refresh !== undefined) {
          response.writeHead(refresh.status, { "content-type": "application/json" });
          response.end(JSON.stringify(refresh.error === undefined ? {} : { error: refresh.error }));
          return;
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            access_token: "rotated-access-token",
            token_type: "Bearer",
            expires_in: 30,
          }),
        );
        return;
      }
      if (grant === "urn:ietf:params:oauth:grant-type:device_code") {
        devicePolls += 1;
        const device = options?.device;
        if (device?.error !== undefined) {
          response.writeHead(400, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: device.error }));
          return;
        }
        const pending = device?.pendingPolls ?? 0;
        if (devicePolls <= pending) {
          response.writeHead(400, { "content-type": "application/json" });
          response.end(
            JSON.stringify({ error: devicePolls === 1 ? "slow_down" : "authorization_pending" }),
          );
          return;
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            access_token: ACCESS,
            refresh_token: REFRESH,
            token_type: "Bearer",
            expires_in: 30,
          }),
        );
        return;
      }
      const verifier = form.get("code_verifier") ?? "";
      const state = [...challenges.entries()].find(
        ([, challenge]) => challenge === challengeFor(verifier),
      );
      if (options?.rejectVerifier === true || state === undefined) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "invalid_grant" }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          access_token: ACCESS,
          refresh_token: REFRESH,
          token_type: "Bearer",
          expires_in: 30,
          ...(options?.scope === undefined ? {} : { scope: options.scope }),
        }),
      );
    });
  });
  await listen(server);
  return {
    url: baseUrl(server),
    tokenHits: () => tokenHits,
    close: () => closeServer(server),
  };
}

function challengeFor(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function baseUrl(server: Server): string {
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

function listen(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

async function waitForState(
  read: () => { readonly kind: string; readonly reason?: string },
  kind: string,
): Promise<{ readonly kind: string; readonly reason?: string }> {
  const deadline = Date.now() + 2_000;
  let latest = read();
  while (latest.kind !== kind && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    latest = read();
  }
  return latest;
}

interface FakeOpenRouterServer {
  readonly url: string;
  readonly keyHits: () => number;
  readonly lastExchange: () => Record<string, string> | undefined;
  readonly close: () => Promise<void>;
}

async function startFakeOpenRouterServer(): Promise<FakeOpenRouterServer> {
  let keyHits = 0;
  let lastExchange: Record<string, string> | undefined;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method === "GET" && url.pathname === "/auth") {
      // OpenRouter's page redirects back to callback_url with `code` and,
      // when the request carried one, the echoed `state`.
      const callback = url.searchParams.get("callback_url");
      const state = url.searchParams.get("state");
      if (callback === null || url.searchParams.get("code_challenge") === null) {
        response.writeHead(400);
        response.end();
        return;
      }
      const redirect = new URL(callback);
      redirect.searchParams.set("code", "or-auth-code");
      if (state !== null) redirect.searchParams.set("state", state);
      response.writeHead(302, { location: redirect.toString() });
      response.end();
      return;
    }
    if (request.method !== "POST" || url.pathname !== "/api/v1/auth/keys") {
      response.writeHead(404);
      response.end();
      return;
    }
    keyHits += 1;
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, string>;
      lastExchange = body;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ key: "sk-or-v1-user-controlled-key" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    keyHits: () => keyHits,
    lastExchange: () => lastExchange,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}

function openRouterDescriptor(authorize: string, token: string): HostOAuthDescriptor {
  return {
    descriptorId: "openrouter",
    dialect: "openrouter-pkce",
    flow: "authorization-code-pkce",
    authorizationEndpoint: authorize,
    tokenEndpoint: token,
    scopes: [],
    termsId: "openrouter-terms-1",
  };
}

describe("host OAuth runners", () => {
  it("refuses a standard descriptor without a client ID or scopes", async () => {
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: {
          descriptorId: "sample-http",
          flow: "authorization-code-pkce",
          authorizationEndpoint: "https://example.com/authorize",
          tokenEndpoint: "https://example.com/token",
          scopes: [],
          termsId: "terms-v1",
        },
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      expect(started).toEqual({ kind: "refused", reason: "invalid" });
    } finally {
      await runtime.close();
    }
  });

  it("runs the OpenRouter dialect end to end and stores the issued key", async () => {
    const fake = await startFakeOpenRouterServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: openRouterDescriptor(`${fake.url}/auth`, `${fake.url}/api/v1/auth/keys`),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      expect(started.kind).toBe("awaiting-consent");
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      const authorization = new URL(started.authorizationUrl);
      // The dialect sends callback_url, the S256 challenge, and a CSRF state
      // — no client_id, no scope.
      expect(authorization.searchParams.get("callback_url")).toMatch(/^http:\/\/127\.0\.0\.1:/);
      expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
      expect(authorization.searchParams.get("client_id")).toBeNull();
      expect(authorization.searchParams.get("state")).not.toBeNull();
      expect(authorization.searchParams.get("scope")).toBeNull();
      const followed = await fetch(started.authorizationUrl);
      expect(followed.ok).toBe(true);
      const done = await waitForState(() => runtime.status(started.attemptId), "signed-in");
      expect(done.kind).toBe("signed-in");
      expect(fake.keyHits()).toBe(1);
      expect(fake.lastExchange()).toMatchObject({
        code: "or-auth-code",
        code_challenge_method: "S256",
      });
      const published = JSON.stringify(runtime.status(started.attemptId));
      expect(published).not.toContain("sk-or-v1");
      const stored = [...store.values.values()].join("\n");
      expect(stored).toContain("sk-or-v1-user-controlled-key");
      expect(stored).toContain("openrouter-pkce");
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("keeps a browser sign-in open for ten minutes by default", async () => {
    const store = memoryStore();
    const startedAt = Date.parse("2026-10-08T19:00:00.000Z");
    const runtime = createHostOAuthRuntime({ store, now: () => startedAt });
    try {
      const started = await runtime.begin({
        descriptor: openRouterDescriptor(
          "https://example.com/auth",
          "https://example.com/api/v1/auth/keys",
        ),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent") throw new Error("expected a sign-in attempt");
      expect(Date.parse(started.expiresAt) - startedAt).toBe(10 * 60 * 1_000);
    } finally {
      await runtime.close();
    }
  });

  it("refuses a dialect callback whose state does not match and does not exchange the code", async () => {
    const fake = await startFakeOpenRouterServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: openRouterDescriptor(`${fake.url}/auth`, `${fake.url}/api/v1/auth/keys`),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      const redirect = new URL(
        new URL(started.authorizationUrl).searchParams.get("callback_url") ?? "",
      );
      redirect.searchParams.set("code", "stolen-or-code");
      redirect.searchParams.set("state", "not-the-issued-state");
      await fetch(redirect);
      const done = await waitForState(() => runtime.status(started.attemptId), "refused");
      expect(done).toMatchObject({ kind: "refused", reason: "state-mismatch" });
      expect(fake.keyHits()).toBe(0);
      expect(store.values.size).toBe(0);
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("stores a dialect key without expiry and still grants access far in the future", async () => {
    const fake = await startFakeOpenRouterServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: openRouterDescriptor(`${fake.url}/auth`, `${fake.url}/api/v1/auth/keys`),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      await fetch(started.authorizationUrl);
      const done = await waitForState(() => runtime.status(started.attemptId), "signed-in");
      if (done.kind !== "signed-in") throw new Error("expected a signed-in state");
      const status = runtime.status(started.attemptId);
      if (status.kind !== "signed-in") throw new Error("missing credential ref");
      const stored = JSON.parse(store.values.get(status.credentialRef) ?? "{}") as Record<
        string,
        unknown
      >;
      // The key never expires: no expiry is manufactured, so a stored grant
      // keeps resolving after any amount of time has passed.
      expect(stored.expiresAt).toBeUndefined();
      const farFuture = createHostOAuthRuntime({
        store,
        now: () => Date.parse("2126-10-03T18:00:00.000Z"),
      });
      try {
        await expect(farFuture.refresh(status.credentialRef)).resolves.toEqual({
          kind: "refreshed",
        });
        const access = await farFuture.access(status.credentialRef);
        expect(access).toMatchObject({
          kind: "granted",
          accessToken: "sk-or-v1-user-controlled-key",
        });
        expect(
          (access as { expiresAt?: string }).expiresAt,
          "a non-expiring grant reports no expiry",
        ).toBeUndefined();
      } finally {
        await farFuture.close();
      }
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("refreshes a dialect grant without a token exchange while the key is stored", async () => {
    const fake = await startFakeOpenRouterServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: openRouterDescriptor(`${fake.url}/auth`, `${fake.url}/api/v1/auth/keys`),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      await fetch(started.authorizationUrl);
      const done = await waitForState(() => runtime.status(started.attemptId), "signed-in");
      expect(done.kind).toBe("signed-in");
      if (done.kind !== "signed-in") throw new Error("expected a signed-in state");
      const credentialRef = (
        done as Extract<ReturnType<typeof runtime.status>, { kind: "signed-in" }>
      ).credentialRef;
      const hitsBefore = fake.keyHits();
      expect(await runtime.refresh(credentialRef)).toEqual({ kind: "refreshed" });
      expect(fake.keyHits()).toBe(hitsBefore);
      const access = await runtime.access(credentialRef);
      expect(access).toMatchObject({
        kind: "granted",
        accessToken: "sk-or-v1-user-controlled-key",
      });
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("refuses to exchange a code when the verifier does not match the challenge", async () => {
    let fetched = false;
    const result = await exchangeAuthorizationCode({
      tokenEndpoint: "http://127.0.0.1:9/token",
      clientId: "public-client",
      code: "auth-code",
      redirectUri: "http://127.0.0.1:9/oauth/callback",
      verifier: "wrong-verifier-value-that-is-long-enough",
      challenge: challengeFor("the-verifier-that-was-issued"),
      fetch: async () => {
        fetched = true;
        throw new Error("must not fetch");
      },
      now: () => 0,
    });
    expect(result).toEqual({ kind: "refused", reason: "verifier-mismatch" });
    expect(fetched).toBe(false);
    expect(
      codeVerifierMatchesChallenge(
        "the-verifier-that-was-issued",
        challengeFor("the-verifier-that-was-issued"),
      ),
    ).toBe(true);
  });

  it("stores the grant in the credential store and keeps it out of the public sign-in state", async () => {
    const fake = await startFakeAuthorizationServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: descriptor(
          { authorize: `${fake.url}/authorize`, token: `${fake.url}/token` },
          "authorization-code-pkce",
        ),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      expect(started.kind).toBe("awaiting-consent");
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      const followed = await fetch(started.authorizationUrl);
      expect(followed.ok).toBe(true);
      const done = await waitForState(() => runtime.status(started.attemptId), "signed-in");
      expect(done.kind).toBe("signed-in");
      const published = JSON.stringify(runtime.status(started.attemptId));
      expect(published).not.toContain(ACCESS);
      expect(published).not.toContain(REFRESH);
      expect([...store.values.values()].join("\n")).toContain(REFRESH);
      expect(fake.tokenHits()).toBe(1);
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("returns grantedScopes from access() when issued and preserves them across refresh when omitted per RFC 6749", async () => {
    const fake = await startFakeAuthorizationServer({ scope: "openid profile inference-api" });
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: descriptor(
          { authorize: `${fake.url}/authorize`, token: `${fake.url}/token` },
          "authorization-code-pkce",
        ),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      await fetch(started.authorizationUrl);
      const done = await waitForState(() => runtime.status(started.attemptId), "signed-in");
      expect(done.kind).toBe("signed-in");
      if (done.kind !== "signed-in") return;
      const credentialRef = (
        done as Extract<ReturnType<typeof runtime.status>, { kind: "signed-in" }>
      ).credentialRef;

      expect(await runtime.access(credentialRef)).toMatchObject({
        kind: "granted",
        accessToken: ACCESS,
        grantedScopes: ["openid", "profile", "inference-api"],
      });

      // Refresh response omits unchanged scope: grantedScopes MUST remain intact.
      expect(await runtime.refresh(credentialRef)).toEqual({ kind: "refreshed" });
      expect(await runtime.access(credentialRef)).toMatchObject({
        kind: "granted",
        accessToken: "rotated-access-token",
        grantedScopes: ["openid", "profile", "inference-api"],
      });
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("refuses a callback whose state does not match and does not exchange the code", async () => {
    const fake = await startFakeAuthorizationServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: descriptor(
          { authorize: `${fake.url}/authorize`, token: `${fake.url}/token` },
          "authorization-code-pkce",
        ),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      const redirect = new URL(
        new URL(started.authorizationUrl).searchParams.get("redirect_uri") ?? "",
      );
      redirect.searchParams.set("code", "stolen-code");
      redirect.searchParams.set("state", "not-the-issued-state");
      await fetch(redirect);
      const done = await waitForState(() => runtime.status(started.attemptId), "refused");
      expect(done).toMatchObject({ kind: "refused", reason: "state-mismatch" });
      expect(fake.tokenHits()).toBe(0);
      expect(store.values.size).toBe(0);
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("refuses the grant when the authorization server rejects the code verifier", async () => {
    const fake = await startFakeAuthorizationServer({ rejectVerifier: true });
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: descriptor(
          { authorize: `${fake.url}/authorize`, token: `${fake.url}/token` },
          "authorization-code-pkce",
        ),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      await fetch(started.authorizationUrl);
      const done = await waitForState(() => runtime.status(started.attemptId), "refused");
      expect(done).toMatchObject({ kind: "refused", reason: "verifier-mismatch" });
      expect(store.values.size).toBe(0);
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("closes the loopback listener when consent does not arrive before the timeout", async () => {
    const fake = await startFakeAuthorizationServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 30 });
    try {
      const started = await runtime.begin({
        descriptor: descriptor(
          { authorize: `${fake.url}/authorize`, token: `${fake.url}/token` },
          "authorization-code-pkce",
        ),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      const done = await waitForState(() => runtime.status(started.attemptId), "refused");
      expect(done).toMatchObject({ kind: "refused", reason: "timeout" });
      expect(store.values.size).toBe(0);
      const redirect = new URL(
        new URL(started.authorizationUrl).searchParams.get("redirect_uri") ?? "",
      );
      redirect.searchParams.set("code", "late-code");
      redirect.searchParams.set(
        "state",
        new URL(started.authorizationUrl).searchParams.get("state") ?? "",
      );
      await expect(fetch(redirect)).rejects.toThrow();
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("refuses a denied consent callback and does not exchange the code", async () => {
    const fake = await startFakeAuthorizationServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const started = await runtime.begin({
        descriptor: descriptor(
          { authorize: `${fake.url}/authorize`, token: `${fake.url}/token` },
          "authorization-code-pkce",
        ),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      const redirect = new URL(
        new URL(started.authorizationUrl).searchParams.get("redirect_uri") ?? "",
      );
      const state = new URL(started.authorizationUrl).searchParams.get("state") ?? "";
      redirect.searchParams.set("error", "access_denied");
      redirect.searchParams.set("state", state);
      await fetch(redirect);
      const done = await waitForState(() => runtime.status(started.attemptId), "refused");
      expect(done).toMatchObject({ kind: "refused", reason: "denied" });
      expect(fake.tokenHits()).toBe(0);
      expect(store.values.size).toBe(0);
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("keeps the stored grant when refresh fails transiently and asks to sign in again when it is revoked", async () => {
    const fake = await startFakeAuthorizationServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const credentialRef = await signIn(runtime, fake);
      const failing = await startFakeAuthorizationServer({ refresh: { status: 503 } });
      const refreshed = createHostOAuthRuntime({
        store,
        fetch: async (input, init) => {
          const url = String(input);
          if (url === `${fake.url}/token`) return fetch(`${failing.url}/token`, init);
          return fetch(input, init);
        },
      });
      try {
        await expect(refreshed.refresh(credentialRef)).resolves.toEqual({ kind: "transient" });
        expect([...store.values.keys()]).toContain(credentialRef);
      } finally {
        await refreshed.close();
        await failing.close();
      }
      const revokedServer = await startFakeAuthorizationServer({
        refresh: { status: 400, error: "invalid_grant" },
      });
      const revoked = createHostOAuthRuntime({
        store,
        fetch: async (input, init) => fetch(new URL("/token", revokedServer.url), init),
      });
      try {
        await expect(revoked.refresh(credentialRef)).resolves.toEqual({
          kind: "sign-in-again",
          reason: "revoked",
        });
        expect(store.values.has(credentialRef)).toBe(false);
      } finally {
        await revoked.close();
        await revokedServer.close();
      }
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("asks to sign in again when the authorization server reports a reused refresh token", async () => {
    const fake = await startFakeAuthorizationServer();
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const credentialRef = await signIn(runtime, fake);
      const reused = await startFakeAuthorizationServer({
        refresh: { status: 400, error: "refresh_token_reused" },
      });
      const refreshing = createHostOAuthRuntime({
        store,
        fetch: async (_input, init) => fetch(new URL("/token", reused.url), init),
      });
      try {
        await expect(refreshing.refresh(credentialRef)).resolves.toEqual({
          kind: "sign-in-again",
          reason: "refresh-reused",
        });
        expect(store.values.has(credentialRef)).toBe(false);
      } finally {
        await refreshing.close();
        await reused.close();
      }
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("polls a device code with backoff and stores the grant only after consent", async () => {
    const waits: number[] = [];
    const fake = await startFakeAuthorizationServer({
      device: { interval: 1, pendingPolls: 1 },
    });
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({
      store,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    try {
      const started = await runtime.begin({
        descriptor: descriptor(
          {
            authorize: `${fake.url}/authorize`,
            token: `${fake.url}/token`,
            device: `${fake.url}/device`,
          },
          "device-code",
        ),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      expect(started).toMatchObject({
        kind: "awaiting-consent",
        flow: "device-code",
        userCode: "ABCD-EFGH",
      });
      if (started.kind !== "awaiting-consent") throw new Error("expected a device attempt");
      const done = await waitForState(() => runtime.status(started.attemptId), "signed-in");
      expect(done.kind).toBe("signed-in");
      expect(waits[0]).toBe(1_000);
      expect(waits[1]).toBe(6_000);
      expect(JSON.stringify(runtime.status(started.attemptId))).not.toContain(
        "device-secret-must-not-leak",
      );
      expect([...store.values.values()].join("\n")).toContain(REFRESH);
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it("stops device polling when the code expires and stores nothing", async () => {
    const fake = await startFakeAuthorizationServer({
      device: { interval: 1, expiresIn: 0, error: "expired_token" },
    });
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, sleep: async () => undefined });
    try {
      const started = await runtime.begin({
        descriptor: descriptor(
          {
            authorize: `${fake.url}/authorize`,
            token: `${fake.url}/token`,
            device: `${fake.url}/device`,
          },
          "device-code",
        ),
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
      });
      if (started.kind !== "awaiting-consent") throw new Error("expected a device attempt");
      const done = await waitForState(() => runtime.status(started.attemptId), "refused");
      expect(done).toMatchObject({ kind: "refused", reason: "timeout" });
      expect(store.values.size).toBe(0);
    } finally {
      await runtime.close();
      await fake.close();
    }
  });

  it.each([
    ["never answers", "hangs"],
    ["stops partway through its answer", "stalls-mid-answer"],
  ] as const)(
    "polls a device code again after a poll that %s and signs in once the issuer answers",
    async (_, stall) => {
      const deadlines = controlIssuerDeadlines();
      const waits: number[] = [];
      const fake = await startFakeAuthorizationServer({ device: { interval: 1 } });
      let stalledPolls = 0;
      const runtime = createHostOAuthRuntime({
        store: memoryStore(),
        fetch: async (input, init) => {
          if (typeof init?.body === "string" && init.body.includes("device_code=")) {
            stalledPolls += 1;
            if (stalledPolls === 1) return stalledAnswer(stall, init.signal, 400);
          }
          return fetch(input, init);
        },
        sleep: async (ms) => {
          waits.push(ms);
        },
      });
      try {
        const started = await runtime.begin({
          descriptor: descriptor(
            {
              authorize: `${fake.url}/authorize`,
              token: `${fake.url}/token`,
              device: `${fake.url}/device`,
            },
            "device-code",
          ),
          actorId: randomUUID(),
          termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
        });
        if (started.kind !== "awaiting-consent") throw new Error("expected a device attempt");

        const done = await waitForState(() => runtime.status(started.attemptId), "signed-in");

        expect(done.kind).toBe("signed-in");
        // The stalled poll counts as no answer: the next waits twice the interval.
        expect(waits.slice(0, 2)).toEqual([1_000, 2_000]);
        expect(deadlines.bounds().length).toBeGreaterThanOrEqual(3);
        expect(deadlines.bounds().every((ms) => ms === 30_000)).toBe(true);
      } finally {
        deadlines.restore();
        await runtime.close();
        await fake.close();
      }
    },
  );

  it.each([
    ["never answers", "hangs"],
    ["stops partway through its answer", "stalls-mid-answer"],
  ] as const)(
    "keeps the grant unchanged when a refresh %s and refreshes it on the next try",
    async (_, stall) => {
      const fake = await startFakeAuthorizationServer();
      const store = memoryStore();
      const signingIn = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
      const deadlines = controlIssuerDeadlines();
      let refreshes = 0;
      const runtime = createHostOAuthRuntime({
        store,
        fetch: async (input, init) => {
          if (typeof init?.body === "string" && init.body.includes("grant_type=refresh_token")) {
            refreshes += 1;
            if (refreshes === 1) return stalledAnswer(stall, init.signal);
          }
          return fetch(input, init);
        },
      });
      try {
        const credentialRef = await signIn(signingIn, fake);
        const before = store.values.get(credentialRef);

        await expect(runtime.refresh(credentialRef)).resolves.toEqual({ kind: "transient" });
        expect(store.values.get(credentialRef)).toBe(before);

        await expect(runtime.refresh(credentialRef)).resolves.toEqual({ kind: "refreshed" });
        expect(store.values.get(credentialRef)).toContain("rotated-access-token");
        expect(deadlines.bounds().every((ms) => ms === 30_000)).toBe(true);
      } finally {
        deadlines.restore();
        await runtime.close();
        await signingIn.close();
        await fake.close();
      }
    },
  );

  it("does not return an oauth grant from the raw credential resolve path", async () => {
    const fake = await startFakeAuthorizationServer();
    const store = memoryStore();
    const broker = await startCredentialBroker(store);
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const credentialRef = await signIn(runtime, fake);
      const resolved = await broker.fetchForTest(
        new Request(new URL("/v1/credentials/resolve", broker.url), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-credential-broker-token": broker.token,
          },
          body: JSON.stringify({ providerInstanceId: credentialRef }),
        }),
      );
      expect(resolved.status).toBe(403);
      const body = await resolved.text();
      expect(body).not.toContain(ACCESS);
      expect(body).not.toContain(REFRESH);
      expect(body).toContain("oauth-material");
    } finally {
      await runtime.close();
      await broker.close();
      await fake.close();
    }
  });
});

async function signIn(
  runtime: ReturnType<typeof createHostOAuthRuntime>,
  fake: FakeAuthorizationServer,
): Promise<string> {
  const started = await runtime.begin({
    descriptor: descriptor(
      { authorize: `${fake.url}/authorize`, token: `${fake.url}/token` },
      "authorization-code-pkce",
    ),
    actorId: randomUUID(),
    termsAcknowledgedAt: "2026-10-03T18:00:00.000Z",
  });
  if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
    throw new Error("expected a PKCE attempt");
  }
  await fetch(started.authorizationUrl);
  const done = await waitForState(() => runtime.status(started.attemptId), "signed-in");
  if (done.kind !== "signed-in") throw new Error("sign-in did not complete");
  const status = runtime.status(started.attemptId);
  if (status.kind !== "signed-in") throw new Error("missing credential ref");
  return status.credentialRef;
}

describe("the MCP authorization dialect", () => {
  it("keeps a registered callback exact when its port is occupied", async () => {
    const occupied = createServer();
    await listen(occupied);
    const address = occupied.address();
    if (address === null || typeof address === "string") throw new Error("Expected TCP listener");
    const runtime = createHostOAuthRuntime({ store: memoryStore() });
    try {
      expect(
        await runtime.begin({
          descriptor: {
            descriptorId: "registered-mcp",
            clientId: "owned-client",
            dialect: "mcp-authorization",
            flow: "authorization-code-pkce",
            authorizationEndpoint: "https://issuer.example/authorize",
            tokenEndpoint: "https://issuer.example/token",
            scopes: [],
            termsId: "terms-1",
            resource: "https://mcp.example/mcp",
            redirectPort: address.port,
          },
          actorId: randomUUID(),
          termsAcknowledgedAt: new Date().toISOString(),
        }),
      ).toEqual({ kind: "refused", reason: "unavailable" });
    } finally {
      await runtime.close();
      await closeServer(occupied);
    }
  });

  it("never calls a token endpoint when the referenced secret is missing or the endpoint binding differs", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return Response.json({});
    }) as typeof fetch;
    const verifier = "x".repeat(43);
    const input = {
      tokenEndpoint: "https://issuer.example/token",
      clientId: "owned-client",
      code: "auth-code",
      redirectUri: "http://127.0.0.1:43126/oauth/callback",
      verifier,
      challenge: createHash("sha256").update(verifier).digest("base64url"),
      fetch: fetchImpl,
      now: Date.now,
      dialect: "mcp-authorization" as const,
      resource: "https://mcp.example/mcp",
      clientAuthentication: {
        method: "client_secret_post" as const,
        secretRef: randomUUID(),
        tokenEndpoint: "https://issuer.example/token",
      },
    };
    expect(await exchangeAuthorizationCode(input)).toEqual({
      kind: "refused",
      reason: "unavailable",
    });
    expect(
      await exchangeAuthorizationCode({
        ...input,
        resolveClientSecret: async () => {
          throw new CredentialStoreFailure("missing");
        },
      }),
    ).toEqual({ kind: "refused", reason: "unavailable" });
    expect(
      await exchangeAuthorizationCode({
        ...input,
        tokenEndpoint: "https://other.example/token",
        resolveClientSecret: async () => "must-not-release",
      }),
    ).toEqual({ kind: "refused", reason: "exchange-refused" });
    expect(calls).toBe(0);
  });

  it.each(["client_secret_post", "client_secret_basic"] as const)(
    "keeps %s secrets in the broker and refreshes from the registration reference after restart",
    async (method) => {
      const store = memoryStore();
      const secretRef = randomUUID();
      const secret = "owned secret:+/never-export";
      let secretAvailable = true;
      let clientRevoked = false;
      const calls: Array<{ form: URLSearchParams; authorization: string | null }> = [];
      const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          form: new URLSearchParams(String(init?.body)),
          authorization: new Headers(init?.headers).get("authorization"),
        });
        if (clientRevoked) return Response.json({ error: "invalid_client" }, { status: 401 });
        return Response.json({ access_token: ACCESS, refresh_token: REFRESH, expires_in: 1 });
      }) as typeof fetch;
      let clock = Date.now();
      const options = {
        store,
        fetch: fetchImpl,
        now: () => clock,
        resolveClientSecret: async (reference: string) => {
          expect(reference).toBe(secretRef);
          if (!secretAvailable) throw new CredentialStoreFailure("missing");
          return secret;
        },
      };
      const runtime = createHostOAuthRuntime(options);
      const restarted = createHostOAuthRuntime(options);
      try {
        const started = await runtime.begin({
          descriptor: {
            descriptorId: "registered-mcp",
            clientId: "owned:client",
            dialect: "mcp-authorization",
            flow: "authorization-code-pkce",
            authorizationEndpoint: "https://issuer.example/authorize",
            tokenEndpoint: "https://issuer.example/token",
            scopes: [],
            termsId: "terms-1",
            resource: "https://mcp.example/mcp",
            clientAuthentication: {
              method,
              secretRef,
              tokenEndpoint: "https://issuer.example/token",
            },
          },
          actorId: randomUUID(),
          termsAcknowledgedAt: new Date(clock).toISOString(),
        });
        if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce")
          throw new Error("Expected consent");
        const authorize = new URL(started.authorizationUrl);
        expect(authorize.searchParams.has("client_secret")).toBe(false);
        const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
        callback.searchParams.set("code", "auth-code");
        callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
        expect((await fetch(callback)).ok).toBe(true);
        const done = runtime.status(started.attemptId);
        if (done.kind !== "signed-in") throw new Error("Expected signed in");
        expect(JSON.stringify([...store.values.values()])).not.toContain(secret);
        expect(JSON.stringify(done)).not.toContain(secret);
        await runtime.close();
        clock += 5_000;
        const results = await Promise.all([
          restarted.refresh(done.credentialRef),
          restarted.refresh(done.credentialRef),
        ]);
        expect(results.every((result) => result.kind === "refreshed")).toBe(true);
        expect(calls).toHaveLength(2);
        for (const call of calls) {
          expect(call.form.get("resource")).toBe("https://mcp.example/mcp");
          if (method === "client_secret_post") {
            expect(call.form.get("client_secret")).toBe(secret);
            expect(call.authorization).toBeNull();
          } else {
            const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
            expect(call.authorization).toBe(
              `Basic ${Buffer.from(`${encode("owned:client")}:${encode(secret)}`).toString("base64")}`,
            );
            expect(call.form.has("client_secret")).toBe(false);
          }
        }
        const beforeMissing = await store.resolve(done.credentialRef);
        clock += 5_000;
        secretAvailable = false;
        expect(await restarted.refresh(done.credentialRef)).toEqual({ kind: "transient" });
        expect(await store.resolve(done.credentialRef)).toBe(beforeMissing);
        expect(calls).toHaveLength(2);
        secretAvailable = true;
        clientRevoked = true;
        expect(await restarted.refresh(done.credentialRef)).toEqual({
          kind: "sign-in-again",
          reason: "revoked",
        });
        expect(await store.has(done.credentialRef)).toBe(false);
      } finally {
        await runtime.close();
        await restarted.close();
      }
    },
  );

  it("resolves confidential registration secrets only in the broker's MCP namespace", async () => {
    const store = memoryStore();
    const mcpSecrets = memoryStore();
    const secretRef = randomUUID();
    await store.set(secretRef, "wrong-provider-namespace");
    await mcpSecrets.set(secretRef, "owned-client-secret");
    let tokenCalls = 0;
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const form = new URLSearchParams(String(init?.body));
      expect(form.get("client_secret")).toBe("owned-client-secret");
      expect(form.get("code_verifier")).toBeTruthy();
      expect(form.get("resource")).toBe("https://mcp.example/mcp");
      tokenCalls++;
      return Response.json({ access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 });
    }) as typeof fetch;
    const broker = await startCredentialBroker(
      store,
      undefined,
      { fetch: fetchImpl },
      undefined,
      undefined,
      undefined,
      mcpSecrets,
    );
    const call = (path: string, body: unknown) =>
      broker.fetchForTest(
        new Request(new URL(path, broker.url), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-credential-broker-token": broker.token,
          },
          body: JSON.stringify(body),
        }),
      );
    try {
      const response = await call("/v1/oauth/begin", {
        descriptor: {
          descriptorId: "registered-mcp",
          clientId: "owned-client",
          dialect: "mcp-authorization",
          flow: "authorization-code-pkce",
          authorizationEndpoint: "https://issuer.example/authorize",
          tokenEndpoint: "https://issuer.example/token",
          scopes: [],
          termsId: "terms-1",
          resource: "https://mcp.example/mcp",
          clientAuthentication: {
            method: "client_secret_post",
            secretRef,
            tokenEndpoint: "https://issuer.example/token",
          },
        },
        actorId: randomUUID(),
        termsAcknowledgedAt: new Date().toISOString(),
      });
      const started: unknown = await response.json();
      if (
        !isRecord(started) ||
        typeof started.authorizationUrl !== "string" ||
        typeof started.attemptId !== "string"
      )
        throw new Error("Expected consent");
      const authorize = new URL(started.authorizationUrl);
      const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
      callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
      callback.searchParams.set("code", "auth-code");
      expect((await fetch(callback)).ok).toBe(true);
      const status = await call("/v1/oauth/status", { attemptId: started.attemptId });
      const text = await status.text();
      expect(text).toContain('"kind":"signed-in"');
      expect(text).not.toContain("owned-client-secret");
      expect(tokenCalls).toBe(1);
    } finally {
      await broker.close();
    }
  });

  it("binds the chosen callback port, names the resource on authorize, exchange and refresh, and grants without a scope", async () => {
    const seen: Array<{ readonly step: string; readonly resource: string | null }> = [];
    let redirectSeen = "";
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/authorize") {
        seen.push({ step: "authorize", resource: url.searchParams.get("resource") });
        redirectSeen = url.searchParams.get("redirect_uri") ?? "";
        expect(url.searchParams.has("scope")).toBe(false);
        const callback = new URL(redirectSeen);
        callback.searchParams.set("code", "auth-code");
        callback.searchParams.set("state", url.searchParams.get("state") ?? "");
        response.writeHead(302, { location: callback.toString() });
        response.end();
        return;
      }
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      request.on("end", () => {
        const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        seen.push({ step: form.get("grant_type") ?? "?", resource: form.get("resource") });
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            access_token: `${ACCESS}-${seen.length}`,
            refresh_token: `${REFRESH}-${seen.length}`,
            token_type: "Bearer",
            expires_in: 1,
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const issuer = baseUrl(server);
    const store = memoryStore();
    let clock = Date.parse("2026-10-20T12:00:00.000Z");
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000, now: () => clock });
    const port = 43000 + Math.floor(Math.random() * 2000);
    try {
      const started = await runtime.begin({
        descriptor: {
          descriptorId: "mcp-sample",
          clientId: "octant-issued-client",
          dialect: "mcp-authorization",
          flow: "authorization-code-pkce",
          authorizationEndpoint: `${issuer}/authorize`,
          tokenEndpoint: `${issuer}/token`,
          scopes: [],
          termsId: "mcp-sign-in-terms-1",
          resource: "https://mcp.example/mcp",
          redirectPort: port,
        },
        actorId: randomUUID(),
        termsAcknowledgedAt: "2026-10-20T12:00:00.000Z",
      });
      expect(started.kind).toBe("awaiting-consent");
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce") {
        throw new Error("expected a PKCE attempt");
      }
      expect(new URL(started.authorizationUrl).searchParams.get("resource")).toBe(
        "https://mcp.example/mcp",
      );
      const followed = await fetch(started.authorizationUrl);
      expect(followed.ok).toBe(true);
      expect(redirectSeen).toBe(`http://127.0.0.1:${port}/oauth/callback`);
      await waitForState(() => runtime.status(started.attemptId), "signed-in");
      const done = runtime.status(started.attemptId);
      if (done.kind !== "signed-in") throw new Error("expected signed-in");
      clock += 5_000;
      const refreshed = await runtime.refresh(done.credentialRef);
      expect(refreshed.kind).toBe("refreshed");
      expect(seen).toEqual([
        { step: "authorize", resource: "https://mcp.example/mcp" },
        { step: "authorization_code", resource: "https://mcp.example/mcp" },
        { step: "refresh_token", resource: "https://mcp.example/mcp" },
      ]);
    } finally {
      await runtime.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("accepts a grant without a refresh token over the broker route and asks for a new sign-in once it expires", async () => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/authorize") {
        const callback = new URL(url.searchParams.get("redirect_uri") ?? "");
        callback.searchParams.set("code", "auth-code");
        callback.searchParams.set("state", url.searchParams.get("state") ?? "");
        response.writeHead(302, { location: callback.toString() });
        response.end();
        return;
      }
      request.on("data", () => undefined);
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({ access_token: ACCESS, token_type: "Bearer", expires_in: 60 }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const issuer = baseUrl(server);
    const store = memoryStore();
    let clock = Date.parse("2026-10-20T12:00:00.000Z");
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000, now: () => clock });
    try {
      const begun = await handleHostOAuthBrokerRoute(
        "/v1/oauth/begin",
        new Request("http://127.0.0.1/v1/oauth/begin", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            actorId: randomUUID(),
            termsAcknowledgedAt: "2026-10-20T12:00:00.000Z",
            descriptor: {
              descriptorId: "mcp-sample",
              clientId: "octant-issued-client",
              dialect: "mcp-authorization",
              flow: "authorization-code-pkce",
              authorizationEndpoint: `${issuer}/authorize`,
              tokenEndpoint: `${issuer}/token`,
              scopes: ["https://www.googleapis.com/auth/drive.readonly"],
              termsId: "mcp-sign-in-terms-1",
              resource: "https://mcp.example/mcp",
            },
          }),
        }),
        runtime,
      );
      expect(begun.status).toBe(200);
      const started: unknown = await begun.json();
      const attemptId = isRecord(started) ? started.attemptId : undefined;
      const authorizationUrl = isRecord(started) ? started.authorizationUrl : undefined;
      if (typeof attemptId !== "string" || typeof authorizationUrl !== "string") {
        const kind =
          isRecord(started) && typeof started.kind === "string" ? started.kind : "unknown";
        const reason =
          isRecord(started) && typeof started.reason === "string" ? started.reason : undefined;
        throw new Error(
          reason === undefined
            ? `expected a PKCE attempt over the route; received ${kind}`
            : `expected a PKCE attempt over the route; received ${kind} (${reason})`,
        );
      }
      const authorization = new URL(authorizationUrl);
      const redirectUriValue = authorization.searchParams.get("redirect_uri");
      if (redirectUriValue === null) {
        throw new Error("expected a callback URL in the authorization request");
      }
      const redirectUri = new URL(redirectUriValue);
      expect(redirectUri.protocol).toBe("http:");
      expect(redirectUri.hostname).toBe("127.0.0.1");
      expect(redirectUri.port).not.toBe("");
      const redirectPort = Number(redirectUri.port);
      expect(Number.isInteger(redirectPort)).toBe(true);
      expect(redirectPort).toBeGreaterThan(0);
      expect(redirectPort).toBeLessThanOrEqual(65535);
      expect(redirectUri.pathname).toBe("/oauth/callback");
      expect(redirectUri.username).toBe("");
      expect(redirectUri.password).toBe("");
      expect(redirectUri.search).toBe("");
      expect(redirectUri.hash).toBe("");
      expect(authorization.searchParams.get("resource")).toBe("https://mcp.example/mcp");
      await fetch(authorizationUrl);
      await waitForState(() => runtime.status(attemptId), "signed-in");
      const done = runtime.status(attemptId);
      if (done.kind !== "signed-in") throw new Error("expected signed-in");
      expect(await runtime.refresh(done.credentialRef)).toEqual({ kind: "refreshed" });
      expect(await runtime.access(done.credentialRef)).toMatchObject({
        kind: "granted",
        accessToken: ACCESS,
      });
      clock += 61_000;
      expect(await runtime.refresh(done.credentialRef)).toEqual({
        kind: "sign-in-again",
        reason: "expired",
      });
      expect(await runtime.access(done.credentialRef)).toEqual({
        kind: "sign-in-again",
        reason: "expired",
      });
    } finally {
      await runtime.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("refuses the dialect without a client id or a resource, and refuses a resource on a standard flow", async () => {
    const store = memoryStore();
    const runtime = createHostOAuthRuntime({ store, timeoutMs: 2_000 });
    try {
      const base = {
        descriptorId: "mcp-sample",
        flow: "authorization-code-pkce" as const,
        authorizationEndpoint: "https://auth.example/authorize",
        tokenEndpoint: "https://auth.example/token",
        scopes: [],
        termsId: "mcp-sign-in-terms-1",
      };
      const actorId = randomUUID();
      const termsAcknowledgedAt = "2026-10-20T12:00:00.000Z";
      expect(
        await runtime.begin({
          descriptor: {
            ...base,
            dialect: "mcp-authorization",
            resource: "https://mcp.example/mcp",
          },
          actorId,
          termsAcknowledgedAt,
        }),
      ).toEqual({ kind: "refused", reason: "invalid" });
      expect(
        await runtime.begin({
          descriptor: { ...base, dialect: "mcp-authorization", clientId: "octant-issued-client" },
          actorId,
          termsAcknowledgedAt,
        }),
      ).toEqual({ kind: "refused", reason: "invalid" });
      expect(
        await runtime.begin({
          descriptor: {
            ...base,
            clientId: "public-client",
            scopes: ["read"],
            resource: "https://mcp.example/mcp",
          },
          actorId,
          termsAcknowledgedAt,
        }),
      ).toEqual({ kind: "refused", reason: "invalid" });
    } finally {
      await runtime.close();
    }
  });
});

describe("paired-device MCP connector sign-in in the broker", () => {
  it("runs RFC 8628 device authorization for MCP connectors, caps expiry at 15 minutes, slows on slow_down, and keeps device_code in the broker", async () => {
    let clock = 1_700_000_000_000;
    const sleeps: number[] = [];
    let pollCalls = 0;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://auth.example/device") {
        const form = new URLSearchParams(String(init?.body ?? ""));
        expect(form.get("client_id")).toBe("mcp-client");
        expect(form.get("resource")).toBe("https://mcp.example/mcp");
        return Response.json({
          device_code: "secret-device-code-never-exposed",
          user_code: "WXYZ-1234",
          verification_uri: "https://verify.auth.example/device",
          verification_uri_complete: "https://verify.auth.example/device?user_code=WXYZ-1234",
          expires_in: 3_600, // Exceeds 15 minutes — must be capped at 900s.
          interval: 2,
        });
      }
      if (url === "https://auth.example/token") {
        pollCalls += 1;
        const form = new URLSearchParams(String(init?.body ?? ""));
        expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:device_code");
        expect(form.get("device_code")).toBe("secret-device-code-never-exposed");
        expect(form.get("resource")).toBe("https://mcp.example/mcp");
        if (pollCalls === 1) return Response.json({ error: "slow_down" }, { status: 400 });
        return Response.json({
          access_token: ACCESS,
          refresh_token: REFRESH,
          token_type: "Bearer",
          expires_in: 600,
          scope: "mcp:tools",
        });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const store = memoryStore();
    const runtime = createHostOAuthRuntime({
      store,
      fetch: fetchImpl,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    const actorId = randomUUID();
    try {
      const started = await runtime.begin({
        descriptor: {
          descriptorId: "mcp-device",
          dialect: "mcp-authorization",
          flow: "device-code",
          clientId: "mcp-client",
          deviceAuthorizationEndpoint: "https://auth.example/device",
          tokenEndpoint: "https://auth.example/token",
          verificationHosts: ["auth.example", "verify.auth.example"],
          resource: "https://mcp.example/mcp",
          scopes: ["mcp:tools"],
          termsId: "mcp-sign-in-terms-1",
        },
        actorId,
        termsAcknowledgedAt: "2026-11-20T12:00:00.000Z",
      });
      expect(started).toMatchObject({
        kind: "awaiting-consent",
        flow: "device-code",
        verificationUri: "https://verify.auth.example/device",
        verificationUriComplete: "https://verify.auth.example/device?user_code=WXYZ-1234",
        userCode: "WXYZ-1234",
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "device-code") throw new Error();
      expect(JSON.stringify(started)).not.toContain("secret-device-code-never-exposed");
      expect(Date.parse(started.expiresAt) - 1_700_000_000_000).toBe(15 * 60 * 1_000);

      await new Promise((resolve) => setTimeout(resolve, 25));
      const finished = runtime.status(started.attemptId);
      expect(finished).toMatchObject({ kind: "signed-in", attemptId: started.attemptId });
      expect(sleeps).toEqual([2_000, 7_000]);
      if (finished.kind !== "signed-in") throw new Error();
      expect(await runtime.access(finished.credentialRef)).toMatchObject({
        kind: "granted",
        accessToken: ACCESS,
      });
    } finally {
      await runtime.close();
    }
  });

  it("refuses an MCP device verification address outside the issuer's allowed https hosts", async () => {
    const store = memoryStore();
    for (const bad of [
      { verification_uri: "http://auth.example/device" },
      { verification_uri: "https://evil.example/device" },
      {
        verification_uri: "https://auth.example/device",
        verification_uri_complete: "https://evil.example/device?user_code=ABCD-1234",
      },
    ]) {
      const runtime = createHostOAuthRuntime({
        store,
        fetch: (async () =>
          Response.json({
            device_code: "dc-1",
            user_code: "ABCD-1234",
            expires_in: 300,
            interval: 5,
            ...bad,
          })) as typeof fetch,
      });
      try {
        expect(
          await runtime.begin({
            descriptor: {
              descriptorId: "mcp-device-bad",
              dialect: "mcp-authorization",
              flow: "device-code",
              clientId: "mcp-client",
              deviceAuthorizationEndpoint: "https://auth.example/device",
              tokenEndpoint: "https://auth.example/token",
              verificationHosts: ["auth.example"],
              resource: "https://mcp.example/mcp",
              scopes: [],
              termsId: "mcp-sign-in-terms-1",
            },
            actorId: randomUUID(),
            termsAcknowledgedAt: "2026-11-20T12:00:00.000Z",
          }),
        ).toEqual({ kind: "refused", reason: "exchange-refused" });
      } finally {
        await runtime.close();
      }
    }
  });

  it("completes a relayable PKCE attempt once through the broker callback acceptor, enforces 3-failure cap, and refuses replays", async () => {
    const store = memoryStore();
    let seenCode = "";
    let seenVerifier = "";
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "https://auth.example/token") {
        const form = new URLSearchParams(String(init?.body ?? ""));
        seenCode = form.get("code") ?? "";
        seenVerifier = form.get("code_verifier") ?? "";
        return Response.json({
          access_token: ACCESS,
          refresh_token: REFRESH,
          token_type: "Bearer",
          expires_in: 300,
          scope: "mcp:tools",
        });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    let clock = 1_700_000_000_000;
    const runtime = createHostOAuthRuntime({
      store,
      fetch: fetchImpl,
      now: () => clock,
      timeoutMs: 10 * 60 * 1_000,
    });
    const actorId = randomUUID();
    try {
      const descriptor = {
        descriptorId: "mcp-relay",
        dialect: "mcp-authorization" as const,
        flow: "authorization-code-pkce" as const,
        clientId: "mcp-client",
        authorizationEndpoint: "https://auth.example/authorize",
        tokenEndpoint: "https://auth.example/token",
        resource: "https://mcp.example/mcp",
        scopes: ["mcp:tools"],
        termsId: "mcp-sign-in-terms-1",
      };
      const started = await runtime.begin({
        descriptor,
        actorId,
        termsAcknowledgedAt: "2026-11-20T12:00:00.000Z",
        relayable: true,
      });
      if (started.kind !== "awaiting-consent" || started.flow !== "authorization-code-pkce")
        throw new Error();
      const authUrl = new URL(started.authorizationUrl);
      const redirectUri = authUrl.searchParams.get("redirect_uri") ?? "";
      const state = authUrl.searchParams.get("state") ?? "";
      const challenge = authUrl.searchParams.get("code_challenge") ?? "";

      // Two bad callbacks (fragment and wrong state) refuse without settling.
      expect(
        await runtime.relay({
          attemptId: started.attemptId,
          descriptorId: descriptor.descriptorId,
          actorId,
          callbackUrl: `${redirectUri}?code=good&state=${state}#frag`,
        }),
      ).toEqual({ kind: "retry", remainingAttempts: 2, reason: "invalid-callback" });
      expect(
        await runtime.relay({
          attemptId: started.attemptId,
          descriptorId: descriptor.descriptorId,
          actorId,
          callbackUrl: `${redirectUri}?code=good&state=wrong-state`,
        }),
      ).toEqual({ kind: "retry", remainingAttempts: 1, reason: "state-mismatch" });

      // Valid callback on the same attempt succeeds via broker HTTP relay route too.
      const relayResponse = await handleHostOAuthBrokerRoute(
        "/v1/oauth/relay",
        new Request("http://127.0.0.1/v1/oauth/relay", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            attemptId: started.attemptId,
            descriptorId: descriptor.descriptorId,
            actorId,
            callbackUrl: `${redirectUri}?code=relayed-code-1&state=${state}`,
          }),
        }),
        runtime,
      );
      expect(relayResponse.status).toBe(200);
      const settled = (await relayResponse.json()) as { kind: string; credentialRef?: string };
      expect(settled.kind).toBe("signed-in");
      expect(seenCode).toBe("relayed-code-1");
      expect(codeVerifierMatchesChallenge(seenVerifier, challenge)).toBe(true);

      // Replaying the callback is refused sign-in-settled.
      expect(
        await runtime.relay({
          attemptId: started.attemptId,
          descriptorId: descriptor.descriptorId,
          actorId,
          callbackUrl: `${redirectUri}?code=relayed-code-1&state=${state}`,
        }),
      ).toEqual({ kind: "sign-in-settled" });

      // A third bad callback on a fresh attempt ends the attempt as failed.
      const second = await runtime.begin({
        descriptor,
        actorId,
        termsAcknowledgedAt: "2026-11-20T12:00:00.000Z",
        relayable: true,
      });
      if (second.kind !== "awaiting-consent" || second.flow !== "authorization-code-pkce")
        throw new Error();
      const secondRedirect =
        new URL(second.authorizationUrl).searchParams.get("redirect_uri") ?? "";
      expect(
        await runtime.relay({
          attemptId: second.attemptId,
          descriptorId: descriptor.descriptorId,
          actorId,
          callbackUrl: "https://evil.example/oauth/callback?code=x&state=y",
        }),
      ).toMatchObject({ kind: "retry", remainingAttempts: 2 });
      expect(
        await runtime.relay({
          attemptId: second.attemptId,
          descriptorId: descriptor.descriptorId,
          actorId,
          callbackUrl: `http://user:pass@127.0.0.1:${new URL(secondRedirect).port}/oauth/callback?code=x&state=y`,
        }),
      ).toMatchObject({ kind: "retry", remainingAttempts: 1 });
      expect(
        await runtime.relay({
          attemptId: second.attemptId,
          descriptorId: descriptor.descriptorId,
          actorId,
          callbackUrl: `${secondRedirect}?code=x&state=wrong`,
        }),
      ).toMatchObject({ kind: "refused", reason: "state-mismatch" });
      expect(runtime.status(second.attemptId)).toMatchObject({
        kind: "refused",
        reason: "state-mismatch",
      });

      // An error callback settles the attempt as denied.
      const third = await runtime.begin({
        descriptor,
        actorId,
        termsAcknowledgedAt: "2026-11-20T12:00:00.000Z",
        relayable: true,
      });
      if (third.kind !== "awaiting-consent" || third.flow !== "authorization-code-pkce")
        throw new Error();
      const thirdAuth = new URL(third.authorizationUrl);
      const thirdRedirect = thirdAuth.searchParams.get("redirect_uri") ?? "";
      const thirdState = thirdAuth.searchParams.get("state") ?? "";
      expect(
        await runtime.relay({
          attemptId: third.attemptId,
          descriptorId: descriptor.descriptorId,
          actorId,
          callbackUrl: `${thirdRedirect}?error=access_denied&state=${thirdState}`,
        }),
      ).toMatchObject({ kind: "refused", reason: "denied" });

      // A loopback completion settles first and refuses a later relay with sign-in-settled.
      const fourth = await runtime.begin({
        descriptor,
        actorId,
        termsAcknowledgedAt: "2026-11-20T12:00:00.000Z",
        relayable: true,
      });
      if (fourth.kind !== "awaiting-consent" || fourth.flow !== "authorization-code-pkce")
        throw new Error();
      const fourthAuth = new URL(fourth.authorizationUrl);
      const fourthRedirect = fourthAuth.searchParams.get("redirect_uri") ?? "";
      const fourthState = fourthAuth.searchParams.get("state") ?? "";
      const loopbackHit = await fetch(`${fourthRedirect}?code=loopback-won&state=${fourthState}`);
      expect(loopbackHit.status).toBe(200);
      expect(
        await runtime.relay({
          attemptId: fourth.attemptId,
          descriptorId: descriptor.descriptorId,
          actorId,
          callbackUrl: `${fourthRedirect}?code=late-relay&state=${fourthState}`,
        }),
      ).toEqual({ kind: "sign-in-settled" });

      // A relay arriving past 10 minutes times out and settles the attempt.
      const fifth = await runtime.begin({
        descriptor,
        actorId,
        termsAcknowledgedAt: "2026-11-20T12:00:00.000Z",
        relayable: true,
      });
      if (fifth.kind !== "awaiting-consent" || fifth.flow !== "authorization-code-pkce")
        throw new Error();
      const fifthAuth = new URL(fifth.authorizationUrl);
      clock += 10 * 60 * 1_000 + 1;
      expect(
        await runtime.relay({
          attemptId: fifth.attemptId,
          descriptorId: descriptor.descriptorId,
          actorId,
          callbackUrl: `${fifthAuth.searchParams.get("redirect_uri")}?code=late&state=${fifthAuth.searchParams.get("state")}`,
        }),
      ).toMatchObject({ kind: "refused", reason: "timeout" });
    } finally {
      await runtime.close();
    }
  });
});
