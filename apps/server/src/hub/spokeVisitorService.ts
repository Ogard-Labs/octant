// Read-only links and the thread behind each. This half mints each link, signs
// its grant with this computer's identity key, and hands the half that faces the
// internet only that grant: never the thread, the secret, or the conversation.
// It is asked here on every visitor request, so a link the person stopped, one
// that expired, and one whose thread was archived stop at the next fetch.

import {
  HubMemberId,
  VISITOR_LINK_DEFAULT_LIFETIME_MS,
  VISITOR_PROJECTION_MAX_BYTES,
  VisitorLinkId,
  type AuditActingPrincipal,
  type HubMembershipChangedPayload,
  type HubVisitorGrantsUpdate,
  type HubVisitorShareRequest,
  type VisitorFetchAnswer,
  type VisitorFetchRequest,
  type VisitorLinkGrant,
  type VisitorProjection,
  type ThreadRoute,
} from "@octant/contracts";
import type { ThreadVisitorSetup } from "@octant/contracts/thread-visitor-links";
import { redactForVisitor, visitorLinkSigningPayload } from "@octant/domain";
import { Schema } from "effect";
import { redactHostSecrets } from "../process/secretRedaction";
import type { HubStatePort, SpokeVisitorLink, SpokeVisitorState } from "./hubStateStore";
import {
  mintPublicId,
  mintVisitorLinkSecret,
  visitorLinkSecretHash,
  visitorLinkSecretMatches,
} from "./publicEntranceCrypto";

const decodeLinkId = Schema.decodeUnknownSync(VisitorLinkId);
const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);
const MAX_LINKS = 256;
const MAX_MESSAGES = 200;
const MAX_MESSAGE_CHARACTERS = 32_000;
const LOCAL_WINDOW: AuditActingPrincipal = { kind: "local-window" };

/** What is read of a thread for a visitor; each mode's adapter fills it in. */
export type VisitorThreadRead =
  | {
      readonly status: "found";
      readonly title: string;
      readonly archived: boolean;
      readonly state: VisitorProjection["state"];
      readonly messages: ReadonlyArray<{
        readonly role: "person" | "agent";
        readonly text: string;
      }>;
    }
  | { readonly status: "missing" };

export interface VisitorThreadSource {
  readonly read: (mode: ThreadRoute, threadId: string) => VisitorThreadRead;
}

/** What came of sending the grant list. */
export interface SpokeVisitorSendOutcome {
  readonly sent: boolean;
  /** Whose entrance took the list, and its public origin while it is known. */
  readonly hub?: { readonly memberId: string; readonly publicOrigin?: string };
}

export interface SpokeVisitorHubPort {
  readonly target: () => { readonly memberId: string } | undefined;
  readonly sendGrants: (update: HubVisitorGrantsUpdate) => Promise<SpokeVisitorSendOutcome>;
}

export interface SpokeVisitorServiceOptions {
  readonly state: HubStatePort;
  /** Whether the person lets this computer share read-only links. Read on every request. */
  readonly publicGranted: () => boolean;
  /** Whether this host's person paused remote access; a paused one answers no visitor. */
  readonly remoteAccessPaused: () => boolean;
  readonly hub: SpokeVisitorHubPort | undefined;
  /** This host's member id and identity key; the grant is signed with it. */
  readonly signing: () => {
    readonly memberId: string | undefined;
    readonly publicKey: string;
    readonly sign: (payload: string) => string;
  };
  readonly source: VisitorThreadSource;
  readonly record: (change: HubMembershipChangedPayload) => void;
  readonly now: () => number;
}

export type SpokeVisitorShared =
  | {
      readonly status: "shared";
      readonly linkId: string;
      /**
       * The whole link behind the public origin when it is known,
       * else the path alone; the secret is in the fragment. Shown once.
       */
      readonly url: string;
      readonly expiresAt: number;
      readonly published: boolean;
    }
  | {
      readonly status: "refused";
      readonly kind: "public-not-granted" | "not-a-member" | "unknown-thread" | "full";
    };

export interface SpokeVisitorView {
  readonly links: ReadonlyArray<{
    readonly linkId: string;
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly scope: VisitorLinkGrant["scope"];
    readonly expiresAt: number;
    readonly opened: boolean;
  }>;
  readonly published: boolean;
}

function empty(): SpokeVisitorState {
  return { links: [] };
}

export class SpokeVisitorService {
  readonly #options: SpokeVisitorServiceOptions;
  #publishedGranted: boolean | undefined;
  /** One publication at a time, so an older list can never land after a newer one. */
  #publishing: Promise<boolean> = Promise.resolve(true);
  /** Counts link changes; a send clears `unpublished` only if none came while it was out. */
  #revision = 0;
  /** Whose entrance took the last list. */
  #publishedTo: string | undefined;
  /**
   * The public origin last named in an answer, which new links are put
   * behind. Held in memory only: an older build reads the saved state strictly
   * and would drop all of it on rollback, and each grant list sent names it again.
   */
  #hubAddress: { readonly memberId: string; readonly origin: string } | undefined;

  constructor(options: SpokeVisitorServiceOptions) {
    this.#options = options;
  }

  view(): SpokeVisitorView {
    const held = this.#load();
    const now = this.#options.now();
    return {
      links: held.links
        .filter((link) => link.stoppedAt === undefined && link.signed.grant.expiresAt > now)
        .map((link) => ({
          linkId: String(link.signed.grant.linkId),
          mode: link.mode,
          threadId: link.threadId,
          scope: link.signed.grant.scope,
          expiresAt: link.signed.grant.expiresAt,
          opened: link.binding !== undefined,
        })),
      published: held.unpublished !== true,
    };
  }

  /** Whether a link made now would work, and why not when it would not. */
  setup(): ThreadVisitorSetup {
    if (this.#options.signing().memberId === undefined) return "no-hub";
    if (!this.#options.publicGranted()) return "not-allowed";
    return this.#hubOrigin() === undefined ? "no-address" : "ready";
  }

  /**
   * Mints a link for one thread; the secret is in the returned link's fragment
   * and nowhere else. The journal names the window or device that asked.
   */
  async share(
    input: HubVisitorShareRequest,
    actingPrincipal: AuditActingPrincipal = LOCAL_WINDOW,
  ): Promise<SpokeVisitorShared> {
    if (!this.#options.publicGranted()) return { status: "refused", kind: "public-not-granted" };
    const signing = this.#options.signing();
    if (signing.memberId === undefined) return { status: "refused", kind: "not-a-member" };
    // A link to a thread the visitor could never open is refused now, not at
    // the visitor's first fetch.
    const thread = this.#options.source.read(input.mode, input.threadId);
    if (thread.status === "missing" || thread.archived) {
      return { status: "refused", kind: "unknown-thread" };
    }
    const now = this.#options.now();
    const held = this.#prune(this.#load(), now);
    if (held.links.length >= MAX_LINKS) return { status: "refused", kind: "full" };
    const linkId = mintPublicId();
    const secret = mintVisitorLinkSecret();
    const grant: VisitorLinkGrant = {
      v: 1,
      kind: "visitor-link",
      linkId: decodeLinkId(linkId),
      spokeMemberId: decodeMemberId(signing.memberId),
      scope: input.scope,
      issuedAt: now,
      expiresAt: now + (input.lifetimeMs ?? VISITOR_LINK_DEFAULT_LIFETIME_MS),
      revision: 1,
      secretHash: visitorLinkSecretHash(linkId, secret),
    };
    const link: SpokeVisitorLink = {
      signed: {
        grant,
        signerPublicKey: signing.publicKey,
        signature: signing.sign(visitorLinkSigningPayload(grant)),
      },
      mode: input.mode,
      threadId: input.threadId,
    };
    this.#revision += 1;
    this.#save({ ...held, links: [...held.links, link], unpublished: true });
    this.#options.record({ change: "visitor-link-shared", actingPrincipal });
    const published = await this.publish();
    return {
      status: "shared",
      linkId,
      url: `${this.#hubOrigin() ?? ""}/v/${linkId}#k=${secret}`,
      expiresAt: grant.expiresAt,
      published,
    };
  }

  /** Stops a link at once: the next fetch is refused, whether or not the entrance heard. */
  async stop(
    linkId: string,
    actingPrincipal: AuditActingPrincipal = LOCAL_WINDOW,
  ): Promise<
    { readonly status: "stopped" } | { readonly status: "refused"; readonly kind: "unknown-link" }
  > {
    const held = this.#load();
    const link = held.links.find((entry) => String(entry.signed.grant.linkId) === linkId);
    if (link === undefined || link.stoppedAt !== undefined) {
      return { status: "refused", kind: "unknown-link" };
    }
    this.#revision += 1;
    this.#save({
      ...held,
      links: held.links.map((entry) =>
        entry === link ? { ...entry, stoppedAt: this.#options.now() } : entry,
      ),
      unpublished: true,
    });
    this.#options.record({ change: "visitor-link-stopped", actingPrincipal });
    await this.publish();
    return { status: "stopped" };
  }

  /** What the entrance asks on every visitor request. */
  fetch(request: VisitorFetchRequest, askedBy: string): VisitorFetchAnswer {
    if (!this.#options.publicGranted()) return { status: "refused", kind: "public-not-granted" };
    // Pause refuses every link, as it refuses the paired devices.
    if (this.#options.remoteAccessPaused()) return { status: "refused", kind: "paused" };
    const now = this.#options.now();
    const held = this.#load();
    const linkId = String(request.linkId);
    const link = held.links.find((entry) => String(entry.signed.grant.linkId) === linkId);
    if (link === undefined) return { status: "refused", kind: "unknown-link" };
    const grant = link.signed.grant;
    // An older revision is a grant that was replaced; it opens nothing.
    if (link.stoppedAt !== undefined || request.revision !== grant.revision) {
      return { status: "refused", kind: "revoked" };
    }
    if (now >= grant.expiresAt) return { status: "refused", kind: "expired" };
    const thread = this.#options.source.read(link.mode, link.threadId);
    if (thread.status === "missing" || thread.archived) return { status: "refused", kind: "ended" };
    if (link.binding === undefined) {
      if (request.kind !== "open") return { status: "refused", kind: "not-bound" };
      // The first browser that opens the link with its secret is bound to it;
      // the secret is checked here again rather than trusted as checked.
      if (
        request.secret === undefined ||
        !visitorLinkSecretMatches({ linkId, secret: request.secret, secretHash: grant.secretHash })
      ) {
        return { status: "refused", kind: "unknown-link" };
      }
      this.#save({
        ...held,
        links: held.links.map((entry) =>
          entry === link ? { ...entry, binding: request.binding } : entry,
        ),
      });
      this.#options.record({
        change: "visitor-link-bound",
        actingPrincipal: { kind: "hub", memberId: decodeMemberId(askedBy) },
      });
    } else if (link.binding !== request.binding) {
      return { status: "refused", kind: "bound-elsewhere" };
    }
    return {
      status: "ok",
      scope: grant.scope,
      expiresAt: grant.expiresAt,
      projection: projectionOf(thread),
    };
  }

  /** Hands over every live grant; while links are off, an empty list withdraws them all. */
  publish(): Promise<boolean> {
    const next = this.#publishing.then(
      () => this.#publishNow(),
      () => this.#publishNow(),
    );
    this.#publishing = next.catch(() => false);
    return next;
  }

  async #publishNow(): Promise<boolean> {
    const hub = this.#options.hub;
    const target = hub?.target();
    if (hub === undefined || target === undefined) return false;
    const revision = this.#revision;
    const granted = this.#options.publicGranted();
    const now = this.#options.now();
    const held = this.#prune(this.#load(), now);
    const grants = granted
      ? held.links
          .filter((link) => link.stoppedAt === undefined && link.signed.grant.expiresAt > now)
          .map((link) => link.signed)
      : [];
    const outcome = await hub.sendGrants({ grants });
    this.#keepHubOrigin(granted, outcome.hub);
    const sent = outcome.sent;
    // A link shared or stopped while this list was out is not in it; the flag
    // stays, and the next look sends the newer list.
    if (sent && revision === this.#revision) {
      this.#publishedGranted = granted;
      this.#publishedTo = target.memberId;
      const { unpublished: _unpublished, ...rest } = this.#prune(this.#load(), now);
      this.#save(rest);
    }
    return sent;
  }

  /** Sends the list again when it was not taken, or when the entrance or its links switch changed since. */
  async look(): Promise<void> {
    const granted = this.#options.publicGranted();
    if (
      this.#load().unpublished !== true &&
      granted === this.#publishedGranted &&
      this.#options.hub?.target()?.memberId === this.#publishedTo
    ) {
      return;
    }
    await this.publish();
  }

  /** Keeps the origin the answer named; while links are off nothing is kept. */
  #keepHubOrigin(granted: boolean, answered: SpokeVisitorSendOutcome["hub"]): void {
    if (granted && answered === undefined) return;
    this.#hubAddress =
      granted && answered?.publicOrigin !== undefined
        ? { memberId: answered.memberId, origin: answered.publicOrigin }
        : undefined;
  }

  /** The origin last named, while it still belongs to the entrance that is on now. */
  #hubOrigin(): string | undefined {
    const held = this.#hubAddress;
    const target = this.#options.hub?.target();
    return held !== undefined && target?.memberId === held.memberId ? held.origin : undefined;
  }

  /** Links past their expiry are dropped; a stopped one keeps answering "revoked" until then. */
  #prune(held: SpokeVisitorState, now: number): SpokeVisitorState {
    const links = held.links.filter((link) => link.signed.grant.expiresAt > now);
    return { ...held, links };
  }

  #load(): SpokeVisitorState {
    return this.#options.state.load().visitors ?? empty();
  }

  #save(visitors: SpokeVisitorState): void {
    this.#options.state.save({ ...this.#options.state.load(), visitors });
  }
}

/**
 * The visitor's view of a thread: titles and messages only, redacted, newest
 * last, and only as many of the newest as fit in the projection's bytes.
 */
function projectionOf(thread: Extract<VisitorThreadRead, { status: "found" }>): VisitorProjection {
  const title = redactForVisitor(redactHostSecrets(thread.title)).slice(0, 256);
  // The empty projection's own JSON (title, state and the `[]` around the
  // messages) counts, and every message after the first adds its comma.
  let room =
    VISITOR_PROJECTION_MAX_BYTES -
    Buffer.byteLength(JSON.stringify({ title, state: thread.state, messages: [] }));
  const kept: VisitorProjection["messages"][number][] = [];
  for (const message of thread.messages.slice(-MAX_MESSAGES).toReversed()) {
    const shown = {
      role: message.role,
      text: redactForVisitor(redactHostSecrets(message.text)).slice(0, MAX_MESSAGE_CHARACTERS),
    };
    room -= Buffer.byteLength(JSON.stringify(shown)) + (kept.length > 0 ? 1 : 0);
    if (room < 0) break;
    kept.push(shown);
  }
  return { title, state: thread.state, messages: kept.reverse() };
}
