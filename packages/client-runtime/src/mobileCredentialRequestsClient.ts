import { Schema } from "effect";
import {
  CredentialRequestAnswer,
  CredentialRequestStartInput,
  type CredentialRequestActionsView,
  type CredentialRequestAnswer as CredentialRequestAnswerType,
  type CredentialRequestCard,
  type CredentialRequestStartInput as CredentialRequestStartInputType,
  type CredentialRequestStartResult,
} from "@octant/contracts/credential-request";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeCommandCredentialCommand,
  decodeCommandCredentialResult,
  type CommandCredentialCommand,
  type CommandCredentialResult,
} from "@octant/contracts/command-credentials";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  CREDENTIAL_REQUEST_ACTIONS_PATH,
  CREDENTIAL_REQUEST_START_PATH,
  CREDENTIAL_REQUESTS_PATH,
  readCredentialRequestActionsView,
  readCredentialRequestReply,
  readCredentialRequestStartResult,
  readCredentialRequestView,
} from "./pairedCredentialRequestsClient";

export const COMMAND_CREDENTIAL_BINDINGS_PATH = "/api/secret-stores/command-bindings";

const decodeAnswer = Schema.decodeUnknownSync(CredentialRequestAnswer, {
  onExcessProperty: "error",
});
const decodeStartInput = Schema.decodeUnknownSync(CredentialRequestStartInput, {
  onExcessProperty: "error",
});

/**
 * Lists pending and settled one-use credential requests for any text, folder,
 * or checkout thread on a paired host. Throws on non-2xx so callers can
 * separate empty from error.
 */
export async function listMobileCredentialRequests(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly signal?: AbortSignal;
}): Promise<ReadonlyArray<CredentialRequestCard>> {
  const query = `?threadId=${encodeURIComponent(input.threadId)}`;
  const response = await input.transport.authenticatedFetch({
    method: "GET",
    path: CREDENTIAL_REQUESTS_PATH,
    query,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return (await readCredentialRequestView(response)).requests;
}

/**
 * Lists owner-permitted 1Password actions available for a thread on a paired host.
 */
export async function listMobileCredentialRequestActions(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly threadRoute: ThreadRoute;
  readonly signal?: AbortSignal;
}): Promise<CredentialRequestActionsView> {
  const params = new URLSearchParams({
    threadId: input.threadId,
    threadRoute: input.threadRoute,
  });
  const response = await input.transport.authenticatedFetch({
    method: "GET",
    path: CREDENTIAL_REQUEST_ACTIONS_PATH,
    query: `?${params.toString()}`,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return readCredentialRequestActionsView(response);
}

/**
 * Starts a person-initiated one-use credential card in a thread on a paired host
 * without starting a model turn. The resulting card still requires approval.
 */
export async function startMobileCredentialRequest(input: {
  readonly transport: MobileRemoteTransport;
  readonly request: CredentialRequestStartInputType;
}): Promise<CredentialRequestStartResult> {
  const encoded = decodeStartInput(input.request);
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: CREDENTIAL_REQUEST_START_PATH,
    body: JSON.stringify(encoded),
    contentType: "application/json",
  });
  return readCredentialRequestStartResult(response);
}

/**
 * Submits a one-use credential or decline over the authenticated mobile session.
 * Never logs or echoes the submitted secret.
 */
export async function answerMobileCredentialRequest(input: {
  readonly transport: MobileRemoteTransport;
  readonly answer: CredentialRequestAnswerType;
}): Promise<boolean> {
  const encoded = decodeAnswer(input.answer);
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: CREDENTIAL_REQUESTS_PATH,
    body: JSON.stringify(encoded),
    contentType: "application/json",
  });
  return readCredentialRequestReply(response);
}

/**
 * Reads saved command bindings, pending run requests, and recent receipts for
 * one checkout thread on a paired host.
 */
export async function readMobileCommandCredentials(input: {
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly threadId: string;
  readonly signal?: AbortSignal;
}): Promise<CommandCredentialResult> {
  const params = new URLSearchParams({
    projectId: input.projectId,
    threadId: input.threadId,
  });
  const response = await input.transport.authenticatedFetch({
    method: "GET",
    path: COMMAND_CREDENTIAL_BINDINGS_PATH,
    query: `?${params.toString()}`,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (!response.ok) {
    throw new Error(`Reading credential commands failed with ${response.status}.`);
  }
  return decodeCommandCredentialResult(await response.json());
}

/**
 * Reviews, approves, denies, or cancels a saved command run on a paired host.
 * Saving or removing bindings remains local-window only on the host.
 */
export async function executeMobileCommandCredential(input: {
  readonly transport: MobileRemoteTransport;
  readonly command: Exclude<CommandCredentialCommand, { readonly kind: "save" | "remove" }>;
}): Promise<CommandCredentialResult> {
  const encoded = decodeCommandCredentialCommand(input.command);
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: COMMAND_CREDENTIAL_BINDINGS_PATH,
    body: JSON.stringify(encoded),
    contentType: "application/json",
  });
  if (!response.ok) {
    throw new Error(`Executing credential command failed with ${response.status}.`);
  }
  return decodeCommandCredentialResult(await response.json());
}
