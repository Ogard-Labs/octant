import {
  decodeGithubRecentRepositoryCommand,
  decodeHostAnswer,
  type GithubCatalogueReadRequest,
} from "@octant/contracts";
import {
  decodeIssueActionCommand,
  decodeIssueActionContextQuery,
  ISSUE_ACTION_CONTEXT_PATH,
  ISSUE_ACTIONS_PATH,
  IssueActionContext,
  IssueActionOutcome,
  type IssueActionCommand,
  type IssueActionContextQuery,
} from "@octant/contracts/issue-actions";
import type { GithubClient } from "./githubClient";
import { createIntegrationClient, type IntegrationClient } from "./integrationClient";
import { readMobileGithubCatalogue } from "./mobileGithubCloneClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { createMobileProductFetch, MOBILE_PRODUCT_BASE_URL } from "./mobileProductFetch";

/**
 * Why a computer gave no answer about an issue. `needs-update` is an Octant
 * from before it could answer issues, `refused` a phone paired below Full.
 */
export type MobileIssueNoAnswer =
  | { readonly status: "needs-update" }
  | { readonly status: "refused" }
  /**
   * No answer the phone could read. An action may have been done all the same,
   * so asking again has to send the same request id.
   */
  | { readonly status: "no-answer" };

export type MobileIssueAnswer<Value> =
  | { readonly status: "answered"; readonly value: Value }
  | MobileIssueNoAnswer;

/** What the person's controls may name on one issue, read from its computer. */
export function readMobileIssueActionContext(
  transport: MobileRemoteTransport,
  query: IssueActionContextQuery,
  signal?: AbortSignal,
): Promise<MobileIssueAnswer<IssueActionContext>> {
  return ask(
    transport,
    ISSUE_ACTION_CONTEXT_PATH,
    decodeIssueActionContextQuery(query),
    decodeHostAnswer(IssueActionContext),
    signal,
  );
}

/** Sends one answer to an issue. A retry of a lost answer passes the very same command. */
export function sendMobileIssueAction(
  transport: MobileRemoteTransport,
  command: IssueActionCommand,
): Promise<MobileIssueAnswer<IssueActionOutcome>> {
  return ask(
    transport,
    ISSUE_ACTIONS_PATH,
    decodeIssueActionCommand(command),
    decodeHostAnswer(IssueActionOutcome),
  );
}

/** The GitHub catalogue as the merged issue list reads it, over a phone's session. */
export function mobileGithubCatalogueReader(
  transport: MobileRemoteTransport,
  signal?: AbortSignal,
): Pick<GithubClient, "readCatalogue"> {
  return {
    readCatalogue: async (request: GithubCatalogueReadRequest) => {
      const result = await readMobileGithubCatalogue(transport, request, signal);
      if (result.status !== "ready") throw new Error(result.message);
      return result.value;
    },
  };
}

/**
 * Puts a repository the person chose first among the computer's recent ones,
 * as its own issue list does. Nothing on the phone depends on the answer.
 */
export async function recordMobileRecentRepository(
  transport: MobileRemoteTransport,
  nodeId: string,
): Promise<void> {
  try {
    await transport.authenticatedFetch({
      method: "POST",
      path: "/api/github/catalogue/recents",
      contentType: "application/json",
      body: JSON.stringify(
        decodeGithubRecentRepositoryCommand({ kind: "record-recent-repository", nodeId }),
      ),
    });
  } catch {
    // The next choice records itself.
  }
}

/** Linear's accounts and issue reads over a phone's session. */
export function createMobileLinearClient(transport: MobileRemoteTransport): IntegrationClient {
  return createIntegrationClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    fetch: createMobileProductFetch(transport),
    windowCapability: "",
    slug: "linear",
  });
}

async function ask<Value>(
  transport: MobileRemoteTransport,
  path: string,
  body: unknown,
  decode: (value: unknown) => Value,
  signal?: AbortSignal,
): Promise<MobileIssueAnswer<Value>> {
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path,
      contentType: "application/json",
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
    // These routes never answer 404 themselves: only a computer without them does.
    if (response.status === 404) return { status: "needs-update" };
    if (response.status === 401 || response.status === 403) return { status: "refused" };
    if (!response.ok) return { status: "no-answer" };
    return { status: "answered", value: decode(await response.json()) };
  } catch {
    return { status: "no-answer" };
  }
}
