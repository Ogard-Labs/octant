import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { cleanLinkedPrompt } from "@octant/domain/linked-prompt-policy";

/**
 * What a notification action asks the opened thread to look at. Opening only
 * moves attention: the card is not answered and nothing is sent, so the
 * ordinary session and biometric gate still decide every action.
 */
export type MobileThreadFocus = "card" | "composer";

export interface MobileDeepLinkTarget {
  readonly hostId: string;
  readonly threadId: string;
  readonly mode?: ThreadRoute;
  readonly focus?: MobileThreadFocus | "snooze";
}

/**
 * A prompt link (`octant://{chat|work|code}/new?prompt=...`) that pre-fills
 * the New thread composer after the normal vault gate. Never auto-sends.
 */
export interface MobilePromptLinkTarget {
  readonly mode: ThreadRoute;
  readonly prompt: string;
  readonly removedHiddenChars: number;
  readonly projectId?: string | undefined;
  readonly repo?: string | undefined;
  readonly branch?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
}

/**
 * A computer whose new devices a tapped notification asks the phone to show.
 * Opens the Computers screen, whose list reads each computer itself.
 */
export interface MobileComputersDeepLinkTarget {
  readonly hostId: string;
}

/**
 * App-icon Quick Actions, widget destinations and the grouped alert.
 * Strictly navigation — never auto-sends or mutates — and
 * always lands behind the normal vault and session gate.
 */
export type MobileQuickActionTarget =
  | "new-thread"
  | "inbox"
  | "threads"
  | "notifications"
  | "usage"
  | "projects"
  | "activity"
  | { readonly viewId: string };

function octantLinkSegments(
  url: string,
  allowNightly = false,
): { readonly parsed: URL; readonly segments: ReadonlyArray<string> } | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const protocolOk =
    parsed.protocol === "octant:" || (allowNightly && parsed.protocol === "octant-nightly:");
  if (!protocolOk) return undefined;
  // `octant://hosts/<id>/threads/...` puts "hosts" in hostname; absolute-path
  // forms (`octant:///hosts/...`) keep the full path in pathname.
  const segments = [
    ...(parsed.hostname.length > 0 ? [parsed.hostname] : []),
    ...parsed.pathname.replace(/^\/+/, "").split("/"),
  ].filter(Boolean);
  return { parsed, segments };
}

/**
 * Parse `octant://hosts/{hostId}/threads/{threadId}` and optional mode
 * `octant://hosts/{hostId}/threads/{mode}/{threadId}`.
 */
export function parseMobileThreadDeepLink(url: string): MobileDeepLinkTarget | undefined {
  const link = octantLinkSegments(url);
  const pathSegments = link?.segments;
  if (link === undefined || pathSegments === undefined) return undefined;
  const requested = link.parsed.searchParams.get("focus");
  const focus: Pick<MobileDeepLinkTarget, "focus"> =
    requested === "card" || requested === "composer" || requested === "snooze"
      ? { focus: requested }
      : {};
  // hosts/<hostId>/threads/<threadId>
  // hosts/<hostId>/threads/<mode>/<threadId>
  if (pathSegments[0] !== "hosts" || pathSegments[2] !== "threads") return undefined;
  const hostId = pathSegments[1];
  if (hostId === undefined || hostId.length === 0) return undefined;
  if (pathSegments.length === 4) {
    const threadId = pathSegments[3];
    if (threadId === undefined || threadId.length === 0) return undefined;
    return { hostId, threadId, ...focus };
  }
  if (pathSegments.length === 5) {
    const mode = pathSegments[3];
    const threadId = pathSegments[4];
    if (threadId === undefined || threadId.length === 0) return undefined;
    if (
      mode !== THREAD_ROUTE.text &&
      mode !== THREAD_ROUTE.folder &&
      mode !== THREAD_ROUTE.checkout
    )
      return undefined;
    return { hostId, threadId, mode, ...focus };
  }
  return undefined;
}

/**
 * Parse `octant://hosts/{hostId}/new-devices`, the link a notification that a
 * new device joined or paired opens. It names no device: the Computers screen's
 * New devices list reads each computer's alerts itself.
 */
export function parseMobileNewDevicesDeepLink(
  url: string,
): MobileComputersDeepLinkTarget | undefined {
  const pathSegments = octantLinkSegments(url)?.segments;
  if (pathSegments === undefined || pathSegments.length !== 3) return undefined;
  const [hosts, hostId, newDevices] = pathSegments;
  if (hosts !== "hosts" || newDevices !== "new-devices") return undefined;
  if (hostId === undefined || hostId.length === 0) return undefined;
  return { hostId };
}

export function buildMobileThreadDeepLink(target: MobileDeepLinkTarget): string {
  const query = target.focus === undefined ? "" : `?focus=${target.focus}`;
  if (target.mode === undefined) {
    return `octant://hosts/${target.hostId}/threads/${target.threadId}${query}`;
  }
  return `octant://hosts/${target.hostId}/threads/${target.mode}/${target.threadId}${query}`;
}

const MAX_PROMPT_DEEP_LINK_LENGTH = 16_384;
const PROMPT_LINK_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROMPT_LINK_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const PROMPT_LINK_REPO_NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const PROMPT_LINK_HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const PROMPT_LINK_PROVIDER = /^[a-z0-9][a-z0-9-]{0,63}$/;

function validPromptRepository(value: string): string | undefined {
  const parts = value.split("/");
  const [host, owner, name] = parts.length === 2 ? ["github.com", ...parts] : parts;
  if (
    parts.length < 2 ||
    parts.length > 3 ||
    host === undefined ||
    owner === undefined ||
    name === undefined ||
    !PROMPT_LINK_HOST.test(host) ||
    !PROMPT_LINK_OWNER.test(owner) ||
    !PROMPT_LINK_REPO_NAME.test(name)
  ) {
    return undefined;
  }
  return parts.length === 2 ? `${owner}/${name}` : `${host}/${owner}/${name}`;
}

/**
 * Parse `octant://{chat|work|code}/new?prompt=...` (or `octant-nightly://`).
 * Enforces the documented link validation rules (`docs/design/workspace.md`):
 * - full link length <= 16,384 characters, no encoded backslashes in the route,
 *   and no credentials, port, or fragment;
 * - closed set of query keys per mode, each appearing at most once with a
 *   non-empty value containing no NUL;
 * - cleans hidden/control characters via `cleanLinkedPrompt` and refuses a
 *   prompt that held only hidden characters.
 * Never auto-sends; always lands in the New thread composer for review.
 */
export function parseMobilePromptDeepLink(url: string): MobilePromptLinkTarget | undefined {
  if (url.length > MAX_PROMPT_DEEP_LINK_LENGTH) return undefined;
  const queryAt = url.indexOf("?");
  if (/%5c/i.test(queryAt === -1 ? url : url.slice(0, queryAt))) return undefined;
  const link = octantLinkSegments(url, true);
  if (link === undefined || link.segments.length !== 2) return undefined;
  const { parsed } = link;
  if (parsed.username || parsed.password || parsed.port || parsed.hash) return undefined;
  const [mode, action] = link.segments;
  if (
    (mode !== THREAD_ROUTE.text &&
      mode !== THREAD_ROUTE.folder &&
      mode !== THREAD_ROUTE.checkout) ||
    action !== "new"
  ) {
    return undefined;
  }
  const allowedKeys: ReadonlyArray<string> =
    mode === THREAD_ROUTE.checkout
      ? ["projectId", "repo", "prompt", "provider", "model", "branch"]
      : ["projectId", "prompt", "provider", "model"];
  const values: Record<string, string> = {};
  for (const [key, value] of parsed.searchParams) {
    if (
      !allowedKeys.includes(key) ||
      Object.hasOwn(values, key) ||
      value.length === 0 ||
      value.includes("\0")
    ) {
      return undefined;
    }
    values[key] = value;
  }
  if (values.projectId !== undefined && values.repo !== undefined) return undefined;
  let projectId: string | undefined;
  if (values.projectId !== undefined) {
    if (!PROMPT_LINK_UUID.test(values.projectId)) return undefined;
    projectId = values.projectId.toLowerCase();
  }
  let repo: string | undefined;
  if (values.repo !== undefined) {
    repo = validPromptRepository(values.repo);
    if (repo === undefined) return undefined;
  }
  if (values.provider !== undefined && !PROMPT_LINK_PROVIDER.test(values.provider)) {
    return undefined;
  }
  const cleaned = cleanLinkedPrompt(values.prompt ?? "");
  if (values.prompt !== undefined && cleaned.text.trim().length === 0 && cleaned.removed > 0) {
    return undefined;
  }
  return {
    mode,
    prompt: cleaned.text,
    removedHiddenChars: cleaned.removed,
    ...(projectId === undefined ? {} : { projectId }),
    ...(repo === undefined ? {} : { repo }),
    ...(values.branch === undefined ? {} : { branch: values.branch }),
    ...(values.provider === undefined ? {} : { provider: values.provider }),
    ...(values.model === undefined ? {} : { model: values.model }),
  };
}

/** Builds a shareable `octant://{mode}/new?...` prompt link. */
export function buildMobilePromptDeepLink(input: {
  readonly mode: ThreadRoute;
  readonly prompt: string;
  readonly projectId?: string | undefined;
  readonly repo?: string | undefined;
  readonly branch?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
}): string {
  const params = new URLSearchParams();
  if (input.prompt.length > 0) params.set("prompt", input.prompt);
  if (input.projectId !== undefined && input.projectId.length > 0) {
    params.set("projectId", input.projectId);
  }
  if (input.repo !== undefined && input.repo.length > 0) params.set("repo", input.repo);
  if (
    input.mode === THREAD_ROUTE.checkout &&
    input.branch !== undefined &&
    input.branch.length > 0
  ) {
    params.set("branch", input.branch);
  }
  if (input.provider !== undefined && input.provider.length > 0) {
    params.set("provider", input.provider);
  }
  if (input.model !== undefined && input.model.length > 0) params.set("model", input.model);
  const query = params.toString();
  return query.length === 0 ? `octant://${input.mode}/new` : `octant://${input.mode}/new?${query}`;
}

/**
 * Parse bare app destinations. Rejects extra path segments or query params
 * so a quick action can never carry prompt text or trigger a mutation.
 */
export function parseMobileQuickActionDeepLink(url: string): MobileQuickActionTarget | undefined {
  const encoded = /^octant:\/\/threads\/view\/([^/?#\s]+)$/.exec(url)?.[1];
  if (encoded) {
    try {
      const viewId = decodeURIComponent(encoded);
      // Resolve the whole opaque ID against the current pairing after unlock.
      if (/^[^:\s]+:.+$/.test(viewId) && !viewId.includes(String.fromCharCode(0)))
        return { viewId };
    } catch {
      return undefined;
    }
    return undefined;
  }
  if (url === "octant://activity") return "activity";
  if (url === "octant://projects") return "projects";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "octant:" || parsed.search.length > 0 || parsed.hash.length > 0) {
    return undefined;
  }
  const segments = octantLinkSegments(url)?.segments;
  if (segments === undefined || segments.length !== 1) return undefined;
  const target = segments[0];
  // A previously pinned shortcut opens the same empty draft after upgrade.
  if (target === "new-chat") return "new-thread";
  return target === "new-thread" ||
    target === "inbox" ||
    target === "threads" ||
    target === "notifications" ||
    target === "usage"
    ? target
    : undefined;
}

export const MOBILE_SHARE_DEEP_LINK = "octant://share";

/**
 * Parse the Android share handoff link. Only bare `octant://share` with no
 * path, query, or fragment is accepted, so no outside link can name a file
 * or inject parameters into the staging reader.
 */
export function parseMobileShareDeepLink(url: string): boolean {
  return url === MOBILE_SHARE_DEEP_LINK;
}
