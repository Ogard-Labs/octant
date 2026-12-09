import { GITHUB_MCP_OAUTH_APP } from "./githubMcpOAuth";

export interface GithubActionsSourceOwner {
  readonly credentialRef: string;
  readonly clientId: string;
  readonly secretRef: string;
  readonly accountId: string;
}
export interface GithubActionsRepository {
  readonly id: number;
  readonly nodeId: string;
  readonly owner: string;
  readonly name: string;
}
export type GithubActionsSourceRead = GithubActionsSourceOwner &
  (
    | { readonly kind: "repository"; readonly owner: string; readonly name: string }
    | {
        readonly kind: "runs";
        readonly repository: GithubActionsRepository;
        readonly page: number;
        readonly workflowId?: number;
        readonly branch?: string;
      }
    | {
        readonly kind: "opened-items";
        readonly repository: GithubActionsRepository;
        readonly items: GithubOpenedItemKind;
        /** 1 to 5, newest first; a source reads on while it has not reached its last look. */
        readonly page: number;
      }
  );
/** Which list an opened-items read asks for; the broker builds the request itself. */
export type GithubOpenedItemKind = "issues" | "pull-requests";
/**
 * One recently opened issue or pull request. Title, author, labels and body
 * are written by whoever opened the item: cleaned and bounded here, and
 * outside content wherever they go next.
 */
export interface GithubOpenedItem {
  readonly number: number;
  readonly pullRequest: boolean;
  readonly open: boolean;
  readonly title: string;
  readonly author: string;
  readonly labels: ReadonlyArray<string>;
  readonly createdAt: string;
  readonly url: string;
  readonly body: string;
  readonly bodyTruncated: boolean;
  /** Read from the pull-request list only. */
  readonly draft?: boolean;
  readonly baseBranch?: string;
  readonly headBranch?: string;
  /** The head branch lives in this repository rather than a fork. */
  readonly headInRepository?: boolean;
}
export interface GithubActionsCompletedRun {
  readonly id: number;
  readonly attempt: number;
  readonly workflowId: number;
  readonly headSha: string;
  readonly branch?: string;
  readonly conclusion: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly url: string;
}
export type GithubActionsSourceResult =
  | {
      readonly kind: "repository";
      readonly accountId: string;
      readonly repository: GithubActionsRepository;
    }
  | {
      readonly kind: "page";
      readonly accountId: string;
      readonly repository: GithubActionsRepository;
      readonly runs: ReadonlyArray<GithubActionsCompletedRun>;
      readonly totalCount: number;
      readonly nextPage?: number;
    }
  | {
      readonly kind: "opened-items";
      readonly accountId: string;
      readonly repository: GithubActionsRepository;
      readonly items: ReadonlyArray<GithubOpenedItem>;
      /** A full page, or GitHub said more follow: older items may lie beyond this read. */
      readonly atLimit: boolean;
    }
  | {
      readonly kind: "refused";
      readonly reason:
        | "invalid-request"
        | "connection-unavailable"
        | "account-changed"
        | "repository-changed"
        | "permission-denied"
        | "rate-limited"
        | "source-unavailable";
      readonly retryAfterSeconds?: number;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const NODE = /^[A-Za-z0-9+/=_-]{1,256}$/;
const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const ID = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));
const text = (value: unknown, limit: number): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= limit &&
  ![...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
const timestamp = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));

/**
 * Rows per opened-items read. A page of a hundred pull requests from a large
 * public repository measured near the 2 MiB body bound (2,015,755 bytes on
 * 2026-12-07) while a hundred issues stayed near 650 KB, so pull requests are
 * read fifty at a time.
 */
export const GITHUB_OPENED_ITEMS_PAGE_SIZE: Readonly<Record<GithubOpenedItemKind, number>> = {
  issues: 100,
  "pull-requests": 50,
};
/** GitHub's own maximum body length; the broker never returns more. */
export const GITHUB_OPENED_ITEM_BODY_MAX_CHARS = 65_536;
const OPENED_TITLE_MAX = 256;
const OPENED_LOGIN_MAX = 64;
const OPENED_LABEL_MAX = 64;
const controlCharacter = (code: number) => code < 32 || code === 127;
/** C1 controls, which some terminals and renderers still act on. */
const lineControlCharacter = (code: number) =>
  controlCharacter(code) || (code >= 0x80 && code <= 0x9f);
/**
 * Bidi overrides and zero-width characters let a stranger's title read one
 * way on the card and another to the model, or hide a word inside a label.
 */
const invisibleCharacter = (code: number) =>
  code === 0x061c ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2060 && code <= 0x2069) ||
  code === 0xfeff;
/** Cut to `limit` UTF-16 units without leaving half of a surrogate pair behind. */
function cut(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const head = value.slice(0, limit);
  const last = head.charCodeAt(head.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? head.slice(0, -1) : head;
}
/** Stranger-written one-line text: never fails a read, only cleaned and cut. */
function cleanLine(value: unknown, limit: number): string {
  if (typeof value !== "string") return "";
  const spaced = [...value]
    .filter((character) => !invisibleCharacter(character.charCodeAt(0)))
    .map((character) => (lineControlCharacter(character.charCodeAt(0)) ? " " : character))
    .join("");
  return cut(spaced.trim(), limit).trim();
}
/** A body keeps its line feeds and tabs; every other control character becomes a space. */
function cleanBody(value: unknown): { readonly body: string; readonly truncated: boolean } {
  if (typeof value !== "string") return { body: "", truncated: false };
  const cleaned = [...value.replace(/\r\n/g, "\n")]
    .map((character) => {
      const code = character.charCodeAt(0);
      return code === 10 || code === 9 || !controlCharacter(code) ? character : " ";
    })
    .join("");
  return cleaned.length > GITHUB_OPENED_ITEM_BODY_MAX_CHARS
    ? { body: cut(cleaned, GITHUB_OPENED_ITEM_BODY_MAX_CHARS), truncated: true }
    : { body: cleaned, truncated: false };
}
const cleanLineValid = (value: unknown, limit: number): value is string =>
  typeof value === "string" &&
  value.length <= limit &&
  value === value.trim() &&
  ![...value].some((character) => {
    const code = character.charCodeAt(0);
    return lineControlCharacter(code) || invisibleCharacter(code);
  });
const cleanBodyValid = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= GITHUB_OPENED_ITEM_BODY_MAX_CHARS &&
  ![...value].some((character) => {
    const code = character.charCodeAt(0);
    return code !== 10 && code !== 9 && controlCharacter(code);
  });
const openedItemUrl = (repository: GithubActionsRepository, number: number, pullRequest: boolean) =>
  `https://github.com/${repository.owner}/${repository.name}/${pullRequest ? "pull" : "issues"}/${number}`;

function repository(value: unknown): GithubActionsRepository | undefined {
  if (
    !object(value) ||
    !ID(value.id) ||
    typeof value.nodeId !== "string" ||
    !NODE.test(value.nodeId) ||
    typeof value.owner !== "string" ||
    !OWNER.test(value.owner) ||
    typeof value.name !== "string" ||
    !NAME.test(value.name) ||
    !keys(value, ["id", "nodeId", "owner", "name"])
  )
    return undefined;
  return { id: value.id, nodeId: value.nodeId, owner: value.owner, name: value.name };
}

/** The private broker wire accepts ownership assertions, never URLs, headers or a token. */
export function decodeGithubActionsSourceRead(value: unknown): GithubActionsSourceRead | undefined {
  if (
    !object(value) ||
    typeof value.credentialRef !== "string" ||
    !UUID.test(value.credentialRef) ||
    typeof value.secretRef !== "string" ||
    !UUID.test(value.secretRef) ||
    !text(value.clientId, 256) ||
    /[\s/?#]/.test(value.clientId) ||
    typeof value.accountId !== "string" ||
    !/^[1-9]\d{0,15}$/.test(value.accountId) ||
    !ID(Number(value.accountId))
  )
    return undefined;
  const owner = {
    credentialRef: value.credentialRef,
    clientId: value.clientId,
    secretRef: value.secretRef,
    accountId: value.accountId,
  };
  const common = ["credentialRef", "clientId", "secretRef", "accountId", "kind"];
  if (
    value.kind === "repository" &&
    typeof value.owner === "string" &&
    OWNER.test(value.owner) &&
    typeof value.name === "string" &&
    NAME.test(value.name) &&
    keys(value, [...common, "owner", "name"])
  )
    return { ...owner, kind: "repository", owner: value.owner, name: value.name };
  const selected = repository(value.repository);
  if (
    value.kind === "opened-items" &&
    selected !== undefined &&
    (value.items === "issues" || value.items === "pull-requests") &&
    ID(value.page) &&
    value.page <= 5 &&
    keys(value, [...common, "repository", "items", "page"])
  )
    return {
      ...owner,
      kind: "opened-items",
      repository: selected,
      items: value.items,
      page: value.page,
    };
  if (
    value.kind !== "runs" ||
    selected === undefined ||
    !ID(value.page) ||
    value.page > 5 ||
    (value.workflowId !== undefined && !ID(value.workflowId)) ||
    (value.branch !== undefined && !text(value.branch, 256)) ||
    !keys(value, [...common, "repository", "page", "workflowId", "branch"])
  )
    return undefined;
  return {
    ...owner,
    kind: "runs",
    repository: selected,
    page: value.page,
    ...(value.workflowId === undefined ? {} : { workflowId: value.workflowId }),
    ...(value.branch === undefined ? {} : { branch: value.branch }),
  };
}

function readRepository(body: unknown): GithubActionsRepository | undefined {
  if (!object(body) || !object(body.owner)) return undefined;
  return repository({
    id: body.id,
    nodeId: body.node_id,
    owner: body.owner.login,
    name: body.name,
  });
}

class ReadFailure extends Error {
  constructor(readonly result: Extract<GithubActionsSourceResult, { readonly kind: "refused" }>) {
    super(result.reason);
  }
}
function fail(
  reason: Extract<GithubActionsSourceResult, { readonly kind: "refused" }>["reason"],
): never {
  throw new ReadFailure({ kind: "refused", reason });
}
async function bodyJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (reader === undefined) return undefined;
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 2 * 1024 * 1024) fail("source-unavailable");
      chunks.push(chunk.value);
    }
    const all = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      all.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(all));
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

/**
 * One row of GitHub's issue or pull-request list. Its structure (number,
 * address, repository, time) must be exactly as expected or the whole read
 * fails closed; the text a stranger wrote is cleaned instead, so an odd title
 * never stops a routine.
 */
function openedItem(
  row: unknown,
  observed: GithubActionsRepository,
  items: GithubOpenedItemKind,
): GithubOpenedItem {
  if (
    !object(row) ||
    !ID(row.number) ||
    (row.state !== "open" && row.state !== "closed") ||
    !timestamp(row.created_at) ||
    (row.user !== null && row.user !== undefined && !object(row.user)) ||
    (row.labels !== undefined && !Array.isArray(row.labels)) ||
    (row.body !== null && row.body !== undefined && typeof row.body !== "string")
  )
    fail("source-unavailable");
  const pullRequest =
    items === "pull-requests" || (row.pull_request !== undefined && row.pull_request !== null);
  if (row.html_url !== openedItemUrl(observed, row.number, pullRequest)) fail("source-unavailable");
  const labels: string[] = [];
  for (const label of Array.isArray(row.labels) ? row.labels : []) {
    const name = typeof label === "string" ? label : object(label) ? label.name : undefined;
    if (typeof name !== "string") fail("source-unavailable");
    const cleaned = cleanLine(name, OPENED_LABEL_MAX);
    if (cleaned !== "") labels.push(cleaned);
  }
  const body = cleanBody(row.body);
  const common = {
    number: row.number,
    pullRequest,
    open: row.state === "open",
    title: cleanLine(row.title, OPENED_TITLE_MAX),
    author: cleanLine(object(row.user) ? row.user.login : undefined, OPENED_LOGIN_MAX),
    labels,
    createdAt: row.created_at,
    url: openedItemUrl(observed, row.number, pullRequest),
    body: body.body,
    bodyTruncated: body.truncated,
  };
  if (items === "issues") {
    if (row.repository_url !== `https://api.github.com/repos/${observed.owner}/${observed.name}`)
      fail("source-unavailable");
    return common;
  }
  const base = row.base;
  const head = row.head;
  if (
    !object(base) ||
    !text(base.ref, 256) ||
    !object(base.repo) ||
    base.repo.id !== observed.id ||
    !object(head) ||
    !text(head.ref, 256) ||
    (head.repo !== null && head.repo !== undefined && (!object(head.repo) || !ID(head.repo.id))) ||
    (row.draft !== undefined && typeof row.draft !== "boolean")
  )
    fail("source-unavailable");
  return {
    ...common,
    draft: row.draft === true,
    baseBranch: base.ref,
    headBranch: head.ref,
    headInRepository: object(head.repo) && head.repo.id === observed.id,
  };
}

/** Broker-local metadata read. Token material never leaves this call. */
export async function readGithubActionsSource(input: {
  readonly request: GithubActionsSourceRead;
  readonly accessToken: string;
  readonly fetch: typeof fetch;
  readonly signal: AbortSignal;
  readonly current: () => Promise<boolean>;
  readonly now?: () => number;
}): Promise<GithubActionsSourceResult> {
  const request = input.request;
  const check = async () => {
    if (input.signal.aborted || !(await input.current()) || input.signal.aborted)
      fail("connection-unavailable");
  };
  const get = async (url: URL) => {
    await check();
    const response = await input.fetch(url, {
      method: "GET",
      redirect: "error",
      signal: input.signal,
      headers: {
        authorization: `Bearer ${input.accessToken}`,
        accept: "application/vnd.github+json",
        "user-agent": GITHUB_MCP_OAUTH_APP.userAgent,
        "x-github-api-version": GITHUB_MCP_OAUTH_APP.apiVersion,
      },
    });
    await check();
    const retryAfter = response.headers.get("retry-after");
    const exhausted = response.headers.get("x-ratelimit-remaining")?.trim() === "0";
    if (
      response.status === 429 ||
      (response.status === 403 && (exhausted || retryAfter !== null))
    ) {
      const clock = input.now?.() ?? Date.now();
      const advertised =
        retryAfter === null
          ? Number.NaN
          : /^\d+$/.test(retryAfter)
            ? Number(retryAfter)
            : (Date.parse(retryAfter) - clock) / 1000;
      const resetHeader = response.headers.get("x-ratelimit-reset");
      const reset =
        resetHeader !== null && /^\d+$/.test(resetHeader)
          ? Number(resetHeader) - clock / 1000
          : Number.NaN;
      const seconds = Math.max(1, Math.ceil(Number.isFinite(advertised) ? advertised : reset));
      throw new ReadFailure({
        kind: "refused",
        reason: "rate-limited",
        ...(Number.isSafeInteger(seconds) && seconds <= 86400
          ? { retryAfterSeconds: seconds }
          : {}),
      });
    }
    if (response.status === 401 || response.status === 403 || response.status === 404)
      fail("permission-denied");
    if (response.status !== 200) fail("source-unavailable");
    const body = await bodyJson(response);
    await check();
    return { body, link: response.headers.get("link") };
  };
  try {
    const user = await get(new URL(GITHUB_MCP_OAUTH_APP.identityEndpoint));
    if (!object(user.body) || !ID(user.body.id)) fail("source-unavailable");
    if (String(user.body.id) !== request.accountId) fail("account-changed");
    const selected = request.kind === "repository" ? request : request.repository;
    const path = `/repos/${encodeURIComponent(selected.owner)}/${encodeURIComponent(selected.name)}`;
    const observed = readRepository((await get(new URL(path, "https://api.github.com"))).body);
    if (observed === undefined) fail("source-unavailable");
    if (
      observed.owner.toLowerCase() !== selected.owner.toLowerCase() ||
      observed.name.toLowerCase() !== selected.name.toLowerCase() ||
      (request.kind !== "repository" &&
        (observed.id !== request.repository.id || observed.nodeId !== request.repository.nodeId))
    )
      fail("repository-changed");
    if (request.kind === "repository")
      return { kind: "repository", accountId: request.accountId, repository: observed };
    if (request.kind === "opened-items") {
      const items = request.items;
      const size = GITHUB_OPENED_ITEMS_PAGE_SIZE[items];
      const url = new URL(
        `${path}/${items === "issues" ? "issues" : "pulls"}`,
        "https://api.github.com",
      );
      url.searchParams.set("state", "all");
      url.searchParams.set("sort", "created");
      url.searchParams.set("direction", "desc");
      url.searchParams.set("per_page", String(size));
      url.searchParams.set("page", String(request.page));
      const response = await get(url);
      if (!Array.isArray(response.body) || response.body.length > size) fail("source-unavailable");
      const opened = response.body.map((row) => openedItem(row, observed, items));
      if (new Set(opened.map((item) => item.number)).size !== opened.length)
        fail("source-unavailable");
      const more =
        response.link !== null &&
        response.link.split(",").some((link) => /;\s*rel="next"\s*$/.test(link));
      await check();
      return {
        kind: "opened-items",
        accountId: request.accountId,
        repository: observed,
        items: opened,
        atLimit: opened.length >= size || more,
      };
    }
    const url = new URL(`${path}/actions/runs`, "https://api.github.com");
    url.searchParams.set("status", "completed");
    url.searchParams.set("per_page", "100");
    url.searchParams.set("page", String(request.page));
    if (request.branch !== undefined) url.searchParams.set("branch", request.branch);
    const response = await get(url);
    if (
      !object(response.body) ||
      !Array.isArray(response.body.workflow_runs) ||
      response.body.workflow_runs.length > 100 ||
      typeof response.body.total_count !== "number" ||
      !Number.isSafeInteger(response.body.total_count) ||
      response.body.total_count < response.body.workflow_runs.length
    )
      fail("source-unavailable");
    const runs: GithubActionsCompletedRun[] = [];
    const seen = new Set<string>();
    for (const row of response.body.workflow_runs) {
      if (
        !object(row) ||
        !ID(row.id) ||
        !ID(row.run_attempt) ||
        !ID(row.workflow_id) ||
        row.status !== "completed" ||
        !text(row.conclusion, 64) ||
        !/^[a-z_]+$/.test(row.conclusion) ||
        typeof row.head_sha !== "string" ||
        !SHA.test(row.head_sha) ||
        (row.head_branch !== null &&
          row.head_branch !== undefined &&
          !text(row.head_branch, 256)) ||
        !timestamp(row.created_at) ||
        !timestamp(row.updated_at) ||
        !object(row.repository) ||
        row.repository.id !== observed.id ||
        row.repository.node_id !== observed.nodeId ||
        typeof row.html_url !== "string" ||
        row.html_url !==
          `https://github.com/${observed.owner}/${observed.name}/actions/runs/${row.id}` ||
        seen.has(`${row.id}:${row.run_attempt}`)
      )
        fail("source-unavailable");
      seen.add(`${row.id}:${row.run_attempt}`);
      if (request.workflowId !== undefined && row.workflow_id !== request.workflowId) continue;
      if (request.branch !== undefined && row.head_branch !== request.branch)
        fail("source-unavailable");
      runs.push({
        id: row.id,
        attempt: row.run_attempt,
        workflowId: row.workflow_id,
        headSha: row.head_sha,
        ...(typeof row.head_branch === "string" ? { branch: row.head_branch } : {}),
        conclusion: row.conclusion,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        url: row.html_url,
      });
    }
    let nextPage: number | undefined;
    if (response.link !== null)
      for (const link of response.link.split(",")) {
        const match = /^\s*<([^>]+)>;\s*rel="([a-z]+)"\s*$/.exec(link);
        if (match === null) fail("source-unavailable");
        if (match[2] !== "next") continue;
        const address = match[1];
        if (address === undefined) fail("source-unavailable");
        const next = new URL(address);
        const expected = new URL(url);
        expected.searchParams.set("page", String(request.page + 1));
        if (
          next.origin !== expected.origin ||
          next.pathname !== expected.pathname ||
          next.username ||
          next.password ||
          next.hash ||
          [...next.searchParams].length !== [...expected.searchParams].length ||
          [...expected.searchParams].some(
            ([key, value]) =>
              next.searchParams.getAll(key).length !== 1 || next.searchParams.get(key) !== value,
          )
        )
          fail("source-unavailable");
        nextPage = request.page + 1;
      }
    if (response.body.total_count > request.page * 100 && nextPage === undefined)
      fail("source-unavailable");
    await check();
    return {
      kind: "page",
      accountId: request.accountId,
      repository: observed,
      runs,
      totalCount: response.body.total_count,
      ...(nextPage === undefined ? {} : { nextPage }),
    };
  } catch (error) {
    return error instanceof ReadFailure
      ? error.result
      : { kind: "refused", reason: "source-unavailable" };
  }
}

/** Strict result decoding prevents a broker/transport response from exposing extra fields. */
export function decodeGithubActionsSourceResult(
  value: unknown,
): GithubActionsSourceResult | undefined {
  if (!object(value)) return undefined;
  if (value.kind === "refused") {
    const reasons = [
      "invalid-request",
      "connection-unavailable",
      "account-changed",
      "repository-changed",
      "permission-denied",
      "rate-limited",
      "source-unavailable",
    ] as const;
    const reason = reasons.find((candidate) => candidate === value.reason);
    if (
      reason === undefined ||
      !keys(value, ["kind", "reason", "retryAfterSeconds"]) ||
      (value.retryAfterSeconds !== undefined &&
        (!ID(value.retryAfterSeconds) || value.retryAfterSeconds > 86400))
    )
      return undefined;
    return {
      kind: "refused",
      reason,
      ...(value.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: value.retryAfterSeconds }),
    };
  }
  const selected = repository(value.repository);
  if (
    selected === undefined ||
    typeof value.accountId !== "string" ||
    !/^[1-9]\d{0,15}$/.test(value.accountId) ||
    !ID(Number(value.accountId))
  )
    return undefined;
  if (value.kind === "repository" && keys(value, ["kind", "accountId", "repository"]))
    return { kind: "repository", accountId: value.accountId, repository: selected };
  if (value.kind === "opened-items") {
    if (
      !keys(value, ["kind", "accountId", "repository", "items", "atLimit"]) ||
      typeof value.atLimit !== "boolean" ||
      !Array.isArray(value.items) ||
      value.items.length > GITHUB_OPENED_ITEMS_PAGE_SIZE.issues
    )
      return undefined;
    const items: GithubOpenedItem[] = [];
    for (const row of value.items) {
      const item = decodeOpenedItem(row, selected);
      if (item === undefined || items.some((other) => other.number === item.number))
        return undefined;
      items.push(item);
    }
    return {
      kind: "opened-items",
      accountId: value.accountId,
      repository: selected,
      items,
      atLimit: value.atLimit,
    };
  }
  if (
    value.kind !== "page" ||
    !keys(value, ["kind", "accountId", "repository", "runs", "totalCount", "nextPage"]) ||
    !Array.isArray(value.runs) ||
    value.runs.length > 100 ||
    typeof value.totalCount !== "number" ||
    !Number.isSafeInteger(value.totalCount) ||
    value.totalCount < value.runs.length ||
    (value.nextPage !== undefined && (!ID(value.nextPage) || value.nextPage > 6))
  )
    return undefined;
  const runs: GithubActionsCompletedRun[] = [];
  for (const row of value.runs) {
    if (
      !object(row) ||
      !keys(row, [
        "id",
        "attempt",
        "workflowId",
        "headSha",
        "branch",
        "conclusion",
        "createdAt",
        "updatedAt",
        "url",
      ]) ||
      !ID(row.id) ||
      !ID(row.attempt) ||
      !ID(row.workflowId) ||
      typeof row.headSha !== "string" ||
      !SHA.test(row.headSha) ||
      (row.branch !== undefined && !text(row.branch, 256)) ||
      !text(row.conclusion, 64) ||
      !/^[a-z_]+$/.test(row.conclusion) ||
      !timestamp(row.createdAt) ||
      !timestamp(row.updatedAt) ||
      typeof row.url !== "string" ||
      row.url !== `https://github.com/${selected.owner}/${selected.name}/actions/runs/${row.id}`
    )
      return undefined;
    runs.push({
      id: row.id,
      attempt: row.attempt,
      workflowId: row.workflowId,
      headSha: row.headSha,
      ...(row.branch === undefined ? {} : { branch: row.branch }),
      conclusion: row.conclusion,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      url: row.url,
    });
  }
  return {
    kind: "page",
    accountId: value.accountId,
    repository: selected,
    runs,
    totalCount: value.totalCount,
    ...(value.nextPage === undefined ? {} : { nextPage: value.nextPage }),
  };
}

function decodeOpenedItem(
  row: unknown,
  selected: GithubActionsRepository,
): GithubOpenedItem | undefined {
  const pullFields = ["draft", "baseBranch", "headBranch", "headInRepository"];
  const common = [
    "number",
    "pullRequest",
    "open",
    "title",
    "author",
    "labels",
    "createdAt",
    "url",
    "body",
    "bodyTruncated",
  ];
  if (
    !object(row) ||
    !ID(row.number) ||
    typeof row.pullRequest !== "boolean" ||
    typeof row.open !== "boolean" ||
    !cleanLineValid(row.title, OPENED_TITLE_MAX) ||
    !cleanLineValid(row.author, OPENED_LOGIN_MAX) ||
    !Array.isArray(row.labels) ||
    !row.labels.every((label) => cleanLineValid(label, OPENED_LABEL_MAX) && label !== "") ||
    !timestamp(row.createdAt) ||
    row.url !== openedItemUrl(selected, row.number, row.pullRequest) ||
    !cleanBodyValid(row.body) ||
    typeof row.bodyTruncated !== "boolean" ||
    !keys(row, row.pullRequest ? [...common, ...pullFields] : common)
  )
    return undefined;
  const item: GithubOpenedItem = {
    number: row.number,
    pullRequest: row.pullRequest,
    open: row.open,
    title: row.title,
    author: row.author,
    labels: row.labels.filter((label): label is string => typeof label === "string"),
    createdAt: row.createdAt,
    url: row.url,
    body: row.body,
    bodyTruncated: row.bodyTruncated,
  };
  if (row.draft === undefined && row.baseBranch === undefined) return item;
  if (
    typeof row.draft !== "boolean" ||
    !text(row.baseBranch, 256) ||
    !text(row.headBranch, 256) ||
    typeof row.headInRepository !== "boolean"
  )
    return undefined;
  return {
    ...item,
    draft: row.draft,
    baseBranch: row.baseBranch,
    headBranch: row.headBranch,
    headInRepository: row.headInRepository,
  };
}
