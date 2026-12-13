import type { FollowUpNextMessage, ProviderSessionId } from "@octant/contracts";
import type { ProviderConnection } from "@octant/provider-sdk/driver";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { redactHostSecrets } from "../process/secretRedaction";
import { readNextMessage } from "./followUpSuggestionParsing";

/**
 * Owned by one admitted turn. A suppressed SDK suggestion has no end marker,
 * so bound the wait before the runner releases the session. No prediction
 * failure can fail a reply or replace its ordinary follow-ups.
 */
export class NativePromptPrediction {
  readonly #allowed: () => boolean;
  readonly #signal: AbortSignal | undefined;
  #result: Promise<FollowUpNextMessage | undefined> | undefined;

  constructor(allowed: () => boolean, signal?: AbortSignal) {
    this.#allowed = allowed;
    this.#signal = signal;
  }

  async read(
    connection: Pick<ProviderConnection, "predictNextMessage">,
    sessionId: ProviderSessionId,
  ): Promise<FollowUpNextMessage | undefined> {
    try {
      if (this.#signal?.aborted || !this.#allowed() || !connection.predictNextMessage) return;
      this.#result ??= this.#request((signal) =>
        connection.predictNextMessage?.(sessionId, signal),
      );
      const text = await this.#result;
      return this.#signal?.aborted || !this.#allowed() ? undefined : text;
    } catch {
      return undefined;
    }
  }

  async #request(
    request: (signal: AbortSignal) => Promise<string | undefined> | undefined,
  ): Promise<FollowUpNextMessage | undefined> {
    const lifetime = new AbortController();
    const timer = setTimeout(() => lifetime.abort(), 2000);
    const signal =
      this.#signal === undefined
        ? lifetime.signal
        : AbortSignal.any([this.#signal, lifetime.signal]);
    try {
      const aborted = new Promise<undefined>((resolve) => {
        signal.addEventListener("abort", () => resolve(undefined), { once: true });
      });
      const text = readNextMessage(await Promise.race([request(signal), aborted]));
      if (text === undefined || signal.aborted) return;
      return redactSecretsAndPrivateKeys(redactHostSecrets(text)) === text ? text : undefined;
    } finally {
      clearTimeout(timer);
      lifetime.abort();
    }
  }
}
