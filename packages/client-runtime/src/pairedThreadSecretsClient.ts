import {
  decodeThreadSecretCommandResult,
  decodeThreadSecretsView,
  type PairedThreadSecretCommand,
  type ThreadSecretAnswer,
  type ThreadSecretsView,
} from "@octant/contracts/thread-secrets";
import { bindFetchPort } from "./bindFetchPort";
import type { ThreadSecretReply } from "./threadSecretsClient";

/**
 * The one path a device that acts as the host's person reads and answers a
 * thread's secret cards on. Nothing of a linked store is on it.
 */
export const PAIRED_THREAD_SECRETS_PATH = "/api/thread-secrets/paired";

/** A thread's cards this device may answer. A refused read throws, so "nothing waits" differs from "could not ask". */
export async function readPairedThreadSecrets(response: Response): Promise<ThreadSecretsView> {
  if (!response.ok) throw new Error(`Listing secret cards failed with ${response.status}.`);
  return decodeThreadSecretsView(await response.json());
}

/** The host's answer to one card. Throws where the outcome is not known. */
export async function readPairedThreadSecretReply(response: Response): Promise<ThreadSecretReply> {
  // The host refuses a request before it reads an answer from it.
  if (response.status >= 400 && response.status < 500) return { status: "not-taken" };
  if (!response.ok) throw new Error("The host did not take the answer.");
  return decodeThreadSecretCommandResult(await response.json());
}

/**
 * A device session's way to its host: the session owns the destination, so the
 * base URL only shapes the path, and no window capability is sent.
 */
export interface PairedThreadSecretsPort {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
}

/** A thread's secret cards on a host this device acts as the person on. */
export interface PairedThreadSecretsClient {
  /** The thread's cards this device may answer. Throws where the host could not be asked. */
  readonly read: (threadId: string, signal?: AbortSignal) => Promise<ThreadSecretsView>;
  /** Sends one answer. Throws where the outcome is not known. */
  readonly answer: (threadId: string, answer: ThreadSecretAnswer) => Promise<ThreadSecretReply>;
}

/** A paired browser's, or a desktop window's for another computer, over that session. */
export function createPairedThreadSecretsClient(
  options: PairedThreadSecretsPort,
): PairedThreadSecretsClient {
  const port = bindFetchPort(options.fetch);
  const endpoint = new URL(PAIRED_THREAD_SECRETS_PATH, options.baseUrl).toString();
  const send = (command: PairedThreadSecretCommand, signal?: AbortSignal) =>
    port(endpoint, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(command),
      ...(signal === undefined ? {} : { signal }),
    });
  return {
    read: async (threadId, signal) =>
      readPairedThreadSecrets(await send({ kind: "list", threadId }, signal)),
    answer: async (threadId, answer) =>
      readPairedThreadSecretReply(await send({ kind: "answer", threadId, answer })),
  };
}
