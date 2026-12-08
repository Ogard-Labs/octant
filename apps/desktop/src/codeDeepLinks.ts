/** The modes a New thread link or a thread link may name. */
export type LinkMode = "code" | "work" | "chat";

/** A repository a link names: `owner/name` on github.com, or `host/owner/name`. */
export type LinkedRepository = Readonly<{ host: string; owner: string; name: string }>;

export type CodeDeepLink =
  | Readonly<{ kind: "project"; projectId: string }>
  | Readonly<{ kind: "thread"; mode: LinkMode; threadId: string; prompt?: string }>
  | Readonly<{
      kind: "file";
      threadId: string;
      checkoutId: string;
      fileId: string;
      relativePath: string;
      line: number;
      column: number;
    }>
  | Readonly<{ kind: "diff"; threadId: string; checkoutId: string }>
  | Readonly<{ kind: "test"; threadId: string; testRunId: string }>
  | Readonly<{
      kind: "new-thread";
      mode: LinkMode;
      projectId?: string;
      repo?: LinkedRepository;
      prompt?: string;
      provider?: string;
      model?: string;
      branch?: string;
      checkoutId?: string;
    }>
  | Readonly<{
      kind: "pull-request";
      repo: LinkedRepository;
      number: number;
      prompt?: string;
      provider?: string;
      model?: string;
    }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const REPOSITORY_NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const PROVIDER_KIND = /^[a-z0-9][a-z0-9-]{0,63}$/;

function isLinkMode(value: string): value is LinkMode {
  return value === "code" || value === "work" || value === "chat";
}

/**
 * The longest link Octant takes. It is the bound a launch argument already
 * has (`resolvePackagedDesktopLaunch`), so a link behaves the same whether or
 * not it starts the app; it is not a separate cap on the prompt.
 */
export const MAX_DEEP_LINK_LENGTH = 16_384;

export function parseCodeDeepLink(input: string, scheme = "octant"): CodeDeepLink {
  try {
    if (input.length > MAX_DEEP_LINK_LENGTH) return invalid();
    const queryAt = input.indexOf("?");
    // An encoded backslash is refused in the route; a prompt may hold one.
    if (/%5c/i.test(queryAt === -1 ? input : input.slice(0, queryAt))) return invalid();
    const url = new URL(input);
    if (url.protocol !== `${scheme}:` || url.username || url.password || url.port || url.hash) {
      return invalid();
    }
    const mode = url.hostname;
    if (!isLinkMode(mode)) return invalid();
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments[0] === "new" && segments.length === 1) return newThread(url, mode);
    if (segments[0] === "thread" && segments.length === 2) {
      const query = readQuery(url, ["prompt"]);
      return {
        kind: "thread",
        mode,
        threadId: uuid(segments[1]),
        ...(query.prompt === undefined ? {} : { prompt: query.prompt }),
      };
    }
    if (mode !== "code") return invalid();
    if (segments[0] === "pull" && segments.length === 1) {
      const query = readQuery(url, ["repo", "number", "prompt", "provider", "model"]);
      if (query.repo === undefined || query.number === undefined) return invalid();
      return {
        kind: "pull-request",
        repo: repository(query.repo),
        number: positive(query.number),
        ...promptChoices(query),
      };
    }
    if (segments[0] === "project" && segments.length === 2 && noQuery(url)) {
      return { kind: "project", projectId: uuid(segments[1]) };
    }
    if (segments[0] === "diff" && segments.length === 3 && noQuery(url)) {
      return { kind: "diff", threadId: uuid(segments[1]), checkoutId: uuid(segments[2]) };
    }
    if (segments[0] === "test" && segments.length === 3 && noQuery(url)) {
      return { kind: "test", threadId: uuid(segments[1]), testRunId: uuid(segments[2]) };
    }
    if (segments[0] === "file" && segments.length === 4) {
      exactQuery(url, ["path", "line", "column"]);
      return {
        kind: "file",
        threadId: uuid(segments[1]),
        checkoutId: uuid(segments[2]),
        fileId: uuid(segments[3]),
        relativePath: relativePath(url.searchParams.get("path")),
        line: positive(url.searchParams.get("line")),
        column: positive(url.searchParams.get("column")),
      };
    }
  } catch {
    return invalid();
  }
  return invalid();
}

function newThread(url: URL, mode: LinkMode): CodeDeepLink {
  const code = mode === "code";
  const query = readQuery(
    url,
    code
      ? ["projectId", "repo", "prompt", "provider", "model", "branch", "checkoutId"]
      : ["projectId", "prompt", "provider", "model"],
  );
  if (query.projectId !== undefined && query.repo !== undefined) return invalid();
  return {
    kind: "new-thread",
    mode,
    ...(query.projectId === undefined ? {} : { projectId: uuid(query.projectId) }),
    ...(query.repo === undefined ? {} : { repo: repository(query.repo) }),
    ...promptChoices(query),
    ...(query.branch === undefined ? {} : { branch: query.branch }),
    ...(query.checkoutId === undefined ? {} : { checkoutId: uuid(query.checkoutId) }),
  };
}

function promptChoices(
  query: Readonly<Record<string, string>>,
): Readonly<{ prompt?: string; provider?: string; model?: string }> {
  if (query.provider !== undefined && !PROVIDER_KIND.test(query.provider)) return invalid();
  return {
    ...(query.prompt === undefined ? {} : { prompt: query.prompt }),
    ...(query.provider === undefined ? {} : { provider: query.provider }),
    ...(query.model === undefined ? {} : { model: query.model }),
  };
}

/**
 * The link's keys, each at most once, from the allowed list, with a value
 * that is not empty and holds no NUL. Any other key (a level, an access mode)
 * makes the whole link invalid.
 */
function readQuery(url: URL, allowed: ReadonlyArray<string>): Readonly<Record<string, string>> {
  const values: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    if (!allowed.includes(key) || key in values || value.length === 0 || value.includes("\0")) {
      return invalid();
    }
    values[key] = value;
  }
  return values;
}

function repository(value: string): LinkedRepository {
  const parts = value.split("/");
  const [host, owner, name] = parts.length === 2 ? ["github.com", ...parts] : parts;
  if (
    parts.length < 2 ||
    parts.length > 3 ||
    host === undefined ||
    owner === undefined ||
    name === undefined ||
    !HOST.test(host) ||
    !OWNER.test(owner) ||
    !REPOSITORY_NAME.test(name)
  ) {
    return invalid();
  }
  return { host, owner, name };
}

function uuid(value: string | null | undefined): string {
  if (value === null || value === undefined || !UUID.test(value)) return invalid();
  return value.toLowerCase();
}

function positive(value: string | null): number {
  if (value === null || !/^[1-9][0-9]*$/.test(value)) return invalid();
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return invalid();
  return parsed;
}

function relativePath(value: string | null): string {
  if (
    value === null ||
    value.length === 0 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value
      .split("/")
      .some((component) => component === "" || component === "." || component === "..")
  )
    return invalid();
  return value;
}

function noQuery(url: URL): boolean {
  if ([...url.searchParams].length > 0) return invalid();
  return true;
}

function exactQuery(url: URL, keys: ReadonlyArray<string>): void {
  const actual = [...url.searchParams.keys()];
  if (actual.length !== keys.length || actual.some((key, index) => key !== keys[index])) invalid();
}

function invalid(): never {
  throw new TypeError("Octant rejected an invalid Code deep link.");
}
