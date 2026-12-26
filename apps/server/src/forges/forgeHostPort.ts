import { randomUUID } from "node:crypto";
import { asciiLowerCase } from "@octant/domain/forge-remote-identity";
import type { ForgeHost, ForgeHostPort, ForgeUnavailable } from "@octant/plugin-host/ports/forge";
import { INTEGRATION_CREDENTIAL_REF_HEADER } from "@octant/plugin-host/ports/integration";
import type { CiPlan, GitlabCiGate } from "./gitlabCiGate";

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

/**
 * Headers that ask the forge to treat a request as another method. GitLab
 * keeps Rails' default `Rack::MethodOverride` (its `config/application.rb` at
 * v19.4 does not remove it), so a POST the port admitted as a comment could
 * otherwise reach the forge as a PUT or DELETE. They are refused on every
 * request, read or write.
 */
const METHOD_OVERRIDE_HEADERS = [
  "x-http-method-override",
  "x-http-method",
  "x-method-override",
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
 * A write call's reach, fixed by the router method that makes the call and
 * never by the adapter: the one action the call performs on the Project's own
 * repository and, except for a create, on the one change request it names.
 * A write call also keeps every read rule, so the adapter can read what the
 * action needs first.
 */
export type ForgeWriteReach =
  | { readonly action: "create"; readonly head: string; readonly base: string }
  | { readonly action: "ci-rerun"; readonly number: number; readonly plan: CiPlan }
  | { readonly action: "edit"; readonly number: number }
  | { readonly action: "draft"; readonly number: number }
  | { readonly action: "state"; readonly number: number; readonly state: "open" | "closed" }
  | { readonly action: "comment"; readonly number: number }
  | { readonly action: "reply"; readonly number: number; readonly threadId: string }
  | {
      readonly action: "resolve";
      readonly number: number;
      readonly threadId: string;
      readonly resolved: boolean;
    }
  | {
      readonly action: "review";
      readonly number: number;
      readonly event: "comment" | "approve" | "request-changes";
      /** The head the review is anchored to; every draft and the approval name it. */
      readonly headSha: string;
      readonly lineComments: number;
      /**
       * Whether the review posts its body as one general draft: an approval's
       * body or a request for changes' message. A comment review sends its
       * body with the publish instead.
       */
      readonly generalDraft: boolean;
    }
  | { readonly action: "unapprove"; readonly number: number }
  | { readonly action: "reviewers"; readonly number: number }
  | {
      /**
       * One merge at the head the caller saw. `squash` is the method's, and
       * the merge must send it exactly then. `autoMerge` lets the merge ask
       * the forge to join a merge train, and `rebase` lets the call rebase the
       * branch first when the forge needs it; the router sets each only from
       * its own read of the merge request.
       */
      readonly action: "merge";
      readonly number: number;
      readonly headSha: string;
      readonly squash: boolean;
      readonly autoMerge: boolean;
      readonly rebase: boolean;
    }
  | {
      /** Turns the forge's auto-merge on at the head the caller saw. */
      readonly action: "auto-merge";
      readonly number: number;
      readonly headSha: string;
      readonly squash: boolean;
    }
  | { readonly action: "auto-merge-off"; readonly number: number }
  | {
      /** Points a stack layer at the branch the layer below merged into. */
      readonly action: "retarget";
      readonly number: number;
      readonly base: string;
    };

/**
 * What a merge call's port read from the forge's own answers, so the write
 * rules can hold a rebase or an auto-merge to what the call has seen rather
 * than to anything the adapter says. Only a 200 answer to a GET of exactly
 * the change request's own path, or of exactly the project's, counts; a later
 * one replaces an earlier one, and one that does not parse counts as unseen.
 */
export interface ForgeMergeReads {
  readonly changeRequest?: {
    readonly headSha?: string;
    readonly rebaseInProgress?: boolean;
    readonly sourceProjectId?: number;
    readonly targetProjectId?: number;
  };
  readonly project?: { readonly mergeTrainsEnabled?: boolean };
}

/** One write request, as the port hands it to the sign-in's write rules. */
export interface ForgeWriteAttempt {
  readonly reach: ForgeWriteReach;
  readonly repositoryPath: string;
  readonly method: string;
  /** The path below the sign-in's subfolder, after URL parsing resolved any `..`. */
  readonly path: string;
  /** The JSON object the request sends; undefined when it sends no body. */
  readonly body: Readonly<Record<string, unknown>> | undefined;
  /** Ids the forge answered this call's own creations with. */
  readonly created: ReadonlySet<string>;
  /** How many of each admitted write this call has sent, by endpoint. */
  readonly sent: ReadonlyMap<string, number>;
  /** What a merge call read; empty in any other call. */
  readonly reads: ForgeMergeReads;
  readonly ci?: GitlabCiGate;
}

/** What one admitted write is, so the port can count it and handle its answer. */
export interface ForgeWriteAdmission {
  readonly status: "admitted";
  /** The thing counted: at most `limit` sends of it in one call. */
  readonly endpoint: string;
  readonly limit: number;
  /** Whether a 201 answer's `id` names something this call created. */
  readonly learnsCreatedId: boolean;
  /**
   * Whether a 401 reads the login again and retries. False where the forge
   * answers 401 to a person it will not let act, so the answer is not a
   * signed-out login.
   */
  readonly renewsSignIn: boolean;
}

/**
 * The writes one forge's sign-in admits for each reach, held by the host
 * beside its API paths. A request it refuses is never sent, and the login is
 * never attached to it.
 */
export interface ForgeWriteRules {
  readonly admit: (
    attempt: ForgeWriteAttempt,
  ) => ForgeWriteAdmission | { readonly status: "refused"; readonly reason: string };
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

/** A body as a JSON object, or undefined when it is not UTF-8 JSON holding an object. */
function jsonObject(body: ArrayBuffer): Readonly<Record<string, unknown>> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    return undefined;
  }
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Readonly<Record<string, unknown>>)
    : undefined;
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
  /** A fresh host-only account binding, held across any renewal of this call. */
  readonly viewerAccount?: () => Promise<
    { readonly status: "read"; readonly accountId: string } | ForgeUnavailable
  >;
  /** Host-only viewer lookup for filtering the signed-in account's own feedback. */
  readonly viewerLogin?: () => Promise<string | undefined>;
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
  /** The writes a write call may send with this login. Without it, none. */
  readonly writes?: ForgeWriteRules;
  readonly authorization: () => string;
  /** Reads the login again after a refusal; false when no login remains. */
  readonly renew: () => Promise<boolean | { readonly retryAfterSeconds: number }>;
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
/** A JSON object's own fields, or undefined when the answer is not one. */
async function answerFields(
  response: Response,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  try {
    const answer: unknown = await response.clone().json();
    return typeof answer === "object" && answer !== null && !Array.isArray(answer)
      ? (answer as Readonly<Record<string, unknown>>)
      : undefined;
  } catch {
    return undefined;
  }
}

export function createForgeHostPort(options: {
  readonly host: ForgeHost;
  readonly effective: () => boolean;
  readonly fetch: (input: Request) => Promise<Response>;
  readonly credential?: ForgeRequestCredential;
  /** Ends every request of the call, as its deadline or its caller's abort. */
  readonly signal?: AbortSignal;
  /** Set for a read call: only reads of this one project are admitted. */
  readonly readScope?: ForgeReadScope;
  /**
   * Set for a write call, with `readScope`: besides the reads, only this
   * action's writes, as the sign-in's write rules admit them.
   */
  readonly write?: ForgeWriteReach;
  readonly ci?: GitlabCiGate;
}): {
  readonly port: ForgeHostPort;
  readonly settle: () => void;
  /** How many of one admitted write the call sent, so the router can tell it rebased. */
  readonly sentWrites: (endpoint: string) => number;
} {
  if (options.write !== undefined && options.readScope === undefined) {
    throw new TypeError("A forge write call needs the repository it writes to");
  }
  let settled = false;
  let renewed = false;
  const credential = options.credential;
  const write = options.write;
  const writeCounts = new Map<string, number>();
  const created = new Set<string>();
  let mergeReads: ForgeMergeReads = {};
  const reference = credential === undefined ? undefined : randomUUID();
  const portOrigin = `https://${String(options.host)}`;
  const targetOrigin = credential?.origin ?? portOrigin;
  const prefix = credential?.prefix ?? "";
  const readScope = options.readScope;
  const projectApi =
    readScope === undefined
      ? undefined
      : asciiLowerCase(`/api/v4/projects/${encodeURIComponent(readScope.repositoryPath)}`);

  const ciPath = (url: URL): string =>
    url.pathname.slice(prefix.length + (projectApi?.length ?? 0)) + url.search;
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
    if (options.ci !== undefined) {
      return (
        method === "GET" &&
        asciiLowerCase(rest).startsWith(`${projectApi}/`) &&
        options.ci.accepts(ciPath(url))
      );
    }
    // A trace needs its own bounded read and redaction before a plugin sees it.
    if (/\/jobs\/\d+\/trace(?:[/.]|$)/iu.test(decodeURIComponent(rest.slice(projectApi.length))))
      return false;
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
  /**
   * A write call's request that is not a read: a JSON object (or no body)
   * with no query string, which the sign-in's write rules admit for this
   * call's reach. GitLab reads a query parameter as an attribute too, so a
   * query string could add a key the body rule never saw.
   */
  const admitWrite = (
    url: URL,
    method: string,
    headers: Headers,
    body: ArrayBuffer | undefined,
  ): ForgeWriteAdmission => {
    const rules = credential?.writes;
    if (write === undefined || readScope === undefined || rules === undefined) {
      throw refused("a read reaches only its own project");
    }
    if (prefix !== "" && !url.pathname.startsWith(`${prefix}/`)) {
      throw refused("a write reaches only its own action");
    }
    if (url.search !== "") throw refused("a write sends no query string");
    let parsed: Readonly<Record<string, unknown>> | undefined;
    if (body !== undefined && body.byteLength > 0) {
      if (!namesJson(headers.get("content-type")) || headers.has("content-encoding")) {
        throw refused("a write sends only plain JSON");
      }
      const value = jsonObject(body);
      if (value === undefined) throw refused("a write sends only a JSON object");
      parsed = value;
    }
    const admission = rules.admit({
      reach: write,
      repositoryPath: readScope.repositoryPath,
      method,
      path: url.pathname.slice(prefix.length),
      body: parsed,
      created,
      sent: writeCounts,
      reads: mergeReads,
      ...(options.ci === undefined ? {} : { ci: options.ci }),
    });
    if (admission.status === "refused") throw refused(admission.reason);
    return admission;
  };
  /** Checks a request's target; a write's admission comes back so it can be counted. */
  const admitTarget = (
    url: URL,
    method: string,
    headers: Headers,
    body: ArrayBuffer | undefined,
  ): ForgeWriteAdmission | undefined => {
    if (settled) throw refused("the call has settled");
    if (!options.effective()) throw refused("the forge plugin is not effective");
    if (url.origin !== targetOrigin || url.username !== "" || url.password !== "") {
      throw refused("only the request's forge host is reachable");
    }
    if (!onApiPath(url.pathname)) throw refused("only the forge's API is reachable");
    if (admitRead(url, method, headers, body)) return undefined;
    return admitWrite(url, method, headers, body);
  };
  /**
   * Counts a write once per `send`, so the one retry after a renewed login
   * repeats it rather than spending another.
   */
  const charge = (admission: ForgeWriteAdmission): void => {
    const used = writeCounts.get(admission.endpoint) ?? 0;
    if (used >= admission.limit) throw refused("a write reaches only its own action");
    writeCounts.set(admission.endpoint, used + 1);
  };
  /** Keeps the id the forge gave something this call created, so the call may delete it. */
  const learn = async (response: Response): Promise<void> => {
    if (response.status !== 201) return;
    try {
      const answer: unknown = await response.clone().json();
      const id =
        typeof answer === "object" && answer !== null && !Array.isArray(answer)
          ? (answer as Readonly<Record<string, unknown>>).id
          : undefined;
      if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) created.add(String(id));
    } catch {
      // An answer without a readable id leaves nothing this call may delete.
    }
  };

  /**
   * Inside a merge call, keeps what a 200 answer to a GET of exactly the
   * merge request or exactly the project says, compared as reads are, so
   * `/commits` or `/approvals` below the merge request never count.
   */
  const observe = async (url: URL, method: string, response: Response): Promise<void> => {
    if (write?.action !== "merge" || method !== "GET" || projectApi === undefined) return;
    if (prefix !== "" && !url.pathname.startsWith(`${prefix}/`)) return;
    const rest = asciiLowerCase(url.pathname.slice(prefix.length));
    const ownMergeRequest = `${projectApi}/merge_requests/${write.number}`;
    if (rest !== projectApi && rest !== ownMergeRequest) return;
    const fields = response.status === 200 ? await answerFields(response) : undefined;
    if (rest === projectApi) {
      const trains = fields?.merge_trains_enabled;
      mergeReads = {
        ...(mergeReads.changeRequest === undefined
          ? {}
          : { changeRequest: mergeReads.changeRequest }),
        ...(fields === undefined
          ? {}
          : { project: typeof trains === "boolean" ? { mergeTrainsEnabled: trains } : {} }),
      };
      return;
    }
    const id = (value: unknown): value is number =>
      typeof value === "number" && Number.isSafeInteger(value);
    const { sha, rebase_in_progress, source_project_id, target_project_id } = fields ?? {};
    mergeReads = {
      ...(mergeReads.project === undefined ? {} : { project: mergeReads.project }),
      ...(fields === undefined
        ? {}
        : {
            changeRequest: {
              ...(typeof sha === "string" ? { headSha: sha } : {}),
              ...(typeof rebase_in_progress === "boolean"
                ? { rebaseInProgress: rebase_in_progress }
                : {}),
              ...(id(source_project_id) ? { sourceProjectId: source_project_id } : {}),
              ...(id(target_project_id) ? { targetProjectId: target_project_id } : {}),
            },
          }),
    };
  };

  const send = async (input: Request): Promise<Response> => {
    const asked = new URL(input.url);
    if (asked.origin !== portOrigin || asked.username !== "" || asked.password !== "") {
      throw refused("only the request's forge host is reachable");
    }
    for (const name of HOST_ONLY_HEADERS) {
      if (input.headers.has(name)) throw refused(`the host sets ${name}`);
    }
    for (const name of METHOD_OVERRIDE_HEADERS) {
      if (input.headers.has(name)) throw refused(`a request does not send ${name}`);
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
      if (options.ci !== undefined && signal.aborted) throw refused("the call has ended");
      const admission = admitTarget(url, method, input.headers, body);
      if (admission !== undefined) charge(admission);
      options.ci?.starting(ciPath(url));
      let response = await options.fetch(outgoing());
      const renews = admission?.renewsSignIn ?? true;
      if (response.status === 401 && signed !== undefined && renews && !renewed) {
        renewed = true;
        const renewal = await signed.renew();
        if (typeof renewal === "object") {
          return new Response(null, {
            status: 429,
            headers: { "retry-after": String(renewal.retryAfterSeconds) },
          });
        }
        if (renewal) {
          admitTarget(url, method, input.headers, body);
          response = await options.fetch(outgoing());
          if (response.status === 401) signed.refusedAgain?.();
        }
      } else if (response.status === 401 && signed !== undefined && renews) {
        signed.refusedAgain?.();
      }
      if (options.ci !== undefined) {
        if (settled || signal.aborted) throw refused("the call has settled");
        if (admission === undefined) {
          response = await options.ci.read(ciPath(url), response);
          if (settled || signal.aborted) throw refused("the call has settled");
        } else if (
          write?.action === "ci-rerun" &&
          (response.status === 200 || response.status === 201)
        ) {
          options.ci.written(admission.endpoint);
        }
      }
      if (admission?.learnsCreatedId === true) await learn(response);
      await observe(url, method, response);
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || location === null) return response;
      // The forge did something it now points elsewhere for; following it
      // could repeat or move a write the rules admitted at this address.
      if (admission !== undefined) throw refused("a write is not redirected");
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
    sentWrites: (endpoint) => writeCounts.get(endpoint) ?? 0,
  };
}
