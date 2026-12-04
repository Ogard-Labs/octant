import type {
  BrowserActionKind,
  BrowserActionRequest,
  BrowserContextPolicy,
  BrowserContextRecord,
  ToolActionAuthority,
} from "@octant/contracts";
import {
  ANY_BROWSER_ORIGIN,
  BROWSER_RESIZE_BOUNDS,
  DEFAULT_BROWSER_WAIT_MS,
  MAX_BROWSER_WAIT_MS,
  sameToolActionAuthority,
} from "@octant/contracts";

export type BrowserPolicyDecision =
  | { readonly kind: "allowed" }
  | { readonly kind: "denied"; readonly reason: string };

export function evaluateBrowserAction(
  request: BrowserActionRequest,
  context: BrowserContextRecord,
  granted: ToolActionAuthority,
): BrowserPolicyDecision {
  if (!sameToolActionAuthority(request.authority, context.authority)) {
    return { kind: "denied", reason: "Action authority does not match context authority." };
  }
  if (!sameToolActionAuthority(request.authority, granted)) {
    return { kind: "denied", reason: "Action authority does not match granted authority." };
  }
  if (request.contextId !== context.contextId) {
    return { kind: "denied", reason: "Action targets a different browser context." };
  }
  if (request.actionId !== context.actionId) {
    return {
      kind: "denied",
      reason: "Action identity does not match the owning browser context.",
    };
  }
  if (request.correlationId !== context.correlationId) {
    return {
      kind: "denied",
      reason: "Action correlation does not match the owning browser context.",
    };
  }
  if (context.state !== "active") {
    return { kind: "denied", reason: `Browser context is ${context.state}, not active.` };
  }
  if (request.kind === "click") {
    const targetCount =
      (request.target !== undefined ? 1 : 0) +
      (request.point !== undefined ? 1 : 0) +
      (request.pixelPoint !== undefined ? 1 : 0);
    if (targetCount !== 1) {
      return {
        kind: "denied",
        reason:
          "Click action requires exactly one selector, pixel point, or normalized viewport point.",
      };
    }
  }
  if (request.kind === "press") {
    if (request.value === undefined || parseBrowserKeyChord(request.value) === undefined) {
      return {
        kind: "denied",
        reason: "Press action requires a supported browser key or key chord.",
      };
    }
  }
  if (
    (request.kind === "hover" ||
      request.kind === "select" ||
      request.kind === "drag" ||
      request.kind === "upload") &&
    request.target === undefined
  ) {
    return { kind: "denied", reason: `A ${request.kind} action requires an element.` };
  }
  if (
    request.kind === "select" &&
    request.value === undefined &&
    (request.values === undefined || request.values.length === 0)
  ) {
    return { kind: "denied", reason: "Select action requires the option to choose." };
  }
  if (request.kind === "dialog" && request.dialog === undefined) {
    return { kind: "denied", reason: "Dialog action requires an accept or dismiss answer." };
  }
  if (request.kind === "drag" && request.destination === undefined) {
    return { kind: "denied", reason: "Drag action requires where to drop." };
  }
  if (request.kind === "upload" && (request.files === undefined || request.files.length === 0)) {
    return { kind: "denied", reason: "Upload action requires the files to send." };
  }
  if (
    (request.kind === "tab-select" || request.kind === "tab-close") &&
    request.tabId === undefined
  ) {
    return { kind: "denied", reason: `A ${request.kind} action requires a tab.` };
  }
  if ((request.kind === "audit") !== (request.auditKind !== undefined)) {
    return { kind: "denied", reason: "An audit action names which audit, and only it does." };
  }
  if (request.kind === "wait" && request.target === undefined && request.waitFor === undefined) {
    return { kind: "denied", reason: "Wait action requires an element or conditions." };
  }
  if (
    request.waitFor?.conditions.some(
      (condition) => condition.kind === "element" && condition.target === undefined,
    ) === true
  ) {
    return { kind: "denied", reason: "A wait for an element requires the element." };
  }
  if (request.kind === "resize" && request.viewport !== undefined) {
    const { width, height } = request.viewport;
    if (
      width < BROWSER_RESIZE_BOUNDS.minWidth ||
      width > BROWSER_RESIZE_BOUNDS.maxWidth ||
      height < BROWSER_RESIZE_BOUNDS.minHeight ||
      height > BROWSER_RESIZE_BOUNDS.maxHeight
    ) {
      return {
        kind: "denied",
        reason: `A page may be resized to ${String(BROWSER_RESIZE_BOUNDS.minWidth)}-${String(BROWSER_RESIZE_BOUNDS.maxWidth)} by ${String(BROWSER_RESIZE_BOUNDS.minHeight)}-${String(BROWSER_RESIZE_BOUNDS.maxHeight)} pixels.`,
      };
    }
  }
  if (request.kind === "tab-open" && request.target !== undefined) {
    // A new tab reaches its page through the same admission as a navigation.
    if (!checkOriginAllowed(request.target, context.policy)) {
      return { kind: "denied", reason: "Navigation target origin is not in the allowlist." };
    }
  }
  if (request.kind !== "scroll" && (request.deltaX !== undefined || request.deltaY !== undefined)) {
    return { kind: "denied", reason: "Scroll deltas are valid only for scroll actions." };
  }
  if (request.kind === "navigate") {
    if (request.target === undefined) {
      return { kind: "denied", reason: "Navigate action requires a target URL." };
    }
    const originAllowed = checkOriginAllowed(request.target, context.policy);
    if (!originAllowed) {
      return { kind: "denied", reason: "Navigation target origin is not in the allowlist." };
    }
  }
  return { kind: "allowed" };
}

const BROWSER_KEY_MODIFIERS = ["Control", "Alt", "Shift", "Meta"] as const;
export type BrowserKeyModifier = (typeof BROWSER_KEY_MODIFIERS)[number];

/**
 * A key, or a chord of modifiers and one key, such as `Control+A` or
 * `Meta+Shift+K`. The key is a named key, a letter, a digit, or F1 to F12;
 * each modifier appears at most once. Anything else is not a key an agent may
 * press.
 */
export function parseBrowserKeyChord(
  value: string,
): { readonly modifiers: ReadonlyArray<BrowserKeyModifier>; readonly key: string } | undefined {
  const parts = value.split("+");
  const key = parts.pop();
  if (key === undefined || parts.length > BROWSER_KEY_MODIFIERS.length) return undefined;
  const modifiers: BrowserKeyModifier[] = [];
  for (const part of parts) {
    const modifier = BROWSER_KEY_MODIFIERS.find((candidate) => candidate === part);
    if (modifier === undefined || modifiers.includes(modifier)) return undefined;
    modifiers.push(modifier);
  }
  const named = SUPPORTED_BROWSER_KEYS.has(key) || key === "Space";
  if (!named && !/^(?:[A-Za-z0-9]|F[1-9]|F1[0-2])$/.test(key)) return undefined;
  return { modifiers, key };
}

const SUPPORTED_BROWSER_KEYS = new Set([
  "Enter",
  "Tab",
  "Shift+Tab",
  "Backspace",
  "Delete",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

/** Host-observed activity; previews and refused calls never update it. */
export interface BrowserContextActivity {
  readonly lastActivityAt: number;
  readonly keptUntil?: number;
}

export function browserContextExpiresAt(
  context: BrowserContextRecord,
  activity?: BrowserContextActivity,
): number {
  return Math.max(
    (activity?.lastActivityAt ?? Date.parse(context.createdAt)) + context.policy.sessionTimeoutMs,
    activity?.keptUntil ?? 0,
  );
}

export function isContextExpired(
  context: BrowserContextRecord,
  now: number,
  activity?: BrowserContextActivity,
): boolean {
  if (context.state !== "active" && context.state !== "creating") return false;
  return now >= browserContextExpiresAt(context, activity);
}

function normalizeOrigin(value: string): string | undefined {
  try {
    return new URL(value).origin;
  } catch {
    // Try auto-prefixing https:// for bare hostnames
    try {
      return new URL(`https://${value}`).origin;
    } catch {
      return undefined;
    }
  }
}

function checkOriginAllowed(target: string, policy: BrowserContextPolicy): boolean {
  if (policy.allowedOrigins.length === 0) return false;
  const targetOrigin = normalizeOrigin(target);
  if (targetOrigin === undefined) return false;
  if (policy.allowedOrigins.includes(ANY_BROWSER_ORIGIN)) return /^https?:/.test(targetOrigin);
  return policy.allowedOrigins.some((allowed) => {
    const allowedOrigin = normalizeOrigin(allowed);
    return allowedOrigin !== undefined && allowedOrigin === targetOrigin;
  });
}

/**
 * How far a paired device reaches into the host's browser.
 *
 * Watching a page and acting inside it are one thing; deciding what page the
 * host is on is another. A companion client taps, presses, and scrolls within
 * the view the host already opened, and reads what came back. Navigating,
 * typing, and closing tabs stay with the person at the machine, so a phone can
 * never point the host's browser at a new origin or put text into a field.
 */
export function remoteBrowserActionReach(kind: BrowserActionKind): BrowserPolicyDecision {
  if (kind === "navigate") {
    return { kind: "denied", reason: "Navigating the host's browser is not a remote action." };
  }
  if (kind === "type") {
    return { kind: "denied", reason: "Typing into the host's browser is not a remote action." };
  }
  if (kind === "close-tab") {
    return { kind: "denied", reason: "Closing a host browser tab is not a remote action." };
  }
  // A recording is the agent's, around a call of its own, and a capture a
  // paired device could never read back.
  if (kind === "record-start" || kind === "record-stop") {
    return { kind: "denied", reason: "Recording the host's browser is not a remote action." };
  }
  // Choosing an option, dragging, sending a file, and changing tabs decide what
  // the page holds or shows, as typing and navigating do.
  if (
    kind === "select" ||
    kind === "drag" ||
    kind === "upload" ||
    kind === "resize" ||
    kind === "tab-open" ||
    kind === "tab-select" ||
    kind === "tab-close" ||
    kind === "dialog"
  ) {
    return { kind: "denied", reason: `A ${kind} action is not a remote action.` };
  }
  return { kind: "allowed" };
}

/**
 * Whether a page may sit at `target` under a context whose allowlist names
 * `allowedOrigins`. The allowlist is the context's whole authority, so the
 * match is by origin — with two readings a person means by one entry: a site's
 * `www.` host and its bare host are the same place, and a page an allowed
 * `http:` origin upgraded to `https:` is where it was headed anyway. Every
 * other host, and every port, stays exact. A redirect from `vg.no` to
 * `www.vg.no` used to leave the page blank with a notice to open the address
 * the person had just typed. A Private page carries the any-site entry and
 * admits every http and https address.
 */
export function originAllowed(target: string, allowedOrigins: ReadonlyArray<string>): boolean {
  const page = httpOrigin(target);
  if (page === undefined) return false;
  if (allowedOrigins.includes(ANY_BROWSER_ORIGIN)) return true;
  return allowedOrigins.some((allowed) => {
    const entry = httpOrigin(allowed);
    if (entry === undefined || entry.port !== page.port) return false;
    if (bareHost(entry.host) !== bareHost(page.host)) return false;
    return (
      entry.protocol === page.protocol || (entry.protocol === "http:" && page.protocol === "https:")
    );
  });
}

type TypedSitePolicy = Pick<BrowserContextPolicy, "allowedOrigins">;

export type TypedSiteAdmission<P extends TypedSitePolicy = BrowserContextPolicy> =
  /** The page already admits the address, or it is not an http or https one. */
  | { readonly kind: "unchanged" }
  | { readonly kind: "admitted"; readonly origin: string; readonly policy: P }
  /**
   * A page that relaxes certificate checks for every site it loads: the
   * headless Browser's page for a local server's own certificate. It holds its
   * one site and gains none, this computer's other HTTPS sites included, so no
   * other site is ever loaded with its certificate unchecked.
   */
  | { readonly kind: "refused"; readonly reason: "certificate-checks-relaxed" };

/**
 * What an address the person typed does to the page's own allowed sites
 * (maintainer decision, 2026-12-04). Typing a site the page does not admit adds
 * exactly that origin, beside the sites the page had, so the address loads in
 * the page the person is looking at; before, the page was closed and a new one
 * opened, and a second Browser tab could open on it. The agent may then act on
 * that site on that page, with the page's sign-in. Only the address typed is
 * added: a site a redirect reaches is never added here.
 *
 * `certificateChecksRelaxed` is the caller's knowledge of the Browser holding
 * the page: only the headless Browser accepts a local server's certificate by
 * ignoring certificate errors for the whole page. The desktop Browser relaxes
 * nothing for it, so its local server page admits a typed site like any page.
 */
export function admitTypedSite<P extends TypedSitePolicy>(
  policy: P,
  target: string,
  certificateChecksRelaxed: boolean,
): TypedSiteAdmission<P> {
  if (httpOrigin(target) === undefined || originAllowed(target, policy.allowedOrigins)) {
    return { kind: "unchanged" };
  }
  if (certificateChecksRelaxed) return { kind: "refused", reason: "certificate-checks-relaxed" };
  const origin = new URL(target).origin;
  return {
    kind: "admitted",
    origin,
    policy: { ...policy, allowedOrigins: [...policy.allowedOrigins, origin] },
  };
}

/**
 * Whether the agent may read and act inside a frame at `frameUrl`. On a
 * Private page a frame is part of the page the approval covered, whatever its
 * origin: the person saw it in the page, a screenshot already shows it, and its
 * site holds no sign-in older than the page. On a Project or Personal page a
 * frame on another origin may be signed in to that site's account, so it is
 * read only when the context's allowlist admits its origin, as a page there
 * would need its own site approval. A blank or `srcdoc` frame has its parent's
 * origin; anything but http and https is not read.
 */
export function browserFrameAdmitted(
  frameUrl: string,
  context: { readonly allowedOrigins: ReadonlyArray<string>; readonly signedIn: boolean },
): boolean {
  if (frameUrl === "about:blank" || frameUrl === "about:srcdoc") return true;
  if (httpOrigin(frameUrl) === undefined) return false;
  return !context.signedIn || originAllowed(frameUrl, context.allowedOrigins);
}

function bareHost(host: string): string {
  return host.startsWith("www.") ? host.slice("www.".length) : host;
}

function httpOrigin(
  value: string,
): { readonly protocol: string; readonly host: string; readonly port: string } | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return { protocol: url.protocol, host: url.hostname.toLowerCase(), port: url.port };
  } catch {
    return undefined;
  }
}

/**
 * An address as a diagnostic reports it: no user or password, no fragment,
 * and every query value whose name suggests a secret replaced, so a token in
 * a failed request's address never reaches the agent.
 */
export function redactedBrowserUrl(value: string): string {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    for (const key of Array.from(url.searchParams.keys())) {
      if (/(?:token|secret|password|passcode|code|key|credential|auth)/i.test(key)) {
        url.searchParams.set(key, "redacted");
      }
    }
    url.hash = "";
    return url.toString();
  } catch {
    return value;
  }
}

export type BrowserWaitLimitDecision =
  | { readonly status: "admitted" }
  | { readonly status: "refused"; readonly message: string };

/**
 * Whether a Browser `wait` call's duration is admitted. Outside Strict there
 * is no wait limit; under Strict the Settings ceiling (default 10 minutes)
 * holds. Absent `strict` reads as Strict.
 */
export function decideBrowserWaitLimit(input: {
  readonly timeoutMs: number | undefined;
  readonly strict?: boolean;
  readonly limitMs?: number;
}): BrowserWaitLimitDecision {
  if (input.strict === false) return { status: "admitted" };
  const limitMs = input.limitMs ?? MAX_BROWSER_WAIT_MS;
  const requestedMs = input.timeoutMs ?? DEFAULT_BROWSER_WAIT_MS;
  if (requestedMs > limitMs) {
    return {
      status: "refused",
      message: `A wait may last at most ${String(limitMs / 60_000)} minutes, the limit set in Settings.`,
    };
  }
  return { status: "admitted" };
}
