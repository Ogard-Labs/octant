import type { IntegrationExecutionResult } from "@octant/contracts/integration";
import {
  decodeLinearIssueGetByIdentifierInput,
  decodeLinearIssueGetInput,
  decodeLinearIssueListInput,
  LINEAR_ISSUE_FILTERS_OPERATION,
  LINEAR_ISSUE_GET_BY_IDENTIFIER_OPERATION,
  LINEAR_ISSUE_GET_OPERATION,
  LINEAR_ISSUE_LIST_OPERATION,
  LINEAR_ISSUE_ACTION_FACTS_OPERATION,
  LINEAR_ISSUE_ASSIGN_OPERATION,
  LINEAR_ISSUE_COMMENT_OPERATION,
  LINEAR_ISSUE_CREATE_OPERATION,
  LINEAR_ISSUE_LABELS_OPERATION,
  LINEAR_ISSUE_SET_STATE_OPERATION,
  LINEAR_ISSUE_WORKFLOW_OPERATION,
  type LinearIssueDetail,
  type LinearIssuePriority,
  type LinearIssueFilterOption,
  type LinearIssueFilterOptions,
  type LinearIssueListFilter,
  type LinearIssueListPage,
  type LinearIssueRow,
} from "@octant/contracts/linear-issues";
import type { IntegrationHostPort } from "@octant/plugin-host/ports/integration";
import {
  assignLinearIssue,
  changeLinearIssueLabels,
  commentLinearIssue,
  createLinearIssue,
  readLinearIssueActionFacts,
  readLinearIssueWorkflow,
  setLinearIssueState,
} from "./linearIssueWrites";
import {
  LINEAR_ASSIGNMENT_SOURCE_OPERATION,
  executeLinearAssignmentSource,
} from "./linearAssignmentSource";
import {
  boundUtf8,
  isRecord,
  LINEAR_ISSUE_FORBIDDEN,
  LINEAR_ISSUE_NOT_FOUND,
  LINEAR_ISSUE_RATE_LIMITED,
  LINEAR_ISSUE_UNAVAILABLE,
  linearGraphql,
  readName,
  reconnectReason,
  type LinearGraphqlResult,
} from "./linearGraphql";

const DEFAULT_PAGE_SIZE = 25;
const ISSUE_BODY_MAX_BYTES = 8 * 1024;
const IDENTIFIER_PATTERN = /^([A-Z][A-Z0-9]{0,9})-(\d{1,9})$/;
const LINEAR_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

const ISSUES_QUERY = `query BrowseIssues($first: Int!, $after: String, $filter: IssueFilter) {
  issues(first: $first, after: $after, filter: $filter, orderBy: updatedAt) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      identifier
      title
      url
      team { id key }
      project { id }
      state { name type }
      assignee { name }
      createdAt
    }
  }
}`;

const ISSUE_QUERY = `query IssueDetail($id: String!) {
  issue(id: $id) {
    id
    identifier
    title
    description
    url
    team { id key }
    project { id }
    state { name type }
    assignee { name }
    priority
    comments(first: 10) {
      nodes {
        body
        createdAt
        user { name }
      }
    }
  }
}`;

const ISSUE_BY_IDENTIFIER_QUERY = `query IssueByIdentifier($teamKey: String!, $number: Float!) {
  issues(first: 1, filter: { team: { key: { eqIgnoreCase: $teamKey } }, number: { eq: $number } }) {
    nodes {
      id
      identifier
      title
      description
      url
      team { id key }
      project { id }
      state { name type }
      assignee { name }
      priority
      comments(first: 10) {
        nodes {
          body
          createdAt
          user { name }
        }
      }
    }
  }
}`;

const FILTERS_QUERY = `query IssueFilters {
  teams(first: 50) { nodes { id name key } }
  users(first: 49) { nodes { id name } }
  workflowStates(first: 100) { nodes { id name type team { key } } }
  projects(first: 50) { nodes { id name } }
}`;

export async function executeLinearIssueOperation(
  hostPort: IntegrationHostPort,
  operationId: string,
  input: unknown,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  if (operationId === LINEAR_ASSIGNMENT_SOURCE_OPERATION)
    return executeLinearAssignmentSource(hostPort, input, signal);
  if (operationId === LINEAR_ISSUE_LIST_OPERATION) {
    return listIssues(hostPort, input, signal);
  }
  if (operationId === LINEAR_ISSUE_GET_OPERATION) {
    return getIssue(hostPort, input, signal);
  }
  if (operationId === LINEAR_ISSUE_GET_BY_IDENTIFIER_OPERATION) {
    return getIssueByIdentifier(hostPort, input, signal);
  }
  if (operationId === LINEAR_ISSUE_FILTERS_OPERATION) {
    return listFilters(hostPort, signal);
  }
  if (operationId === LINEAR_ISSUE_WORKFLOW_OPERATION) {
    return readLinearIssueWorkflow(hostPort, input, signal);
  }
  if (operationId === LINEAR_ISSUE_SET_STATE_OPERATION) {
    return setLinearIssueState(hostPort, input, signal);
  }
  if (operationId === LINEAR_ISSUE_COMMENT_OPERATION) {
    return commentLinearIssue(hostPort, input, signal);
  }
  if (operationId === LINEAR_ISSUE_CREATE_OPERATION) {
    return createLinearIssue(hostPort, input, signal);
  }
  if (operationId === LINEAR_ISSUE_ASSIGN_OPERATION) {
    return assignLinearIssue(hostPort, input, signal);
  }
  if (operationId === LINEAR_ISSUE_LABELS_OPERATION) {
    return changeLinearIssueLabels(hostPort, input, signal);
  }
  if (operationId === LINEAR_ISSUE_ACTION_FACTS_OPERATION) {
    return readLinearIssueActionFacts(hostPort, input, signal);
  }
  return refused("Linear issue operations are not available.");
}

async function listIssues(
  hostPort: IntegrationHostPort,
  input: unknown,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  let request;
  try {
    request = decodeLinearIssueListInput(input ?? {});
  } catch {
    return refused("The Linear issue list request is invalid.");
  }
  const exact = request.identifier === undefined ? undefined : identifierClause(request.identifier);
  if (request.identifier !== undefined && exact === undefined) {
    return refused("The Linear issue list request is invalid.");
  }
  const filter = buildIssueFilter(request.search, exact, request.filter);
  const variables: Record<string, unknown> = {
    first: request.pageSize ?? DEFAULT_PAGE_SIZE,
  };
  if (request.cursor !== undefined) variables.after = request.cursor;
  if (filter !== undefined) variables.filter = filter;
  const result = await linearGraphql(hostPort, ISSUES_QUERY, variables, signal);
  if (result.kind !== "ok") return graphqlFailure(result);
  const page = readIssuePage(result.body);
  if (page === undefined) return failed(LINEAR_ISSUE_UNAVAILABLE, true);
  return { kind: "ok", value: page };
}

async function getIssue(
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
  const result = await linearGraphql(hostPort, ISSUE_QUERY, { id: request.id }, signal);
  if (result.kind !== "ok") return graphqlFailure(result);
  const detail = readIssueDetail(result.body);
  if (detail === undefined) return refused(LINEAR_ISSUE_NOT_FOUND);
  return { kind: "ok", value: detail };
}

async function getIssueByIdentifier(
  hostPort: IntegrationHostPort,
  input: unknown,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  let request;
  try {
    request = decodeLinearIssueGetByIdentifierInput(input);
  } catch {
    return refused("The Linear issue request is invalid.");
  }
  const named = parseIdentifier(request.identifier);
  if (named === undefined) return refused("The Linear issue request is invalid.");
  const result = await linearGraphql(
    hostPort,
    ISSUE_BY_IDENTIFIER_QUERY,
    { teamKey: named.teamKey, number: named.number },
    signal,
  );
  if (result.kind !== "ok") return graphqlFailure(result);
  const detail = readFirstIssueDetail(result.body);
  if (detail === undefined) return refused(LINEAR_ISSUE_NOT_FOUND);
  return { kind: "ok", value: detail };
}

async function listFilters(
  hostPort: IntegrationHostPort,
  signal?: AbortSignal,
): Promise<IntegrationExecutionResult> {
  const result = await linearGraphql(hostPort, FILTERS_QUERY, undefined, signal);
  if (result.kind !== "ok") return graphqlFailure(result);
  const options = readFilterOptions(result.body);
  if (options === undefined) return failed(LINEAR_ISSUE_UNAVAILABLE, true);
  return { kind: "ok", value: options };
}

function parseIdentifier(
  value: string,
): { readonly teamKey: string; readonly number: number } | undefined {
  const match = IDENTIFIER_PATTERN.exec(value.trim().toUpperCase());
  const teamKey = match?.[1];
  const number = match === null ? Number.NaN : Number(match[2]);
  return teamKey === undefined || !Number.isInteger(number) ? undefined : { teamKey, number };
}

/** The filter that only the issue a public key names can pass. */
function identifierClause(value: string): Record<string, unknown> | undefined {
  const named = parseIdentifier(value);
  return named === undefined
    ? undefined
    : { number: { eq: named.number }, team: { key: { eqIgnoreCase: named.teamKey } } };
}

function buildIssueFilter(
  search: string | undefined,
  exact: Record<string, unknown> | undefined,
  filter: LinearIssueListFilter | undefined,
): Record<string, unknown> | undefined {
  const clauses: Record<string, unknown>[] = [];
  if (exact !== undefined) clauses.push(exact);
  if (search !== undefined) {
    const named = identifierClause(search);
    const title = { title: { containsIgnoreCase: search } };
    clauses.push({ or: named === undefined ? [title] : [title, named] });
  }
  if (filter?.teamId !== undefined) clauses.push({ team: { id: { eq: filter.teamId } } });
  if (filter?.stateId !== undefined) clauses.push({ state: { id: { eq: filter.stateId } } });
  if (filter?.stateCategory === "open") {
    clauses.push({ state: { type: { nin: ["completed", "canceled"] } } });
  } else if (filter?.stateCategory === "closed") {
    clauses.push({ state: { type: { in: ["completed", "canceled"] } } });
  }
  if (filter?.projectId !== undefined) {
    clauses.push({ project: { id: { eq: filter.projectId } } });
  }
  if (filter?.assigneeId === "unassigned") clauses.push({ assignee: { null: true } });
  // "me" fits the node-id shape, so it must be recognized before the id
  // branch; Linear resolves isMe to the authenticated account server-side,
  // which keeps the viewer's node id out of the client entirely.
  else if (filter?.assigneeId === "me") clauses.push({ assignee: { isMe: { eq: true } } });
  else if (filter?.assigneeId !== undefined) {
    clauses.push({ assignee: { id: { eq: filter.assigneeId } } });
  }
  if (clauses.length === 0) return undefined;
  if (clauses.length === 1) return clauses[0];
  return { and: clauses };
}

function readIssuePage(body: unknown): LinearIssueListPage | undefined {
  const connection = readConnection(body, "issues");
  if (connection === undefined) return undefined;
  const rows: LinearIssueRow[] = [];
  for (const node of connection.nodes) {
    const row = readIssueRow(node);
    if (row === undefined) continue;
    const createdAt = readOpenedAt(node);
    rows.push(createdAt === undefined ? row : { ...row, createdAt });
  }
  const page: {
    rows: LinearIssueRow[];
    hasNextPage: boolean;
    endCursor?: string;
  } = {
    rows,
    hasNextPage: connection.hasNextPage,
  };
  if (connection.endCursor !== undefined) page.endCursor = connection.endCursor;
  return page;
}

function readIssueDetail(body: unknown): LinearIssueDetail | undefined {
  if (!isRecord(body) || !isRecord(body.data)) return undefined;
  const issue = isRecord(body.data.issue) ? body.data.issue : undefined;
  return readIssueDetailNode(issue);
}

function readFirstIssueDetail(body: unknown): LinearIssueDetail | undefined {
  if (!isRecord(body) || !isRecord(body.data)) return undefined;
  const nodes = readNodes(body.data.issues);
  if (nodes === undefined || nodes.length === 0) return undefined;
  const first = nodes[0];
  return isRecord(first) ? readIssueDetailNode(first) : undefined;
}

/** Linear numbers its priorities; 0, the first here, means that none is set. */
const PRIORITIES: ReadonlyArray<LinearIssuePriority | undefined> = [
  undefined,
  "urgent",
  "high",
  "medium",
  "low",
];

function readIssueDetailNode(
  issue: Record<string, unknown> | undefined,
): LinearIssueDetail | undefined {
  if (issue === undefined || issue === null) return undefined;
  const row = readIssueRow(issue);
  if (row === undefined) return undefined;
  const descriptionSource = typeof issue.description === "string" ? issue.description : "";
  const description = boundUtf8(descriptionSource, ISSUE_BODY_MAX_BYTES);
  const comments = readIssueComments(issue.comments);
  if (comments === undefined) return undefined;
  const priority = typeof issue.priority === "number" ? PRIORITIES[issue.priority] : undefined;
  return {
    ...row,
    ...(priority === undefined ? {} : { priority }),
    description: description.text,
    descriptionTruncated: description.truncated,
    comments,
  };
}

const COMMENT_BODY_MAX_BYTES = 2 * 1024;
const COMMENT_MAX_COUNT = 10;

function readIssueComments(value: unknown):
  | ReadonlyArray<{
      readonly author: string;
      readonly createdAt: string;
      readonly body: string;
      readonly truncated: boolean;
    }>
  | undefined {
  if (value === undefined || value === null) return [];
  if (!isRecord(value) || !Array.isArray(value.nodes)) return undefined;
  const comments: Array<{
    author: string;
    createdAt: string;
    body: string;
    truncated: boolean;
  }> = [];
  for (const node of value.nodes) {
    if (comments.length >= COMMENT_MAX_COUNT) break;
    if (!isRecord(node)) continue;
    const bodySource = typeof node.body === "string" ? node.body : "";
    const body = boundUtf8(bodySource, COMMENT_BODY_MAX_BYTES);
    const user = isRecord(node.user) ? node.user : undefined;
    const author = readName(user?.name, 128) ?? "Unknown";
    const createdAt = typeof node.createdAt === "string" ? readName(node.createdAt, 64) : undefined;
    if (createdAt === undefined) continue;
    comments.push({
      author,
      createdAt,
      body: body.text,
      truncated: body.truncated,
    });
  }
  return comments;
}

/**
 * When a listed issue was opened. Only the list asks for it, so an issue's
 * detail stays as it was; a missing or malformed date leaves the issue listed
 * with its date unknown.
 */
function readOpenedAt(node: unknown): string | undefined {
  if (!isRecord(node) || typeof node.createdAt !== "string") return undefined;
  return LINEAR_TIMESTAMP_PATTERN.test(node.createdAt) ? node.createdAt : undefined;
}

function readIssueRow(value: unknown): LinearIssueRow | undefined {
  if (!isRecord(value)) return undefined;
  const id = readName(value.id, 128);
  const identifier = readIssueIdentifier(value.identifier);
  const title = readName(value.title, 256);
  const url = readLinearUrl(value.url);
  const stateValue = isRecord(value.state) ? value.state : undefined;
  const stateName = readName(stateValue?.name, 64);
  const stateType = readName(stateValue?.type, 32);
  if (
    id === undefined ||
    identifier === undefined ||
    title === undefined ||
    url === undefined ||
    stateName === undefined ||
    stateType === undefined
  ) {
    return undefined;
  }
  const assigneeRecord = isRecord(value.assignee) ? value.assignee : undefined;
  const assignee = readName(assigneeRecord?.name, 128);
  const teamRecord = isRecord(value.team) ? value.team : undefined;
  const rawTeamId = readName(teamRecord?.id, 128);
  const teamId =
    rawTeamId !== undefined && /^[A-Za-z0-9_-]{1,128}$/.test(rawTeamId) ? rawTeamId : undefined;
  const teamKey = readName(teamRecord?.key, 16);
  const projectRecord = isRecord(value.project) ? value.project : undefined;
  const rawProjectId = readName(projectRecord?.id, 128);
  const projectId =
    rawProjectId !== undefined && /^[A-Za-z0-9_-]{1,128}$/.test(rawProjectId)
      ? rawProjectId
      : undefined;
  return {
    id,
    identifier,
    title,
    state: { name: stateName, type: stateType },
    url,
    ...(assignee === undefined ? {} : { assignee }),
    ...(teamId === undefined ? {} : { teamId }),
    ...(teamKey === undefined ? {} : { teamKey }),
    ...(projectId === undefined ? {} : { projectId }),
  };
}

function readFilterOptions(body: unknown): LinearIssueFilterOptions | undefined {
  if (!isRecord(body) || !isRecord(body.data)) return undefined;
  const teams = readFilterNodes(body.data.teams, 50, (node) => {
    const name = readName(node.name, 128);
    if (name === undefined) return undefined;
    const key = readName(node.key, 16);
    const label = composedFilterLabel(name, key);
    if (label === undefined) return undefined;
    return {
      label,
      ...(key === undefined ? {} : { key }),
      name,
    };
  });
  const states = readNamedNodes(body.data.workflowStates, 100, (node) => {
    const name = readName(node.name, 64);
    if (name === undefined) return undefined;
    const team = isRecord(node.team) ? readName(node.team.key, 16) : undefined;
    return composedFilterLabel(name, team);
  });
  const users = readNamedNodes(body.data.users, 49, (node) => readName(node.name, 128));
  const projects = readNamedNodes(body.data.projects, 50, (node) => readName(node.name, 128));
  if (
    teams === undefined ||
    states === undefined ||
    users === undefined ||
    projects === undefined
  ) {
    return undefined;
  }
  return {
    teams,
    states,
    assignees: [{ id: "unassigned", label: "Unassigned" }, ...users],
    projects,
  };
}

function readFilterNodes(
  value: unknown,
  limit: number,
  build: (
    node: Record<string, unknown>,
  ) => { readonly label: string; readonly key?: string; readonly name?: string } | undefined,
): ReadonlyArray<LinearIssueFilterOption> | undefined {
  const nodes = readNodes(value);
  if (nodes === undefined) return undefined;
  const options: LinearIssueFilterOption[] = [];
  for (const node of nodes) {
    if (options.length >= limit) break;
    if (!isRecord(node)) continue;
    const id = readName(node.id, 128);
    const built = build(node);
    if (id === undefined || built === undefined) continue;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) continue;
    options.push({
      id,
      label: built.label,
      ...(built.key === undefined ? {} : { key: built.key }),
      ...(built.name === undefined ? {} : { name: built.name }),
    });
  }
  return options;
}

function readNamedNodes(
  value: unknown,
  limit: number,
  label: (node: Record<string, unknown>) => string | undefined,
): ReadonlyArray<LinearIssueFilterOption> | undefined {
  const nodes = readNodes(value);
  if (nodes === undefined) return undefined;
  const options: LinearIssueFilterOption[] = [];
  for (const node of nodes) {
    if (options.length >= limit) break;
    if (!isRecord(node)) continue;
    const id = readName(node.id, 128);
    const optionLabel = label(node);
    if (id === undefined || optionLabel === undefined) continue;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) continue;
    options.push({ id, label: optionLabel });
  }
  return options;
}

function readConnection(
  body: unknown,
  key: string,
):
  | {
      readonly nodes: ReadonlyArray<unknown>;
      readonly hasNextPage: boolean;
      readonly endCursor?: string;
    }
  | undefined {
  if (!isRecord(body) || !isRecord(body.data)) return undefined;
  const connection = isRecord(body.data[key]) ? body.data[key] : undefined;
  if (connection === undefined) return undefined;
  const nodes = Array.isArray(connection.nodes) ? connection.nodes : undefined;
  const pageInfo = isRecord(connection.pageInfo) ? connection.pageInfo : undefined;
  if (nodes === undefined || pageInfo === undefined) return undefined;
  if (typeof pageInfo.hasNextPage !== "boolean") return undefined;
  const endCursor =
    typeof pageInfo.endCursor === "string" && /^[A-Za-z0-9+/=_-]{1,600}$/.test(pageInfo.endCursor)
      ? pageInfo.endCursor
      : undefined;
  return {
    nodes,
    hasNextPage: pageInfo.hasNextPage,
    ...(endCursor === undefined ? {} : { endCursor }),
  };
}

function readNodes(value: unknown): ReadonlyArray<unknown> | undefined {
  if (!isRecord(value) || !Array.isArray(value.nodes)) return undefined;
  return value.nodes;
}

function readIssueIdentifier(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const identifier = value.trim();
  return IDENTIFIER_PATTERN.test(identifier) ? identifier : undefined;
}

function composedFilterLabel(name: string, key: string | undefined): string | undefined {
  return readName(key === undefined ? name : `${name} (${key})`, 128);
}

function readLinearUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (
    /^https:\/\/linear\.app\/[A-Za-z0-9_.\-/]*$/.test(trimmed) &&
    !trimmed.includes("@") &&
    trimmed.length <= 512
  ) {
    return trimmed;
  }
  return undefined;
}

function graphqlFailure(
  result: Exclude<LinearGraphqlResult, { kind: "ok" }>,
): IntegrationExecutionResult {
  if (result.kind === "unauthorized") {
    return refused(reconnectReason(result.reconnect));
  }
  if (result.kind === "rate-limited") {
    return failed(LINEAR_ISSUE_RATE_LIMITED, true);
  }
  if (result.kind === "forbidden") return refused(LINEAR_ISSUE_FORBIDDEN);
  return failed(LINEAR_ISSUE_UNAVAILABLE, true);
}

function refused(reason: string): IntegrationExecutionResult {
  return { kind: "refused", reason };
}

function failed(reason: string, retryable: boolean): IntegrationExecutionResult {
  return { kind: "failed", reason, retryable };
}

export function linearIssueBrowseCapabilities(): ReadonlyArray<{
  readonly operationId: string;
  readonly available: boolean;
}> {
  return [
    { operationId: LINEAR_ASSIGNMENT_SOURCE_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_LIST_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_GET_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_GET_BY_IDENTIFIER_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_FILTERS_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_WORKFLOW_OPERATION, available: true },
    // Offered whatever the grant: the write itself refuses a read-only token
    // with the reconnect message, which a missing capability could not say.
    { operationId: LINEAR_ISSUE_SET_STATE_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_COMMENT_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_CREATE_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_ASSIGN_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_LABELS_OPERATION, available: true },
    { operationId: LINEAR_ISSUE_ACTION_FACTS_OPERATION, available: true },
  ];
}

export { LINEAR_ISSUE_NOT_FOUND, LINEAR_ISSUE_RATE_LIMITED, LINEAR_ISSUE_UNAVAILABLE };
