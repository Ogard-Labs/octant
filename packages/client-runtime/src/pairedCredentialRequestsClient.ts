import { Schema } from "effect";
import {
  CredentialRequestActionsView,
  CredentialRequestAnswer,
  CredentialRequestStartInput,
  CredentialRequestStartResult,
  CredentialRequestView,
  type CredentialRequestActionsView as CredentialRequestActionsViewType,
  type CredentialRequestAnswer as CredentialRequestAnswerType,
  type CredentialRequestStartInput as CredentialRequestStartInputType,
  type CredentialRequestStartResult as CredentialRequestStartResultType,
  type CredentialRequestView as CredentialRequestViewType,
} from "@octant/contracts/credential-request";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { bindFetchPort } from "./bindFetchPort";

export const CREDENTIAL_REQUESTS_PATH = "/api/credential-requests";
export const CREDENTIAL_REQUEST_ACTIONS_PATH = "/api/credential-requests/actions";
export const CREDENTIAL_REQUEST_START_PATH = "/api/credential-requests/start";

const decodeView = Schema.decodeUnknownSync(CredentialRequestView, {
  onExcessProperty: "error",
});
const decodeAnswer = Schema.decodeUnknownSync(CredentialRequestAnswer, {
  onExcessProperty: "error",
});
const decodeActionsView = Schema.decodeUnknownSync(CredentialRequestActionsView, {
  onExcessProperty: "error",
});
const decodeStartInput = Schema.decodeUnknownSync(CredentialRequestStartInput, {
  onExcessProperty: "error",
});
const decodeStartResult = Schema.decodeUnknownSync(CredentialRequestStartResult, {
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

export async function readCredentialRequestActionsView(
  response: Response,
): Promise<CredentialRequestActionsViewType> {
  if (!response.ok) throw new Error(`Listing credential actions failed with ${response.status}.`);
  return decodeActionsView(await response.json());
}

export async function readCredentialRequestStartResult(
  response: Response,
): Promise<CredentialRequestStartResultType> {
  if (response.status >= 400 && response.status < 500) {
    try {
      const body = decodeStartResult(await response.json());
      if (body.status === "refused") return body;
    } catch {
      // Fall through to generic refusal.
    }
    return { status: "refused" };
  }
  if (!response.ok) throw new Error(`Starting credential action failed with ${response.status}.`);
  return decodeStartResult(await response.json());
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
  readonly actions: (
    threadId: string,
    threadRoute: ThreadRoute,
    signal?: AbortSignal,
  ) => Promise<CredentialRequestActionsViewType>;
  readonly start: (
    input: CredentialRequestStartInputType,
  ) => Promise<CredentialRequestStartResultType>;
}

export function createPairedCredentialRequestsClient(
  options: PairedCredentialRequestsPort,
): PairedCredentialRequestsClient {
  const port = bindFetchPort(options.fetch);
  const endpoint = new URL(CREDENTIAL_REQUESTS_PATH, options.baseUrl);
  const actionsEndpoint = new URL(CREDENTIAL_REQUEST_ACTIONS_PATH, options.baseUrl);
  const startEndpoint = new URL(CREDENTIAL_REQUEST_START_PATH, options.baseUrl);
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
    actions: async (threadId, threadRoute, signal) => {
      const url = new URL(actionsEndpoint);
      url.searchParams.set("threadId", threadId);
      url.searchParams.set("threadRoute", threadRoute);
      const response = await port(url.toString(), {
        method: "GET",
        cache: "no-store",
        redirect: "error",
        ...(signal === undefined ? {} : { signal }),
      });
      return readCredentialRequestActionsView(response);
    },
    start: async (input) => {
      const encoded = decodeStartInput(input);
      const response = await port(startEndpoint.toString(), {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(encoded),
      });
      return readCredentialRequestStartResult(response);
    },
  };
}
