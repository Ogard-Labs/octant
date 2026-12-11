import { Schema } from "effect";
import {
  CredentialRequestAnswer,
  CredentialRequestView,
  type CredentialRequestAnswer as CredentialRequestAnswerType,
  type CredentialRequestView as CredentialRequestViewType,
} from "@octant/contracts/credential-request";
import { bindFetchPort } from "./bindFetchPort";

export const CREDENTIAL_REQUESTS_PATH = "/api/credential-requests";

const decodeView = Schema.decodeUnknownSync(CredentialRequestView, {
  onExcessProperty: "error",
});
const decodeAnswer = Schema.decodeUnknownSync(CredentialRequestAnswer, {
  onExcessProperty: "error",
});
const CredentialRequestReply = Schema.Struct({
  status: Schema.Literals(["accepted", "refused"]),
});
const decodeReply = Schema.decodeUnknownSync(CredentialRequestReply, {
  onExcessProperty: "error",
});

/**
 * Decodes one thread's one-use credential requests. Throws when the host
 * refused or could not be reached, so callers distinguish empty from offline.
 */
export async function readCredentialRequestView(
  response: Response,
): Promise<CredentialRequestViewType> {
  if (!response.ok) throw new Error(`Listing credential requests failed with ${response.status}.`);
  return decodeView(await response.json());
}

/**
 * Decodes the host's answer to a one-use credential submission. Returns false
 * for 4xx/refused responses and throws when the outcome is unknown.
 */
export async function readCredentialRequestReply(response: Response): Promise<boolean> {
  if (response.status >= 400 && response.status < 500) return false;
  if (!response.ok) throw new Error("The host did not confirm the credential submission.");
  return decodeReply(await response.json()).status === "accepted";
}

/**
 * A device session's port to its paired host: the session owns the destination,
 * so the base URL shapes only the path and no window capability is sent.
 */
export interface PairedCredentialRequestsPort {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
}

export interface PairedCredentialRequestsClient {
  readonly read: (threadId: string, signal?: AbortSignal) => Promise<CredentialRequestViewType>;
  readonly answer: (answer: CredentialRequestAnswerType) => Promise<boolean>;
}

export function createPairedCredentialRequestsClient(
  options: PairedCredentialRequestsPort,
): PairedCredentialRequestsClient {
  const port = bindFetchPort(options.fetch);
  const endpoint = new URL(CREDENTIAL_REQUESTS_PATH, options.baseUrl);
  return {
    read: async (threadId, signal) => {
      const url = new URL(endpoint);
      url.searchParams.set("threadId", threadId);
      const response = await port(url.toString(), {
        method: "GET",
        cache: "no-store",
        redirect: "error",
        ...(signal === undefined ? {} : { signal }),
      });
      return readCredentialRequestView(response);
    },
    answer: async (answer) => {
      const encoded = decodeAnswer(answer);
      const response = await port(endpoint.toString(), {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(encoded),
      });
      return readCredentialRequestReply(response);
    },
  };
}
