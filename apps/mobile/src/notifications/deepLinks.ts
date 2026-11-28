export interface MobileDeepLinkTarget {
  readonly hostId: string;
  readonly threadId: string;
  readonly mode?: "chat" | "work" | "code";
}

/**
 * A computer whose held moves, or new devices, a tapped notification asks the
 * phone to show. Both open the Computers screen, whose lists read each
 * computer themselves.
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

function octantLinkSegments(url: string): ReadonlyArray<string> | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "octant:") return undefined;
  // `octant://hosts/<id>/threads/...` puts "hosts" in hostname; absolute-path
  // forms (`octant:///hosts/...`) keep the full path in pathname.
  return [
    ...(parsed.hostname.length > 0 ? [parsed.hostname] : []),
    ...parsed.pathname.replace(/^\/+/, "").split("/"),
  ].filter(Boolean);
}

/**
 * Parse `octant://hosts/{hostId}/threads/{threadId}` and optional mode
 * `octant://hosts/{hostId}/threads/{mode}/{threadId}`.
 */
export function parseMobileThreadDeepLink(url: string): MobileDeepLinkTarget | undefined {
  const pathSegments = octantLinkSegments(url);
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
 * Parse `octant://hosts/{hostId}/moves`, the link a notification that a move
 * waits for this phone opens. It names no thread: the Computers screen's
 * Moves waiting for you list reads what waits from each computer itself.
 */
export function parseMobileMovesDeepLink(url: string): MobileComputersDeepLinkTarget | undefined {
  const pathSegments = octantLinkSegments(url);
  if (pathSegments === undefined || pathSegments.length !== 3) return undefined;
  const [hosts, hostId, moves] = pathSegments;
  if (hosts !== "hosts" || moves !== "moves") return undefined;
  if (hostId === undefined || hostId.length === 0) return undefined;
  return { hostId };
}

/**
 * Parse `octant://hosts/{hostId}/new-devices`, the link a notification that a
 * new device joined or paired opens. It names no device: the Computers screen's
 * New devices list reads each computer's alerts itself.
 */
export function parseMobileNewDevicesDeepLink(
  url: string,
): MobileComputersDeepLinkTarget | undefined {
  const pathSegments = octantLinkSegments(url);
  if (pathSegments === undefined || pathSegments.length !== 3) return undefined;
  const [hosts, hostId, newDevices] = pathSegments;
  if (hosts !== "hosts" || newDevices !== "new-devices") return undefined;
  if (hostId === undefined || hostId.length === 0) return undefined;
  return { hostId };
}

export function buildMobileMovesDeepLink(hostId: string): string {
  return `octant://hosts/${hostId}/moves`;
}

export function buildMobileThreadDeepLink(target: MobileDeepLinkTarget): string {
  if (target.mode === undefined) {
    return `octant://hosts/${target.hostId}/threads/${target.threadId}`;
  }
  return `octant://hosts/${target.hostId}/threads/${target.mode}/${target.threadId}`;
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
  const segments = octantLinkSegments(url);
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
