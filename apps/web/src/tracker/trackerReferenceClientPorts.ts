import type { GithubClient } from "@octant/client-runtime/github-client";
import {
  IntegrationClientFailure,
  type IntegrationClient,
} from "@octant/client-runtime/integration-client";
import { issueForgeState } from "../ui/forgeState";
import type { TrackerReferenceResolvePorts } from "./trackerReferenceResolve";
import {
  githubUnavailableReason,
  linearFailureToLookup,
  linearStateToChipState,
} from "./trackerReferenceResolve";

export interface TrackerReferenceClientPortsInput {
  readonly github?: {
    readonly available: boolean;
    readonly client: GithubClient;
  };
  readonly linear?: {
    readonly available: boolean;
    readonly accountRef?: string | undefined;
    readonly client: IntegrationClient;
  };
}

/**
 * Bind the App's existing GitHub and Linear clients into the narrow resolve
 * ports. Display fields only — body, comments, and credential material stay
 * on the catalogue / integration routes.
 */
export function createTrackerReferenceClientPorts(
  input: TrackerReferenceClientPortsInput,
): TrackerReferenceResolvePorts {
  const githubInput = input.github;
  const linearInput = input.linear;

  return {
    ...(githubInput === undefined
      ? {}
      : {
          github: {
            available: githubInput.available,
            readIssue: async ({
              owner,
              name,
              number,
            }: {
              readonly owner: string;
              readonly name: string;
              readonly number: number;
            }) => {
              const response = await githubInput.client.readCatalogue({
                kind: "issue",
                owner,
                name,
                number,
              });
              if (response.kind === "unavailable") {
                return {
                  kind: "unavailable" as const,
                  reason: githubUnavailableReason(response.reason),
                  ...(response.remediation === undefined
                    ? {}
                    : { remediation: response.remediation }),
                  ...(response.retryAfterSeconds === undefined
                    ? {}
                    : { retryAfterSeconds: response.retryAfterSeconds }),
                };
              }
              if (response.kind !== "issue") {
                return { kind: "unavailable" as const, reason: "unavailable" as const };
              }
              return {
                kind: "resolved" as const,
                title: response.issue.title,
                url: response.issue.url,
                state: response.issue.state,
                issueState: issueForgeState(response.issue.state, response.issue.stateReason),
                ...(response.issue.assignees === undefined
                  ? {}
                  : { assignees: response.issue.assignees }),
              };
            },
          },
        }),
    ...(linearInput === undefined
      ? {}
      : {
          linear: {
            available: linearInput.available,
            ...(linearInput.accountRef === undefined ? {} : { accountRef: linearInput.accountRef }),
            getIssue: async (key: string) => {
              try {
                if (typeof linearInput.client.getIssueByIdentifier === "function") {
                  try {
                    const detail =
                      linearInput.accountRef === undefined
                        ? await linearInput.client.getIssueByIdentifier({ identifier: key })
                        : await linearInput.client.getIssueByIdentifier(
                            { identifier: key },
                            linearInput.accountRef,
                          );
                    return {
                      kind: "resolved" as const,
                      title: detail.title,
                      url: detail.url,
                      state: linearStateToChipState(detail.state.type),
                      issueState: issueForgeState(detail.state.type),
                      stateName: detail.state.name,
                      ...(detail.assignee === undefined ? {} : { assignees: [detail.assignee] }),
                      ...(detail.priority === undefined ? {} : { priority: detail.priority }),
                    };
                  } catch (error) {
                    if (
                      !(error instanceof IntegrationClientFailure) ||
                      !isUnsupportedDirectLookup(error)
                    ) {
                      throw error;
                    }
                  }
                }
                const page =
                  linearInput.accountRef === undefined
                    ? await linearInput.client.listIssues({ search: key, pageSize: 50 })
                    : await linearInput.client.listIssues(
                        { search: key, pageSize: 50 },
                        linearInput.accountRef,
                      );
                const row = page.rows.find((candidate) => candidate.identifier === key);
                if (row === undefined) {
                  return { kind: "not-found" as const };
                }
                return {
                  kind: "resolved" as const,
                  title: row.title,
                  url: row.url,
                  state: linearStateToChipState(row.state.type),
                  issueState: issueForgeState(row.state.type),
                  stateName: row.state.name,
                  ...(row.assignee === undefined ? {} : { assignees: [row.assignee] }),
                };
              } catch (error) {
                if (error instanceof IntegrationClientFailure) {
                  return linearFailureToLookup(error.message);
                }
                return { kind: "unavailable" as const, reason: "unavailable" as const };
              }
            },
          },
        }),
  };
}

function isUnsupportedDirectLookup(error: IntegrationClientFailure): boolean {
  const normalized = error.message.toLowerCase();
  return (
    normalized.includes("operations are not available") ||
    normalized.includes("operation is not available") ||
    normalized.includes("not supported") ||
    normalized.includes("unsupported") ||
    normalized.includes("unknown operation")
  );
}
