import { randomUUID } from "node:crypto";
import { asciiLowerCase } from "@octant/domain/forge-remote-identity";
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
 * The port then admits GET and HEAD on that project's REST paths, and a POST
 * of a GraphQL query whose only root is that project and whose every field
 * is on the sign-in's GraphQL allowlist. Through a read, a plugin cannot
 * write with the person's login, name another project in a REST path or a
 * GraphQL variable, or select a field the allowlist does not hold; which
 * projects an allowlisted field reaches is the allowlist's to keep.
 */
export interface ForgeReadScope {
  readonly repositoryPath: string;
}

/**
 * A field a read call's GraphQL query may select: the arguments it may take
 * and, for an object, the fields that may be selected below it. A field
 * without `fields` is a leaf and takes no selection.
 */
export interface GraphqlReadField {
  readonly arguments?: ReadonlyArray<string>;
  readonly fields?: Readonly<Record<string, GraphqlReadField>>;
}

/**
 * The GraphQL a forge's read calls may send, held by the host beside the
 * sign-in's API paths: the fields below the root `project(fullPath: $var)`,
 * and the type names a variable may be declared with.
 */
export interface GraphqlReadAllowlist {
  readonly project: Readonly<Record<string, GraphqlReadField>>;
  readonly variableTypes: ReadonlyArray<string>;
}

const GRAPHQL_PATH = "/api/graphql";
const DECIMAL = /^\d{1,20}$/;
const GRAPHQL_PUNCTUATORS: ReadonlySet<string> = new Set([
  "{",
  "}",
  "(",
  ")",
  ":",
  "$",
  "!",
  "[",
  "]",
]);
const GRAPHQL_NAME = /[_A-Za-z][_0-9A-Za-z]*/y;
const GRAPHQL_INT = /(?:0|[1-9][0-9]{0,8})(?![_0-9A-Za-z.])/y;

type GraphqlToken =
  | { readonly kind: "name"; readonly value: string }
  | { readonly kind: "punctuator"; readonly value: string }
  | { readonly kind: "int"; readonly value: string };

/**
 * A query's tokens, or undefined when it holds anything a read never needs:
 * a string or block string, a float or negative number, `...` (a fragment),
 * `@` (a directive), `=` (a default value), or a character GraphQL does not
 * lex. Whitespace, commas and comments are skipped, as GraphQL skips them.
 */
function graphqlTokens(query: string): ReadonlyArray<GraphqlToken> | undefined {
  const tokens: GraphqlToken[] = [];
  let index = 0;
  while (index < query.length) {
    const char = query.charAt(index);
    if (" \t\n\r,\uFEFF".includes(char)) {
      index += 1;
      continue;
    }
    if (char === "#") {
      while (index < query.length && !"\n\r".includes(query.charAt(index))) index += 1;
      continue;
    }
    if (GRAPHQL_PUNCTUATORS.has(char)) {
      tokens.push({ kind: "punctuator", value: char });
      index += 1;
      continue;
    }
    GRAPHQL_NAME.lastIndex = index;
    const name = GRAPHQL_NAME.exec(query)?.[0];
    if (name !== undefined) {
      tokens.push({ kind: "name", value: name });
      index += name.length;
      continue;
    }
    GRAPHQL_INT.lastIndex = index;
    const int = GRAPHQL_INT.exec(query)?.[0];
    if (int === undefined) return undefined;
    tokens.push({ kind: "int", value: int });
    index += int.length;
  }
  return tokens;
}

function ownField(
  fields: Readonly<Record<string, GraphqlReadField>>,
  name: string,
): GraphqlReadField | undefined {
  return Object.hasOwn(fields, name) ? fields[name] : undefined;
}

function allowlistedArguments(
  fields: Readonly<Record<string, GraphqlReadField>>,
  into: Set<string>,
): Set<string> {
  for (const field of Object.values(fields)) {
    for (const argument of field.arguments ?? []) into.add(argument);
    if (field.fields !== undefined) allowlistedArguments(field.fields, into);
  }
  return into;
}

/**
 * Whether a query is one read of the project at `repositoryPath`:
 *
 * ```graphql
 * query($fullPath: ID!, ...) { project(fullPath: $fullPath) { ...allowlisted fields } }
 * ```
 *
 * or the same selection without the `query` line. The one root field is
 * `project`, its one argument a declared variable whose value is the
 * project's path; every field below it, and every argument, is on the
 * allowlist under its parent; variables are named like allowlisted arguments
 * and declared with allowlisted types; an argument is a variable, an integer,
 * `true` or `false`. There is no operation name, alias, fragment, directive,
 * default value or introspection field, and nothing after the root.
 */
function isProjectQuery(
  query: string,
  variables: Readonly<Record<string, unknown>>,
  repositoryPath: string,
  allowlist: GraphqlReadAllowlist,
): boolean {
  const tokens = graphqlTokens(query);
  if (tokens === undefined) return false;
  const argumentNames = allowlistedArguments(allowlist.project, new Set(["fullPath"]));
  const declared = new Set<string>();
  let at = 0;
  const punctuator = (value: string): boolean => {
    const token = tokens[at];
    if (token?.kind !== "punctuator" || token.value !== value) return false;
    at += 1;
    return true;
  };
  const name = (): string | undefined => {
    const token = tokens[at];
    if (token?.kind !== "name") return undefined;
    at += 1;
    return token.value;
  };
  const variable = (): string | undefined => {
    if (!punctuator("$")) return undefined;
    const variableName = name();
    return variableName !== undefined && declared.has(variableName) ? variableName : undefined;
  };
  const type = (): boolean => {
    const named = punctuator("[")
      ? type() && punctuator("]")
      : allowlist.variableTypes.includes(name() ?? "");
    if (named) punctuator("!");
    return named;
  };
  const variableDefinitions = (): boolean => {
    do {
      if (!punctuator("$")) return false;
      const variableName = name();
      if (variableName === undefined || !argumentNames.has(variableName)) return false;
      if (declared.has(variableName) || !punctuator(":") || !type()) return false;
      declared.add(variableName);
    } while (!punctuator(")"));
    return true;
  };
  const value = (): boolean => {
    if (tokens[at]?.kind === "int") {
      at += 1;
      return true;
    }
    if (tokens[at]?.kind === "punctuator") return variable() !== undefined;
    const literal = name();
    return literal === "true" || literal === "false";
  };
  const fieldArguments = (allowed: ReadonlyArray<string>): boolean => {
    const given = new Set<string>();
    do {
      const argument = name();
      if (argument === undefined || !allowed.includes(argument) || given.has(argument)) {
        return false;
      }
      given.add(argument);
      if (!punctuator(":") || !value()) return false;
    } while (!punctuator(")"));
    return true;
  };
  const selectionSet = (fields: Readonly<Record<string, GraphqlReadField>>): boolean => {
    if (!punctuator("{")) return false;
    do {
      const fieldName = name();
      const field = fieldName === undefined ? undefined : ownField(fields, fieldName);
      if (field === undefined) return false;
      if (punctuator("(") && !fieldArguments(field.arguments ?? [])) return false;
      if (field.fields === undefined) {
        if (tokens[at]?.kind === "punctuator" && tokens[at]?.value === "{") return false;
      } else if (!selectionSet(field.fields)) {
        return false;
      }
    } while (!punctuator("}"));
    return true;
  };

  if (tokens[0]?.kind === "name" && tokens[0].value === "query") {
    at = 1;
    if (punctuator("(") && !variableDefinitions()) return false;
  }
  if (!punctuator("{") || name() !== "project" || !punctuator("(")) return false;
  if (name() !== "fullPath" || !punctuator(":")) return false;
  const pathVariable = variable();
  if (pathVariable === undefined || !punctuator(")")) return false;
  const path = variables[pathVariable];
  if (typeof path !== "string" || asciiLowerCase(path) !== asciiLowerCase(repositoryPath)) {
    return false;
  }
  return selectionSet(allowlist.project) && punctuator("}") && at === tokens.length;
}

/**
 * Whether every string in a GraphQL variables value is the project's own path
 * or a decimal id (an iid). Anything else could name another project.
 */
function variablesNameOnly(value: unknown, repositoryPath: string): boolean {
  if (typeof value === "string") {
    return DECIMAL.test(value) || asciiLowerCase(value) === asciiLowerCase(repositoryPath);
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
 * Whether a Content-Type tells the forge to read the body as JSON. GitLab
 * parses a form-encoded body as form fields, so a body this port checked as
 * JSON could carry a different query there; only `application/json` (with
 * any parameters, such as a charset) is admitted.
 */
function namesJson(contentType: string | null): boolean {
  if (contentType === null) return false;
  const [mediaType = ""] = contentType.split(";");
  return asciiLowerCase(mediaType.trim()) === "application/json";
}

/**
 * A GraphQL body a read call may send: JSON `{query, variables}` whose query
 * passes `isProjectQuery` and whose every string variable is the project's
 * path or decimal digits.
 */
function isProjectGraphqlRead(
  body: ArrayBuffer | undefined,
  repositoryPath: string,
  allowlist: GraphqlReadAllowlist,
): boolean {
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
    typeof variables === "object" &&
    variables !== null &&
    !Array.isArray(variables) &&
    variablesNameOnly(variables, repositoryPath) &&
    isProjectQuery(query, variables as Readonly<Record<string, unknown>>, repositoryPath, allowlist)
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
  /**
   * The GraphQL a read call may send with this login. Without it, a read
   * call sends no GraphQL at all.
   */
  readonly graphqlReads?: GraphqlReadAllowlist;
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
      : asciiLowerCase(`/api/v4/projects/${encodeURIComponent(readScope.repositoryPath)}`);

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
   * JSON POST of a GraphQL query `isProjectGraphqlRead` admits. The path is
   * checked after URL parsing has resolved any `..`, so a dot segment cannot
   * climb out.
   */
  const admitRead = (
    url: URL,
    method: string,
    headers: Headers,
    body: ArrayBuffer | undefined,
  ): boolean => {
    if (readScope === undefined || projectApi === undefined) return true;
    if (prefix !== "" && !url.pathname.startsWith(`${prefix}/`)) return false;
    const rest = url.pathname.slice(prefix.length);
    if (method === "POST") {
      const allowlist = credential?.graphqlReads;
      return (
        allowlist !== undefined &&
        rest === GRAPHQL_PATH &&
        url.search === "" &&
        namesJson(headers.get("content-type")) &&
        !headers.has("content-encoding") &&
        isProjectGraphqlRead(body, readScope.repositoryPath, allowlist)
      );
    }
    if (method !== "GET" && method !== "HEAD") return false;
    const lowered = asciiLowerCase(rest);
    return lowered === projectApi || lowered.startsWith(`${projectApi}/`);
  };
  const admitTarget = (
    url: URL,
    method: string,
    headers: Headers,
    body: ArrayBuffer | undefined,
  ): void => {
    if (settled) throw refused("the call has settled");
    if (!options.effective()) throw refused("the forge plugin is not effective");
    if (url.origin !== targetOrigin || url.username !== "" || url.password !== "") {
      throw refused("only the request's forge host is reachable");
    }
    if (!onApiPath(url.pathname)) throw refused("only the forge's API is reachable");
    if (!admitRead(url, method, headers, body)) {
      throw refused("a read reaches only its own project");
    }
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
      admitTarget(url, method, input.headers, body);
      let response = await options.fetch(outgoing());
      if (response.status === 401 && signed !== undefined && !renewed) {
        renewed = true;
        if (await signed.renew()) {
          admitTarget(url, method, input.headers, body);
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
