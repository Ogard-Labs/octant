import type { LocalServerHealth, RunningService } from "@octant/contracts";

/** The name a person knows the server by: its framework, else its runtime. */
export function runningServiceName(service: RunningService): string {
  return service.framework ?? service.processName;
}

/** Where it came from: the Project, then the branch or thread the host could name. */
export function runningServiceOrigin(service: RunningService): string {
  const place = service.branch ?? service.thread?.title;
  return place === undefined ? service.projectName : `${service.projectName} · ${place}`;
}

/** Health in words; the card pairs it with a glyph, never a colour. */
export function runningServiceHealthLabel(health: LocalServerHealth): string {
  switch (health) {
    case "listening":
      return "Listening";
    case "unresponsive":
      return "Not responding";
    case "unknown":
      return "Not checked";
  }
}

/**
 * A server Octant does not own says so and nothing more. A dev server started
 * in Terminal, by Claude Code, or by Codex in a Project folder looks the same as
 * one an earlier Octant session left behind, so the row cannot say who started
 * it.
 */
export const NOT_OWNED_LABEL = "Not owned by Octant";

/** How the person asks to see a server live from another computer. */
export type RemoteOpenMode = "octant-browser" | "default-browser";
export type RemoteServerTarget = RemoteOpenMode | { readonly previewId: string };

/** What the live opener answers; a refusal carries words fit for the row. */
export type RemoteOpenOutcome =
  /** `notice`: something the person should know about pages opened earlier, said once. */
  | { readonly kind: "opened"; readonly notice?: string }
  | { readonly kind: "refused"; readonly message: string };

/** What forwarding a port answers; a refusal carries words fit for the row. */
export type RemoteForwardOutcome =
  | { readonly kind: "forwarded"; readonly localPort: number }
  | { readonly kind: "refused"; readonly message: string };

/** One active loopback port forward held by this device on another computer. */
export interface ActivePortForward {
  readonly forwardId: string;
  readonly remotePort: number;
  readonly localPort?: number;
  readonly expiresAt: number;
  readonly connections: number;
  readonly threadId?: string;
}

export type RemoteForwardListOutcome =
  | { readonly kind: "listed"; readonly forwards: ReadonlyArray<ActivePortForward> }
  | { readonly kind: "refused"; readonly message: string };

export type RemoteForwardCloseOutcome =
  | { readonly kind: "closed"; readonly forwardId: string }
  | { readonly kind: "refused"; readonly message: string };

/**
 * Said beside a forwarded port. The forward listens on this computer's
 * loopback, which any process here can reach, not only the tool the person
 * meant (maintainer decision, 2026-11-20).
 */
export function remoteForwardNote(localPort: number): string {
  return `Forwarded to localhost:${String(localPort)} on this computer for an hour. Anything running on this computer can connect to it.`;
}

/** One line, because the page runs on this computer and its dev server does not. */
export const REMOTE_OPEN_LIMITS =
  "Links to localhost inside the page won't load. Live reload works.";

/**
 * What a row on another computer offers once this window can open a page live.
 * The host decides every grant again; this only keeps the row from offering a
 * control the host is certain to refuse, and says why in the plan's words.
 */
export type RemoteOpenOffer =
  | { readonly kind: "live" }
  | { readonly kind: "explained"; readonly reason: string };

export function remoteOpenOffer(
  service: RunningService,
  host: string,
): RemoteOpenOffer | undefined {
  if (!service.openAvailable || service.health !== "listening") return undefined;
  if (service.ownership !== "octant-owned") {
    return {
      kind: "explained",
      reason: `Octant didn't start this server, so it opens only on ${host}.`,
    };
  }
  if (service.thread === undefined) {
    return {
      kind: "explained",
      reason: `This server isn't in a thread, so it opens only on ${host}.`,
    };
  }
  return { kind: "live" };
}
