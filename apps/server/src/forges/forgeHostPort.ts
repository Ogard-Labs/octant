import { randomUUID } from "node:crypto";
import type { ForgeHost, ForgeHostPort } from "@octant/plugin-api/forge";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-api/integration";

const MAX_REDIRECTS = 3;

/**
 * Headers only the host sets. A plugin that names one could replace the
 * person's login with a credential of its own choosing, send a cookie the
 * host never granted, or (with a routing header) steer the request to another
 * virtual host on the forge's address: Bun sends a caller's `Host` as given.
 */
const HOST_ONLY_HEADERS = [
  "authorization",
  "private-token",
  "job-token",
  "cookie",
  "host",
  "forwarded",
  "x-forwarded-host",
  "proxy-authorization",
] as const;

function refused(reason: string): TypeError {
  return new TypeError(`Forge request refused: ${reason}`);
}

/**
 * A read call's reach: the one repository the host resolved for the Project.
 * The port then admits only GET and HEAD on that project's REST paths, and a
 * GraphQL query that names nothing but that project. A plugin cannot read
 * another project with the person's login, or write with it, through a read.
 */
export interface ForgeReadScope {
  readonly repositoryPath: string;
}

const GRAPHQL_PATH = "/api/graphql";
const GRAPHQL_WRITE_TOKEN = /(?:^|[^A-Za-z0-9_])(?:mutation|subscription)(?![A-Za-z0-9_])/i;
const DECIMAL = /^\d{1,20}$/;

function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/**
 * Whether every string in a GraphQL variables value is the project's own path
 * or a decimal id (an iid). Anything else could name another project.
 */
function variablesNameOnly(value: unknown, repositoryPath: string): boolean {
  if (typeof value === "string") {
    return DECIMAL.test(value) || asciiLower(value) === asciiLower(repositoryPath);
  }
  if (value === null || typeof value === "number" || typeof value === "boolean") return true;
  if (Array.isArray(value)) {
    return (value as ReadonlyArray<unknown>).every((item) =>
      variablesNameOnly(item, repositoryPath),
    );
  }
  if (typeof value === "object") {
    return Object.values(value).every((item) => variablesNameOnly(item, repositoryPath));
  }
  return false;
}

/**
 * A GraphQL body a read call may send: JSON `{query, variables}` whose query
 * holds no `mutation` or `subscription` token and no string literal, so every
 * name it reaches arrives through variables, and every string variable is the
 * project's path or decimal digits.
 */
function isProjectGraphqlRead(body: ArrayBuffer | undefined, repositoryPath: string): boolean {
  if (body === undefined) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
  const { query, variables, ...rest } = parsed as Readonly<Record<string, unknown>>;
  return (
    Object.keys(rest).length === 0 &&
    typeof query === "string" &&
    !query.includes('"') &&
    !GRAPHQL_WRITE_TOKEN.test(query) &&
    (variables === undefined ||
      (typeof variables === "object" &&
        variables !== null &&
        !Array.isArray(variables) &&
        variablesNameOnly(variables, repositoryPath)))
  );
}

/**
 * A sign-in the host holds for one adapter call. The token stays inside
 * `authorization`, which only the host calls while it builds the outgoing
 * request; the plugin sees an opaque reference instead.
 */
export interface ForgeRequestCredential {
  /** The forge's own address for the host, such as `https://gitlab.example:8443`. */
  readonly origin: string;
  /** The forge's subfolder on that origin, such as `/gitlab`, or empty. */
  readonly prefix: string;
  /**
   * API paths under the prefix the call may reach. One ending in `/` admits
   * everything below it; any other admits that exact path.
   */
  readonly apiPaths: ReadonlyArray<string>;
  readonly authorization: () => string;
  /** Reads the login again after a refusal; false when no login remains. */
  readonly renew: () => Promise<boolean>;
  /** The forge refused the renewed login too: the host is signed out. */
  readonly refusedAgain?: () => void;
  /** Ends the token's redaction hold when the call settles. */
  readonly release: () => void;
}

/**
 * The host port for one adapter call. Its `fetch` reaches only the request's
 * forge host: another scheme, host or port, or a URL with user information, is
 * refused before anything is sent, and so is a header only the host sets.
 * Redirects are handled here, at most three and only on the same origin, so a
 * forge (or anything answering for it) can never steer a call to another
 * origin. The port is refused once the call settles or the plugin stops being
 * effective.
 *
 * With a sign-in, the adapter still addresses `https://HOST/...`; the host
 * sends the request to the forge's own origin and subfolder, only on the
 * sign-in's API paths, and attaches the login only to a request that carries
 * this call's reference. On a 401 it reads the login again once and repeats
 * that request once, which is safe for writes because a 401 means the forge
 * did nothing.
 */
export function createForgeHostPort(options: {
  readonly host: ForgeHost;
  readonly effective: () => boolean;
  readonly fetch: (input: Request) => Promise<Response>;
  readonly credential?: ForgeRequestCredential;
  /** Ends every request of the call, as its deadline or its caller's abort. */
  readonly signal?: AbortSignal;
  /** Set for a read call: only reads of this one project are admitted. */
  readonly readScope?: ForgeReadScope;
}): { readonly port: ForgeHostPort; readonly settle: () => void } {
  let settled = false;
  let renewed = false;
  const credential = options.credential;
  const reference = credential === undefined ? undefined : randomUUID();
  const portOrigin = `https://${String(options.host)}`;
  const targetOrigin = credential?.origin ?? portOrigin;
  const prefix = credential?.prefix ?? "";
  const readScope = options.readScope;
  const projectApi =
    readScope === undefined
      ? undefined
      : asciiLower(`/api/v4/projects/${encodeURIComponent(readScope.repositoryPath)}`);

  const onApiPath = (pathname: string): boolean => {
    if (credential === undefined) return true;
    if (prefix !== "" && !pathname.startsWith(`${prefix}/`)) return false;
    const rest = pathname.slice(prefix.length);
    return credential.apiPaths.some((path) =>
      path.endsWith("/") ? rest.startsWith(path) && rest.length > path.length : rest === path,
    );
  };
  /**
   * A read call's request: GET or HEAD on the project's own REST paths, or a
   * POST of a GraphQL query about the project. The path is checked after URL
   * parsing has resolved any `..`, so a dot segment cannot climb out.
   */
  const admitRead = (url: URL, method: string, body: ArrayBuffer | undefined): boolean => {
    if (readScope === undefined || projectApi === undefined) return true;
    if (prefix !== "" && !url.pathname.startsWith(`${prefix}/`)) return false;
    const rest = url.pathname.slice(prefix.length);
    if (method === "POST") {
      return (
        rest === GRAPHQL_PATH &&
        url.search === "" &&
        isProjectGraphqlRead(body, readScope.repositoryPath)
      );
    }
    if (method !== "GET" && method !== "HEAD") return false;
    const lowered = asciiLower(rest);
    return lowered === projectApi || lowered.startsWith(`${projectApi}/`);
  };
  const admitTarget = (url: URL, method: string, body: ArrayBuffer | undefined): void => {
    if (settled) throw refused("the call has settled");
    if (!options.effective()) throw refused("the forge plugin is not effective");
    if (url.origin !== targetOrigin || url.username !== "" || url.password !== "") {
      throw refused("only the request's forge host is reachable");
    }
    if (!onApiPath(url.pathname)) throw refused("only the forge's API is reachable");
    if (!admitRead(url, method, body)) throw refused("a read reaches only its own project");
  };

  const send = async (input: Request): Promise<Response> => {
    const asked = new URL(input.url);
    if (asked.origin !== portOrigin || asked.username !== "" || asked.password !== "") {
      throw refused("only the request's forge host is reachable");
    }
    for (const name of HOST_ONLY_HEADERS) {
      if (input.headers.has(name)) throw refused(`the host sets ${name}`);
    }
    const named = input.headers.get(INTEGRATION_CREDENTIAL_REF_HEADER);
    if (named !== null && named !== reference) throw refused("an unknown sign-in reference");
    const signed = named === null ? undefined : credential;
    let url = new URL(`${targetOrigin}${prefix}${asked.pathname}${asked.search}`);
    let method = input.method;
    // The body is read once so a 307 or 308 and the one retry after a 401 can
    // send it again; a streamed body cannot be replayed. A read call's body is
    // checked with its target before anything is sent.
    const body = input.body === null ? undefined : await input.arrayBuffer();
    const signal =
      options.signal === undefined ? input.signal : AbortSignal.any([input.signal, options.signal]);
    const outgoing = (): Request => {
      const headers = new Headers(input.headers);
      headers.delete(INTEGRATION_CREDENTIAL_REF_HEADER);
      if (signed !== undefined) headers.set("authorization", signed.authorization());
      return new Request(url, {
        method,
        headers,
        redirect: "manual",
        signal,
        ...(body === undefined || method === "GET" || method === "HEAD" ? {} : { body }),
      });
    };
    for (let redirects = 0; ; redirects += 1) {
      admitTarget(url, method, body);
      let response = await options.fetch(outgoing());
      if (response.status === 401 && signed !== undefined && !renewed) {
        renewed = true;
        if (await signed.renew()) {
          admitTarget(url, method, body);
          response = await options.fetch(outgoing());
          if (response.status === 401) signed.refusedAgain?.();
        }
      } else if (response.status === 401 && signed !== undefined) {
        signed.refusedAgain?.();
      }
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || location === null) return response;
      if (redirects === MAX_REDIRECTS) throw refused("too many redirects");
      const next = new URL(location, url);
      if (next.origin !== targetOrigin) throw refused("a redirect left the forge host");
      // 307 and 308 repeat the request; the others continue as a GET.
      if (response.status !== 307 && response.status !== 308) method = "GET";
      url = next;
    }
  };
  return {
    port: {
      host: options.host,
      fetch: send,
      ...(reference === undefined ? {} : { signIn: reference }),
    },
    settle: () => {
      if (settled) return;
      settled = true;
      credential?.release();
    },
  };
}
