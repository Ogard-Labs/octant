// A spoke can hand a checked notification to its hub or a standing-in standby.
// The sender checks the grant with the spoke before forwarding. A failed dial
// or an explicit refusal permits local fallback. An uncertain send never does.

import {
  decodeHubPushAnswer,
  type AuditActingPrincipal,
  type HubMembershipChangedPayload,
  type HubMemberId,
  type HubPushAnswer,
  type HubPushHandoffV2,
  type HubPushReason,
} from "@octant/contracts";
import { Schema } from "effect";
import { listenerPinFromDigest } from "./hubCrypto";
import { HUB_PEER_KEY_HEADER, sendHubLinkRequest } from "./hubLink";
import type { HubHostIdentity } from "./hubService";
import type { HubLinkState, HubStatePort } from "./hubStateStore";
import { memberOrigin } from "./memberOrigin";
import type { HubTransport } from "./pinnedHubTransport";
import { handoffTimeoutMs } from "./pushService";
import type { SpokeLinkService } from "./spokeLinkService";

const decodePushRefusal = Schema.decodeUnknownSync(
  Schema.Struct({
    status: Schema.Literal("refused"),
    kind: Schema.Trimmed.check(Schema.isNonEmpty()),
  }),
  { onExcessProperty: "error" },
);

export interface SpokePushOptions {
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly spoke: Pick<SpokeLinkService, "hubMayUse">;
  /** Whether this spoke has not reached the hub for the failover time; a standby is handed a request only then. */
  readonly hubUnreachable: () => Promise<boolean>;
  readonly record: (change: HubMembershipChangedPayload) => void;
  readonly now: () => number;
  /** The timeout of an ordinary hub-link request, from which the hand-off timeout follows. */
  readonly linkTimeoutMs?: number;
}

export type PushHandoffResult =
  | { readonly status: "forwarded"; readonly answer: HubPushAnswer }
  /** The sender may already have sent. Never retry or fall back. */
  | { readonly status: "unconfirmed" }
  | { readonly status: "withdrawn" }
  /** This spoke does not hand its notifications on right now; it sends them itself. */
  | { readonly status: "not-handed"; readonly reason: "not-granted" | "no-coordinator" }
  | { readonly status: "unreachable" }
  /** The hub, or the standby, answered and refused; `kind` is its own word, journaled there. */
  | { readonly status: "declined"; readonly kind: string };

/** Who asked a spoke whether its grant ticks Push, once the signature and the roster said so. */
export type PushGrantAsker =
  | { readonly kind: "hub"; readonly memberId: HubMemberId }
  | { readonly kind: "standby"; readonly memberId: HubMemberId };

export type PushGrantCheckResult =
  | { readonly status: "granted" }
  | {
      readonly status: "refused";
      readonly kind:
        | "not-a-spoke"
        | "hub-revoked"
        | "push-not-granted"
        | "standby-not-granted"
        | "hub-reachable";
    };

export class SpokePushService {
  readonly #options: SpokePushOptions;

  constructor(options: SpokePushOptions) {
    this.#options = options;
  }

  /** Whether this spoke's hub grant ticks Push, which is the only reason it hands a notification on. */
  granted(): boolean {
    const link = this.#options.state.load().link;
    // A standing-in standby is the sender: it has no hub to hand to.
    return (
      link !== undefined &&
      link.removed !== true &&
      link.standIn === undefined &&
      this.#options.spoke.hubMayUse("push").status === "allowed"
    );
  }

  /** Hands one checked v2 delivery request to the hub, or to the standby this spoke follows. */
  async hand(delivery: HubPushHandoffV2, current = () => true): Promise<PushHandoffResult> {
    const link = this.#options.state.load().link;
    if (link === undefined || !this.granted())
      return { status: "not-handed", reason: "not-granted" };
    const target = coordinator(link);
    if (target === undefined) return { status: "not-handed", reason: "no-coordinator" };
    if (target.kind === "standby") {
      // A standby forwards for this spoke only where its person ticked Standby, and only while the hub is out of reach.
      if (this.#options.spoke.hubMayUse("standby").status === "refused") {
        return { status: "not-handed", reason: "not-granted" };
      }
      if (!(await this.#options.hubUnreachable())) {
        return { status: "not-handed", reason: "no-coordinator" };
      }
    }
    // The request can settle during the failover probe or while the pinned link opens.
    if (!current()) return { status: "withdrawn" };
    const identity = this.#options.identity();
    // A failed dial permits fallback. Only a failed guard proves cancellation,
    // and once the write starts, a lost reply cannot rule out delivery.
    let missingReply: PushHandoffResult = { status: "unreachable" };
    const answer = await sendHubLinkRequest({
      transport: this.#options.transport,
      target: {
        origin: target.origin,
        pin: listenerPinFromDigest(target.pin),
        current: () => {
          if (current()) return true;
          missingReply = { status: "withdrawn" };
          return false;
        },
        onDispatch: () => {
          missingReply = { status: "unconfirmed" };
        },
      },
      signHostPayload: identity.signing.signHostPayload,
      senderMemberId: String(link.selfMemberId),
      recipientMemberId: target.memberId,
      method: "POST",
      path: "/api/hub/push",
      body: JSON.stringify(delivery),
      // A hub that never held this key (a promoted standby) checks it against the roster.
      headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
      now: this.#options.now(),
      // The hub waits on this spoke (to confirm the grant) and then on the gateway before it answers.
      timeoutMs: handoffTimeoutMs(this.#options.linkTimeoutMs),
    });
    if (answer.status === "unreachable") return missingReply;
    const { response } = answer;
    try {
      if (response.ok)
        return { status: "forwarded", answer: decodeHubPushAnswer(await response.json()) };
      // The hub can return a server error while saving its count after sending.
      if (response.status >= 400 && response.status < 500) {
        const { kind } = decodePushRefusal(await response.json());
        return { status: "declined", kind };
      }
    } catch {
      // A malformed reply cannot establish whether the hub sent.
    }
    return { status: "unconfirmed" };
  }

  /**
   * The hub, or a standby standing in, asks whether it may forward this spoke's
   * notifications. The sender is already authenticated; this answers from the
   * spoke's own grant. A standby must also be one this spoke let stand in, and
   * only counts while this spoke cannot reach the hub.
   */
  async checkGrant(asker: PushGrantAsker): Promise<PushGrantCheckResult> {
    const link = this.#options.state.load().link;
    if (link === undefined) return { status: "refused", kind: "not-a-spoke" };
    if (link.removed === true) return { status: "refused", kind: "hub-revoked" };
    const principal: AuditActingPrincipal = { kind: "hub", memberId: asker.memberId };
    const refuse = (
      kind: "push-not-granted" | "standby-not-granted" | "hub-reachable",
    ): PushGrantCheckResult => {
      this.#journalRefusal(principal, asker.memberId, kind);
      return { status: "refused", kind };
    };
    if (this.#options.spoke.hubMayUse("push").status === "refused")
      return refuse("push-not-granted");
    if (asker.kind === "standby") {
      if (this.#options.spoke.hubMayUse("standby").status === "refused") {
        return refuse("standby-not-granted");
      }
      if (!(await this.#options.hubUnreachable())) return refuse("hub-reachable");
    }
    return { status: "granted" };
  }

  #journalRefusal(
    principal: AuditActingPrincipal,
    memberId: HubMemberId,
    reason: HubPushReason,
  ): void {
    this.#options.record({
      change: "push-refused",
      actingPrincipal: principal,
      memberId,
      pushReason: reason,
    });
  }
}

/** Who to hand to: the hub, or the standby whose roster this spoke follows because it could not reach the hub. */
function coordinator(link: HubLinkState):
  | {
      readonly kind: "hub" | "standby";
      readonly memberId: string;
      readonly origin: string;
      readonly pin: string;
    }
  | undefined {
  const signer = link.roster.signedBy;
  if (signer.kind === "standby") {
    const entry = link.roster.roster.members.find(
      (member) => String(member.memberId) === String(signer.memberId),
    );
    const origin = entry === undefined ? undefined : memberOrigin(entry);
    return entry === undefined || origin === undefined
      ? undefined
      : { kind: "standby", memberId: String(entry.memberId), origin, pin: entry.listenerPin };
  }
  return {
    kind: "hub",
    memberId: String(link.hubMemberId),
    origin: link.hubOrigin,
    pin: link.hubListenerPin,
  };
}
