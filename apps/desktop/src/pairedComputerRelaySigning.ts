// Main's half of a relay admission. The relay runs here, but the device key
// lives in the window that paired, and never leaves it. When the relay's or
// the computer's question arrives, main asks the window that sent the request
// to sign it, and the window answers with the signature and the key's public
// SPKI. For Octant Connect main first asks it which pairing to look for. Main
// asks only for text that reads exactly as a relay admission for the computer
// the request is for, takes an answer only from the window it asked, and
// gives up after the relay's own admission time.

import { relayAdmissionHost } from "@octant/client-runtime/paired-host-relay";
import type { RelayAdmissionSignature } from "@octant/client-runtime/relay-tunnel";
import type {
  PairedComputerIdentity,
  PairedComputerIdentityRequest,
  PairedComputerRelaySigningRequest,
} from "@octant/contracts/desktop-bridge";

/** The relay gives an admission this long; the window's answer must come inside it. */
export const RELAY_SIGNING_TIMEOUT_MS = 10_000;

const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const SPKI = /^[A-Za-z0-9_-]{80,512}$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;

export type PairedComputerWindowQuestion =
  | PairedComputerRelaySigningRequest
  | PairedComputerIdentityRequest;

export class PairedComputerRelaySigning<Window> {
  readonly #send: (window: Window, request: PairedComputerWindowQuestion) => void;
  readonly #newId: () => string;
  readonly #timeoutMs: number;
  readonly #pending = new Map<
    string,
    { readonly window: Window; readonly settle: (answer: Record<string, unknown>) => void }
  >();

  constructor(options: {
    readonly send: (window: Window, request: PairedComputerWindowQuestion) => void;
    readonly newId: () => string;
    readonly timeoutMs?: number;
  }) {
    this.#send = options.send;
    this.#newId = options.newId;
    this.#timeoutMs = options.timeoutMs ?? RELAY_SIGNING_TIMEOUT_MS;
  }

  /**
   * Asks `window` to sign one relay admission for the computer at `origin`,
   * whose host id is `hostId`. Rejects, asking nothing, for any other text;
   * rejects when the window refuses, answers malformed, or does not answer.
   */
  async ask(
    window: Window,
    request: { readonly origin: string; readonly hostId: string; readonly payload: string },
  ): Promise<RelayAdmissionSignature> {
    const { origin, payload } = request;
    if (relayAdmissionHost(payload) !== request.hostId) {
      throw new Error("Octant signs only a relay admission for that computer.");
    }
    const { signature, deviceSpki } = await this.#question(window, { origin, payload });
    if (
      typeof signature !== "string" ||
      !SIGNATURE.test(signature) ||
      typeof deviceSpki !== "string" ||
      !SPKI.test(deviceSpki)
    ) {
      throw new Error("The window did not sign the relay admission.");
    }
    return { signature, deviceSpki };
  }

  /** Asks `window` which pairing Octant Connect should look for; undefined when it has none there. */
  async identify(window: Window, origin: string): Promise<PairedComputerIdentity | undefined> {
    const { identityFingerprint, pairingKeyFingerprint } = await this.#question(window, { origin });
    return typeof identityFingerprint === "string" &&
      FINGERPRINT.test(identityFingerprint) &&
      typeof pairingKeyFingerprint === "string" &&
      FINGERPRINT.test(pairingKeyFingerprint)
      ? { identityFingerprint, pairingKeyFingerprint }
      : undefined;
  }

  /** The window's answer; taken only from the window that was asked. Returns whether it was. */
  answer(window: Window, value: unknown): boolean {
    if (typeof value !== "object" || value === null) return false;
    const answer = value as Record<string, unknown>;
    if (typeof answer.requestId !== "string") return false;
    const pending = this.#pending.get(answer.requestId);
    if (pending === undefined || pending.window !== window) return false;
    pending.settle(answer);
    return true;
  }

  /** What the window answered, or nothing when it did not in time. */
  #question(
    window: Window,
    question: { readonly origin: string; readonly payload?: string },
  ): Promise<Record<string, unknown>> {
    const requestId = this.#newId();
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle({}), this.#timeoutMs);
      const settle = (answer: Record<string, unknown>): void => {
        clearTimeout(timer);
        this.#pending.delete(requestId);
        resolve(answer);
      };
      this.#pending.set(requestId, { window, settle });
      this.#send(window, { requestId, ...question });
    });
  }
}
