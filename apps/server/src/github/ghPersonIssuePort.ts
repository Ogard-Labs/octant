import {
  GithubIssueAssigneeLogin,
  GithubIssueLabelName,
  MAX_ISSUE_ACTION_CHOICES,
  type GithubIssueActionCommand,
  type IssueActionContext,
  type IssueActionOutcome,
  type IssueActionRefusal,
} from "@octant/contracts/issue-actions";
import { Schema } from "effect";
import {
  ghHostnameArguments,
  sanitizeGhEnvironment,
  validRepository,
  type GhCommandPort,
  type GhCommandResult,
} from "../checkout/ghPullRequestPort";
import type { PersonIssueAttempt } from "../issueActions/issueActionService";

type Refused = { readonly status: "refused"; readonly reason: IssueActionRefusal };
type NotDone = Exclude<IssueActionOutcome, { readonly status: "done" }>;
/** Nothing was sent that could have changed the issue. */
type NothingSent = Exclude<NotDone, { readonly status: "unconfirmed" }>;
type Read<Value> = { readonly status: "read"; readonly value: Value } | NothingSent;

interface RepositoryFacts {
  /** GitHub's own spelling, which follows a rename. */
  readonly fullName: string;
  readonly archived: boolean;
  readonly issuesEnabled: boolean;
  readonly canTriage: boolean;
  readonly canPush: boolean;
}

interface IssueFacts {
  readonly open: boolean;
  readonly locked: boolean;
  readonly author: string | undefined;
  readonly labels: ReadonlyArray<string>;
  readonly assignees: ReadonlyArray<string>;
}

const PAGE = 100;
const HOST = "github.com";
const DONE = { status: "done" } as const;
const UNCONFIRMED = { status: "unconfirmed" } as const;
const isLabel = Schema.is(GithubIssueLabelName);
const isLogin = Schema.is(GithubIssueAssigneeLogin);

/**
 * The person's own answers to a github.com issue, through the host's active
 * `gh` login: the account its issue pages are read with. The agents' issue
 * port stays narrower than this on purpose.
 *
 * Every write reads the repository and the issue first, so what GitHub would
 * refuse is said in Octant's words with nothing sent. What the person wrote
 * travels as JSON on standard input: an argument shows in the process list.
 */
export class GhPersonIssuePort {
  readonly #command: GhCommandPort;
  readonly #environment: NodeJS.ProcessEnv;

  constructor(options: {
    readonly command: GhCommandPort;
    readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  }) {
    this.#command = options.command;
    this.#environment = sanitizeGhEnvironment(options.inheritedEnvironment ?? process.env);
  }

  async readContext(
    target: { readonly owner: string; readonly name: string; readonly number: number },
    signal: AbortSignal,
  ): Promise<IssueActionContext> {
    const [repository, viewer] = await Promise.all([
      this.#repository(target, signal),
      this.#get("user", signal),
    ]);
    if (repository.status !== "read") return repository;
    if (viewer.status !== "read") return viewer;
    const login = loginOf(viewer.value);
    if (login === undefined) return { status: "unavailable", reason: "unavailable" };
    const issue = await this.#issue(repository.value, target.number, signal);
    if (issue.status !== "read") return issue;
    const { archived, canPush, canTriage, fullName } = repository.value;
    const editable = canTriage && !archived;
    const [labels, assignable] = await Promise.all([
      editable ? this.#names(`repos/${fullName}/labels`, "name", isLabel, signal) : NO_NAMES,
      editable ? this.#names(`repos/${fullName}/assignees`, "login", isLogin, signal) : NO_NAMES,
    ]);
    if (labels.status !== "read") return labels;
    if (assignable.status !== "read") return assignable;
    const { author, locked, open } = issue.value;
    return {
      status: "read",
      forge: "github",
      login,
      open,
      archived,
      locked,
      canComment: !archived && (!locked || canPush),
      canChangeState: !archived && (canTriage || sameName(author, login)),
      canTriage: editable,
      labels: issue.value.labels,
      repositoryLabels: labels.value,
      assignees: issue.value.assignees,
      assignable: assignable.value,
    };
  }

  async act(
    command: GithubIssueActionCommand,
    attempt: PersonIssueAttempt,
  ): Promise<IssueActionOutcome> {
    const repository = await this.#repository(command, attempt.signal);
    if (repository.status !== "read") return repository;
    const { fullName } = repository.value;
    if (repository.value.archived) return refused("archived");
    if (command.kind === "create") {
      return repository.value.issuesEnabled
        ? this.#create(fullName, command, attempt)
        : refused("issues-disabled");
    }
    const issue = await this.#issue(repository.value, command.number, attempt.signal);
    if (issue.status !== "read") return issue;
    const path = `repos/${fullName}/issues/${command.number}`;
    switch (command.kind) {
      case "comment": {
        if (issue.value.locked && !repository.value.canPush) return refused("locked");
        const sent = await this.#send("POST", `${path}/comments`, { body: command.body }, attempt);
        return sent.status === "sent" ? DONE : sent;
      }
      case "close":
        return issue.value.open
          ? this.#setState(
              path,
              {
                state: "closed",
                state_reason: command.reason === "completed" ? "completed" : "not_planned",
              },
              attempt,
            )
          : refused("not-open");
      case "reopen":
        return issue.value.open
          ? refused("not-closed")
          : this.#setState(path, { state: "open" }, attempt);
      case "labels":
        return repository.value.canTriage
          ? this.#changeLabels(fullName, path, issue.value, command, attempt)
          : refused("missing-permission");
      case "assignees":
        return repository.value.canTriage
          ? this.#changeAssignees(fullName, path, issue.value, command, attempt)
          : refused("missing-permission");
    }
  }

  async #create(
    fullName: string,
    command: { readonly title: string; readonly body?: string | undefined },
    attempt: PersonIssueAttempt,
  ): Promise<IssueActionOutcome> {
    const sent = await this.#send(
      "POST",
      `repos/${fullName}/issues`,
      { title: command.title, ...(command.body === undefined ? {} : { body: command.body }) },
      attempt,
    );
    if (sent.status !== "sent") return sent;
    const number = isRecord(sent.body) ? sent.body.number : undefined;
    return typeof number === "number" && Number.isSafeInteger(number) && number > 0
      ? { status: "done", created: { forge: "github", number } }
      : UNCONFIRMED;
  }

  async #setState(
    path: string,
    change: { readonly state: "open" | "closed"; readonly state_reason?: string },
    attempt: PersonIssueAttempt,
  ): Promise<IssueActionOutcome> {
    const sent = await this.#send("PATCH", path, change, attempt);
    if (sent.status !== "sent") return sent;
    // GitHub drops a field the account may not set and still answers 200.
    return isRecord(sent.body) && sent.body.state === change.state
      ? DONE
      : refused("missing-permission");
  }

  async #changeLabels(
    fullName: string,
    path: string,
    issue: IssueFacts,
    change: { readonly add: ReadonlyArray<string>; readonly remove: ReadonlyArray<string> },
    attempt: PersonIssueAttempt,
  ): Promise<IssueActionOutcome> {
    const add = change.add.filter((label) => !includesName(issue.labels, label));
    const remove = issue.labels.filter((label) => includesName(change.remove, label));
    // In a path these two name another address, not a label.
    if ([...add, ...remove].some((label) => label === "." || label === "..")) {
      return refused("label-not-found");
    }
    // GitHub makes up a label it does not know, so each one is looked up first.
    const unknown = await this.#firstMissing(
      add.map((label) => `repos/${fullName}/labels/${encodeURIComponent(label)}`),
      "label-not-found",
      attempt.signal,
    );
    if (unknown !== undefined) return unknown;
    const steps = [
      ...(add.length === 0
        ? []
        : [() => this.#send("POST", `${path}/labels`, { labels: add }, attempt)]),
      ...remove.map((label) => async () => {
        const sent = await this.#send(
          "DELETE",
          `${path}/labels/${encodeURIComponent(label)}`,
          undefined,
          attempt,
        );
        // Somebody else took it off first: the issue is as the person asked.
        return sent.status === "gone" ? ({ status: "sent", body: undefined } as const) : sent;
      }),
    ];
    return this.#steps(steps);
  }

  async #changeAssignees(
    fullName: string,
    path: string,
    issue: IssueFacts,
    change: { readonly add: ReadonlyArray<string>; readonly remove: ReadonlyArray<string> },
    attempt: PersonIssueAttempt,
  ): Promise<IssueActionOutcome> {
    const add = change.add.filter((login) => !includesName(issue.assignees, login));
    const remove = issue.assignees.filter((login) => includesName(change.remove, login));
    // GitHub leaves out a person it cannot assign and still answers 201.
    const unknown = await this.#firstMissing(
      add.map((login) => `repos/${fullName}/assignees/${login}`),
      "assignee-not-found",
      attempt.signal,
    );
    if (unknown !== undefined) return unknown;
    const steps = [
      ...(add.length === 0
        ? []
        : [
            async () => {
              const sent = await this.#send(
                "POST",
                `${path}/assignees`,
                { assignees: add },
                attempt,
              );
              if (sent.status !== "sent") return sent;
              const now = isRecord(sent.body) ? namesOf(sent.body.assignees, "login", isLogin) : [];
              return add.every((login) => includesName(now, login)) ? sent : UNCONFIRMED;
            },
          ]),
      ...(remove.length === 0
        ? []
        : [() => this.#send("DELETE", `${path}/assignees`, { assignees: remove }, attempt)]),
    ];
    return this.#steps(steps);
  }

  /** Runs each step until one fails. What an earlier step changed stays changed. */
  async #steps(
    steps: ReadonlyArray<() => Promise<SendResult | typeof UNCONFIRMED>>,
  ): Promise<IssueActionOutcome> {
    for (const [index, step] of steps.entries()) {
      const sent = await step();
      if (sent.status === "sent") continue;
      if (index > 0) return UNCONFIRMED;
      return sent.status === "gone" ? refused("missing-permission") : sent;
    }
    return DONE;
  }

  async #firstMissing(
    paths: ReadonlyArray<string>,
    reason: IssueActionRefusal,
    signal: AbortSignal,
  ): Promise<NothingSent | undefined> {
    const found = await Promise.all(paths.map((path) => this.#get(path, signal)));
    for (const result of found) {
      if (result.status === "read") continue;
      return result.status === "refused" && result.reason === "not-found"
        ? refused(reason)
        : result;
    }
    return undefined;
  }

  async #repository(
    target: { readonly owner: string; readonly name: string },
    signal: AbortSignal,
  ): Promise<Read<RepositoryFacts>> {
    const named = `${target.owner}/${target.name}`;
    if (!validRepository(named)) return refused("not-found");
    const result = await this.#get(`repos/${named}`, signal);
    if (result.status !== "read") return result;
    const body = result.value;
    if (
      !isRecord(body) ||
      typeof body.full_name !== "string" ||
      !validRepository(body.full_name) ||
      !isRecord(body.permissions)
    ) {
      return { status: "unavailable", reason: "unavailable" };
    }
    const allows = (...levels: ReadonlyArray<string>) =>
      levels.some((level) => isRecord(body.permissions) && body.permissions[level] === true);
    return {
      status: "read",
      value: {
        fullName: body.full_name,
        archived: body.archived === true,
        issuesEnabled: body.has_issues !== false,
        canTriage: allows("triage", "push", "maintain", "admin"),
        canPush: allows("push", "maintain", "admin"),
      },
    };
  }

  async #issue(
    repository: RepositoryFacts,
    number: number,
    signal: AbortSignal,
  ): Promise<Read<IssueFacts>> {
    const result = await this.#get(`repos/${repository.fullName}/issues/${number}`, signal);
    if (result.status !== "read") return result;
    const body = result.value;
    if (!isRecord(body) || (body.state !== "open" && body.state !== "closed")) {
      return { status: "unavailable", reason: "unavailable" };
    }
    // GitHub answers for an issue moved to another repository with the new one.
    // The person was looking at this one, so nothing is sent there instead.
    const home = typeof body.repository_url === "string" ? body.repository_url.toLowerCase() : "";
    if (body.number !== number || !home.endsWith(`/repos/${repository.fullName.toLowerCase()}`)) {
      return refused("not-found");
    }
    if (body.pull_request !== undefined && body.pull_request !== null) {
      return refused("pull-request");
    }
    return {
      status: "read",
      value: {
        open: body.state === "open",
        locked: body.locked === true,
        author: loginOf(body.user),
        labels: namesOf(body.labels, "name", isLabel),
        assignees: namesOf(body.assignees, "login", isLogin),
      },
    };
  }

  async #names(
    path: string,
    key: "name" | "login",
    valid: (value: unknown) => value is string,
    signal: AbortSignal,
  ): Promise<Read<ReadonlyArray<string>>> {
    const names: string[] = [];
    for (let page = 1; page * PAGE <= MAX_ISSUE_ACTION_CHOICES; page += 1) {
      const result = await this.#get(`${path}?per_page=${PAGE}&page=${page}`, signal);
      if (result.status !== "read") return result;
      names.push(...namesOf(result.value, key, valid));
      if (!Array.isArray(result.value) || result.value.length < PAGE) break;
    }
    return { status: "read", value: names };
  }

  async #get(path: string, signal: AbortSignal): Promise<Read<unknown>> {
    const result = await this.#run("GET", path, undefined, signal);
    if (result?.exitCode === 0) return { status: "read", value: parse(result.stdout) };
    switch (result === undefined ? undefined : httpFailure(result)) {
      case "rate-limited":
        return { status: "unavailable", reason: "rate-limited" };
      case "signed-out":
        return refused("not-connected");
      case "locked":
      case "archived":
      case "forbidden":
        return refused("missing-permission");
      case "gone":
      case "missing":
        return refused("not-found");
      default:
        return { status: "unavailable", reason: "unavailable" };
    }
  }

  #send(
    method: "POST" | "PATCH",
    path: string,
    body: unknown,
    attempt: PersonIssueAttempt,
  ): Promise<Exclude<SendResult, { readonly status: "gone" }>>;
  #send(
    method: "DELETE",
    path: string,
    body: unknown,
    attempt: PersonIssueAttempt,
  ): Promise<SendResult>;
  async #send(
    method: "POST" | "PATCH" | "DELETE",
    path: string,
    body: unknown,
    attempt: PersonIssueAttempt,
  ): Promise<SendResult> {
    if (!attempt.stillAllowed()) return refused("not-authorized");
    const result = await this.#run(method, path, body, attempt.signal);
    if (result === undefined) return UNCONFIRMED;
    if (result.exitCode === 0) return { status: "sent", body: parse(result.stdout) };
    switch (httpFailure(result)) {
      case "rate-limited":
        return { status: "unavailable", reason: "rate-limited" };
      case "signed-out":
        return refused("not-connected");
      case "locked":
        return refused("locked");
      case "archived":
        return refused("archived");
      case "forbidden":
        return refused("missing-permission");
      case "gone":
        return refused("not-found");
      // The issue was read a moment ago, so GitHub hides what is not allowed.
      case "missing":
        return method === "DELETE" ? { status: "gone" } : refused("missing-permission");
      case "rejected":
      case "unreachable":
        return { status: "unavailable", reason: "unavailable" };
      default:
        return UNCONFIRMED;
    }
  }

  /** Undefined when `gh` never answered, so nobody can say what it did. */
  async #run(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<GhCommandResult | undefined> {
    try {
      const result = await this.#command.run(
        [
          "api",
          ...ghHostnameArguments(HOST),
          "--method",
          method,
          path,
          ...(body === undefined ? [] : ["--input", "-"]),
        ],
        {
          environment: this.#environment,
          stdin: body === undefined ? undefined : JSON.stringify(body),
        },
        signal,
      );
      return result.timedOut === true ? undefined : result;
    } catch {
      return undefined;
    }
  }
}

type SendResult =
  | { readonly status: "sent"; readonly body: unknown }
  | { readonly status: "gone" }
  | NotDone;

const NO_NAMES: Read<ReadonlyArray<string>> = { status: "read", value: [] };

type HttpFailure =
  | "rate-limited"
  | "signed-out"
  | "locked"
  | "archived"
  | "forbidden"
  | "missing"
  | "gone"
  | "rejected"
  | "unreachable";

/** What `gh` says went wrong, or undefined when it does not say GitHub answered. */
function httpFailure(result: GhCommandResult): HttpFailure | undefined {
  const stderr = (result.stderr ?? "").toLowerCase();
  if (/rate limit|abuse detection/.test(stderr)) return "rate-limited";
  if (stderr.includes("gh auth login")) return "signed-out";
  // `gh` says this only when the host's name did not resolve: nothing was sent.
  if (stderr.includes("error connecting to")) return "unreachable";
  const code = Number(/\(http (\d{3})\)/.exec(stderr)?.[1]);
  if (code === 401) return "signed-out";
  if (code === 403) {
    if (stderr.includes("archived")) return "archived";
    return stderr.includes("locked") ? "locked" : "forbidden";
  }
  if (code === 404) return "missing";
  if (code === 410) return "gone";
  return code >= 400 && code < 500 ? "rejected" : undefined;
}

function refused(reason: IssueActionRefusal): Refused {
  return { status: "refused", reason };
}

function namesOf(
  value: unknown,
  key: "name" | "login",
  valid: (value: unknown) => value is string,
): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => (isRecord(item) && valid(item[key]) ? [item[key]] : []));
}

function loginOf(value: unknown): string | undefined {
  return isRecord(value) && isLogin(value.login) ? value.login : undefined;
}

/** GitHub ignores case in label names and logins. */
function sameName(left: string | undefined, right: string): boolean {
  return left?.toLowerCase() === right.toLowerCase();
}

function includesName(names: ReadonlyArray<string>, name: string): boolean {
  return names.some((candidate) => sameName(candidate, name));
}

function parse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
