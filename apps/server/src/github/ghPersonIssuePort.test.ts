import type { GithubIssueActionCommand } from "@octant/contracts/issue-actions";
import { describe, expect, it } from "vitest";
import type { GhCommandPort, GhCommandResult } from "../checkout/ghPullRequestPort";
import { GhPersonIssuePort } from "./ghPersonIssuePort";

const requestId = "11111111-1111-4111-8111-111111111111";
const target = { forge: "github", owner: "acme", name: "app", number: 7 } as const;
const signal = new AbortController().signal;
const attempt = { signal, stillAllowed: () => true };

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly arguments: ReadonlyArray<string>;
}
type Answer = GhCommandResult | Error;

const ok = (body?: unknown): GhCommandResult => ({
  exitCode: 0,
  stdout: body === undefined ? "" : JSON.stringify(body),
});
const http = (code: number, message = "Not Found"): GhCommandResult => ({
  exitCode: 1,
  stdout: "",
  stderr: `gh: ${message} (HTTP ${code})`,
});

const repository = (over: object = {}) =>
  ok({
    full_name: "acme/app",
    archived: false,
    has_issues: true,
    permissions: { admin: false, maintain: false, push: true, triage: true, pull: true },
    ...over,
  });
const visitor = { permissions: { push: false, triage: false, pull: true } };
const issue = (over: object = {}) =>
  ok({
    number: 7,
    state: "open",
    locked: false,
    user: { login: "ada" },
    repository_url: "https://api.github.com/repos/acme/app",
    labels: [{ name: "Bug" }],
    assignees: [{ login: "ada" }],
    ...over,
  });

/** A fake `gh`: nothing here reaches GitHub. An unlisted call fails the test. */
function fakeGh(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  const all: Record<string, Answer> = {
    "GET repos/acme/app": repository(),
    "GET repos/acme/app/issues/7": issue(),
    ...answers,
  };
  const command: GhCommandPort = {
    run: async (arguments_, options) => {
      const method = arguments_[arguments_.indexOf("--method") + 1] ?? "";
      const path = arguments_[arguments_.indexOf("--method") + 2] ?? "";
      calls.push({
        method,
        path,
        body: options.stdin === undefined ? undefined : JSON.parse(options.stdin),
        arguments: arguments_,
      });
      const answer = all[`${method} ${path}`];
      if (answer === undefined) throw new Error(`unexpected gh call: ${method} ${path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return {
    port: new GhPersonIssuePort({ command, inheritedEnvironment: {} }),
    calls,
    writes: () => calls.filter((call) => call.method !== "GET"),
  };
}

const comment = {
  kind: "comment",
  requestId,
  ...target,
  body: "Fixed in $(rm -rf /) `x`",
} satisfies GithubIssueActionCommand;

describe("GhPersonIssuePort", () => {
  it("posts a comment on standard input, never in the process list", async () => {
    const { port, writes, calls } = fakeGh({ "POST repos/acme/app/issues/7/comments": ok({}) });
    expect(await port.act(comment, attempt)).toEqual({ status: "done" });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.body).toEqual({ body: comment.body });
    for (const call of calls) {
      expect(call.arguments.join(" ")).not.toContain("rm -rf");
      expect(call.arguments.slice(0, 3)).toEqual(["api", "--hostname", "github.com"]);
    }
  });

  it("lets somebody without triage comment, but not label or assign", async () => {
    const answers = {
      "GET repos/acme/app": repository(visitor),
      "POST repos/acme/app/issues/7/comments": ok({}),
    };
    expect(await fakeGh(answers).port.act(comment, attempt)).toEqual({ status: "done" });
    for (const command of [
      { kind: "labels", requestId, ...target, add: ["Bug"], remove: [] },
      { kind: "assignees", requestId, ...target, add: ["ada"], remove: [] },
    ] as const) {
      const { port, writes } = fakeGh(answers);
      expect(await port.act(command, attempt)).toEqual({
        status: "refused",
        reason: "missing-permission",
      });
      expect(writes()).toEqual([]);
    }
  });

  it("refuses before sending what GitHub would refuse", async () => {
    const close = { kind: "close", requestId, ...target, reason: "completed" } as const;
    const reopen = { kind: "reopen", requestId, ...target } as const;
    const create = {
      kind: "create",
      requestId,
      forge: "github",
      owner: "acme",
      name: "app",
      title: "New",
    } as const;
    for (const [command, answers, reason] of [
      [comment, { "GET repos/acme/app": repository({ archived: true }) }, "archived"],
      [
        comment,
        {
          "GET repos/acme/app": repository(visitor),
          "GET repos/acme/app/issues/7": issue({ locked: true }),
        },
        "locked",
      ],
      [comment, { "GET repos/acme/app/issues/7": issue({ pull_request: {} }) }, "pull-request"],
      [comment, { "GET repos/acme/app": http(404) }, "not-found"],
      [comment, { "GET repos/acme/app/issues/7": http(404) }, "not-found"],
      [comment, { "GET repos/acme/app": http(401, "Bad credentials") }, "not-connected"],
      // Moved to another repository: GitHub answers with the new home.
      [
        comment,
        {
          "GET repos/acme/app/issues/7": issue({
            number: 3,
            repository_url: "https://api.github.com/repos/acme/other",
          }),
        },
        "not-found",
      ],
      [close, { "GET repos/acme/app/issues/7": issue({ state: "closed" }) }, "not-open"],
      [reopen, {}, "not-closed"],
      [create, { "GET repos/acme/app": repository({ has_issues: false }) }, "issues-disabled"],
    ] as ReadonlyArray<[GithubIssueActionCommand, Record<string, Answer>, string]>) {
      const { port, writes } = fakeGh(answers);
      expect(await port.act(command, attempt)).toEqual({ status: "refused", reason });
      expect(writes()).toEqual([]);
    }
  });

  it("closes as completed or not planned, and reopens", async () => {
    for (const [reason, stateReason] of [
      ["completed", "completed"],
      ["not-planned", "not_planned"],
    ] as const) {
      const { port, writes } = fakeGh({
        "PATCH repos/acme/app/issues/7": ok({ state: "closed" }),
      });
      expect(await port.act({ kind: "close", requestId, ...target, reason }, attempt)).toEqual({
        status: "done",
      });
      expect(writes()[0]?.body).toEqual({ state: "closed", state_reason: stateReason });
    }
    const { port } = fakeGh({
      "GET repos/acme/app/issues/7": issue({ state: "closed" }),
      "PATCH repos/acme/app/issues/7": ok({ state: "open" }),
    });
    expect(await port.act({ kind: "reopen", requestId, ...target }, attempt)).toEqual({
      status: "done",
    });
  });

  it("does not believe a close GitHub answered without making", async () => {
    const { port } = fakeGh({ "PATCH repos/acme/app/issues/7": ok({ state: "open" }) });
    expect(
      await port.act({ kind: "close", requestId, ...target, reason: "completed" }, attempt),
    ).toEqual({ status: "refused", reason: "missing-permission" });
  });

  it("looks every added label up, so a misspelt one is never made", async () => {
    const command = {
      kind: "labels",
      requestId,
      ...target,
      add: ["needs: triage/soon", "bug"],
      remove: ["BUG"],
    } as const;
    const path = "GET repos/acme/app/labels/needs%3A%20triage%2Fsoon";
    const missing = fakeGh({ [path]: http(404) });
    expect(await missing.port.act(command, attempt)).toEqual({
      status: "refused",
      reason: "label-not-found",
    });
    expect(missing.writes()).toEqual([]);

    const found = fakeGh({
      [path]: ok({ name: "needs: triage/soon" }),
      "POST repos/acme/app/issues/7/labels": ok([]),
      // Somebody else removed it a moment earlier.
      "DELETE repos/acme/app/issues/7/labels/Bug": http(404, "Label does not exist"),
    });
    expect(await found.port.act(command, attempt)).toEqual({ status: "done" });
    expect(found.writes().map((call) => call.body)).toEqual([
      { labels: ["needs: triage/soon"] },
      undefined,
    ]);
  });

  it("assigns only people the repository can assign", async () => {
    const command = {
      kind: "assignees",
      requestId,
      ...target,
      add: ["grace"],
      remove: ["ada"],
    } as const;
    const stranger = fakeGh({ "GET repos/acme/app/assignees/grace": http(404) });
    expect(await stranger.port.act(command, attempt)).toEqual({
      status: "refused",
      reason: "assignee-not-found",
    });
    expect(stranger.writes()).toEqual([]);
    const { port, writes } = fakeGh({
      "GET repos/acme/app/assignees/grace": ok(),
      "POST repos/acme/app/issues/7/assignees": ok({ assignees: [{ login: "Grace" }] }),
      "DELETE repos/acme/app/issues/7/assignees": ok({}),
    });
    expect(await port.act(command, attempt)).toEqual({ status: "done" });
    expect(writes().map((call) => call.body)).toEqual([
      { assignees: ["grace"] },
      { assignees: ["ada"] },
    ]);
  });

  it("creates an issue and names its number", async () => {
    const { port, writes } = fakeGh({ "POST repos/acme/app/issues": ok({ number: 12 }) });
    const command = {
      kind: "create",
      requestId,
      forge: "github",
      owner: "acme",
      name: "app",
      title: "Crash on open",
      body: "Steps",
    } as const;
    expect(await port.act(command, attempt)).toEqual({
      status: "done",
      created: { forge: "github", number: 12 },
    });
    expect(writes()[0]?.body).toEqual({ title: "Crash on open", body: "Steps" });
  });

  it("says a sent comment is unconfirmed when nobody knows, and refused or unavailable when they do", async () => {
    for (const [answer, outcome] of [
      [new Error("killed"), { status: "unconfirmed" }],
      [{ exitCode: 1, stdout: "", timedOut: true }, { status: "unconfirmed" }],
      [http(502, "Server Error"), { status: "unconfirmed" }],
      [
        http(403, "Unable to create comment because issue is locked."),
        { status: "refused", reason: "locked" },
      ],
      [http(403, "Must have admin rights"), { status: "refused", reason: "missing-permission" }],
      [
        http(403, "You have exceeded a secondary rate limit"),
        { status: "unavailable", reason: "rate-limited" },
      ],
      [http(422, "Validation Failed"), { status: "unavailable", reason: "unavailable" }],
      [
        { exitCode: 1, stdout: "", stderr: "error connecting to api.github.com" },
        { status: "unavailable", reason: "unavailable" },
      ],
    ] as ReadonlyArray<[Answer, unknown]>) {
      const { port } = fakeGh({ "POST repos/acme/app/issues/7/comments": answer });
      expect(await port.act(comment, attempt)).toEqual(outcome);
    }
    // Nothing was sent when the reads before it failed.
    const { port, writes } = fakeGh({ "GET repos/acme/app/issues/7": new Error("killed") });
    expect(await port.act(comment, attempt)).toEqual({
      status: "unavailable",
      reason: "unavailable",
    });
    expect(writes()).toEqual([]);
  });

  it("calls a half-made label change unconfirmed", async () => {
    const { port } = fakeGh({
      "GET repos/acme/app/labels/ui": ok({ name: "ui" }),
      "POST repos/acme/app/issues/7/labels": ok([]),
      "DELETE repos/acme/app/issues/7/labels/Bug": http(403, "Forbidden"),
    });
    expect(
      await port.act(
        { kind: "labels", requestId, ...target, add: ["ui"], remove: ["Bug"] },
        attempt,
      ),
    ).toEqual({ status: "unconfirmed" });
  });

  it("sends nothing more once the phone that asked lost its access", async () => {
    // Revoked while the issue was read: nothing goes out.
    let allowed = true;
    const early = fakeGh({});
    const reading = early.port.act(comment, { signal, stillAllowed: () => allowed });
    allowed = false;
    expect(await reading).toEqual({ status: "refused", reason: "not-authorized" });
    expect(early.writes()).toEqual([]);
    // Revoked between two writes: the first stays, the second is never sent.
    const between = fakeGh({
      "GET repos/acme/app/labels/ui": ok({ name: "ui" }),
      "POST repos/acme/app/issues/7/labels": ok([]),
    });
    expect(
      await between.port.act(
        { kind: "labels", requestId, ...target, add: ["ui"], remove: ["Bug"] },
        { signal, stillAllowed: () => between.writes().length === 0 },
      ),
    ).toEqual({ status: "unconfirmed" });
    expect(between.writes()).toHaveLength(1);
  });

  it("refuses a label whose name is a step in a path", async () => {
    for (const [add, remove] of [
      [["."], []],
      [[], [".."]],
    ] as const) {
      const { port, writes } = fakeGh({
        "GET repos/acme/app/issues/7": issue({ labels: [{ name: ".." }] }),
      });
      expect(
        await port.act({ kind: "labels", requestId, ...target, add, remove }, attempt),
      ).toEqual({ status: "refused", reason: "label-not-found" });
      expect(writes()).toEqual([]);
    }
  });

  it("reads what the signed-in account may do, and its choices only where it may use them", async () => {
    const reads = {
      "GET user": ok({ login: "ada" }),
      "GET repos/acme/app/labels?per_page=100&page=1": ok([{ name: "Bug" }, { name: "UI" }]),
      "GET repos/acme/app/assignees?per_page=100&page=1": ok([
        { login: "ada" },
        { login: "robot[bot]" },
      ]),
    };
    expect(await fakeGh(reads).port.readContext(target, signal)).toEqual({
      status: "read",
      forge: "github",
      login: "ada",
      open: true,
      archived: false,
      locked: false,
      canComment: true,
      canChangeState: true,
      canTriage: true,
      labels: ["Bug"],
      repositoryLabels: ["Bug", "UI"],
      assignees: ["ada"],
      assignable: ["ada"],
    });
    // Its author may still close it; nobody else without triage may.
    const asVisitor = (login: string) =>
      fakeGh({
        "GET user": ok({ login }),
        "GET repos/acme/app": repository(visitor),
      }).port.readContext(target, signal);
    expect(await asVisitor("ada")).toMatchObject({
      canComment: true,
      canChangeState: true,
      canTriage: false,
      repositoryLabels: [],
    });
    expect(await asVisitor("grace")).toMatchObject({ canChangeState: false });
    expect(
      await fakeGh({
        ...reads,
        "GET repos/acme/app": repository({ archived: true }),
      }).port.readContext(target, signal),
    ).toMatchObject({ canComment: false, canChangeState: false, canTriage: false });
  });
});
