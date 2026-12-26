import type { IntegrationExecutionResult } from "@octant/contracts/integration";
import type { LinearIssueActionCommand } from "@octant/contracts/issue-actions";
import {
  LINEAR_ISSUE_ACTION_FACTS_OPERATION,
  LINEAR_MISSING_WRITE_SCOPE,
} from "@octant/contracts/linear-issues";
import { describe, expect, it } from "vitest";
import { LinearPersonIssuePort } from "./linearPersonIssuePort";

const requestId = "11111111-1111-4111-8111-111111111111";
const target = { forge: "linear", issueId: "issue-1", accountRef: "acct" } as const;
const signal = new AbortController().signal;
const attempt = { signal, stillAllowed: () => true };
const todo = { id: "s1", name: "Todo", type: "unstarted", position: 1 } as const;
const done = { id: "s2", name: "Done", type: "completed", position: 2 } as const;
const facts = {
  id: "issue-1",
  identifier: "ENG-4",
  canWrite: true,
  state: todo,
  states: [todo, done],
  labels: [{ id: "l1", name: "Bug" }],
  teamLabels: [
    { id: "l1", name: "Bug" },
    { id: "l2", name: "UI" },
  ],
  assignee: { id: "u1", name: "ada" },
  members: [
    { id: "u1", name: "ada" },
    { id: "u2", name: "grace" },
  ],
};

/** A fake plugin: nothing here reaches Linear. */
function setup(
  over: object = {},
  write: IntegrationExecutionResult = { kind: "ok", value: { applied: true } },
  read?: IntegrationExecutionResult,
) {
  const writes: Array<readonly [string, unknown, string | undefined]> = [];
  const port = new LinearPersonIssuePort(async (operation, input, _signal, accountRef) => {
    if (operation === LINEAR_ISSUE_ACTION_FACTS_OPERATION) {
      return read ?? { kind: "ok", value: { ...facts, ...over } };
    }
    writes.push([operation, input, accountRef]);
    return write;
  });
  return { port, writes };
}
const command = <Extra extends object>(extra: Extra) =>
  ({ requestId, ...target, ...extra }) as unknown as LinearIssueActionCommand;

describe("LinearPersonIssuePort", () => {
  it("sends each answer with the account the issue was read with", async () => {
    for (const [extra, operation, input] of [
      [{ kind: "comment", body: "Hi" }, "comment-issue", { id: "issue-1", body: "Hi" }],
      [{ kind: "set-state", stateId: "s2" }, "set-issue-state", { id: "issue-1", stateId: "s2" }],
      [
        { kind: "labels", add: ["l2", "l1"], remove: [] },
        "change-issue-labels",
        { id: "issue-1", add: ["l2"], remove: [] },
      ],
      [{ kind: "assign", assigneeId: "u2" }, "assign-issue", { id: "issue-1", assigneeId: "u2" }],
      [{ kind: "assign" }, "assign-issue", { id: "issue-1" }],
    ] as const) {
      const { port, writes } = setup();
      expect(await port.act(command(extra), attempt)).toEqual({ status: "done" });
      expect(writes).toEqual([[operation, input, "acct"]]);
    }
  });

  it("takes the blanks around a comment off, which Linear's own answer has not got", async () => {
    const { port, writes } = setup();
    await port.act(command({ kind: "comment", body: "\n Hi there \n" }), attempt);
    expect(writes).toEqual([["comment-issue", { id: "issue-1", body: "Hi there" }, "acct"]]);
  });

  it("sends nothing once the phone that asked lost its access", async () => {
    for (const extra of [
      { kind: "comment", body: "Hi" },
      { kind: "set-state", stateId: "s2" },
      { kind: "create", teamId: "t1", title: "New" },
    ]) {
      const { port, writes } = setup();
      expect(await port.act(command(extra), { signal, stillAllowed: () => false })).toEqual({
        status: "refused",
        reason: "not-authorized",
      });
      expect(writes).toEqual([]);
    }
  });

  it("refuses an id the issue's own team does not offer, with nothing sent", async () => {
    for (const [extra, reason] of [
      [{ kind: "set-state", stateId: "elsewhere" }, "state-not-found"],
      [{ kind: "labels", add: ["elsewhere"], remove: [] }, "label-not-found"],
      [{ kind: "assign", assigneeId: "elsewhere" }, "assignee-not-found"],
    ] as const) {
      const { port, writes } = setup();
      expect(await port.act(command(extra), attempt)).toEqual({ status: "refused", reason });
      expect(writes).toEqual([]);
    }
  });

  it("sends nothing when the issue already is as asked", async () => {
    for (const extra of [
      { kind: "set-state", stateId: "s1" },
      { kind: "labels", add: ["l1"], remove: ["l2"] },
      { kind: "assign", assigneeId: "u1" },
    ]) {
      const { port, writes } = setup();
      expect(await port.act(command(extra), attempt)).toEqual({ status: "done" });
      expect(writes).toEqual([]);
    }
  });

  it("creates an issue in a team and names it", async () => {
    const { port, writes } = setup(
      {},
      {
        kind: "ok",
        value: {
          id: "issue-9",
          identifier: "ENG-9",
          title: "New",
          url: "https://linear.app/acme/issue/ENG-9/new",
        },
      },
    );
    expect(
      await port.act(command({ kind: "create", teamId: "t1", title: "New", body: "Why" }), attempt),
    ).toEqual({
      status: "done",
      created: {
        forge: "linear",
        issueId: "issue-9",
        identifier: "ENG-9",
        url: "https://linear.app/acme/issue/ENG-9/new",
      },
    });
    expect(writes).toEqual([
      ["create-issue", { teamId: "t1", title: "New", description: "Why" }, "acct"],
    ]);
  });

  it("tells a sign-in that may only read, one that is gone, and a missing issue apart", async () => {
    const comment = command({ kind: "comment", body: "Hi" });
    const readOnly = setup({ canWrite: false });
    expect(await readOnly.port.act(comment, attempt)).toEqual({
      status: "refused",
      reason: "missing-scope",
    });
    expect(readOnly.writes).toEqual([]);
    const { LINEAR_ISSUE_NOT_FOUND } = await import("../plugins/linear/linearGraphql");
    for (const [read, outcome] of [
      [
        { kind: "refused", reason: "Connect Linear to authorize this host." },
        { status: "refused", reason: "not-connected" },
      ],
      [
        { kind: "refused", reason: LINEAR_ISSUE_NOT_FOUND },
        { status: "refused", reason: "not-found" },
      ],
      [
        { kind: "failed", reason: "Linear rate limited this host.", retryable: true },
        { status: "unavailable", reason: "rate-limited" },
      ],
      [
        { kind: "failed", reason: "Linear is unavailable.", retryable: true },
        { status: "unavailable", reason: "unavailable" },
      ],
    ] as const) {
      const { port, writes } = setup({}, undefined, read);
      expect(await port.act(comment, attempt)).toEqual(outcome);
      expect(await port.readContext(target, signal)).toEqual(outcome);
      expect(writes).toEqual([]);
    }
  });

  it("calls a failure after sending unconfirmed, and a refusal or rate limit what it is", async () => {
    for (const [write, outcome] of [
      [
        { kind: "failed", reason: "Linear is unavailable.", retryable: true },
        { status: "unconfirmed" },
      ],
      [
        { kind: "failed", reason: "Linear rate limited this host.", retryable: true },
        { status: "unavailable", reason: "rate-limited" },
      ],
      [
        { kind: "refused", reason: LINEAR_MISSING_WRITE_SCOPE },
        { status: "refused", reason: "missing-scope" },
      ],
    ] as const) {
      const { port } = setup({}, write);
      expect(await port.act(command({ kind: "comment", body: "Hi" }), attempt)).toEqual(outcome);
    }
  });
});
