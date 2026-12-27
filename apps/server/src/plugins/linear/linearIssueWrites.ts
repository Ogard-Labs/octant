import type { IntegrationExecutionResult } from "@octant/contracts/integration";
import {
  decodeLinearIssueActionFacts,
  type LinearIssueActionFacts,
} from "@octant/contracts/issue-actions";
import {
  decodeLinearIssueAssignInput,
  decodeLinearIssueCommentInput,
  decodeLinearIssueCreateInput,
  decodeLinearIssueGetInput,
  decodeLinearIssueLabelsInput,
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
  readName,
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

const ASSIGN_MUTATION = `mutation AssignIssue($id: String!, $assigneeId: String) {
  issueUpdate(id: $id, input: { assigneeId: $assigneeId }) { success }
}`;

const LABELS_MUTATION = `mutation ChangeIssueLabels($id: String!, $add: [String!], $remove: [String!]) {
  issueUpdate(id: $id, input: { addedLabelIds: $add, removedLabelIds: $remove }) { success }
}`;

// A label group cannot be put on an issue, only a label inside it.
const ACTION_FACTS_QUERY = `query IssueActionFacts($id: String!) {
  issue(id: $id) {
    id
    identifier
    state { id name type position }
    assignee { id displayName }
    labels(first: 50) { nodes { id name } }
    team {
      states(first: 100) { nodes { id name type position } }
      labels(first: 100, filter: { isGroup: { eq: false } }) { nodes { id name } }
      members(first: 100) { nodes { id displayName active } }
    }
  }
  issueLabels(first: 100, filter: { team: { null: true }, isGroup: { eq: false } }) {
    nodes { id name }
  }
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

export async function assignLinearIssue(
  hostPort: IntegrationHostPort,
  input: unknown,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  let request;
  try {
    request = decodeLinearIssueAssignInput(input);
  } catch {
    return refused("The Linear assignment is invalid.");
  }
  return writeWithScope(
    hostPort,
    ASSIGN_MUTATION,
    // Linear clears the assignee on null and ignores a missing one.
    { id: request.id, assigneeId: request.assigneeId ?? null },
    "issueUpdate",
    signal,
  );
}

export async function changeLinearIssueLabels(
  hostPort: IntegrationHostPort,
  input: unknown,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  let request;
  try {
    request = decodeLinearIssueLabelsInput(input);
  } catch {
    return refused("The Linear label change is invalid.");
  }
  return writeWithScope(hostPort, LABELS_MUTATION, request, "issueUpdate", signal);
}

/** Reads what the person may choose from on one issue. Needs only `read`. */
export async function readLinearIssueActionFacts(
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
  const credential = await requestLinearCredential(hostPort);
  if (credential.kind === "unauthorized") return refused(reconnectReason(credential.reconnect));
  if (credential.kind === "unavailable") return failed(LINEAR_ISSUE_UNAVAILABLE, true);
  const result = await graphqlWithReference(
    hostPort,
    credential.reference,
    credential.source,
    ACTION_FACTS_QUERY,
    { id: request.id },
    signal,
  );
  if (result.kind !== "ok") return failure(result);
  const facts = readActionFacts(
    result.body,
    credential.scopes === undefined || credential.scopes.includes("write"),
  );
  return facts === undefined ? refused(LINEAR_ISSUE_NOT_FOUND) : { kind: "ok", value: facts };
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

function readActionFacts(body: unknown, canWrite: boolean): LinearIssueActionFacts | undefined {
  if (!isRecord(body) || !isRecord(body.data) || !isRecord(body.data.issue)) return undefined;
  const issue = body.data.issue;
  const team = isRecord(issue.team) ? issue.team : {};
  const teamLabels = new Map(
    [...readNodes(team.labels), ...readNodes(body.data.issueLabels)].flatMap((node) => {
      const label = readChoice(node, node.name);
      return label === undefined ? [] : [[label.id, label] as const];
    }),
  );
  const assignee = isRecord(issue.assignee)
    ? readChoice(issue.assignee, issue.assignee.displayName)
    : undefined;
  try {
    return decodeLinearIssueActionFacts({
      id: issue.id,
      identifier: issue.identifier,
      canWrite,
      state: issue.state,
      states: readNodes(team.states),
      labels: readNodes(issue.labels).flatMap((node) => readChoice(node, node.name) ?? []),
      teamLabels: [...teamLabels.values()],
      ...(assignee === undefined ? {} : { assignee }),
      members: readNodes(team.members)
        .filter((node) => node.active === true)
        .flatMap((node) => readChoice(node, node.displayName) ?? []),
    });
  } catch {
    return undefined;
  }
}

function readNodes(value: unknown): ReadonlyArray<Record<string, unknown>> {
  return isRecord(value) && Array.isArray(value.nodes) ? value.nodes.filter(isRecord) : [];
}

function readChoice(
  node: Record<string, unknown>,
  label: unknown,
): { readonly id: string; readonly name: string } | undefined {
  const name = readName(label);
  return typeof node.id === "string" && name !== undefined ? { id: node.id, name } : undefined;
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
