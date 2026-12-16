/**
 * The bundled GitLab forge plugin. It holds the reach a third-party forge
 * plugin gets and nothing more: each call's host port, whose `fetch` reaches
 * only that request's GitLab API, and an opaque sign-in reference the host
 * swaps for the person's `glab` login. It never sees a token, runs no
 * command and reads no file.
 */
import { decodeForgeKind } from "@octant/contracts/forge-identity";
import { isRecognisedGitlabHost } from "@octant/domain/gitlab-remote-identity";
import {
  FORGE_ADAPTER_CONTRIBUTION_KIND,
  type ForgeAdapter,
  type ForgeChangeRequest,
  type ForgeHostPort,
  type ForgeListRequest,
  type ForgeUnavailable,
} from "@octant/plugin-api/forge";
import {
  INTEGRATION_CREDENTIAL_REF_HEADER,
  type IntegrationHostPort,
  type IntegrationSourceRegistration,
} from "@octant/plugin-api/integration";

const MAX_PAGE = 100;

type Answer = { readonly status: "ok"; readonly body: unknown } | ForgeUnavailable;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One GitLab REST read through the call's host port. */
async function read(port: ForgeHostPort, path: string, signal: AbortSignal): Promise<Answer> {
  const headers = new Headers({ accept: "application/json" });
  if (port.signIn !== undefined) headers.set(INTEGRATION_CREDENTIAL_REF_HEADER, port.signIn);
  let response: Response;
  try {
    response = await port.fetch(
      new Request(`https://${String(port.host)}/api/v4/${path}`, { headers, signal }),
    );
  } catch {
    return { status: "unavailable", reason: signal.aborted ? "timeout" : "failed" };
  }
  if (response.status === 401) return { status: "unavailable", reason: "signed-out" };
  if (response.status === 403) return { status: "unavailable", reason: "forbidden" };
  if (response.status === 404) return { status: "unavailable", reason: "not-found" };
  if (response.status === 429) {
    const retry = Number(response.headers.get("retry-after"));
    return Number.isSafeInteger(retry) && retry > 0
      ? { status: "unavailable", reason: "rate-limited", retryAfterSeconds: retry }
      : { status: "unavailable", reason: "rate-limited" };
  }
  if (!response.ok) return { status: "unavailable", reason: "failed" };
  try {
    return { status: "ok", body: await response.json() };
  } catch {
    return { status: "unavailable", reason: "malformed" };
  }
}

const MERGE_REQUEST_STATE: Readonly<Record<ForgeListRequest["state"], string>> = {
  open: "opened",
  closed: "closed",
  merged: "merged",
  all: "all",
};

function changeRequestFrom(value: unknown): ForgeChangeRequest | undefined {
  if (!isRecord(value)) return undefined;
  const { iid, id, web_url, title, target_branch, source_branch, updated_at } = value;
  const author = isRecord(value.author) ? value.author.username : undefined;
  const state =
    value.state === "opened"
      ? "open"
      : value.state === "merged"
        ? "merged"
        : value.state === "closed" || value.state === "locked"
          ? "closed"
          : undefined;
  if (
    typeof iid !== "number" ||
    typeof web_url !== "string" ||
    typeof title !== "string" ||
    typeof target_branch !== "string" ||
    typeof source_branch !== "string" ||
    typeof updated_at !== "string" ||
    typeof author !== "string" ||
    state === undefined
  ) {
    return undefined;
  }
  return {
    number: iid,
    ...(typeof id === "number" ? { forgeId: String(id) } : {}),
    url: web_url,
    title,
    state,
    draft: value.draft === true || value.work_in_progress === true,
    author,
    baseBranch: target_branch,
    headBranch: source_branch,
    ...(typeof value.sha === "string" ? { headSha: value.sha } : {}),
    ...(typeof value.source_project_id === "number" && typeof value.target_project_id === "number"
      ? { crossRepository: value.source_project_id !== value.target_project_id }
      : {}),
    ...(typeof value.created_at === "string" ? { createdAt: value.created_at } : {}),
    updatedAt: updated_at,
  };
}

const unavailable: ForgeUnavailable = { status: "unavailable", reason: "failed" };

export function gitlabForgeAdapter(): ForgeAdapter {
  return {
    kind: FORGE_ADAPTER_CONTRIBUTION_KIND,
    forge: decodeForgeKind("gitlab"),
    displayName: "GitLab",
    // Actions arrive with the layers that build them; until then the host
    // refuses every write on GitLab before any call.
    capabilities: [],
    hosts: {
      claims: (host, signedIn) => isRecognisedGitlabHost(String(host)) || signedIn.has(host),
      segments: { min: 2, max: 22 },
    },
    readRepository: async (request, port, signal) => {
      const answer = await read(
        port,
        `projects/${encodeURIComponent(String(request.repository.path))}`,
        signal,
      );
      if (answer.status !== "ok") return answer;
      const body = answer.body;
      if (!isRecord(body) || typeof body.id !== "number") {
        return { status: "unavailable", reason: "malformed" };
      }
      return {
        status: "read",
        forgeId: String(body.id),
        ...(typeof body.path_with_namespace === "string" ? { path: body.path_with_namespace } : {}),
        ...(typeof body.default_branch === "string" ? { defaultBranch: body.default_branch } : {}),
      };
    },
    viewer: async (_request, port, signal) => {
      const answer = await read(port, "user", signal);
      if (answer.status !== "ok") return answer;
      const login = isRecord(answer.body) ? answer.body.username : undefined;
      return typeof login === "string" && login.length > 0
        ? { status: "read", login }
        : { status: "unavailable", reason: "malformed" };
    },
    listChangeRequests: async (request, port, signal) => {
      const query = new URLSearchParams({
        state: MERGE_REQUEST_STATE[request.state],
        order_by: "updated_at",
        per_page: String(Math.max(1, Math.min(request.limit, MAX_PAGE))),
      });
      const answer = await read(
        port,
        `projects/${encodeURIComponent(String(request.repository.path))}/merge_requests?${query}`,
        signal,
      );
      if (answer.status !== "ok") return answer;
      if (!Array.isArray(answer.body)) return { status: "unavailable", reason: "malformed" };
      const changeRequests: ForgeChangeRequest[] = [];
      for (const item of answer.body as ReadonlyArray<unknown>) {
        const changeRequest = changeRequestFrom(item);
        if (changeRequest !== undefined) changeRequests.push(changeRequest);
      }
      return { status: "listed", changeRequests };
    },
    // A merge request's detail is not read yet: the call fails closed.
    readChangeRequest: async () => unavailable,
  };
}

/** Registers the GitLab adapter through the integration host port's forge slot. */
export function contributeGitlabForge(
  host: IntegrationHostPort,
): IntegrationSourceRegistration | undefined {
  return host.registerForgeAdapter?.(gitlabForgeAdapter());
}
