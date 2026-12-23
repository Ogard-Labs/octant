import { AGENT_OAUTH_ROUTES } from "@octant/contracts";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import type { AgentOAuthOrigin, AgentOAuthService } from "./agentOAuthService";
import { signInErrorPage, signInPage } from "./agentSignInPage";

const MAX_FORM_BYTES = 16_384;
const MAX_REGISTRATION_BYTES = 8_192;
const OAUTH_PATHS: ReadonlySet<string> = new Set(Object.values(AGENT_OAUTH_ROUTES));

/**
 * Sign-in is offered only where a client can trust the address it signs in
 * to: this computer's loopback server, and the listener's Tailscale name with
 * the certificate Tailscale issued for it. A LAN address with the listener's
 * own certificate and plain `http` are refused: a token issued there would
 * cross the network to a host the client cannot authenticate.
 */
export const AGENT_SIGN_IN_ORIGIN_REFUSAL =
  "Turn on Tailscale HTTPS to sign in from another computer.";
const REMOTE_ACCESS_OFF =
  "Remote access is off. Turn it on in Settings › Computers & devices (or run octant listener enable on a headless host) first.";

export interface AgentOAuthRouteOptions {
  readonly service: AgentOAuthService;
  /** Whether the listener is on; with it off every agent request is refused, on loopback too. */
  readonly remoteAccessOn: () => boolean;
  /** `https://<name>.ts.net:<port>` while the listener serves Tailscale's certificate. */
  readonly tailscaleOrigin: () => string | undefined;
}

/**
 * The OAuth routes of the agent endpoint (docs/design/agent-access.md). The
 * issuer and resource come only from the known origins above, never from a
 * `Host` header alone; on any other origin every route refuses. Undefined for
 * a path that is not one of them.
 */
export function createAgentOAuthRouteHandler(
  options: AgentOAuthRouteOptions,
): (
  request: Request,
  facts?: Pick<RemoteRouteFacts, "sourceClass" | "sourceKey">,
) => Promise<Response | undefined> {
  return async (request, facts) => {
    const url = new URL(request.url);
    if (!OAUTH_PATHS.has(url.pathname)) return undefined;
    const page = url.pathname === AGENT_OAUTH_ROUTES.authorize;
    const refuse = (status: number, message: string) =>
      page
        ? signInErrorPage(status, message)
        : json(status, { error: "access_denied", error_description: message });
    const origin = knownOrigin(url, facts?.sourceClass, options.tailscaleOrigin());
    if (origin === undefined) return refuse(403, AGENT_SIGN_IN_ORIGIN_REFUSAL);
    if (!options.remoteAccessOn()) return refuse(503, REMOTE_ACCESS_OFF);
    const source = facts?.sourceKey ?? "loopback";
    const method = request.method;
    const allow = (...methods: ReadonlyArray<string>) =>
      new Response(null, { status: 405, headers: { allow: methods.join(", ") } });

    if (
      url.pathname === AGENT_OAUTH_ROUTES.protectedResource ||
      url.pathname === AGENT_OAUTH_ROUTES.protectedResourceRoot
    ) {
      return method === "GET"
        ? json(200, options.service.protectedResourceMetadata(origin))
        : allow("GET");
    }
    if (url.pathname === AGENT_OAUTH_ROUTES.authorizationServer) {
      return method === "GET"
        ? json(200, options.service.authorizationServerMetadata(origin))
        : allow("GET");
    }
    if (url.pathname === AGENT_OAUTH_ROUTES.authorize && method === "GET") {
      const outcome = options.service.authorize(url.searchParams, origin, source);
      if (outcome.kind === "page-error") return signInErrorPage(outcome.status, outcome.message);
      if (outcome.kind === "redirect") return redirect(outcome.url);
      return signInPage(outcome.page);
    }
    // Every other route takes no query: an app's only query is the sign-in link.
    if (url.search !== "") return refuse(400, "This request takes no query.");
    if (method !== "POST") {
      return url.pathname === AGENT_OAUTH_ROUTES.authorize ? allow("GET", "POST") : allow("POST");
    }
    if (url.pathname === AGENT_OAUTH_ROUTES.register) {
      if (mediaType(request) !== "application/json") {
        return json(400, { error: "invalid_client_metadata" });
      }
      const text = await readText(request, MAX_REGISTRATION_BYTES);
      if (text === undefined) return json(413, { error: "invalid_client_metadata" });
      const answer = options.service.register(parseJson(text), source);
      return json(answer.status, answer.body);
    }
    if (mediaType(request) !== "application/x-www-form-urlencoded") {
      return refuse(415, "Send this request form-encoded.");
    }
    const text = await readText(request, MAX_FORM_BYTES);
    if (text === undefined) return refuse(413, "This request is too large.");
    const form = new URLSearchParams(text);
    if (url.pathname === AGENT_OAUTH_ROUTES.authorize) {
      const outcome = options.service.answerOnPage(form, origin, source);
      if (outcome.kind === "page-error") return signInErrorPage(outcome.status, outcome.message);
      if (outcome.kind === "redirect") return redirect(outcome.url);
      return signInPage(outcome.page, { error: outcome.message, status: outcome.status });
    }
    const answer =
      url.pathname === AGENT_OAUTH_ROUTES.token
        ? options.service.token(form, origin, source)
        : options.service.revoke(form);
    return json(answer.status, answer.body);
  };
}

/**
 * The origin a request came in on, when Octant serves sign-in there. The
 * loopback server's two names are each their own issuer.
 */
export function knownOrigin(
  url: URL,
  sourceClass: RemoteRouteFacts["sourceClass"] | undefined,
  tailscaleOrigin: string | undefined,
): AgentOAuthOrigin | undefined {
  if (sourceClass === "loopback") {
    return url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      url.port !== ""
      ? { origin: url.origin, kind: "this-computer" }
      : undefined;
  }
  if (sourceClass !== "lan-private" && sourceClass !== "tailscale") return undefined;
  return tailscaleOrigin !== undefined &&
    url.protocol === "https:" &&
    url.origin === new URL(tailscaleOrigin).origin
    ? { origin: url.origin, kind: "tailscale" }
    : undefined;
}

function json(status: number, body: Readonly<Record<string, unknown>>): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", pragma: "no-cache" },
  });
}

/** 303, so the browser follows a form's answer with a GET to the app. */
function redirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}

function mediaType(request: Request): string | undefined {
  return request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
}

async function readText(request: Request, limit: number): Promise<string | undefined> {
  const buffer = new Uint8Array(
    await request.arrayBuffer().catch(() => new ArrayBuffer(limit + 1)),
  );
  return buffer.byteLength > limit ? undefined : new TextDecoder().decode(buffer);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
