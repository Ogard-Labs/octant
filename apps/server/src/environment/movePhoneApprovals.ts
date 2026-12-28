import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { decodeUtcTimestamp } from "@octant/contracts";
import type {
  MovePhoneCard,
  PersonalMove,
  PersonalMoveRequest,
} from "@octant/contracts/thread-move-requests";

interface PhoneOptions {
  readonly version: (source: string) => number;
  readonly selected: (source: string) => string | undefined;
  /** Current direct pairing and permission generation. Missing when paused or revoked. */
  readonly registration: (deviceId: string) => string | undefined;
  readonly sourceName: (id: string) => string | undefined;
  readonly destinationName: () => string;
  readonly now: () => number;
  /** Told when a phone's card appears or goes away. */
  readonly onChanged?: () => void;
}

interface Waiting {
  readonly card: MovePhoneCard;
  readonly source: string;
  readonly deviceId: string;
  readonly registration: string;
  readonly selection: string;
  readonly version: number;
  readonly review: string;
  decision: "waiting" | "approved" | "denied";
}

// No persistent capability. Preparing the exact move consumes the decision.
// A restart requires another unlock unless preparation was already durable.
export class MovePhoneApprovals {
  readonly #options: PhoneOptions;
  readonly #waiting = new Map<string, Waiting>();
  constructor(options: PhoneOptions) {
    this.#options = options;
  }
  required(source: string) {
    return this.#options.selected(source) !== undefined;
  }
  #current(entry: Waiting) {
    const { deviceId, registration, source, card } = entry;
    return (
      this.#options.now() < Date.parse(card.expiresAt) &&
      this.#options.selected(source) === deviceId &&
      this.#options.version(source) === entry.version &&
      this.#options.registration(deviceId) === registration
    );
  }
  #prune() {
    for (const [id, entry] of this.#waiting) if (!this.#current(entry)) this.#remove(id, entry);
  }
  #remove(id: string, entry: Waiting) {
    this.#waiting.delete(id);
    if (entry.decision === "waiting") this.#options.onChanged?.();
  }
  check(request: Extract<PersonalMoveRequest, { kind: "phone" }>, selection: string) {
    this.#prune();
    const { move, review, title } = request;
    const { source, moveId, threadId } = move;
    const existing = this.#waiting.get(moveId);
    if (existing)
      return existing.selection === selection &&
        existing.review === review &&
        existing.card.title === title
        ? existing.decision
        : "denied";
    if (!request.ask) return "expired";
    const deviceId = this.#options.selected(source);
    const registration = deviceId && this.#options.registration(deviceId);
    const name = this.#options.sourceName(source);
    if (!deviceId || !registration || !name) return "denied";
    for (const [id, entry] of this.#waiting) {
      if (entry.source === source && entry.card.threadId === threadId) this.#remove(id, entry);
    }
    this.#waiting.set(moveId, {
      source,
      deviceId,
      registration,
      selection,
      version: move.receiveVersion,
      review,
      decision: "waiting",
      card: {
        requestId: randomUUID(),
        source: name,
        destination: this.#options.destinationName(),
        threadId,
        title,
        mode: move.code
          ? THREAD_ROUTE.checkout
          : move.work
            ? THREAD_ROUTE.folder
            : THREAD_ROUTE.text,
        expiresAt: decodeUtcTimestamp(new Date(this.#options.now() + 300_000).toISOString()),
      },
    });
    this.#options.onChanged?.();
    return "waiting";
  }
  list(deviceId: string) {
    this.#prune();
    return Array.from(this.#waiting.values())
      .filter((entry) => entry.decision === "waiting" && entry.deviceId === deviceId)
      .map((entry) => entry.card);
  }
  answer(deviceId: string, requestId: string, approve: boolean) {
    this.#prune();
    for (const entry of this.#waiting.values()) {
      if (
        entry.card.requestId === requestId &&
        entry.deviceId === deviceId &&
        entry.decision === "waiting"
      ) {
        entry.decision = approve ? "approved" : "denied";
        this.#options.onChanged?.();
        return true;
      }
    }
    return false;
  }
  approved(move: PersonalMove, selection: string, title?: string) {
    const entry = this.#waiting.get(move.moveId);
    return (
      entry?.selection === selection &&
      entry.decision === "approved" &&
      (title === undefined || entry.card.title === title) &&
      this.#current(entry)
    );
  }
  finish(move: PersonalMove) {
    const entry = this.#waiting.get(move.moveId);
    if (entry?.source === move.source) this.#remove(move.moveId, entry);
  }
}
