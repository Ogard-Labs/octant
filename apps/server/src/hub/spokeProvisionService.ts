// Setup offers from the receiving side. A computer this one is linked to
// directly offers; this computer holds each offer as a proposal its person sees
// in Settings and applies or dismisses. Applying goes through the same services
// the person would use themselves, one port per kind. Profiles and endpoints
// arrive without secrets. A routine is authored by this computer's own principal
// under its ordinary ceiling and revalidation. A person may let update channels
// and profiles from one computer apply on arrival. An offer this computer cannot
// apply, or that asks for more than its person could do, is refused on arrival.

import {
  AppUpdateFeed,
  HUB_OFFER_KINDS,
  UtcTimestamp,
  type AppReleaseRing,
  type AuditActingPrincipal,
  type HubMembershipChangedPayload,
  type HubMemberId,
  type HubOfferDelivery,
  type HubOfferId,
  type HubOfferKind,
  type HubProposalView,
  type HubProvisionMode,
  type HubProvisionReason,
  type ModelEndpointOffer,
  type AgentProfileOffer,
  type RoutineOffer,
} from "@octant/contracts";
import {
  allowedUpdateChannels,
  canonicalReleaseBytes,
  decideAutoApply,
  decideOfferAdmission,
} from "@octant/domain";
import { Schema } from "effect";
import type { SetupLinks, SetupPeer } from "./directComputerLinks";
import { sendDirectMessage } from "./directServiceLink";
import { directSetupPath } from "./directSetup";
import type { HubHostIdentity } from "./hubLink";
import type { HubStatePort, ProvisionProposalRecord, SpokeProvisionState } from "./hubStateStore";
import type { HubTransport } from "./pinnedHubTransport";

const decodeFeed = Schema.decodeUnknownSync(AppUpdateFeed);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const DEFAULT_PROPOSAL_LIFETIME_MS = 7 * 24 * 60 * 60 * 1_000;
const DEFAULT_MAX_PROPOSALS = 32;
const MAX_MIRROR_BYTES = 16_384;

export type ApplyOutcome =
  | { readonly status: "applied" }
  | { readonly status: "failed"; readonly kind: HubProvisionReason };

/**
 * What this host can do for each kind of offer, as the person would. A kind
 * with no port here is a kind this computer refuses on arrival. None of these takes
 * a secret.
 */
export interface ProvisionHostPorts {
  readonly updateChannel?: {
    readonly current: () => AppReleaseRing | undefined;
    readonly set: (channel: AppReleaseRing) => Promise<ApplyOutcome>;
  };
  readonly agentProfile?: { readonly add: (offer: AgentProfileOffer) => Promise<ApplyOutcome> };
  readonly modelEndpoint?: { readonly add: (offer: ModelEndpointOffer) => Promise<ApplyOutcome> };
  readonly routine?: {
    readonly author: (offer: RoutineOffer, projectId: string) => Promise<ApplyOutcome>;
  };
  /** Checks a feed signature against the release keys this build trusts; absent, a mirrored feed cannot be checked and is refused. */
  readonly verifyUpdateSignature?: (
    message: Uint8Array,
    signature: string,
    ring: AppReleaseRing,
  ) => boolean;
}

export interface SpokeProvisionOptions {
  readonly links: SetupLinks;
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly ports: ProvisionHostPorts;
  readonly record: (change: HubMembershipChangedPayload) => void;
  readonly now: () => number;
  readonly proposalLifetimeMs?: number;
  readonly maxProposals?: number;
}

export type OfferReceipt =
  | { readonly status: "proposed"; readonly applied: boolean }
  | { readonly status: "refused"; readonly kind: HubProvisionReason };

export type DecisionOutcome =
  | { readonly status: "applied" }
  | { readonly status: "dismissed" }
  | { readonly status: "refused"; readonly kind: HubProvisionReason };

export interface SpokeProvisionView {
  /** Whether any linked computer may offer setup here. */
  readonly offering: boolean;
  readonly proposals: ReadonlyArray<HubProposalView>;
}

/** Who a proposal is applied by, and how. The principal is this computer's own, never the sender's. */
const WINDOW: AuditActingPrincipal = { kind: "local-window" };

export class SpokeProvisionService {
  readonly #options: SpokeProvisionOptions;
  readonly #applying = new Set<HubOfferId>();

  constructor(options: SpokeProvisionOptions) {
    this.#options = options;
  }

  #proposals() {
    return this.#options.state.load().directProvisionReceived?.proposals ?? [];
  }

  #source(proposal: ProvisionProposalRecord) {
    if (!proposal.direct) return;
    const peer = this.#options.links().setupPeer(proposal.direct.id);
    return peer?.access.receiveSetup && peer.version === proposal.direct.version ? peer : undefined;
  }

  view(): SpokeProvisionView {
    this.#settle();
    return {
      offering: this.#options.links().setupComputers("receiveSetup").length > 0,
      proposals: this.#proposals().map((proposal) => ({
        from: this.#source(proposal)?.peer.name ?? "Another computer",
        offerId: proposal.offerId,
        offer: proposal.offer,
        receivedAt: decodeTimestamp(new Date(proposal.receivedAtMs).toISOString()),
        expiresAt: decodeTimestamp(new Date(proposal.expiresAtMs).toISOString()),
      })),
    };
  }

  /**
   * An offer from the linked computer that signed it. This decides whether it is
   * a proposal at all; a proposal waits for the person unless they turned on
   * applying that kind, which does exactly what Apply does.
   */
  async receive(
    sender: HubMemberId,
    delivery: HubOfferDelivery,
    peer: SetupPeer,
  ): Promise<OfferReceipt> {
    this.#settle();
    const proposals = this.#proposals();
    const decision = decideOfferAdmission({
      offer: delivery.offer,
      offerHeld: proposals.some(
        (proposal) => String(proposal.offerId) === String(delivery.offerId),
      ),
      provisionGranted: peer.current() && peer.peer.id === sender && !!peer.access.receiveSetup,
      supportedKinds: this.#supportedKinds(),
      currentChannel: this.#options.ports.updateChannel?.current(),
      canVerifyMirror: this.#options.ports.verifyUpdateSignature !== undefined,
      heldCount: proposals.length,
      maxProposals: this.#options.maxProposals ?? DEFAULT_MAX_PROPOSALS,
    });
    const principal: AuditActingPrincipal = { kind: "hub", memberId: sender };
    if (decision.status === "refuse") {
      this.#journal("provision-refused", principal, delivery.offerId, delivery.offer.kind, {
        reason: decision.kind,
      });
      return { status: "refused", kind: decision.kind };
    }
    const now = this.#options.now();
    this.#updateProvision((current) => ({
      ...current,
      proposals: [
        ...current.proposals,
        {
          offerId: delivery.offerId,
          offer: delivery.offer,
          direct: { id: sender, version: peer.version },
          receivedAtMs: now,
          expiresAtMs: now + (this.#options.proposalLifetimeMs ?? DEFAULT_PROPOSAL_LIFETIME_MS),
        },
      ],
    }));
    this.#journal("provision-proposed", principal, delivery.offerId, delivery.offer.kind, {});
    if (
      !decideAutoApply({
        kind: delivery.offer.kind,
        autoApply: peer.access.autoApplySetup ?? [],
      })
    ) {
      return { status: "proposed", applied: false };
    }
    const applied = await this.#apply(delivery.offerId, WINDOW, "auto", undefined);
    return { status: "proposed", applied: applied.status === "applied" };
  }

  /** The person applying a proposal in this computer's own window. */
  apply(
    offerId: HubOfferId,
    principal: AuditActingPrincipal,
    projectId?: string,
  ): Promise<DecisionOutcome> {
    return this.#apply(offerId, principal, "manual", projectId);
  }

  dismiss(offerId: HubOfferId, principal: AuditActingPrincipal): DecisionOutcome {
    if (this.#applying.has(offerId)) return { status: "refused", kind: "duplicate" };
    this.#settle();
    const proposal = this.#find(offerId);
    if (proposal === undefined) return { status: "refused", kind: "unknown-offer" };
    this.#drop(proposal);
    this.#journal("provision-dismissed", principal, offerId, proposal.offer.kind, {
      mode: "manual",
    });
    return { status: "dismissed" };
  }

  async #apply(
    offerId: HubOfferId,
    principal: AuditActingPrincipal,
    mode: HubProvisionMode,
    projectId: string | undefined,
  ): Promise<DecisionOutcome> {
    if (this.#applying.has(offerId)) return { status: "refused", kind: "duplicate" };
    this.#settle();
    const proposal = this.#find(offerId);
    if (proposal === undefined) return { status: "refused", kind: "unknown-offer" };
    const offer = proposal.offer;
    const peer = this.#source(proposal);
    if (!peer) return { status: "refused", kind: "provision-not-granted" };
    // A routine and an endpoint row never apply unasked, whatever called this.
    if (
      mode === "auto" &&
      !decideAutoApply({
        kind: offer.kind,
        autoApply: peer.access.autoApplySetup ?? [],
      })
    ) {
      return { status: "refused", kind: "needs-person" };
    }
    let outcome: ApplyOutcome;
    this.#applying.add(offerId);
    try {
      outcome = await this.#performApply(proposal, peer, projectId);
    } finally {
      this.#applying.delete(offerId);
    }
    if (outcome.status === "failed") {
      // The proposal stays, so the person can see it and try again or dismiss it.
      this.#journal("provision-refused", principal, offerId, offer.kind, {
        reason: outcome.kind,
        mode,
      });
      return { status: "refused", kind: outcome.kind };
    }
    this.#drop(proposal);
    this.#journal("provision-applied", principal, offerId, offer.kind, { mode });
    return { status: "applied" };
  }

  async #performApply(
    proposal: ProvisionProposalRecord,
    peer: SetupPeer,
    projectId: string | undefined,
  ): Promise<ApplyOutcome> {
    const { offerId, offer } = proposal;
    const ports = this.#options.ports;
    switch (offer.kind) {
      case "update-channel": {
        const port = ports.updateChannel;
        if (port === undefined) return { status: "failed", kind: "kind-unsupported" };
        // The channel is judged again against where this computer is now, not where it was when the offer came.
        if (!allowedUpdateChannels(port.current()).includes(offer.channel)) {
          return { status: "failed", kind: "channel-not-allowed" };
        }
        let verified: AppUpdateFeed | undefined;
        if (offer.mirror === true) {
          const mirrored = await this.#verifiedMirror(peer, offerId, offer.channel);
          if (!peer.current()) return { status: "failed", kind: "provision-not-granted" };
          if (this.#options.now() >= proposal.expiresAtMs)
            return { status: "failed", kind: "expired" };
          if (!allowedUpdateChannels(port.current()).includes(offer.channel))
            return { status: "failed", kind: "channel-not-allowed" };
          if (mirrored.status === "failed") return mirrored;
          verified = mirrored.feed;
        }
        const set = await port.set(offer.channel);
        if (set.status === "applied" && verified !== undefined) {
          const feed = verified;
          this.#updateProvision((current) => ({ ...current, verifiedFeed: feed }));
        }
        return set;
      }
      case "plugin":
        // A saved proposal remains dismissible after its catalog has gone.
        return { status: "failed", kind: "kind-unsupported" };
      case "agent-profile":
        return ports.agentProfile === undefined
          ? { status: "failed", kind: "kind-unsupported" }
          : ports.agentProfile.add(offer);
      case "model-endpoint":
        return ports.modelEndpoint === undefined
          ? { status: "failed", kind: "kind-unsupported" }
          : ports.modelEndpoint.add(offer);
      case "routine": {
        if (ports.routine === undefined) return { status: "failed", kind: "kind-unsupported" };
        // The person binds a routine to one of their own Projects when they apply it.
        if (projectId === undefined) return { status: "failed", kind: "needs-person" };
        return ports.routine.author(offer, projectId);
      }
    }
  }

  /**
   * Fetches the feed document the sender mirrors and believes it only if the feed's
   * own signature checks against the release keys this build trusts, for the
   * channel the offer names. The sender is a courier: bytes it altered, or signed
   * itself, fail here.
   */
  async #verifiedMirror(
    peer: SetupPeer,
    offerId: HubOfferId,
    channel: AppReleaseRing,
  ): Promise<
    | { readonly status: "ok"; readonly feed: AppUpdateFeed }
    | { readonly status: "failed"; readonly kind: HubProvisionReason }
  > {
    const verify = this.#options.ports.verifyUpdateSignature;
    if (verify === undefined) return { status: "failed", kind: "mirror-unverifiable" };
    const response = await sendDirectMessage(
      this.#options,
      peer,
      directSetupPath,
      { offerId },
      MAX_MIRROR_BYTES,
    );
    if (response?.ok) peer.used();
    if (!response?.ok) {
      return { status: "failed", kind: "mirror-unreachable" };
    }
    let feed: AppUpdateFeed;
    try {
      const text = await response.text();
      if (Buffer.byteLength(text, "utf8") > MAX_MIRROR_BYTES) {
        return { status: "failed", kind: "mirror-untrusted" };
      }
      feed = decodeFeed(JSON.parse(text));
    } catch {
      return { status: "failed", kind: "mirror-untrusted" };
    }
    let trusted = false;
    try {
      trusted =
        feed.release.ring === channel &&
        verify(canonicalReleaseBytes(feed.release), feed.signature, feed.release.ring);
    } catch {
      trusted = false;
    }
    return trusted ? { status: "ok", feed } : { status: "failed", kind: "mirror-untrusted" };
  }

  #supportedKinds(): ReadonlyArray<HubOfferKind> {
    const ports = this.#options.ports;
    return HUB_OFFER_KINDS.filter((kind) => {
      switch (kind) {
        case "update-channel":
          return ports.updateChannel !== undefined;
        case "agent-profile":
          return ports.agentProfile !== undefined;
        case "model-endpoint":
          return ports.modelEndpoint !== undefined;
        case "routine":
          return ports.routine !== undefined;
      }
    });
  }

  #find(offerId: HubOfferId): ProvisionProposalRecord | undefined {
    return this.#proposals().find((entry) => String(entry.offerId) === String(offerId));
  }

  #drop(proposal: ProvisionProposalRecord) {
    this.#updateProvision((current) => ({
      ...current,
      proposals: current.proposals.filter(
        (entry) => String(entry.offerId) !== String(proposal.offerId),
      ),
    }));
  }

  /**
   * Forgets proposals that lapsed, and every proposal from a computer that may
   * no longer offer setup here: what a computer may offer is the permission's to
   * say, not the moment the offer arrived.
   */
  #settle(): void {
    const proposals = this.#proposals();
    if (proposals.length === 0) return;
    const now = this.#options.now();
    const removed = proposals.filter((item) => !this.#source(item) || item.expiresAtMs <= now);
    if (removed.length === 0) return;
    this.#updateProvision((current) => ({
      ...current,
      proposals: current.proposals.filter(
        (entry) => !removed.some((item) => item.offerId === entry.offerId),
      ),
    }));
    for (const item of removed) {
      this.#journal("provision-dismissed", WINDOW, item.offerId, item.offer.kind, {
        reason: item.expiresAtMs <= now ? "expired" : "provision-not-granted",
      });
    }
  }

  #updateProvision(change: (current: SpokeProvisionState) => SpokeProvisionState): void {
    const state = this.#options.state.load();
    this.#options.state.save({
      ...state,
      directProvisionReceived: change(
        state.directProvisionReceived ?? { proposals: [], autoApply: [] },
      ),
    });
  }

  #journal(
    change: HubMembershipChangedPayload["change"],
    principal: AuditActingPrincipal,
    offerId: HubOfferId,
    kind: HubOfferKind,
    extra: { readonly reason?: HubProvisionReason; readonly mode?: HubProvisionMode },
  ): void {
    this.#options.record({
      change,
      actingPrincipal: principal,
      offerId,
      provisionKind: kind,
      ...(extra.reason === undefined ? {} : { provisionReason: extra.reason }),
      ...(extra.mode === undefined ? {} : { provisionMode: extra.mode }),
    });
  }
}
