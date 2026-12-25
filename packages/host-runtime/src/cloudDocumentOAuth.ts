import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Schema } from "effect";
import {
  confirmGoogleDriveRest,
  documentIssuer,
  exchangeDocumentCode,
  makeAuthorization,
  matchingScopes,
  type DocumentIssuer,
  type IssuedDocumentToken,
} from "./cloudDocumentOAuthIssuer";
import { createDocumentGrantStore, type CloudDocumentStorage } from "./cloudDocumentOAuthStore";
import {
  CloudDocumentCandidates,
  CloudDocumentConnect,
  CloudDocumentGrant,
  type CloudDocumentAuthorization,
  type CloudDocumentStatus,
} from "./cloudDocumentOAuthTypes";

const strict = { onExcessProperty: "error" } as const;
const attemptFields = Schema.Struct({
  attemptId: CloudDocumentGrant.fields.connectionId,
  windowId: CloudDocumentConnect.fields.windowId,
});
const pendingLifetime = 5 * 60_000;

interface Attempt {
  readonly input: CloudDocumentConnect;
  readonly controller: AbortController;
  readonly expiresAt: number;
  readonly servers: Server[];
  result: CloudDocumentStatus;
  token?: IssuedDocumentToken;
  receipt?: Promise<boolean>;
  claimed: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

async function listen(server: Server, address: string, port: number) {
  await new Promise<void>((resolve, reject) => {
    const fail = (error: Error) => reject(error);
    server.once("error", fail);
    server.listen(port, address, () => {
      server.off("error", fail);
      resolve();
    });
  });
  const actual = server.address();
  if (!actual || typeof actual === "string") throw new Error("Loopback unavailable.");
  return actual.port;
}

function callbackSelection(query: URLSearchParams, issuer: DocumentIssuer, picker: boolean) {
  const allowed = new Set([
    "code",
    "state",
    "iss",
    "scope",
    "error",
    "error_description",
    "error_uri",
    ...(issuer.tenant ? ["session_state"] : ["authuser", "prompt", "hd"]),
    ...(picker ? ["picked_file_ids"] : []),
  ]);
  for (const name of query.keys()) if (!allowed.delete(name)) return;
  if (
    query.has("error") ||
    query.has("error_description") ||
    query.has("error_uri") ||
    (query.has("iss") && query.get("iss") !== issuer.issuer) ||
    (query.has("scope") && !matchingScopes(query.get("scope"), issuer))
  )
    return;
  const code = query.get("code");
  if (!code || !/^[!-~]{1,8192}$/.test(code)) return;
  const candidates = picker ? (query.get("picked_file_ids") ?? "").split(",") : [];
  if (
    !Schema.is(CloudDocumentCandidates)(candidates) ||
    new Set(candidates).size !== candidates.length
  )
    return;
  return { code, candidates };
}

function reply(response: ServerResponse, ok: boolean) {
  response.writeHead(ok ? 200 : 400, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    connection: "close",
  });
  response.end(
    ok ? "Return to Octant to finish connecting." : "Octant could not complete sign-in.",
  );
}

export function createCloudDocumentOAuth(
  options: CloudDocumentStorage & {
    readonly fetch?: typeof fetch;
    readonly now?: () => number;
    readonly timeoutMs?: number;
  },
) {
  const now = options.now ?? Date.now;
  const fetch = options.fetch ?? globalThis.fetch;
  const grants = createDocumentGrantStore({ ...options, now, fetch, platform: process.platform });
  const attempts = new Map<string, Attempt>();
  const lifetime = options.timeoutMs ?? pendingLifetime;
  let closed = false;
  function stop(attempt: Attempt, status: "cancelled" | "refused") {
    attempt.controller.abort();
    delete attempt.token;
    attempt.result = { status };
    for (const server of attempt.servers) {
      server.close();
      server.closeAllConnections();
    }
  }
  function live(attempt: Attempt) {
    return !closed && !attempt.controller.signal.aborted && now() < attempt.expiresAt;
  }
  async function start(raw: CloudDocumentConnect): Promise<CloudDocumentAuthorization | undefined> {
    let input: CloudDocumentConnect;
    try {
      input = Schema.decodeUnknownSync(CloudDocumentConnect, strict)(raw);
    } catch {
      return;
    }
    const issuer = documentIssuer(input);
    if (!issuer || closed) return;
    if (attempts.size >= 32) {
      for (const [id, attempt] of attempts) {
        if (attempt.controller.signal.aborted) {
          clearTimeout(attempt.timer);
          attempts.delete(id);
        }
      }
      if (attempts.size >= 32) return;
    }
    // A Microsoft registration can receive previously consented Graph scopes.
    // Reserve it synchronously before waiting for the installation's grants.
    const conflicts = (other: CloudDocumentConnect | CloudDocumentGrant) =>
      input.route === "microsoft" &&
      other.route === "microsoft" &&
      other.service !== input.service &&
      other.clientId.toLowerCase() === input.clientId.toLowerCase();
    for (const other of attempts.values()) {
      if (
        live(other) &&
        !other.receipt &&
        other.result.status !== "refused" &&
        conflicts(other.input)
      )
        return;
    }
    const attemptId = randomUUID();
    const attempt: Attempt = {
      input,
      expiresAt: now() + lifetime,
      controller: new AbortController(),
      servers: [],
      result: { status: "pending" },
      claimed: false,
    };
    const io = { fetch, now, signal: attempt.controller.signal };
    attempts.set(attemptId, attempt);
    attempt.timer = setTimeout(() => {
      stop(attempt, "refused");
      attempts.delete(attemptId);
    }, lifetime);
    attempt.timer.unref();
    try {
      const google = input.route === "personal";
      if (google) {
        if (!(await confirmGoogleDriveRest(io, issuer))) return;
      } else {
        const existing = await grants.list();
        if (!existing || existing.some(conflicts)) return;
      }
      if (!live(attempt)) return;
      const host = google ? "127.0.0.1" : "localhost";
      const path = "/octant/documents/" + (google ? "google" : "microsoft");
      let auth: ReturnType<typeof makeAuthorization> | undefined;
      const accept = (request: IncomingMessage, response: ServerResponse) => {
        const url = request.url ?? "";
        const current = auth;
        if (
          !current ||
          !live(attempt) ||
          attempt.claimed ||
          request.method !== "GET" ||
          request.headers.host !== new URL(current.redirectUri).host ||
          request.rawHeaders.filter(
            (name, index) => index % 2 === 0 && name.toLowerCase() === "host",
          ).length !== 1 ||
          !url.startsWith(path + "?") ||
          url.includes("#") ||
          request.headers.origin !== undefined
        )
          return reply(response, false);
        const query = new URLSearchParams(url.slice(path.length + 1));
        if (query.get("state") !== current.state) return reply(response, false);
        attempt.claimed = true;
        for (const server of attempt.servers) server.close();
        const selection = callbackSelection(query, issuer, input.picker);
        if (!selection) {
          attempt.result = { status: "refused" };
          return reply(response, false);
        }
        void exchangeDocumentCode(io, input, issuer, {
          code: selection.code,
          redirectUri: current.redirectUri,
          verifier: current.verifier,
          nonce: current.nonce,
        }).then((token) => {
          if (!live(attempt)) return reply(response, false);
          const { candidates } = selection;
          const grant =
            token.kind === "issued" ? grants.prepare(input, token, candidates) : undefined;
          if (grant && token.kind === "issued") {
            attempt.token = token;
            attempt.result = { status: "connected", grant, candidates };
          } else attempt.result = { status: "refused" };
          reply(response, Boolean(grant));
        });
      };
      const bind = async (address: string, port: number) => {
        const server = createServer({ headersTimeout: 10_000, requestTimeout: 15_000 }, accept);
        attempt.servers.push(server);
        return listen(server, address, port);
      };
      const port = await bind("127.0.0.1", 0);
      // A localhost redirect must own both loopback resolutions at this port.
      if (!google && live(attempt)) await bind("::1", port);
      if (!live(attempt)) return;
      auth = makeAuthorization(input, issuer, "http://" + host + ":" + port + path);
      return { attemptId, authorizationUrl: auth.authorizationUrl };
    } catch {
      return;
    } finally {
      if (!live(attempt) || !attempt.servers.length || !attempt.servers.every((s) => s.listening)) {
        clearTimeout(attempt.timer);
        stop(attempt, "refused");
        attempts.delete(attemptId);
      }
    }
  }
  function owned(attemptId: string, windowId: string) {
    const attempt = attempts.get(attemptId);
    if (!attempt || attempt.input.windowId !== windowId) return;
    if (!live(attempt) && !attempt.controller.signal.aborted) stop(attempt, "refused");
    return attempt;
  }
  async function status(attemptId: string, windowId: string): Promise<CloudDocumentStatus> {
    const attempt = owned(attemptId, windowId);
    // Once acknowledged, only the exact receipt can be replayed.
    if (!attempt || attempt.receipt) return { status: "refused" };
    if (attempt.result.status === "cancelled" || attempt.result.status === "refused") {
      clearTimeout(attempt.timer);
      attempts.delete(attemptId);
    }
    return attempt.result;
  }
  // A lost status reply must leave no persistent credential. Only the host
  // that received this exact candidate can make it usable. Repeated receipts
  // share the same write and result, including after a lost confirmation.
  async function receipt(
    attemptId: string,
    windowId: string,
    connectionId: string,
    generation: number,
  ) {
    const attempt = owned(attemptId, windowId);
    if (!attempt || attempt.result.status !== "connected") return false;
    const { grant } = attempt.result;
    if (grant.connectionId !== connectionId || grant.generation !== generation) return false;
    if (!attempt.receipt) {
      if (!attempt.token) return false;
      const token = attempt.token;
      delete attempt.token;
      attempt.receipt = grants
        .connect(grant, token, attempt.controller.signal)
        .then(async (saved) => {
          if (!saved) return false;
          if (live(attempt)) return true;
          await grants.disconnect(connectionId);
          return false;
        });
    }
    return attempt.receipt;
  }
  async function cancel(attemptId: string, windowId: string) {
    const attempt = owned(attemptId, windowId);
    if (!attempt) return;
    const previous = attempt.result;
    stop(attempt, "cancelled");
    if (attempt.receipt && previous.status === "connected")
      await grants.disconnect(previous.grant.connectionId);
  }
  async function disconnect(connectionId: string) {
    // A withdrawal that overtakes a delayed receipt must also invalidate the
    // in-memory candidate, even if it has no corresponding stored record yet.
    for (const [id, attempt] of attempts) {
      if (
        attempt.result.status === "connected" &&
        attempt.result.grant.connectionId === connectionId
      ) {
        stop(attempt, "cancelled");
        clearTimeout(attempt.timer);
        attempts.delete(id);
      }
    }
    return grants.disconnect(connectionId);
  }
  async function close() {
    closed = true;
    for (const attempt of attempts.values()) {
      clearTimeout(attempt.timer);
      stop(attempt, "cancelled");
    }
    attempts.clear();
    await grants.close();
  }
  return {
    start,
    status,
    receipt,
    cancel,
    close,
    access: grants.access,
    list: grants.list,
    disconnect,
  };
}

export type CloudDocumentOAuth = ReturnType<typeof createCloudDocumentOAuth>;
export async function handleDocumentGrantRoute(
  operation: string,
  body: unknown,
  runtime: CloudDocumentOAuth,
) {
  const send = (result: unknown) =>
    Response.json(result ?? null, { headers: { "cache-control": "no-store" } });
  try {
    switch (operation) {
      case "start":
        return send(
          await runtime.start(Schema.decodeUnknownSync(CloudDocumentConnect, strict)(body)),
        );
      case "status":
      case "cancel": {
        const { attemptId, windowId } = Schema.decodeUnknownSync(attemptFields, strict)(body);
        if (operation === "status") return send(await runtime.status(attemptId, windowId));
        await runtime.cancel(attemptId, windowId);
        return send(true);
      }
      case "receipt": {
        const { attemptId, windowId, connectionId, generation } = Schema.decodeUnknownSync(
          Schema.Struct({
            ...attemptFields.fields,
            connectionId: CloudDocumentGrant.fields.connectionId,
            generation: CloudDocumentGrant.fields.generation,
          }),
          strict,
        )(body);
        return send(await runtime.receipt(attemptId, windowId, connectionId, generation));
      }
      case "list":
        Schema.decodeUnknownSync(Schema.Struct({}), strict)(body);
        return send(await runtime.list());
      case "access": {
        const { connectionId, generation } = Schema.decodeUnknownSync(
          Schema.Struct({
            connectionId: CloudDocumentGrant.fields.connectionId,
            generation: CloudDocumentGrant.fields.generation,
          }),
          strict,
        )(body);
        return send(await runtime.access(connectionId, generation));
      }
      case "disconnect": {
        const { connectionId } = Schema.decodeUnknownSync(
          Schema.Struct({ connectionId: CloudDocumentGrant.fields.connectionId }),
          strict,
        )(body);
        return send(await runtime.disconnect(connectionId));
      }
    }
  } catch {
    // Never forward a decoder exception, store failure or issuer payload.
  }
  return Response.json({ error: "invalid-request" }, { status: 400 });
}
