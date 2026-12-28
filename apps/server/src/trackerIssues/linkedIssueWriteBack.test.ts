import type { ThreadWithCheckout, ThreadLinkedIssue } from "@octant/contracts";
import { MERGE_WHEN_READY_OFFER } from "@octant/domain/code-pull-request-switch-policy";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GhCommandPort } from "../checkout/ghPullRequestPort";
import { GhIssueWritePort } from "../github/ghIssueWritePort";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { LinkedIssueWriteBack, type LinkedThreadPullRequest } from "./linkedIssueWriteBack";
import { ThreadLinkedIssueStore } from "./threadLinkedIssueStore";
import { createTrackerIssuePort } from "./trackerIssuePorts";
import { TrackerIssueWrites } from "./trackerIssueWrites";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const thread = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  projectId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
} as unknown as ThreadWithCheckout;
const linked: ReadonlyArray<ThreadLinkedIssue> = [
  {
    issue: { forge: "linear", identifier: "ENG-7", issueId: "lin-1" },
    source: "created-from",
    linkedAt: "2026-11-26T12:00:00.000Z" as ThreadLinkedIssue["linkedAt"],
  },
];

function writeBack(input: {
  readonly keepCurrent: boolean;
  readonly pullRequest?: LinkedThreadPullRequest;
  readonly merged?: LinkedThreadPullRequest;
  readonly offerShown?: boolean;
  readonly tellShown?: () => boolean;
  readonly notices?: ReadonlyArray<{
    readonly issue: ThreadLinkedIssue["issue"];
    readonly message: string;
  }>;
}) {
  let notices = input.notices ?? [];
  const advance = vi.fn(async (..._args: ReadonlyArray<unknown>) => {
    // A refusal's notice comes once, as the writes give it.
    const once = notices;
    notices = [];
    return once;
  });
  const tell = vi.fn(async (..._args: ReadonlyArray<unknown>) => input.tellShown?.() ?? true);
  const offer = vi.fn(async () => input.offerShown ?? true);
  const service = new LinkedIssueWriteBack({
    writes: { advance },
    linked: () => linked,
    threads: () => [thread],
    readThread: () => thread,
    keepCurrent: () => input.keepCurrent,
    pullRequest: async () => input.pullRequest,
    mergedPullRequest: async () => input.merged,
    tell,
    offer,
  });
  return { service, advance, tell, offer };
}

const open: LinkedThreadPullRequest = {
  state: "open",
  url: "https://github.com/acme/app/pull/9",
  number: 9,
  baseRepository: "acme/app",
};

describe("LinkedIssueWriteBack", () => {
  it("with the switch off, nothing is written", async () => {
    const { service, advance } = writeBack({ keepCurrent: false, pullRequest: open });
    await service.onTurnStarted(String(thread.id));
    await service.pass();
    const merged = writeBack({ keepCurrent: false, pullRequest: { ...open, state: "merged" } });
    await merged.service.pass();
    expect(advance).not.toHaveBeenCalled();
    expect(merged.advance).not.toHaveBeenCalled();
  });

  it("moves linked issues at a turn's start, an open pull request, and its merge", async () => {
    const started = writeBack({ keepCurrent: true });
    await started.service.onTurnStarted(String(thread.id));
    expect(started.advance).toHaveBeenCalledWith(String(thread.id), "in-progress", undefined, {
      retry: true,
    });

    const reviewing = writeBack({ keepCurrent: true, pullRequest: open });
    await reviewing.service.pass();
    expect(reviewing.advance).toHaveBeenCalledWith(String(thread.id), "in-review", undefined, {
      retry: false,
    });

    const opened = writeBack({ keepCurrent: true });
    await opened.service.onPullRequestCreated(String(thread.id));
    expect(opened.advance).toHaveBeenCalledWith(String(thread.id), "in-review", undefined, {
      retry: true,
    });

    const merged = writeBack({ keepCurrent: true, pullRequest: { ...open, state: "merged" } });
    await merged.service.pass();
    expect(merged.advance).toHaveBeenCalledWith(String(thread.id), "done", open.url, {
      retry: false,
      requireEarlierWrite: true,
    });
  });

  it("moves linked issues to Done when a merge made outside Octant is cached before the journal says so", async () => {
    const merged = { ...open, state: "merged" } as const;
    const { service, advance, offer } = writeBack({ keepCurrent: true, pullRequest: open, merged });
    await service.pass();
    expect(advance).toHaveBeenCalledWith(String(thread.id), "done", open.url, {
      retry: false,
      requireEarlierWrite: true,
    });
    expect(advance.mock.calls.some((call) => call[1] === "in-review")).toBe(false);
    expect(offer).not.toHaveBeenCalled();
  });

  it("offers Merge when ready on a linked thread's open pull request, which the person turns on", async () => {
    const { service, offer } = writeBack({ keepCurrent: false, pullRequest: open });
    await service.pass();
    await service.pass();
    // Offered once: a person who dismissed it is not asked again every pass.
    expect(offer).toHaveBeenCalledOnce();
    expect(offer).toHaveBeenCalledWith(
      String(thread.id),
      "acme/app#9",
      `acme/app#9 ${MERGE_WHEN_READY_OFFER}`,
    );
  });

  it("offers Merge when ready again at the next pass when a follow-up the person set held it back", async () => {
    const { service, offer } = writeBack({
      keepCurrent: false,
      pullRequest: open,
      offerShown: false,
    });
    await service.pass();
    await service.pass();
    expect(offer).toHaveBeenCalledTimes(2);
  });

  it("tells a refused write's remedy after the person's own follow-up is done, not never", async () => {
    let personsFollowUpOpen = true;
    const { service, tell } = writeBack({
      keepCurrent: true,
      pullRequest: open,
      tellShown: () => !personsFollowUpOpen,
      notices: [
        {
          issue: { forge: "linear", identifier: "ENG-7", issueId: "lin-1" },
          message: "ENG-7 was not updated: reconnect Linear.",
        },
      ],
    });
    await service.pass();
    expect(tell).toHaveBeenCalledTimes(1);
    personsFollowUpOpen = false;
    await service.pass();
    expect(tell).toHaveBeenLastCalledWith(
      String(thread.id),
      "ENG-7",
      "ENG-7 was not updated: reconnect Linear.",
    );
    await service.pass();
    expect(tell).toHaveBeenCalledTimes(2);
  });

  it("a turn the person starts lets the next pass retry a refused moment", async () => {
    const { service, advance } = writeBack({ keepCurrent: true, pullRequest: open });
    await service.onTurnStarted(String(thread.id));
    await service.pass();
    await service.pass();
    expect(
      advance.mock.calls.filter((call) => call[1] === "in-review").map((call) => call[3]),
    ).toEqual([{ retry: true }, { retry: false }]);
  });
});

describe("LinkedIssueWriteBack on an Enterprise host", () => {
  it("never writes back to a github.com issue for a same-named Enterprise issue", async () => {
    const now = "2026-11-26T12:00:00.000Z";
    const directory = mkdtempSync(join(tmpdir(), "octant-write-back-"));
    directories.push(directory);
    const connection = openSqlite(join(directory, "octant.sqlite3"));
    applyMigrations(connection, MIGRATIONS, () => now);
    const runtime = createPhase1RuntimeRegistries();
    const store = new ThreadLinkedIssueStore({
      journal: new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      }),
      connection,
      uuid: randomUUID,
      clock: () => now,
      actor: { kind: "system", actorId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" } as never,
    });
    const threadId = String(thread.id);
    let pullRequestState: LinkedThreadPullRequest["state"] = "open";
    store.link(
      threadId,
      { forge: "github", host: "ghe.example.com", owner: "acme", repository: "app", number: 12 },
      "person",
    );
    const run = vi.fn<GhCommandPort["run"]>(async (arguments_) => {
      if (arguments_[0] === "api") return { exitCode: 0, stdout: JSON.stringify({ push: true }) };
      if (arguments_[1] === "view")
        return { exitCode: 0, stdout: JSON.stringify({ state: "OPEN" }) };
      return { exitCode: 0, stdout: "" };
    });
    const writes = new TrackerIssueWrites({
      store,
      port: createTrackerIssuePort({
        linear: async () => ({ status: "failed" }) as never,
        github: new GhIssueWritePort({ command: { run }, inheritedEnvironment: {} }),
        githubIsEffective: () => true,
      }),
    });
    const service = new LinkedIssueWriteBack({
      writes,
      linked: (id) => store.list(id),
      threads: () => [thread],
      readThread: () => thread,
      keepCurrent: () => true,
      pullRequest: async () => ({
        ...open,
        state: pullRequestState,
        url: "https://ghe.example.com/acme/app/pull/9",
      }),
      mergedPullRequest: async () => undefined,
      tell: async () => true,
      offer: async () => true,
    });

    await service.pass();
    pullRequestState = "merged";
    await service.pass();

    // The merge comment and the close reached the Enterprise issue.
    expect(run.mock.calls.map(([arguments_]) => arguments_.slice(0, 2).join(" "))).toEqual(
      expect.arrayContaining(["issue comment", "issue close"]),
    );
    for (const [arguments_] of run.mock.calls) {
      const repo = arguments_.indexOf("--repo");
      const hostname = arguments_.indexOf("--hostname");
      expect(repo >= 0 ? arguments_[repo + 1] : arguments_[hostname + 1]).toMatch(
        /^ghe\.example\.com(\/acme\/app)?$/,
      );
    }
  });
});
