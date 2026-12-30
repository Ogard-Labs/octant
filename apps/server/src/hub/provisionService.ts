// Setup offers from the sending side. The person, in this computer's own window,
// makes an offer to one computer it is linked to directly: an update channel
// (with, if they like, a copy of the signed feed document), an agent profile, a
// model endpoint row, or a routine. The other computer decides whether to hold
// it as a proposal. Its person decides whether to apply it. An offer carries no
// secret, and this computer never learns what the other did with it. The
// mirrored feed is served as plain bytes. The receiver checks the feed's own
// signature before trusting an update. The switch is off until a person turns it
// on in a window.

import { randomUUID } from "node:crypto";
import {
  HubMemberId,
  HubOfferId,
  HubProvisionReason,
  type AuditActingPrincipal,
  type HubMembershipChangedPayload,
  type HubOfferBody,
  type HubOfferDeliveryResult,
  type HubOfferRequest,
} from "@octant/contracts";
import { Schema } from "effect";
import type { HubHostIdentity } from "./hubLink";
import type { SetupLinks, SetupPeer } from "./directComputerLinks";
import { sendDirectMessage } from "./directServiceLink";
import { directSetupPath } from "./directSetup";
import type {
  HubProvisionState,
  HubStatePort,
  ProvisionDeliveryRecord,
  ProvisionOfferRecord,
} from "./hubStateStore";
import type { HubTransport } from "./pinnedHubTransport";

const decodeOfferId = Schema.decodeUnknownSync(HubOfferId);
/** This computer keeps this many offers; making one past it forgets the oldest, which also stops serving its mirror. */
const MAX_OFFERS = 32;

export interface ProvisionServiceOptions {
  readonly links: SetupLinks;
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly record: (change: HubMembershipChangedPayload) => void;
  readonly now: () => number;
  readonly newOfferId?: () => string;
}

export type ProvisionSwitchOutcome = { readonly status: "changed"; readonly enabled: boolean };

export type OfferOutcome =
  | { readonly status: "offered"; readonly offerId: HubOfferId; readonly delivered: number }
  | {
      readonly status: "refused";
      readonly kind: "provision-service-off" | "malformed" | "unknown-member" | "kind-unsupported";
    };

export type WithdrawOutcome =
  | { readonly status: "withdrawn" }
  | { readonly status: "refused"; readonly kind: "unknown-offer" };

export type MirrorOutcome =
  | { readonly status: "served"; readonly bytes: string }
  | { readonly status: "refused"; readonly kind: "unknown-offer" };

export interface ProvisionStatus {
  readonly enabled: boolean;
  readonly offers: ReadonlyArray<{
    readonly offerId: string;
    readonly kind: HubOfferBody["kind"];
    readonly createdAt: number;
    readonly mirrored: boolean;
    readonly deliveries: ReadonlyArray<{
      readonly memberId: string;
      readonly at: number;
      readonly result: HubOfferDeliveryResult;
      readonly reason?: HubProvisionReason;
    }>;
  }>;
}

export class ProvisionService {
  readonly #options: ProvisionServiceOptions;

  constructor(options: ProvisionServiceOptions) {
    this.#options = options;
  }

  targets() {
    return this.#options.links().setupComputers("offerSetup");
  }

  #sent(): HubProvisionState | undefined {
    return this.#options.state.load().directProvisionSent;
  }

  #save(provision: HubProvisionState) {
    this.#options.state.save({ ...this.#options.state.load(), directProvisionSent: provision });
  }

  status(): ProvisionStatus {
    const provision = this.#sent();
    return {
      enabled: provision?.enabled === true,
      offers: (provision?.offers ?? []).map((record) => ({
        offerId: String(record.offerId),
        kind: record.offer.kind,
        createdAt: record.createdAt,
        mirrored: record.mirrorFeed !== undefined,
        deliveries: record.deliveries.map((delivery) => ({
          memberId: String(delivery.memberId),
          at: delivery.at,
          result: delivery.result,
          ...(delivery.reason === undefined ? {} : { reason: delivery.reason }),
        })),
      })),
    };
  }

  /** The offer switch. Turning it off forgets every offer, so no mirror is served and nothing is resent. */
  setEnabled(enabled: boolean, principal: AuditActingPrincipal): ProvisionSwitchOutcome {
    this.#save({ enabled, offers: enabled ? (this.#sent()?.offers ?? []) : [] });
    this.#options.record({ change: "provision-switch-changed", actingPrincipal: principal });
    return { status: "changed", enabled };
  }

  /**
   * Makes one offer and hands it to the computer the person named. Reaching it
   * is not the same as it taking the offer: it answers for itself, and this
   * computer keeps only that answer.
   */
  async offer(request: HubOfferRequest, principal: AuditActingPrincipal): Promise<OfferOutcome> {
    const peer = this.#options.links().setupPeer(request.computerId);
    if (!peer?.access.offerSetup) return { status: "refused", kind: "unknown-member" };
    const provision = this.#sent();
    if (!provision?.enabled) return { status: "refused", kind: "provision-service-off" };
    if (request.offer.kind === "plugin") return { status: "refused", kind: "kind-unsupported" };
    // A mirror belongs to an update-channel offer that says so, and only that offer.
    const wantsMirror = request.offer.kind === "update-channel" && request.offer.mirror === true;
    if (
      wantsMirror !== (request.mirrorFeed !== undefined) ||
      (request.offer.kind === "update-channel" &&
        request.mirrorFeed !== undefined &&
        request.mirrorFeed.release.ring !== request.offer.channel)
    ) {
      return { status: "refused", kind: "malformed" };
    }
    const offerId = decodeOfferId((this.#options.newOfferId ?? randomUUID)());
    const record: ProvisionOfferRecord = {
      offerId,
      createdAt: this.#options.now(),
      offer: request.offer,
      ...(request.mirrorFeed === undefined ? {} : { mirrorFeed: request.mirrorFeed }),
      target: { id: peer.peer.id, version: peer.version },
      deliveries: [],
    };
    // Held before it is sent, because the receiver asks for the mirror while it is still answering.
    this.#save({ enabled: true, offers: [...provision.offers, record].slice(-MAX_OFFERS) });
    this.#options.record({
      change: "provision-offered",
      actingPrincipal: principal,
      offerId,
      provisionKind: request.offer.kind,
    });
    const delivery = await this.#deliver(record, peer);
    this.#noteDelivery(offerId, delivery);
    return {
      status: "offered",
      offerId,
      delivered: delivery.result === "proposed" ? 1 : 0,
    };
  }

  withdraw(offerId: HubOfferId, principal: AuditActingPrincipal): WithdrawOutcome {
    const matches = (record: ProvisionOfferRecord) => String(record.offerId) === String(offerId);
    const provision = this.#sent();
    if (!provision?.offers.some(matches)) return { status: "refused", kind: "unknown-offer" };
    this.#save({ ...provision, offers: provision.offers.filter((record) => !matches(record)) });
    this.#options.record({ change: "provision-withdrawn", actingPrincipal: principal, offerId });
    return { status: "withdrawn" };
  }

  /**
   * The computer an offer went to asks for the feed document it mirrors. Only
   * that computer, over the same link version, gets it, and only the document
   * this computer was given, unchanged.
   */
  serveMirror(senderId: string, offerId: HubOfferId, peer: SetupPeer): MirrorOutcome {
    const sent = this.#sent();
    const offer = sent?.offers.find((item) => String(item.offerId) === String(offerId));
    if (
      !sent?.enabled ||
      !peer.current() ||
      !peer.access.offerSetup ||
      peer.peer.id !== senderId ||
      offer?.target?.id !== senderId ||
      offer.target.version !== peer.version ||
      !offer.mirrorFeed
    )
      return { status: "refused", kind: "unknown-offer" };
    return { status: "served", bytes: JSON.stringify(offer.mirrorFeed) };
  }

  async #deliver(record: ProvisionOfferRecord, peer: SetupPeer) {
    const response = await sendDirectMessage(
      this.#options,
      peer,
      directSetupPath,
      { offerId: record.offerId, offer: record.offer },
      1024,
    );
    if (response) peer.used();
    return this.#deliveryResult(record, peer.peer.id, response);
  }

  async #deliveryResult(
    record: ProvisionOfferRecord,
    memberId: HubMemberId,
    response?: Response,
  ): Promise<Omit<ProvisionDeliveryRecord, "at">> {
    if (!response) return { memberId, result: "unreachable" };
    if (response.ok) return { memberId, result: "proposed" };
    const reason = await refusalReason(response);
    this.#options.record({
      change: "provision-offer-refused",
      actingPrincipal: { kind: "hub", memberId },
      memberId,
      offerId: record.offerId,
      provisionKind: record.offer.kind,
      provisionReason: reason,
    });
    return { memberId, result: "refused", reason };
  }

  #noteDelivery(offerId: HubOfferId, outcome: Omit<ProvisionDeliveryRecord, "at">): void {
    const provision = this.#sent();
    if (!provision) return;
    const deliveries = [{ ...outcome, at: this.#options.now() }];
    this.#save({
      ...provision,
      offers: provision.offers.map((record) =>
        String(record.offerId) === String(offerId) ? { ...record, deliveries } : record,
      ),
    });
  }
}

const isProvisionReason = Schema.is(HubProvisionReason);

/** The other computer's own word for why it did not take the offer, when the journal knows it. */
async function refusalReason(response: Response): Promise<HubProvisionReason> {
  try {
    const body: unknown = await response.json();
    const kind = typeof body === "object" && body !== null && "kind" in body ? body.kind : "";
    if (isProvisionReason(kind)) return kind;
  } catch {
    // An answer that is not JSON is a refusal without a reason.
  }
  return "answer-refused";
}
