// Asking another computer to sign in. A person in this computer's own window
// asks one computer it is linked to directly to sign in to a provider account.
// This computer sends the request over that link and keeps one word about it:
// still asked, the outcome word the other computer reported, or why it refused.
// It never signs in for the other computer, never sees a code, an address, or an
// account name, and starts nothing: the other computer's person decides, and the
// provider's own sign-in runs there.

import type { SetupLinks } from "./directComputerLinks";
import { directSignInPath } from "./directSignIn";
import { sendDirectMessage } from "./directServiceLink";
import { randomUUID } from "node:crypto";
import {
  HubMemberId,
  HubSignInReason,
  HubSignInRequestId,
  UtcTimestamp,
  type AuditActingPrincipal,
  type HubMembershipChangedPayload,
  type HubSignInAsk,
  type HubSignInHubEntry,
  type HubSignInOutcomeReport,
} from "@octant/contracts";
import { Schema } from "effect";
import type { HubHostIdentity } from "./hubLink";
import type { HubStatePort, SignInAskRecord } from "./hubStateStore";
import type { HubTransport } from "./pinnedHubTransport";

const decodeRequestId = Schema.decodeUnknownSync(HubSignInRequestId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const isReason = Schema.is(HubSignInReason);
/** This computer keeps this many requests; asking past it forgets the oldest. */
const MAX_ASKS = 64;

export interface SignInServiceOptions {
  readonly links: SetupLinks;
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly record: (change: HubMembershipChangedPayload) => void;
  readonly now: () => number;
  readonly newRequestId?: () => string;
}

export type AskOutcome =
  | { readonly status: "asked"; readonly requestId: HubSignInRequestId }
  | { readonly status: "refused"; readonly kind: HubSignInReason };

export type OutcomeReceipt =
  | { readonly status: "recorded" }
  | { readonly status: "refused"; readonly kind: "unknown-request" };

export class SignInService {
  readonly #options: SignInServiceOptions;

  constructor(options: SignInServiceOptions) {
    this.#options = options;
  }

  targets() {
    return this.#options.links().setupComputers("requestSignIn");
  }

  /** The latest request to each computer and kind, newest first. */
  status(): ReadonlyArray<HubSignInHubEntry> {
    const asks = [...this.#asks()].sort((a, b) => a.askedAtMs - b.askedAtMs);
    const latest = new Map<string, SignInAskRecord>();
    for (const ask of asks) latest.set(`${String(ask.memberId)}:${ask.kind}`, ask);
    return [...latest.values()]
      .sort((a, b) => b.askedAtMs - a.askedAtMs)
      .map((ask) => ({
        memberId: ask.memberId,
        requestId: ask.requestId,
        kind: ask.kind,
        askedAt: decodeTimestamp(new Date(ask.askedAtMs).toISOString()),
        result:
          ask.refused !== undefined
            ? { refused: ask.refused }
            : (ask.outcome ?? ("asked" as const)),
      }));
  }

  /**
   * Sends one request to one computer. Reaching it is not it taking the request:
   * it answers for itself, and a refusal is kept as its reason word.
   */
  async ask(request: HubSignInAsk, principal: AuditActingPrincipal): Promise<AskOutcome> {
    const links = this.#options.links();
    const peer = links.setupPeer(request.memberId);
    if (!peer?.access.requestSignIn) {
      return {
        status: "refused",
        kind: links.has(request.memberId) ? "sign-in-not-granted" : "unknown-member",
      };
    }
    const requestId = decodeRequestId((this.#options.newRequestId ?? randomUUID)());
    const asked: SignInAskRecord = {
      memberId: request.memberId,
      requestId,
      kind: request.kind,
      askedAtMs: this.#options.now(),
      directVersion: peer.version,
    };
    // Held before it is sent, because a quick person there can answer before this call returns.
    this.#save(asked);
    this.#options.record({
      change: "sign-in-asked",
      actingPrincipal: principal,
      memberId: request.memberId,
      signInRequestId: requestId,
      signInKind: request.kind,
    });
    const reply = await sendDirectMessage(
      this.#options,
      peer,
      directSignInPath,
      { requestId, kind: request.kind },
      1024,
    );
    if (!reply) return this.#refuse(asked, principal, "unreachable");
    if (!reply.ok) return this.#refuse(asked, principal, await refusalReason(reply));
    peer.used();
    return { status: "asked", requestId };
  }

  /**
   * The other computer tells this one how a request it accepted or let lapse
   * ended. Only the computer the request was sent to, over the same link version,
   * can end it, and only once: a repeat of the same word is accepted so it can
   * retry a report whose answer was lost.
   */
  receiveOutcome(
    senderMemberId: string,
    report: HubSignInOutcomeReport,
    directVersion: number,
  ): OutcomeReceipt {
    const ask = this.#asks().find(
      (entry) =>
        String(entry.requestId) === String(report.requestId) &&
        String(entry.memberId) === senderMemberId &&
        entry.directVersion === directVersion &&
        entry.refused === undefined,
    );
    if (ask === undefined) return { status: "refused", kind: "unknown-request" };
    if (ask.outcome !== undefined && ask.outcome !== report.outcome) {
      return { status: "refused", kind: "unknown-request" };
    }
    if (ask.outcome === undefined) {
      this.#save({ ...ask, outcome: report.outcome });
      this.#options.record({
        change: "sign-in-outcome-received",
        actingPrincipal: { kind: "hub", memberId: decodeMemberId(senderMemberId) },
        memberId: ask.memberId,
        signInRequestId: ask.requestId,
        signInKind: ask.kind,
        signInOutcome: report.outcome,
      });
    }
    return { status: "recorded" };
  }

  #refuse(
    ask: SignInAskRecord,
    principal: AuditActingPrincipal,
    kind: HubSignInReason,
  ): AskOutcome {
    this.#save({ ...ask, refused: kind });
    this.#options.record({
      change: "sign-in-ask-refused",
      actingPrincipal: principal,
      memberId: ask.memberId,
      signInRequestId: ask.requestId,
      signInKind: ask.kind,
      signInReason: kind,
    });
    return { status: "refused", kind };
  }

  #save(ask: SignInAskRecord): void {
    const asks = this.#asks();
    const known = asks.some((entry) => entry.requestId === ask.requestId);
    this.#options.state.save({
      ...this.#options.state.load(),
      directSignInSent: {
        asks: (known
          ? asks.map((entry) => (entry.requestId === ask.requestId ? ask : entry))
          : [...asks, ask]
        ).slice(-MAX_ASKS),
      },
    });
  }

  #asks(): ReadonlyArray<SignInAskRecord> {
    return this.#options.state.load().directSignInSent?.asks ?? [];
  }
}

const decodeMemberId = Schema.decodeUnknownSync(HubMemberId);

/** The other computer's own word for why it did not take the request. */
async function refusalReason(response: Response): Promise<HubSignInReason> {
  try {
    const body: unknown = await response.json();
    const kind = typeof body === "object" && body !== null && "kind" in body ? body.kind : "";
    if (isReason(kind)) return kind;
  } catch {
    // An answer that is not JSON is a refusal without a reason.
  }
  return "answer-refused";
}
