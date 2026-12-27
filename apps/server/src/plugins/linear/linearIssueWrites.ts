import type { IntegrationExecutionResult } from "@octant/contracts/integration";
import {
  decodeLinearIssueCommentInput,
  decodeLinearIssueCreateInput,
  decodeLinearIssueGetInput,
  decodeLinearIssueSetStateInput,
  decodeLinearIssueWorkflow,
  LINEAR_MISSING_WRITE_SCOPE,
  type LinearIssueWorkflow,
} from "@octant/contracts/linear-issues";
import type { IntegrationHostPort } from "@octant/plugin-host/ports/integration";
import {
  graphqlWithReference,
  isRecord,
  LINEAR_ISSUE_FORBIDDEN,
  LINEAR_ISSUE_NOT_FOUND,
  LINEAR_ISSUE_RATE_LIMITED,
  LINEAR_ISSUE_UNAVAILABLE,
  linearGraphql,
  reconnectReason,
  requestLinearCredential,
  type LinearGraphqlResult,
} from "./linearGraphql";

const WORKFLOW_QUERY = `query IssueWorkflow($id: String!) {
  issue(id: $id) {
    id
    identifier
    url
    state { id name type position }
    team { states(first: 100) { nodes { id name type position } } }
  }
}`;

const SET_STATE_MUTATION = `mutation SetIssueState($id: String!, $stateId: String!) {
  issueUpdate(id: $id, input: { stateId: $stateId }) { success }
}`;

const COMMENT_MUTATION = `mutation CommentIssue($issueId: String!, $body: String!) {
  commentCreate(input: { issueId: $issueId, body: $body }) { success }
}`;

const CREATE_ISSUE_MUTATION = `mutation CreateIssue($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue { id identifier title url }
  }
}`;

/** Reads an issue's current state and its team's states. Needs only `read`. */
export async function readLinearIssueWorkflow(
  hostPort: IntegrationHostPort,
  input: unknown,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  let request;
  try {
    request = decodeLinearIssueGetInput(input);
  } catch {
    return refused("The Linear issue request is invalid.");
  }
  const result = await linearGraphql(hostPort, WORKFLOW_QUERY, { id: request.id }, signal);
  if (result.kind !== "ok") return failure(result);
  const workflow = readWorkflow(result.body);
  return workflow === undefined ? refused(LINEAR_ISSUE_NOT_FOUND) : { kind: "ok", value: workflow };
}

export async function setLinearIssueState(
  hostPort: IntegrationHostPort,
  input: unknown,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  let request;
  try {
    request = decodeLinearIssueSetStateInput(input);
  } catch {
    return refused("The Linear state change is invalid.");
  }
  return writeWithScope(hostPort, SET_STATE_MUTATION, request, "issueUpdate", signal);
}

export async function commentLinearIssue(
  hostPort: IntegrationHostPort,
  input: unknown,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  let request;
  try {
    request = decodeLinearIssueCommentInput(input);
  } catch {
    return refused("The Linear comment is invalid.");
  }
  return writeWithScope(
    hostPort,
    COMMENT_MUTATION,
    { issueId: request.id, body: request.body },
    "commentCreate",
    signal,
  );
}

export async function createLinearIssue(
  hostPort: IntegrationHostPort,
  input: unknown,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  let request;
  try {
    request = decodeLinearIssueCreateInput(input);
  } catch {
    return refused("The Linear issue creation request is invalid.");
  }
  const credential = await requestLinearCredential(hostPort);
  if (credential.kind === "unauthorized") return refused(reconnectReason(credential.reconnect));
  if (credential.kind === "unavailable") return failed(LINEAR_ISSUE_UNAVAILABLE, true);
  if (credential.scopes !== undefined && !credential.scopes.includes("write")) {
    return refused(LINEAR_MISSING_WRITE_SCOPE);
  }
  const variables = {
    input: {
      teamId: request.teamId,
      title: request.title,
      ...(request.description === undefined ? {} : { description: request.description }),
      ...(request.projectId === undefined ? {} : { projectId: request.projectId }),
      ...(request.assigneeId === undefined ? {} : { assigneeId: request.assigneeId }),
      ...(request.labelIds === undefined ? {} : { labelIds: request.labelIds }),
    },
  };
  const result = await graphqlWithReference(
    hostPort,
    credential.reference,
    credential.source,
    CREATE_ISSUE_MUTATION,
    variables,
    signal,
  );
  if (result.kind === "forbidden") return refused(LINEAR_MISSING_WRITE_SCOPE);
  if (result.kind !== "ok") return failure(result);
  const data = isRecord(result.body) && isRecord(result.body.data) ? result.body.data : undefined;
  const payload = data !== undefined && isRecord(data.issueCreate) ? data.issueCreate : undefined;
  const issue =
    payload !== undefined && payload.success === true && isRecord(payload.issue)
      ? payload.issue
      : undefined;
  if (
    issue === undefined ||
    typeof issue.id !== "string" ||
    typeof issue.identifier !== "string" ||
    typeof issue.title !== "string" ||
    typeof issue.url !== "string"
  ) {
    return failed(LINEAR_ISSUE_UNAVAILABLE, true);
  }
  return {
    kind: "ok",
    value: {
      id: issue.id,
      identifier: issue.identifier,
      title: issue.title,
      url: issue.url,
    },
  };
}

/**
 * Runs one mutation only with a token that may write. An OAuth grant from
 * before Octant asked for `write` is refused here, before any call, so the
 * person learns to reconnect instead of meeting a vague Linear error. A
 * personal key carries no scope the host can see; Linear's own refusal of
 * it maps to the same answer.
 */
async function writeWithScope(
  hostPort: IntegrationHostPort,
  mutation: string,
  variables: Readonly<Record<string, unknown>>,
  field: "issueUpdate" | "commentCreate",
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  const credential = await requestLinearCredential(hostPort);
  if (credential.kind === "unauthorized") return refused(reconnectReason(credential.reconnect));
  if (credential.kind === "unavailable") return failed(LINEAR_ISSUE_UNAVAILABLE, true);
  if (credential.scopes !== undefined && !credential.scopes.includes("write")) {
    return refused(LINEAR_MISSING_WRITE_SCOPE);
  }
  const result = await graphqlWithReference(
    hostPort,
    credential.reference,
    credential.source,
    mutation,
    variables,
    signal,
  );
  if (result.kind === "forbidden") return refused(LINEAR_MISSING_WRITE_SCOPE);
  if (result.kind !== "ok") return failure(result);
  const data = isRecord(result.body) && isRecord(result.body.data) ? result.body.data : undefined;
  const payload = data !== undefined && isRecord(data[field]) ? data[field] : undefined;
  return payload?.success === true
    ? { kind: "ok", value: { applied: true } }
    : failed(LINEAR_ISSUE_UNAVAILABLE, true);
}

function readWorkflow(body: unknown): LinearIssueWorkflow | undefined {
  if (!isRecord(body) || !isRecord(body.data) || !isRecord(body.data.issue)) return undefined;
  const issue = body.data.issue;
  const team = isRecord(issue.team) ? issue.team : undefined;
  const states = team !== undefined && isRecord(team.states) ? team.states.nodes : undefined;
  try {
    return decodeLinearIssueWorkflow({
      id: issue.id,
      identifier: issue.identifier,
      url: issue.url,
      state: issue.state,
      teamStates: Array.isArray(states) ? states : [],
    });
  } catch {
    return undefined;
  }
}

function failure(
  result: Exclude<LinearGraphqlResult, { readonly kind: "ok" }>,
): IntegrationExecutionResult {
  if (result.kind === "unauthorized") return refused(reconnectReason(result.reconnect));
  if (result.kind === "forbidden") return refused(LINEAR_ISSUE_FORBIDDEN);
  if (result.kind === "rate-limited") return failed(LINEAR_ISSUE_RATE_LIMITED, true);
  return failed(LINEAR_ISSUE_UNAVAILABLE, true);
}

function refused(reason: string): IntegrationExecutionResult {
  return { kind: "refused", reason };
}

function failed(reason: string, retryable: boolean): IntegrationExecutionResult {
  return { kind: "failed", reason, retryable };
}
