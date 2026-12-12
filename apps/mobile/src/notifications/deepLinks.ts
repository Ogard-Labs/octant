import { cleanLinkedPrompt } from "@octant/domain/linked-prompt-policy";

export interface MobileDeepLinkTarget {
  readonly hostId: string;
  readonly threadId: string;
  readonly mode?: "chat" | "work" | "code";
}

/**
 * A prompt link (`octant://{chat|work|code}/new?prompt=...`) that pre-fills
 * the New thread composer after the normal vault gate. Never auto-sends.
 */
export interface MobilePromptLinkTarget {
  readonly mode: "chat" | "work" | "code";
  readonly prompt: string;
  readonly removedHiddenChars: number;
  readonly projectId?: string | undefined;
  readonly repo?: string | undefined;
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
 * App-icon Quick Actions (iOS UIApplicationShortcutItems and Android
 * shortcuts.xml). Strictly navigation — never auto-sends or mutates — and
 * always lands behind the normal vault and session gate.
 */
export type MobileQuickActionTarget = "new-chat" | "inbox";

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
  const pathSegments = octantLinkSegments(url)?.segments;
  if (pathSegments === undefined) return undefined;
  // hosts/<hostId>/threads/<threadId>
  // hosts/<hostId>/threads/<mode>/<threadId>
  if (pathSegments[0] !== "hosts" || pathSegments[2] !== "threads") return undefined;
  const hostId = pathSegments[1];
  if (hostId === undefined || hostId.length === 0) return undefined;
  if (pathSegments.length === 4) {
    const threadId = pathSegments[3];
    if (threadId === undefined || threadId.length === 0) return undefined;
    return { hostId, threadId };
  }
  if (pathSegments.length === 5) {
    const mode = pathSegments[3];
    const threadId = pathSegments[4];
    if (threadId === undefined || threadId.length === 0) return undefined;
    if (mode !== "chat" && mode !== "work" && mode !== "code") return undefined;
    return { hostId, threadId, mode };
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
  if (target.mode === undefined) {
    return `octant://hosts/${target.hostId}/threads/${target.threadId}`;
  }
  return `octant://hosts/${target.hostId}/threads/${target.mode}/${target.threadId}`;
}

const MAX_PROMPT_LINK_CHARS = 16_000;

function trimmedParam(params: URLSearchParams, name: string): string | undefined {
  const raw = params.get(name)?.trim();
  return raw !== undefined && raw.length > 0 ? raw : undefined;
}

/**
 * Parse `octant://{chat|work|code}/new?prompt=...` (or `octant-nightly://`).
 * Cleans hidden/control characters from the prompt via `cleanLinkedPrompt`.
 * Never auto-sends; always lands in the New thread composer for review.
 */
export function parseMobilePromptDeepLink(url: string): MobilePromptLinkTarget | undefined {
  const link = octantLinkSegments(url, true);
  if (link === undefined || link.segments.length !== 2) return undefined;
  const [mode, action] = link.segments;
  if ((mode !== "chat" && mode !== "work" && mode !== "code") || action !== "new") {
    return undefined;
  }
  const rawPrompt = link.parsed.searchParams.get("prompt") ?? "";
  if (rawPrompt.length > MAX_PROMPT_LINK_CHARS) return undefined;
  const cleaned = cleanLinkedPrompt(rawPrompt);
  const projectId = trimmedParam(link.parsed.searchParams, "projectId");
  const repo = trimmedParam(link.parsed.searchParams, "repo");
  const provider = trimmedParam(link.parsed.searchParams, "provider");
  const model = trimmedParam(link.parsed.searchParams, "model");
  return {
    mode,
    prompt: cleaned.text,
    removedHiddenChars: cleaned.removed,
    ...(projectId === undefined ? {} : { projectId }),
    ...(repo === undefined ? {} : { repo }),
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
  };
}

/** Builds a shareable `octant://{mode}/new?...` prompt link. */
export function buildMobilePromptDeepLink(input: {
  readonly mode: "chat" | "work" | "code";
  readonly prompt: string;
  readonly projectId?: string | undefined;
  readonly repo?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
}): string {
  const params = new URLSearchParams();
  if (input.prompt.length > 0) params.set("prompt", input.prompt);
  if (input.projectId !== undefined && input.projectId.length > 0) {
    params.set("projectId", input.projectId);
  }
  if (input.repo !== undefined && input.repo.length > 0) params.set("repo", input.repo);
  if (input.provider !== undefined && input.provider.length > 0) {
    params.set("provider", input.provider);
  }
  if (input.model !== undefined && input.model.length > 0) params.set("model", input.model);
  const query = params.toString();
  return query.length === 0 ? `octant://${input.mode}/new` : `octant://${input.mode}/new?${query}`;
}

/**
 * Parse `octant://new-chat` or `octant://inbox`, the Home Screen quick-action
 * and widget fallback links. Rejects any extra path segments or query params
 * so a quick action can never carry prompt text or trigger a mutation.
 */
export function parseMobileQuickActionDeepLink(url: string): MobileQuickActionTarget | undefined {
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
  return target === "new-chat" || target === "inbox" ? target : undefined;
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
