/**
 * GitLab's sign-in, held by the host: the person's own `glab` login, read for
 * each adapter call and attached by the host to that call's requests only.
 *
 * A host connects when its name is GitLab's (gitlab.com, a `gitlab` label) or
 * `glab` holds a login on it, and only at or above the version floor. The
 * token is never cached: what is cached, in memory only, is whether a host
 * has a login (30 seconds, in `GlabLogin`) and its GitLab version (1 hour, or
 * 5 minutes when it is below the floor or the check failed).
 */
import type {
  GitlabCliState,
  GitlabConnectionSnapshot,
  GitlabHostConnection,
  GitlabTokenKind,
} from "@octant/contracts/gitlab-connection";
import { decodeForgeHost } from "@octant/contracts/forge-identity";
import { asciiLowerCase, isForgeRepositoryPath } from "@octant/domain/forge-remote-identity";
import { hasGitlabQuickActionLine } from "@octant/domain/gitlab-quick-actions";
import {
  canonicalGitlabHost,
  gitlabInstanceRepositoryPath,
  isRecognisedGitlabHost,
  type GitlabRemoteLocation,
} from "@octant/domain/gitlab-remote-identity";
import type { ForgeHost } from "@octant/plugin-host/ports/forge";
import type { ForgeCallSignIn } from "./forgeRouter";
import type {
  ForgeRequestCredential,
  ForgeWriteAdmission,
  ForgeWriteAttempt,
  ForgeWriteRules,
  GraphqlReadAllowlist,
  GraphqlReadField,
} from "./forgeHostPort";
import { GLAB_MIN_VERSION_TEXT, type GlabCredentialRead, type GlabLogin } from "./glabLogin";

/**
 * The GitLab project a remote names, or that it names a GitLab address where
 * glab holds no login, so its merge requests cannot be read until the person
 * signs in. `unanswered` is a glab that ran out of time: whose address it is
 * stays unknown.
 */
export type GitlabRemoteRepository =
  | { readonly status: "resolved"; readonly host: ForgeHost; readonly path: string }
  | { readonly status: "signed-out"; readonly host: ForgeHost }
  | { readonly status: "unanswered" };

/**
 * The oldest GitLab Octant connects to: the oldest release still receiving
 * security fixes when GitLab support was built (2026-12-16, before 19.7
 * shipped). A dated constant, so no call to gitlab.com is needed to work it
 * out at runtime.
 */
export const GITLAB_VERSION_FLOOR = { major: 19, minor: 4 } as const;
export const GITLAB_VERSION_FLOOR_TEXT = `${GITLAB_VERSION_FLOOR.major}.${GITLAB_VERSION_FLOOR.minor}`;

const GITLAB_COM = "gitlab.com";
const VERSION_CACHE_MS = 60 * 60_000;
const VERSION_RETRY_MS = 5 * 60_000;
const LOGIN_NAME_CACHE_MS = 30_000;
const API_DEADLINE_MS = 10_000;
const API_PATHS: ReadonlyArray<string> = ["/api/v4/", "/api/graphql"];

/** What a read may select of one merge request: its pipeline, approvals and reviewers. */
const MERGE_REQUEST_READ: Readonly<Record<string, GraphqlReadField>> = {
  iid: {},
  headPipeline: {
    fields: {
      id: {},
      status: {},
      jobs: {
        arguments: ["retried", "first"],
        fields: {
          pageInfo: { fields: { hasNextPage: {} } },
          nodes: { fields: { name: {}, status: {}, allowFailure: {}, webPath: {} } },
        },
      },
    },
  },
  approvedBy: { arguments: ["first"], fields: { nodes: { fields: { username: {} } } } },
  reviewers: {
    fields: {
      nodes: {
        fields: { username: {}, mergeRequestInteraction: { fields: { reviewState: {} } } },
      },
    },
  },
};

/**
 * The GraphQL a GitLab read call may send with the person's login: exactly
 * the fields, arguments and types the GitLab adapter's list enrichment and
 * merge-request detail queries use, below the Project's own
 * `project(fullPath:)`. None of them names another project: no group,
 * namespace, fork, source or target project, and no user's merge requests or
 * memberships. One path reaches past the project: a merge request from a fork
 * whose pipeline runs in the fork exposes that pipeline's jobs through
 * `headPipeline`, as GitLab shows them on the merge request itself. A query
 * that needs another field is refused until it is added here.
 */
export const GITLAB_GRAPHQL_READS: GraphqlReadAllowlist = {
  project: {
    mergeRequests: {
      arguments: ["iids", "first"],
      fields: { nodes: { fields: MERGE_REQUEST_READ } },
    },
    mergeRequest: { arguments: ["iid"], fields: MERGE_REQUEST_READ },
  },
  variableTypes: ["ID", "String"],
};
/**
 * A discussion id that can only name a discussion: letters and digits, so no
 * separator or dot segment can turn a reply into another endpoint. GitLab's
 * own ids are 40 hex characters.
 */
const DISCUSSION_ID = /^[0-9A-Za-z]{1,64}$/;
/** The fields GitLab reads quick actions from: notes, draft notes, a review summary, a description. */
const QUICK_ACTION_FIELDS = ["body", "note", "description"] as const;

type WriteAnswer = ForgeWriteAdmission | { readonly status: "refused"; readonly reason: string };

const OWN_ACTION = "a write reaches only its own action";

function admitted(
  endpoint: string,
  options: {
    readonly limit?: number;
    readonly learnsCreatedId?: boolean;
    readonly renewsSignIn?: boolean;
  } = {},
): WriteAnswer {
  return {
    status: "admitted",
    endpoint,
    limit: options.limit ?? 1,
    learnsCreatedId: options.learnsCreatedId ?? false,
    renewsSignIn: options.renewsSignIn ?? true,
  };
}

function refusedWrite(reason: string = OWN_ACTION): WriteAnswer {
  return { status: "refused", reason };
}

/** Whether a body holds every required key, and nothing outside required and optional. */
function hasKeys(
  body: Readonly<Record<string, unknown>> | undefined,
  required: ReadonlyArray<string>,
  optional: ReadonlyArray<string> = [],
): body is Readonly<Record<string, unknown>> {
  if (body === undefined) return false;
  const keys = Object.keys(body);
  return (
    required.every((key) => Object.hasOwn(body, key)) &&
    keys.every((key) => required.includes(key) || optional.includes(key))
  );
}

function stringsOnly(body: Readonly<Record<string, unknown>>): boolean {
  return Object.values(body).every((value) => typeof value === "string");
}

/**
 * The one write a GitLab write call may send for its reach, by method, path
 * and a closed set of JSON keys whose values the router fixed. One `PUT` on a
 * merge request carries its title, state, target branch, reviewers and more,
 * so method and path alone could let a call gated as a comment or an edit
 * close, retarget or approve; only the key rule keeps them apart. Approval
 * rules, merge-train management and GraphQL mutations are never admitted.
 */
function admitGitlabWrite(attempt: ForgeWriteAttempt): WriteAnswer {
  const { reach, method, body } = attempt;
  if (method === "GET" || method === "HEAD") {
    return refusedWrite("a read reaches only its own project");
  }
  for (const field of QUICK_ACTION_FIELDS) {
    const text = body?.[field];
    if (typeof text === "string" && hasGitlabQuickActionLine(text)) {
      return refusedWrite("a line that starts with / would run a GitLab quick action");
    }
  }
  const project = asciiLowerCase(`/api/v4/projects/${encodeURIComponent(attempt.repositoryPath)}`);
  if (asciiLowerCase(attempt.path.slice(0, project.length)) !== project) return refusedWrite();
  const rest = attempt.path.slice(project.length);
  if (reach.action === "create") {
    return method === "POST" &&
      rest === "/merge_requests" &&
      hasKeys(body, ["source_branch", "target_branch", "title"], ["description"]) &&
      stringsOnly(body) &&
      body.source_branch === reach.head &&
      body.target_branch === reach.base
      ? admitted("create")
      : refusedWrite();
  }
  const mergeRequest = `/merge_requests/${reach.number}`;
  switch (reach.action) {
    case "ci-rerun": {
      const jobId = /^\/jobs\/([1-9]\d*)\/retry$/u.exec(rest)?.[1];
      return method === "POST" &&
        jobId !== undefined &&
        body === undefined &&
        reach.plan.runs.some((run) => run.jobId === jobId) &&
        attempt.ci?.permits(reach.number, reach.plan)
        ? admitted(jobId, { renewsSignIn: false })
        : refusedWrite();
    }
    case "edit":
      return method === "PUT" &&
        rest === mergeRequest &&
        hasKeys(body, [], ["title", "description"]) &&
        Object.keys(body).length > 0 &&
        stringsOnly(body)
        ? admitted("update")
        : refusedWrite();
    case "draft":
      return method === "PUT" &&
        rest === mergeRequest &&
        hasKeys(body, ["title"]) &&
        stringsOnly(body)
        ? admitted("update")
        : refusedWrite();
    case "state":
      return method === "PUT" &&
        rest === mergeRequest &&
        hasKeys(body, ["state_event"]) &&
        body.state_event === (reach.state === "closed" ? "close" : "reopen")
        ? admitted("update")
        : refusedWrite();
    case "reviewers":
      return method === "PUT" &&
        rest === mergeRequest &&
        hasKeys(body, ["reviewer_ids"]) &&
        Array.isArray(body.reviewer_ids) &&
        (body.reviewer_ids as ReadonlyArray<unknown>).every(
          (id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0,
        )
        ? admitted("update")
        : refusedWrite();
    case "comment":
      return method === "POST" &&
        rest === `${mergeRequest}/notes` &&
        hasKeys(body, ["body"]) &&
        stringsOnly(body)
        ? admitted("note")
        : refusedWrite();
    case "reply":
      return DISCUSSION_ID.test(reach.threadId) &&
        method === "POST" &&
        rest === `${mergeRequest}/discussions/${reach.threadId}/notes` &&
        hasKeys(body, ["body"]) &&
        stringsOnly(body)
        ? admitted("note")
        : refusedWrite();
    case "resolve":
      return DISCUSSION_ID.test(reach.threadId) &&
        method === "PUT" &&
        rest === `${mergeRequest}/discussions/${reach.threadId}` &&
        hasKeys(body, ["resolved"]) &&
        body.resolved === reach.resolved
        ? admitted("resolve")
        : refusedWrite();
    case "unapprove":
      // GitLab answers 401 to a person it will not let unapprove, so that
      // answer must not sign the host out.
      return method === "POST" && rest === `${mergeRequest}/unapprove` && body === undefined
        ? admitted("unapprove", { renewsSignIn: false })
        : refusedWrite();
    case "review":
      return rest.startsWith(`${mergeRequest}/`)
        ? admitGitlabReview(reach, method, rest.slice(mergeRequest.length), body, attempt.created)
        : refusedWrite();
    case "retarget":
      return method === "PUT" &&
        rest === mergeRequest &&
        hasKeys(body, ["target_branch"]) &&
        body.target_branch === reach.base
        ? admitted("update")
        : refusedWrite();
    case "auto-merge":
      return method === "PUT" &&
        rest === `${mergeRequest}/merge` &&
        mergeBodyFits(body, reach.headSha, reach.squash, "required")
        ? admitted("merge", { renewsSignIn: false })
        : refusedWrite();
    case "auto-merge-off":
      // GitLab answers 401 to a person who may neither merge nor, as the
      // author, cancel, so that answer must not sign the host out.
      return method === "POST" &&
        rest === `${mergeRequest}/cancel_merge_when_pipeline_succeeds` &&
        body === undefined
        ? admitted("cancel-auto-merge", { renewsSignIn: false })
        : refusedWrite();
    case "merge":
      return rest.startsWith(`${mergeRequest}/`)
        ? admitGitlabMerge(attempt, reach, rest.slice(mergeRequest.length))
        : refusedWrite();
  }
}

/**
 * Whether a merge body is `sha` fixed to the head the caller saw, `squash:
 * true` exactly when the method squashes (GitLab stores `squash` on the merge
 * request before it checks anything else, and `squash: false` does not clear
 * it), and `auto_merge: true` only where `autoMerge` allows it. No other key,
 * such as a commit message or removing the source branch, is admitted.
 */
function mergeBodyFits(
  body: Readonly<Record<string, unknown>> | undefined,
  headSha: string,
  squash: boolean,
  autoMerge: "required" | "allowed" | "refused",
): boolean {
  if (!hasKeys(body, ["sha"], ["squash", "auto_merge"]) || body.sha !== headSha) return false;
  if (squash ? body.squash !== true : Object.hasOwn(body, "squash")) return false;
  if (!Object.hasOwn(body, "auto_merge")) return autoMerge !== "required";
  return body.auto_merge === true && autoMerge !== "refused";
}

/**
 * A merge call's writes: one merge, and before it, when the router allowed
 * one, one rebase. GitLab answers 401 to a person it will not let merge or
 * rebase, so neither renews the sign-in or signs the host out.
 *
 * The merge may ask for auto-merge only on a project the port saw answer
 * `merge_trains_enabled: true`, so it joins the train rather than waiting on
 * a pipeline the person never chose to wait on.
 *
 * The rebase takes no head (GitLab's endpoint has no `sha`), so it is held to
 * what the port itself read in this call: the merge request at the head the
 * caller saw with no rebase running, from its own project rather than a fork
 * (whose branch lives in another project), on a project that does not merge
 * through a train (which rebases on its own). A call that rebased cannot then
 * merge: the rebased head is one nobody has seen, so the caller is answered
 * with it and the next merge pins it.
 */
function admitGitlabMerge(
  attempt: ForgeWriteAttempt,
  reach: Extract<ForgeWriteAttempt["reach"], { readonly action: "merge" }>,
  below: string,
): WriteAnswer {
  const { method, body, sent, reads } = attempt;
  const rebased = (sent.get("rebase") ?? 0) > 0;
  if (method === "PUT" && below === "/merge") {
    const trains = reach.autoMerge && reads.project?.mergeTrainsEnabled === true;
    return !rebased &&
      mergeBodyFits(body, reach.headSha, reach.squash, trains ? "allowed" : "refused")
      ? admitted("merge", { renewsSignIn: false })
      : refusedWrite();
  }
  if (method === "PUT" && below === "/rebase" && body === undefined) {
    const seen = reads.changeRequest;
    return reach.rebase &&
      !rebased &&
      (sent.get("merge") ?? 0) === 0 &&
      seen?.headSha === reach.headSha &&
      seen.rebaseInProgress !== true &&
      seen.sourceProjectId !== undefined &&
      seen.sourceProjectId === seen.targetProjectId &&
      reads.project !== undefined &&
      reads.project.mergeTrainsEnabled !== true
      ? admitted("rebase", { renewsSignIn: false })
      : refusedWrite();
  }
  return refusedWrite();
}

/**
 * A review's writes: its drafts, each anchored to the reviewed head; deleting
 * only drafts this call created; then one publish, or for an approval one
 * approve that GitLab checks against the head before it publishes anything.
 * A comment's publish never sends `reviewer_state`: GitLab's `reviewed` would
 * lift the person's own earlier request for changes.
 */
function admitGitlabReview(
  reach: Extract<ForgeWriteAttempt["reach"], { readonly action: "review" }>,
  method: string,
  below: string,
  body: Readonly<Record<string, unknown>> | undefined,
  created: ReadonlySet<string>,
): WriteAnswer {
  if (method === "POST" && below === "/draft_notes") {
    if (!hasKeys(body, ["note"], ["position"]) || typeof body.note !== "string") {
      return refusedWrite();
    }
    const position = body.position;
    if (position === undefined) {
      // An approval's body, or a request for changes' message, is one
      // general draft: a draft is what moves the person's reviewer row to
      // `review_started`, which the request for changes' read-back needs.
      // A comment review publishes its message as the summary instead.
      return admitted("general-draft", {
        limit: reach.event !== "comment" && reach.generalDraft ? 1 : 0,
        learnsCreatedId: true,
      });
    }
    return typeof position === "object" &&
      position !== null &&
      !Array.isArray(position) &&
      (position as Readonly<Record<string, unknown>>).head_sha === reach.headSha
      ? admitted("line-draft", { limit: reach.lineComments, learnsCreatedId: true })
      : refusedWrite();
  }
  const draft = /^\/draft_notes\/(\d{1,20})$/.exec(below)?.[1];
  if (method === "DELETE" && draft !== undefined) {
    return created.has(draft) && body === undefined
      ? admitted(`delete-draft:${draft}`)
      : refusedWrite();
  }
  if (method === "POST" && below === "/draft_notes/bulk_publish") {
    return reach.event !== "approve" &&
      hasKeys(body ?? {}, [], ["note", "reviewer_state"]) &&
      (body?.note === undefined || typeof body.note === "string") &&
      (body?.reviewer_state === undefined ||
        (reach.event === "request-changes" && body.reviewer_state === "requested_changes"))
      ? admitted("publish")
      : refusedWrite();
  }
  if (method === "POST" && below === "/approve") {
    // GitLab answers 401 to a person it will not let approve, such as the
    // merge request's author, so that answer must not sign the host out.
    return reach.event === "approve" &&
      hasKeys(body, ["sha"], ["publish_review"]) &&
      body.sha === reach.headSha &&
      (body.publish_review === undefined || body.publish_review === true)
      ? admitted("approve", { renewsSignIn: false })
      : refusedWrite();
  }
  return refusedWrite();
}

/** GitLab's write rules for the person's login, held beside its API paths and GraphQL reads. */
export const GITLAB_WRITES: ForgeWriteRules = { admit: admitGitlabWrite };

const MAX_ERROR_BODY_BYTES = 16 * 1024;
/** GitLab's error codes for a token that lacks the scope or permission a call needs. */
const SCOPE_ERRORS: ReadonlySet<string> = new Set([
  "insufficient_scope",
  "insufficient_granular_scope",
]);

/** TLS errors that mean the system store does not trust the host's certificate. */
const UNTRUSTED_CERTIFICATE_CODES: ReadonlySet<string> = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_UNTRUSTED",
  "CERT_SIGNATURE_FAILURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

function retryAfter(response: Response): { readonly retryAfterSeconds?: number } {
  const retry = Number(response.headers.get("retry-after"));
  return Number.isSafeInteger(retry) && retry > 0 ? { retryAfterSeconds: retry } : {};
}

type VersionCheck =
  | { readonly status: "ok"; readonly version: string; readonly atLeastFloor: boolean }
  | { readonly status: "refused" }
  | { readonly status: "insufficient-scope" }
  | { readonly status: "untrusted-certificate"; readonly code: string }
  | { readonly status: "client-certificate" }
  | { readonly status: "unreachable"; readonly retryAfterSeconds?: number };

/** A login ready for requests: glab's token, its forge origin and subfolder. */
interface Ready {
  readonly status: "ready";
  readonly host: string;
  readonly read: Extract<GlabCredentialRead, { status: "read" }>;
  readonly origin: string;
  readonly prefix: string;
  readonly version: string;
}

interface Refused {
  readonly status: "refused";
  readonly connection: GitlabHostConnection;
  readonly retryAfterSeconds?: number;
  /** glab gave no answer in time, so the host may well be signed in to. */
  readonly timedOut?: true;
}

type Prepared = Ready | Refused;

export function gitlabSignInCommand(host: string): string {
  return `glab auth login --hostname ${host}`;
}

export class GitlabSignIn {
  readonly #login: GlabLogin;
  readonly #fetch: (input: Request) => Promise<Response>;
  readonly #now: () => number;
  readonly #otherForgeClaims: (host: string) => boolean;
  readonly #versions = new Map<string, { readonly atMs: number; readonly check: VersionCheck }>();
  readonly #names = new Map<string, { readonly atMs: number; readonly login: string }>();

  constructor(options: {
    readonly login: GlabLogin;
    readonly fetch?: (input: Request) => Promise<Response>;
    readonly now?: () => number;
    /** Whether another forge (GitHub, through `gh`) claims a host. */
    readonly otherForgeClaims: (host: string) => boolean;
  }) {
    this.#login = options.login;
    this.#fetch = options.fetch ?? ((input) => globalThis.fetch(input));
    this.#now = options.now ?? Date.now;
    this.#otherForgeClaims = options.otherForgeClaims;
  }

  /** Hosts where glab held a login when last read, and no other forge claims. */
  signedInHosts(): ReadonlySet<ForgeHost> {
    const hosts = new Set<ForgeHost>();
    for (const host of this.#login.signedInHosts()) {
      if (this.#otherForgeClaims(host)) continue;
      const decoded = forgeHost(host);
      if (decoded !== undefined) hosts.add(decoded);
    }
    return hosts;
  }

  /** Reads whether glab holds a login on a host nobody claims by name. */
  async readSignIn(host: string, path: string, signal: AbortSignal): Promise<void> {
    if (this.#otherForgeClaims(host)) return;
    await this.#login.loginOn(canonicalGitlabHost(host), path, signal);
  }

  /**
   * The project a remote names on its GitLab: the canonical host and the path
   * relative to the instance, as every adapter call names it. An SSH remote
   * never carries the instance's subfolder, so its path is used as given, and
   * a top-level group named like the subfolder stays that group. An HTTPS
   * remote carries it; only glab's login says which subfolder that is, so
   * such a remote names no project until glab holds a login on its host whose
   * instance URL is on that host, and none when it lies outside the subfolder.
   * gitlab.com is never served from a subfolder, so its HTTPS remotes resolve
   * without glab: a Project there names its project before anyone signs in.
   */
  async repositoryOf(
    location: GitlabRemoteLocation,
    signal: AbortSignal,
  ): Promise<GitlabRemoteRepository | undefined> {
    const host = canonicalGitlabHost(location.host);
    const decoded = forgeHost(host);
    if (decoded === undefined || this.#otherForgeClaims(host)) return undefined;
    const recognised = isRecognisedGitlabHost(host);
    let prefix = "";
    if (location.transport === "https" && host !== GITLAB_COM) {
      const login = await this.#login.loginOn(host, location.path, signal);
      if (login.status === "timeout") return { status: "unanswered" };
      if (login.status !== "signed-in") {
        // Only a host GitLab's name vouches for is told to sign in: any other
        // host with no glab login may be some other forge's, and a look-alike
        // must never be offered a sign-in line.
        const noLogin = login.status === "signed-out" || login.status === "glab-missing";
        return noLogin && recognised ? { status: "signed-out", host: decoded } : undefined;
      }
      const origin = instanceOrigin(login.instanceUrl);
      if (origin === undefined || origin.host !== host) return undefined;
      prefix = origin.prefix;
    } else if (location.transport === "ssh" && !recognised) {
      // An SSH remote carries no instance address glab could vouch for, so a
      // host GitLab's name does not claim is GitLab's only while glab holds a
      // login on it: `git@bitbucket.org:team/app.git` is never a GitLab project.
      const login = await this.#login.loginOn(host, location.path, signal);
      if (login.status === "timeout") return { status: "unanswered" };
      if (login.status !== "signed-in") return undefined;
    }
    const path = gitlabInstanceRepositoryPath(location, prefix);
    return path === undefined || !isForgeRepositoryPath(path)
      ? undefined
      : { status: "resolved", host: decoded, path };
  }

  /** The sign-in for one adapter call on `host`, for the repository at `path`. */
  async callSignIn(host: string, path: string, signal: AbortSignal): Promise<ForgeCallSignIn> {
    const prepared = await this.#prepare(host, path, signal);
    if (prepared.status === "refused") {
      if (prepared.retryAfterSeconds !== undefined) {
        return {
          status: "refused",
          reason: "rate-limited",
          retryAfterSeconds: prepared.retryAfterSeconds,
        };
      }
      if (prepared.timedOut) return { status: "refused", reason: "timeout" };
      return {
        status: "refused",
        reason: prepared.connection.state === "signed-out" ? "signed-out" : "failed",
      };
    }
    return { status: "signed-in", credential: this.#credential(prepared, path, signal) };
  }

  /** One host's row in Settings › GitLab. */
  async connection(host: string, path: string, signal: AbortSignal): Promise<GitlabHostConnection> {
    const prepared = await this.#prepare(host, path, signal);
    if (prepared.status === "refused") return prepared.connection;
    try {
      const name = await this.#loginName(prepared, signal);
      const kind: GitlabTokenKind = prepared.read.kind;
      const encrypted = prepared.origin.startsWith("https:");
      const decoded = forgeHost(prepared.host);
      if (name.status === "refused") {
        this.#login.markRefused(prepared.host);
        return this.#signedOut(prepared.host, "refused");
      }
      if (name.status === "insufficient-scope") {
        return this.#signedOut(prepared.host, "insufficient-scope");
      }
      if (name.status === "failed" || decoded === undefined) {
        return this.#unconnected(prepared.host, "unreachable").connection;
      }
      const login = name.login;
      return {
        state: "connected",
        host: decoded,
        login,
        gitlabVersion: prepared.version,
        tokenKind: kind,
        encrypted,
        line: `Signed in to ${prepared.host} as @${login}`,
      };
    } finally {
      prepared.read.release();
    }
  }

  /** Settings › GitLab: glab, and one row per host a Project's remote names. */
  async snapshot(
    remotes: ReadonlyArray<{ readonly host: string; readonly path: string }>,
    signal: AbortSignal,
  ): Promise<GitlabConnectionSnapshot> {
    const version = await this.#login.version();
    const glab: GitlabCliState =
      version.status === "ok"
        ? { status: "installed", version: version.version }
        : version.status === "timeout" || version.version === undefined
          ? { status: "missing" }
          : { status: "too-old", version: version.version };
    const byHost = new Map<string, string>();
    for (const remote of remotes) {
      const host = canonicalGitlabHost(remote.host);
      if (!byHost.has(host)) byHost.set(host, remote.path);
    }
    const hosts = await Promise.all(
      [...byHost].slice(0, 64).map(([host, path]) => this.connection(host, path, signal)),
    );
    // A host that is neither GitLab's by name nor glab's is some other forge's
    // business; its row would only say so without naming it.
    return {
      glab,
      minimumGlabVersion: GLAB_MIN_VERSION_TEXT,
      gitlabVersionFloor: GITLAB_VERSION_FLOOR_TEXT,
      hosts: hosts.filter((row) => !(row.state === "unconnected" && row.reason === "unknown-host")),
    };
  }

  /** Check again: forget every cached answer. */
  clear(): void {
    this.#login.clear();
    this.#versions.clear();
    this.#names.clear();
  }

  async #prepare(rawHost: string, path: string, signal: AbortSignal): Promise<Prepared> {
    const host = canonicalGitlabHost(rawHost);
    const recognised = isRecognisedGitlabHost(host);
    if (this.#otherForgeClaims(host)) {
      return this.#unconnected(recognised ? host : undefined, "two-forges");
    }
    const read = await this.#login.readCredential(host, path, signal);
    switch (read.status) {
      case "glab-missing":
        return recognised
          ? this.#refusedSignedOut(host, "glab-missing")
          : this.#unconnected(undefined, "unknown-host");
      case "job-token":
        return this.#unconnected(host, "job-token");
      case "timeout":
        return {
          ...(recognised
            ? this.#refusedSignedOut(host, "timeout")
            : this.#unconnected(undefined, "unknown-host")),
          timedOut: true,
        };
      case "failed":
        return recognised
          ? this.#refusedSignedOut(host, "no-login")
          : this.#unconnected(undefined, "unknown-host");
      case "signed-out": {
        // glab holds a login it could not renew or use: the host is named.
        if (read.code === "refresh_failed") return this.#refusedSignedOut(host, "refresh-failed");
        if (read.code === "refused") return this.#refusedSignedOut(host, "refused");
        if (!recognised) return this.#unconnected(undefined, "unknown-host");
        return this.#refusedSignedOut(
          host,
          read.code === "keyring_unavailable" ? "keychain" : "no-login",
        );
      }
      case "read":
        break;
    }
    const origin = instanceOrigin(read.instanceUrl);
    if (origin === undefined || origin.host !== host) {
      read.release();
      return this.#unconnected(host, "different-api-host", origin?.host);
    }
    if (await this.#login.usesClientCertificate(host)) {
      read.release();
      return this.#unconnected(host, "client-certificate");
    }
    const check = await this.#version(host, origin.origin, origin.prefix, read, signal);
    switch (check.status) {
      case "ok":
        if (check.atLeastFloor) {
          return {
            status: "ready",
            host,
            read,
            origin: origin.origin,
            prefix: origin.prefix,
            version: check.version,
          };
        }
        read.release();
        return this.#tooOld(host, check.version);
      case "refused":
        read.release();
        this.#login.markRefused(host);
        return this.#refusedSignedOut(host, "refused");
      case "insufficient-scope":
        read.release();
        return this.#refusedSignedOut(host, "insufficient-scope");
      case "untrusted-certificate":
        read.release();
        return this.#unconnected(host, "untrusted-certificate", check.code);
      case "client-certificate":
        read.release();
        return this.#unconnected(host, "client-certificate");
      case "unreachable":
        read.release();
        return {
          ...this.#unconnected(host, "unreachable"),
          ...(check.retryAfterSeconds !== undefined && {
            retryAfterSeconds: check.retryAfterSeconds,
          }),
        };
    }
  }

  /**
   * The first request to a host in each cache window asks its version with
   * the person's login; gitlab.com is checked too.
   */
  async #version(
    host: string,
    origin: string,
    prefix: string,
    read: Extract<GlabCredentialRead, { status: "read" }>,
    signal: AbortSignal,
  ): Promise<VersionCheck> {
    const cached = this.#versions.get(host);
    if (cached !== undefined && this.#now() < cached.atMs) return cached.check;
    const check = await this.#readVersion(`${origin}${prefix}/api/v4/version`, read.token, signal);
    if (check.status === "unreachable" && check.retryAfterSeconds !== undefined) return check;
    const keep =
      check.status === "ok" && check.atLeastFloor
        ? VERSION_CACHE_MS
        : check.status === "ok" ||
            check.status === "unreachable" ||
            check.status === "untrusted-certificate" ||
            check.status === "client-certificate"
          ? VERSION_RETRY_MS
          : 0;
    if (keep > 0) this.#versions.set(host, { atMs: this.#now() + keep, check });
    return check;
  }

  async #readVersion(url: string, token: string, signal: AbortSignal): Promise<VersionCheck> {
    let response: Response;
    try {
      response = await this.#fetch(
        new Request(url, {
          headers: { authorization: `Bearer ${token}`, accept: "application/json" },
          redirect: "manual",
          signal: AbortSignal.any([signal, AbortSignal.timeout(API_DEADLINE_MS)]),
        }),
      );
    } catch (error) {
      return transportFailure(error);
    }
    if (response.status === 401) return { status: "refused" };
    if (response.status === 429) return { status: "unreachable", ...retryAfter(response) };
    if (response.status === 403) {
      return (await refusedForScope(response))
        ? { status: "insufficient-scope" }
        : { status: "unreachable" };
    }
    if (!response.ok) return { status: "unreachable" };
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { status: "unreachable" };
    }
    const version = isRecord(body) ? body.version : undefined;
    const match = typeof version === "string" ? /^(\d{1,4})\.(\d{1,4})/.exec(version) : null;
    if (match === null) return { status: "unreachable" };
    const major = Number(match[1]);
    const minor = Number(match[2]);
    return {
      status: "ok",
      version: `${major}.${minor}`,
      atLeastFloor:
        major > GITLAB_VERSION_FLOOR.major ||
        (major === GITLAB_VERSION_FLOOR.major && minor >= GITLAB_VERSION_FLOOR.minor),
    };
  }

  /** The login's GitLab username; `refused` when GitLab refuses the login. */
  async #loginName(
    prepared: Ready,
    signal: AbortSignal,
    fresh = false,
  ): Promise<
    | { readonly status: "read"; readonly login: string; readonly accountId?: string }
    | { readonly status: "refused" }
    | { readonly status: "insufficient-scope" }
    | { readonly status: "failed"; readonly retryAfterSeconds?: number }
  > {
    const cached = fresh ? undefined : this.#names.get(prepared.host);
    if (cached !== undefined && this.#now() - cached.atMs < LOGIN_NAME_CACHE_MS) {
      return { status: "read", login: cached.login };
    }
    try {
      const response = await this.#fetch(
        new Request(`${prepared.origin}${prepared.prefix}/api/v4/user`, {
          headers: { authorization: `Bearer ${prepared.read.token}`, accept: "application/json" },
          redirect: "manual",
          signal: AbortSignal.any([signal, AbortSignal.timeout(API_DEADLINE_MS)]),
        }),
      );
      if (response.status === 401) return { status: "refused" };
      if (response.status === 403) {
        return (await refusedForScope(response))
          ? { status: "insufficient-scope" }
          : { status: "failed" };
      }
      if (response.status === 429) return { status: "failed", ...retryAfter(response) };
      if (response.status !== 200) return { status: "failed" };
      const body: unknown = await response.json();
      const login = isRecord(body) ? body.username : undefined;
      if (typeof login !== "string" || !/^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,254}$/.test(login)) {
        return { status: "failed" };
      }
      this.#names.set(prepared.host, { atMs: this.#now(), login });
      const id = isRecord(body) ? body.id : undefined;
      return {
        status: "read",
        login,
        ...(typeof id === "number" &&
          Number.isSafeInteger(id) &&
          id > 0 && { accountId: String(id) }),
      };
    } catch {
      return { status: "failed" };
    }
  }

  #credential(prepared: Ready, path: string, signal: AbortSignal): ForgeRequestCredential {
    let current = prepared.read;
    let boundAccount: string | undefined;
    const holds: Array<() => void> = [prepared.read.release];
    return {
      origin: prepared.origin,
      prefix: prepared.prefix,
      apiPaths: API_PATHS,
      graphqlReads: GITLAB_GRAPHQL_READS,
      writes: GITLAB_WRITES,
      viewerAccount: async () => {
        const viewer = await this.#loginName({ ...prepared, read: current }, signal, true);
        if (viewer.status === "failed" && viewer.retryAfterSeconds !== undefined) {
          return {
            status: "unavailable",
            reason: "rate-limited",
            retryAfterSeconds: viewer.retryAfterSeconds,
          };
        }
        if (viewer.status !== "read" || !viewer.accountId)
          return { status: "unavailable", reason: "failed" };
        boundAccount = viewer.accountId;
        return { status: "read", accountId: boundAccount };
      },
      viewerLogin: async () => {
        const name = await this.#loginName({ ...prepared, read: current }, signal, true);
        return name.status === "read" ? name.login : undefined;
      },
      authorization: () => `Bearer ${current.token}`,
      renew: async () => {
        const again = await this.#login.readCredential(prepared.host, path, signal);
        if (again.status !== "read") return false;
        holds.push(again.release);
        const next = instanceOrigin(again.instanceUrl);
        if (next?.origin !== prepared.origin || next.prefix !== prepared.prefix) return false;
        if (boundAccount !== undefined) {
          const viewer = await this.#loginName({ ...prepared, read: again }, signal, true);
          if (viewer.status === "failed" && viewer.retryAfterSeconds !== undefined)
            return { retryAfterSeconds: viewer.retryAfterSeconds };
          if (viewer.status !== "read" || viewer.accountId !== boundAccount) return false;
        }
        current = again;
        return true;
      },
      refusedAgain: () => this.#login.markRefused(prepared.host),
      release: () => {
        for (const release of holds.splice(0)) release();
      },
    };
  }

  #refusedSignedOut(
    host: string,
    reason: Extract<GitlabHostConnection, { state: "signed-out" }>["reason"],
  ): Refused {
    return { status: "refused", connection: this.#signedOut(host, reason) };
  }

  #signedOut(
    host: string,
    reason: Extract<GitlabHostConnection, { state: "signed-out" }>["reason"],
  ): GitlabHostConnection {
    const decoded = forgeHost(host);
    if (decoded === undefined)
      return { state: "unconnected", reason: "unknown-host", line: UNKNOWN_HOST_LINE };
    if (reason === "glab-missing") {
      return {
        state: "signed-out",
        host: decoded,
        reason,
        line: `Install glab ${GLAB_MIN_VERSION_SHORT} or later to sign in to ${host}.`,
      };
    }
    return {
      state: "signed-out",
      host: decoded,
      reason,
      line: signedOutLine(host, reason),
      signInCommand: gitlabSignInCommand(host),
    };
  }

  #unconnected(
    host: string | undefined,
    reason: Extract<GitlabHostConnection, { state: "unconnected" }>["reason"],
    detail?: string,
  ): Refused {
    const decoded = host === undefined ? undefined : forgeHost(host);
    return {
      status: "refused",
      connection:
        decoded === undefined || host === undefined
          ? { state: "unconnected", reason, line: unconnectedLine(undefined, reason, detail) }
          : {
              state: "unconnected",
              host: decoded,
              reason,
              line: unconnectedLine(host, reason, detail),
            },
    };
  }

  #tooOld(host: string, version: string): Refused {
    const decoded = forgeHost(host);
    return {
      status: "refused",
      connection:
        decoded === undefined
          ? { state: "unconnected", reason: "unknown-host", line: UNKNOWN_HOST_LINE }
          : {
              state: "too-old",
              host: decoded,
              gitlabVersion: version,
              line: `${host} runs GitLab ${version}. Octant needs ${GITLAB_VERSION_FLOOR_TEXT} or later.`,
            },
    };
  }
}

const GLAB_MIN_VERSION_SHORT = GLAB_MIN_VERSION_TEXT.replace(/\.0$/, "");

const UNKNOWN_HOST_LINE =
  "No GitLab sign-in reaches this Project's remote. If it is on a self-managed GitLab, run glab auth login --hostname with its address.";

/** A signed-out row's reason; the copyable sign-in command is shown beside it, not repeated here. */
function signedOutLine(
  host: string,
  reason: Exclude<Extract<GitlabHostConnection, { state: "signed-out" }>["reason"], "glab-missing">,
): string {
  switch (reason) {
    case "no-login":
      return `Not signed in to ${host}.`;
    case "refresh-failed":
      return `glab could not renew its login on ${host}.`;
    case "keychain":
      return `glab could not read its login on ${host} from the keychain. Unlock it, or sign in again.`;
    case "timeout":
      return `glab did not answer for ${host} in time. Sign in again if this goes on.`;
    case "refused":
      return `GitLab refused the glab login on ${host}.`;
    case "insufficient-scope":
      return `The glab login on ${host} cannot read the GitLab API; it needs a token with read_api, or a fine-grained token with User, Metadata and Project read.`;
  }
}

function unconnectedLine(
  host: string | undefined,
  reason: Extract<GitlabHostConnection, { state: "unconnected" }>["reason"],
  detail: string | undefined,
): string {
  if (host === undefined) return UNKNOWN_HOST_LINE;
  switch (reason) {
    case "two-forges":
      return `${host} is a GitHub host, so Octant leaves it to GitHub.`;
    case "different-api-host":
      return detail === undefined
        ? `glab sends ${host}'s API calls to another address. Octant connects only a login on the Project's own host.`
        : `glab sends ${host}'s API calls to ${detail}. Octant connects only a login on the Project's own host.`;
    case "job-token":
      return `glab holds a CI job token for ${host}, which cannot act for a person.`;
    case "client-certificate":
      return `${host} asks for a client certificate, which Octant does not send.`;
    case "untrusted-certificate":
      return `The certificate of ${host} is not trusted${detail === undefined ? "" : ` (${detail})`}; add its certificate authority to the system store.`;
    case "unreachable":
      return `Octant could not reach GitLab on ${host}.`;
    case "unknown-host":
      return UNKNOWN_HOST_LINE;
  }
}

/** glab's `instance_url` as an origin and subfolder; plain `http` is followed, as glab does. */
function instanceOrigin(
  instanceUrl: string,
): { readonly origin: string; readonly host: string; readonly prefix: string } | undefined {
  let url: URL;
  try {
    url = new URL(instanceUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    return undefined;
  }
  const prefix = url.pathname.replace(/\/+$/, "");
  return { origin: url.origin, host: url.host.toLowerCase(), prefix };
}

/**
 * Whether a 403 is GitLab's own refusal of the token's scope: its JSON error
 * body names `insufficient_scope` or `insufficient_granular_scope`. Any other
 * 403, a proxy's or a firewall's page among them, is not the login's fault
 * and reads as GitLab not reached. The body is read up to 16 KiB and never
 * logged.
 */
async function refusedForScope(response: Response): Promise<boolean> {
  const text = await boundedText(response, MAX_ERROR_BODY_BYTES);
  if (text === undefined) return false;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return false;
  }
  return isRecord(body) && typeof body.error === "string" && SCOPE_ERRORS.has(body.error);
}

/** A response body as text, or undefined when it is missing, unreadable or past `limit` bytes. */
async function boundedText(response: Response, limit: number): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (reader === undefined) return undefined;
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) return undefined;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return undefined;
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

function transportFailure(error: unknown): VersionCheck {
  const code = errorCode(error);
  if (code === undefined) return { status: "unreachable" };
  if (UNTRUSTED_CERTIFICATE_CODES.has(code)) return { status: "untrusted-certificate", code };
  if (/CERTIFICATE_REQUIRED|BAD_CERTIFICATE/.test(code)) return { status: "client-certificate" };
  return { status: "unreachable" };
}

/** The TLS or socket code on a fetch failure, which Node puts on `cause` and Bun on the error. */
function errorCode(error: unknown): string | undefined {
  for (const candidate of [error, isRecord(error) ? error.cause : undefined]) {
    if (isRecord(candidate) && typeof candidate.code === "string") {
      return /^[A-Z0-9_]{2,64}$/.test(candidate.code) ? candidate.code : undefined;
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function forgeHost(host: string): ForgeHost | undefined {
  try {
    return decodeForgeHost(host);
  } catch {
    return undefined;
  }
}
