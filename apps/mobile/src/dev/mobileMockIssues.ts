import { decodeGithubCatalogueReadRequest } from "@octant/contracts";
import {
  decodeIssueActionCommand,
  decodeIssueActionContextQuery,
  ISSUE_ACTION_CONTEXT_PATH,
  ISSUE_ACTIONS_PATH,
  type IssueActionCommand,
  type IssueActionContext,
  type IssueActionOutcome,
} from "@octant/contracts/issue-actions";
import {
  LINEAR_ISSUE_FILTERS_OPERATION,
  LINEAR_ISSUE_GET_OPERATION,
  LINEAR_ISSUE_LIST_OPERATION,
  decodeLinearIssueGetInput,
  decodeLinearIssueListInput,
} from "@octant/contracts/linear-issues";
import type { SampleClock } from "./sampleClock";

/** Invented people and repositories, as the sample pull requests have them. */
const OWNER = "acme";
const LOGIN = "alex";
const PEOPLE = ["alex", "robin", "sam-lee", "kim"];
const LABELS = ["bug", "docs", "good first issue", "mobile", "sync"];
const REPOSITORIES = ["octant", "octant-site", "octant-docs"];
const TEAM = { id: "team-app", key: "APP", label: "App", name: "App" };
const STATES = [
  { id: "state-backlog", name: "Backlog", type: "backlog", position: 0 },
  { id: "state-todo", name: "Todo", type: "unstarted", position: 1 },
  { id: "state-doing", name: "In Progress", type: "started", position: 2 },
  { id: "state-done", name: "Done", type: "completed", position: 3 },
  { id: "state-canceled", name: "Canceled", type: "canceled", position: 4 },
] as const;
const TEAM_LABELS = [
  { id: "label-bug", name: "Bug" },
  { id: "label-feature", name: "Feature" },
  { id: "label-polish", name: "Polish" },
] as const;
const MEMBERS = [
  { id: "member-alex", name: "Alex Berg" },
  { id: "member-robin", name: "Robin Dahl" },
] as const;

interface MockComment {
  readonly author: string;
  readonly createdAt: string;
  readonly body: string;
  readonly truncated: boolean;
}

interface MockGithubIssue {
  readonly name: string;
  readonly number: number;
  readonly title: string;
  state: "open" | "closed";
  stateReason?: "completed" | "not-planned" | undefined;
  readonly author: string;
  readonly createdAt: string;
  updatedAt: string;
  labels: ReadonlyArray<string>;
  assignees: ReadonlyArray<string>;
  readonly body: string;
  comments: ReadonlyArray<MockComment>;
}

interface MockLinearIssue {
  readonly id: string;
  readonly identifier: string;
  readonly title: string;
  state: (typeof STATES)[number];
  assignee: (typeof MEMBERS)[number] | undefined;
  labels: ReadonlyArray<string>;
  readonly createdAt: string;
  readonly description: string;
  comments: ReadonlyArray<MockComment>;
}

function githubIssues(clock: SampleClock): MockGithubIssue[] {
  return [
    {
      name: "octant",
      number: 412,
      title: "Sync stops after the laptop wakes from sleep",
      state: "open",
      author: "robin",
      createdAt: clock.ago(3 * 24 * 60),
      updatedAt: clock.ago(18),
      labels: ["bug", "sync"],
      assignees: ["alex"],
      body: [
        "After the laptop has slept for more than an hour, the thread list keeps its old rows until the app is restarted.",
        "",
        "**Steps**",
        "",
        "1. Open a thread and close the lid.",
        "2. Wait an hour, then open it again.",
        "3. Start a turn from the phone.",
        "",
        "The turn never shows up on the laptop. `sync/worker.ts` seems to keep the old socket.",
      ].join("\n"),
      comments: [
        {
          author: "sam-lee",
          createdAt: clock.ago(26 * 60),
          body: "Same here. Closing the window and opening it again is enough.",
          truncated: false,
        },
        {
          author: "alex",
          createdAt: clock.ago(18),
          body: "The worker never notices that its socket is gone. I will look at it this week.",
          truncated: false,
        },
      ],
    },
    {
      name: "octant",
      number: 409,
      title: "Let the thread list be sorted by Project",
      state: "open",
      author: "kim",
      createdAt: clock.ago(6 * 24 * 60),
      updatedAt: clock.ago(5 * 60),
      labels: ["mobile"],
      assignees: [],
      body: "With thirty threads open it takes a while to find the ones of a single Project.",
      comments: [],
    },
    {
      name: "octant-site",
      number: 77,
      title: "The pairing guide shows an old Settings page",
      state: "open",
      author: "sam-lee",
      createdAt: clock.ago(9 * 24 * 60),
      updatedAt: clock.ago(2 * 24 * 60),
      labels: ["docs"],
      assignees: ["robin"],
      body: "The second picture is from before Settings got its own pages.",
      comments: [],
    },
    {
      name: "octant",
      number: 398,
      title: "Keep the draft when a thread is opened from a notification",
      state: "closed",
      stateReason: "completed",
      author: "robin",
      createdAt: clock.ago(14 * 24 * 60),
      updatedAt: clock.ago(3 * 24 * 60),
      labels: ["bug", "mobile"],
      assignees: ["alex"],
      body: "Words typed on the New thread page were gone after a notification was opened.",
      comments: [],
    },
    {
      name: "octant",
      number: 371,
      title: "Add a second accent colour to every theme",
      state: "closed",
      stateReason: "not-planned",
      author: "kim",
      createdAt: clock.ago(30 * 24 * 60),
      updatedAt: clock.ago(12 * 24 * 60),
      labels: [],
      assignees: [],
      body: "",
      comments: [],
    },
  ];
}

function linearIssues(clock: SampleClock): MockLinearIssue[] {
  return [
    {
      id: "linear-app-31",
      identifier: "APP-31",
      title: "Show when a computer was last seen",
      state: STATES[2],
      assignee: MEMBERS[0],
      labels: ["label-feature"],
      createdAt: clock.ago(2 * 24 * 60),
      description:
        "A computer out of reach should say since when, in the list and on its own page.",
      comments: [
        {
          author: "Robin Dahl",
          createdAt: clock.ago(7 * 60),
          body: "The list has room for it beside the name.",
          truncated: false,
        },
      ],
    },
    {
      id: "linear-app-28",
      identifier: "APP-28",
      title: "The unread mark stays after a thread is read",
      state: STATES[1],
      assignee: undefined,
      labels: ["label-bug"],
      createdAt: clock.ago(5 * 24 * 60),
      description: "",
      comments: [],
    },
    {
      id: "linear-app-19",
      identifier: "APP-19",
      title: "Larger touch targets in the thread menu",
      state: STATES[3],
      assignee: MEMBERS[1],
      labels: ["label-polish"],
      createdAt: clock.ago(20 * 24 * 60),
      description: "Every row takes at least 44 points now.",
      comments: [],
    },
  ];
}

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const changed = (
  before: ReadonlyArray<string>,
  change: { readonly add: ReadonlyArray<string>; readonly remove: ReadonlyArray<string> },
) => [
  ...before.filter((entry) => !change.remove.includes(entry)),
  ...change.add.filter((entry) => !before.includes(entry)),
];

/**
 * One sample computer's issues: its recent repositories, GitHub and Linear
 * lists and pages, and the person's answers to them, which change only the
 * sample. Requests are read with the real contracts, so a shape a computer
 * would refuse is refused here too.
 */
export function createMockIssues(clock: SampleClock) {
  const github = githubIssues(clock);
  const linear = linearIssues(clock);
  const settled = new Map<string, IssueActionOutcome>();

  const repositoryRow = (name: string, index: number) => ({
    nodeId: `sample-repository-${index}`,
    owner: OWNER,
    name,
    visibility: "private",
    defaultBranch: "main",
    viewerPermission: "write",
    capabilities: [],
  });
  const githubRow = (issue: MockGithubIssue) => ({
    number: issue.number,
    title: issue.title,
    state: issue.state,
    ...(issue.state === "open" || issue.stateReason === undefined
      ? {}
      : { stateReason: issue.stateReason }),
    author: issue.author,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    url: `https://github.com/${OWNER}/${issue.name}/issues/${issue.number}`,
  });
  const linearRow = (issue: MockLinearIssue) => ({
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    state: { name: issue.state.name, type: issue.state.type },
    ...(issue.assignee === undefined ? {} : { assignee: issue.assignee.name }),
    teamId: TEAM.id,
    teamKey: TEAM.key,
    url: `https://linear.app/acme/issue/${issue.identifier}`,
  });
  const has = (text: string, search: string | undefined) =>
    search === undefined || text.toLowerCase().includes(search.toLowerCase());
  const fresh = { status: "fresh" } as const;

  const catalogue = (body: unknown): Response | undefined => {
    const request = decodeGithubCatalogueReadRequest(body);
    switch (request.kind) {
      case "recent-repositories":
        return json({
          kind: "recent-repositories",
          rows: REPOSITORIES.slice(0, 2).map(repositoryRow),
        });
      case "repositories":
        return json({
          kind: "repositories",
          page: {
            rows: REPOSITORIES.map(repositoryRow).filter((row) =>
              has(`${row.owner}/${row.name}`, request.search),
            ),
            sort: "pushed-desc",
            hasNextPage: false,
            freshness: fresh,
          },
        });
      case "issues":
        return json({
          kind: "issues",
          page: {
            rows: github
              .filter(
                (issue) =>
                  issue.name === request.name &&
                  (request.state === "all" || issue.state === (request.state ?? "open")) &&
                  has(`${issue.title} #${issue.number}`, request.search),
              )
              .map(githubRow),
            sort: "updated-desc",
            hasNextPage: false,
            freshness: fresh,
          },
        });
      case "issue": {
        const issue = github.find(
          (entry) => entry.name === request.name && entry.number === request.number,
        );
        return issue === undefined
          ? json({ kind: "unavailable", capability: "issues-read", reason: "unavailable" })
          : json({
              kind: "issue",
              issue: {
                ...githubRow(issue),
                labels: issue.labels,
                body: issue.body,
                bodyTruncated: false,
                comments: issue.comments,
                commentsOmitted: 0,
              },
              freshness: fresh,
            });
      }
      default:
        return undefined;
    }
  };

  const operation = (body: unknown): Response | undefined => {
    const { operationId, input } = body as { operationId: string; input: unknown };
    const answer = (value: unknown) => json({ kind: "ok", value });
    switch (operationId) {
      case LINEAR_ISSUE_FILTERS_OPERATION:
        return answer({
          teams: [TEAM],
          states: STATES.map(({ id, name }) => ({ id, label: name })),
          assignees: MEMBERS.map(({ id, name }) => ({ id, label: name })),
          projects: [],
        });
      case LINEAR_ISSUE_LIST_OPERATION: {
        const request = decodeLinearIssueListInput(input);
        const category = request.filter?.stateCategory ?? "all";
        return answer({
          rows: linear
            .filter((issue) => {
              const closed = issue.state.type === "completed" || issue.state.type === "canceled";
              return (
                (category === "all" || closed === (category === "closed")) &&
                has(`${issue.identifier} ${issue.title}`, request.search)
              );
            })
            .map((issue) => ({ ...linearRow(issue), createdAt: issue.createdAt })),
          hasNextPage: false,
        });
      }
      case LINEAR_ISSUE_GET_OPERATION: {
        const { id } = decodeLinearIssueGetInput(input);
        const issue = linear.find((entry) => entry.id === id);
        return issue === undefined
          ? json({ kind: "failed", reason: "Linear could not find this issue.", retryable: false })
          : answer({
              ...linearRow(issue),
              description: issue.description,
              descriptionTruncated: false,
              comments: issue.comments,
            });
      }
      default:
        return undefined;
    }
  };

  const context = (body: unknown): IssueActionContext => {
    const query = decodeIssueActionContextQuery(body);
    if (query.forge === "github") {
      const issue = github.find(
        (entry) => entry.name === query.name && entry.number === query.number,
      );
      if (issue === undefined) return { status: "refused", reason: "not-found" };
      return {
        status: "read",
        forge: "github",
        login: LOGIN,
        open: issue.state === "open",
        archived: false,
        locked: false,
        canComment: true,
        canChangeState: true,
        canTriage: true,
        labels: issue.labels,
        repositoryLabels: LABELS,
        assignees: issue.assignees,
        assignable: PEOPLE,
      };
    }
    const issue = linear.find((entry) => entry.id === query.issueId);
    if (issue === undefined) return { status: "refused", reason: "not-found" };
    return {
      status: "read",
      forge: "linear",
      id: issue.id,
      identifier: issue.identifier,
      canWrite: true,
      state: issue.state,
      states: STATES,
      labels: TEAM_LABELS.filter((label) => issue.labels.includes(label.id)),
      teamLabels: TEAM_LABELS,
      ...(issue.assignee === undefined ? {} : { assignee: issue.assignee }),
      members: MEMBERS,
    };
  };

  const act = (command: IssueActionCommand): IssueActionOutcome => {
    const now = clock.stamp();
    const comment = (author: string, body: string): MockComment => ({
      author,
      createdAt: now,
      body,
      truncated: false,
    });
    if (command.forge === "github") {
      if (command.kind === "create") {
        const number = Math.max(...github.map((issue) => issue.number)) + 1;
        github.unshift({
          name: command.name,
          number,
          title: command.title,
          state: "open",
          author: LOGIN,
          createdAt: now,
          updatedAt: now,
          labels: [],
          assignees: [],
          body: command.body ?? "",
          comments: [],
        });
        return { status: "done", created: { forge: "github", number } };
      }
      const issue = github.find(
        (entry) => entry.name === command.name && entry.number === command.number,
      );
      if (issue === undefined) return { status: "refused", reason: "not-found" };
      switch (command.kind) {
        case "comment":
          issue.comments = [...issue.comments, comment(LOGIN, command.body)];
          break;
        case "close":
          if (issue.state === "closed") return { status: "refused", reason: "not-open" };
          issue.state = "closed";
          issue.stateReason = command.reason;
          break;
        case "reopen":
          if (issue.state === "open") return { status: "refused", reason: "not-closed" };
          issue.state = "open";
          issue.stateReason = undefined;
          break;
        case "labels":
          issue.labels = changed(issue.labels, command);
          break;
        case "assignees":
          issue.assignees = changed(issue.assignees, command);
          break;
      }
      issue.updatedAt = now;
      return { status: "done" };
    }
    if (command.kind === "create") {
      const number = Math.max(...linear.map((it) => Number(it.identifier.split("-")[1]))) + 1;
      const identifier = `APP-${number}`;
      const id = `linear-app-${number}`;
      linear.unshift({
        id,
        identifier,
        title: command.title,
        state: STATES[1],
        assignee: undefined,
        labels: [],
        createdAt: now,
        description: command.body ?? "",
        comments: [],
      });
      return {
        status: "done",
        created: {
          forge: "linear",
          issueId: id,
          identifier,
          url: `https://linear.app/acme/issue/${identifier}`,
        },
      };
    }
    const issue = linear.find((entry) => entry.id === command.issueId);
    if (issue === undefined) return { status: "refused", reason: "not-found" };
    switch (command.kind) {
      case "comment":
        issue.comments = [...issue.comments, comment(MEMBERS[0].name, command.body)];
        break;
      case "set-state": {
        const state = STATES.find((entry) => entry.id === command.stateId);
        if (state === undefined) return { status: "refused", reason: "state-not-found" };
        issue.state = state;
        break;
      }
      case "labels":
        issue.labels = changed(issue.labels, command);
        break;
      case "assign":
        issue.assignee = MEMBERS.find((member) => member.id === command.assigneeId);
        break;
    }
    return { status: "done" };
  };

  return (request: {
    readonly method: string;
    readonly path: string;
    readonly body?: unknown;
  }): Response | undefined => {
    if (request.method === "GET" && request.path === "/api/integrations/linear/accounts")
      return json({
        accounts: [
          {
            accountRef: "sample",
            state: "ready",
            account: { login: "Alex Berg", source: "oauth", scopes: ["read"], workspace: "Acme" },
            capabilities: [
              LINEAR_ISSUE_LIST_OPERATION,
              LINEAR_ISSUE_GET_OPERATION,
              LINEAR_ISSUE_FILTERS_OPERATION,
            ].map((operationId) => ({ operationId, available: true })),
            isLegacy: true,
          },
        ],
        oauthConfigured: true,
      });
    if (request.method !== "POST") return undefined;
    const body = (): unknown => JSON.parse(String(request.body));
    switch (request.path) {
      case "/api/github/catalogue/reads":
        return catalogue(body());
      case "/api/github/catalogue/recents":
        return json({
          kind: "recent-repositories",
          rows: REPOSITORIES.slice(0, 2).map(repositoryRow),
        });
      case "/api/integrations/linear/operations":
        return operation(body());
      case ISSUE_ACTION_CONTEXT_PATH:
        return json(context(body()));
      case ISSUE_ACTIONS_PATH: {
        const command = decodeIssueActionCommand(body());
        const outcome = settled.get(command.requestId) ?? act(command);
        settled.set(command.requestId, outcome);
        return json(outcome);
      }
      default:
        return undefined;
    }
  };
}
