import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeEventActor } from "@octant/contracts";
import {
  decodeIssueActionCommand,
  ISSUE_ACTIONS_AGGREGATE,
  type IssueActionOutcome,
} from "@octant/contracts/issue-actions";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { IssueActionService, type PersonIssuePorts } from "./issueActionService";

const now = "2026-12-26T12:00:00.000Z";
const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const deviceId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const allowed = () => true;
const phone = decodeEventActor({ kind: "remote-device", actorId: deviceId, deviceId });
const comment = decodeIssueActionCommand({
  kind: "comment",
  requestId: "11111111-1111-4111-8111-111111111111",
  forge: "github",
  owner: "acme",
  name: "app",
  number: 7,
  body: "A private remark",
});

function openJournal() {
  const directory = mkdtempSync(join(tmpdir(), "octant-issue-actions-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  return new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
}

function setup(
  act: () => Promise<IssueActionOutcome> = async () => ({ status: "done" }),
  options: { readonly journal?: Journal; readonly connected?: boolean } = {},
) {
  const journal = options.journal ?? openJournal();
  const github = { act: vi.fn(act), readContext: vi.fn() };
  const linear = { act: vi.fn(act), readContext: vi.fn() };
  const forgetGithubIssues = vi.fn();
  const service = new IssueActionService({
    ports: { github, linear } as unknown as PersonIssuePorts,
    githubIsConnected: () => options.connected ?? true,
    journal,
    forgetGithubIssues,
    uuid: randomUUID,
    clock: () => now,
  });
  const events = () =>
    journal.replayAggregate({
      aggregateType: ISSUE_ACTIONS_AGGREGATE,
      aggregateId: comment.requestId,
      afterVersion: 0,
      limit: 10,
    });
  return { service, github, linear, forgetGithubIssues, journal, events };
}

describe("IssueActionService", () => {
  it("journals the attempt as the device that made it, without the person's words", async () => {
    const { service, events, forgetGithubIssues } = setup();
    expect(await service.act(comment, phone, allowed)).toEqual({ status: "done" });
    expect(events()).toMatchObject([
      {
        eventName: "issue.action-started@1",
        actor: { kind: "remote-device", deviceId },
        payload: {
          issue: { forge: "github", owner: "acme", name: "app", number: 7 },
          action: "comment",
          bodyBytes: 16,
        },
      },
      { eventName: "issue.action-settled@1", payload: { outcome: { status: "done" } } },
    ]);
    expect(JSON.stringify(events())).not.toContain("private remark");
    expect(forgetGithubIssues).toHaveBeenCalledOnce();
  });

  it("answers a retry with the first attempt's outcome, also after a restart", async () => {
    const first = setup();
    await first.service.act(comment, phone, allowed);
    expect(await first.service.act(comment, phone, allowed)).toEqual({ status: "done" });
    expect(first.github.act).toHaveBeenCalledOnce();
    const restarted = setup(undefined, { journal: first.journal });
    expect(await restarted.service.act(comment, phone, allowed)).toEqual({ status: "done" });
    expect(restarted.github.act).not.toHaveBeenCalled();
  });

  it("makes a retry wait for an attempt that is still running", async () => {
    let settle: (outcome: IssueActionOutcome) => void = () => undefined;
    const { service, github } = setup(() => new Promise((resolve) => (settle = resolve)));
    const first = service.act(comment, phone, allowed);
    const second = service.act(comment, phone, allowed);
    await vi.waitFor(() => expect(github.act).toHaveBeenCalledOnce());
    settle({ status: "done" });
    expect(await Promise.all([first, second])).toEqual([{ status: "done" }, { status: "done" }]);
    expect(github.act).toHaveBeenCalledOnce();
  });

  it("never sends again when the host stopped before the first attempt settled", async () => {
    const stopped = setup(() => new Promise(() => undefined));
    void stopped.service.act(comment, phone, allowed);
    await vi.waitFor(() => expect(stopped.events()).toHaveLength(1));
    const restarted = setup(undefined, { journal: stopped.journal });
    expect(await restarted.service.act(comment, phone, allowed)).toEqual({ status: "unconfirmed" });
    expect(restarted.github.act).not.toHaveBeenCalled();
  });

  it("refuses a request id used for something else", async () => {
    const { service, github } = setup();
    await service.act(comment, phone, allowed);
    expect(
      await service.act({ ...comment, body: "Another" } as typeof comment, phone, allowed),
    ).toEqual({
      status: "refused",
      reason: "request-reused",
    });
    expect(github.act).toHaveBeenCalledOnce();
  });

  it("settles an attempt that broke as unconfirmed, and forgets the pages it may have aged", async () => {
    const { service, events, forgetGithubIssues } = setup(async () => {
      throw new Error("secret path /Users/x");
    });
    expect(await service.act(comment, phone, allowed)).toEqual({ status: "unconfirmed" });
    expect(events()[1]?.payload).toEqual({ outcome: { status: "unconfirmed" } });
    expect(forgetGithubIssues).toHaveBeenCalledOnce();
  });

  it("says GitHub is not connected without calling it, and still answers Linear", async () => {
    const { service, github, linear, forgetGithubIssues } = setup(undefined, { connected: false });
    expect(await service.act(comment, phone, allowed)).toEqual({
      status: "refused",
      reason: "not-connected",
    });
    expect(
      await service.readContext(
        { forge: "github", owner: "acme", name: "app", number: 7 } as never,
        new AbortController().signal,
      ),
    ).toEqual({ status: "refused", reason: "not-connected" });
    expect(github.act).not.toHaveBeenCalled();
    expect(github.readContext).not.toHaveBeenCalled();
    expect(forgetGithubIssues).not.toHaveBeenCalled();
    const assign = decodeIssueActionCommand({
      kind: "assign",
      requestId: "22222222-2222-4222-8222-222222222222",
      forge: "linear",
      issueId: "issue-1",
    });
    expect(await service.act(assign, phone, allowed)).toEqual({ status: "done" });
    expect(linear.act).toHaveBeenCalledOnce();
  });
});
