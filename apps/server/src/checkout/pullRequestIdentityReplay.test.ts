import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED_V2,
  CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED_V2,
  CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED_V2,
  CODE_PROJECT_PULL_REQUEST_WATCH_RECORDED_V2,
  CODE_PULL_REQUEST_LINK_AGGREGATE,
  CODE_PULL_REQUEST_LINK_CREATED_V2,
  CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED_V2,
  decodeCodeProjectPullRequestSwitchTarget,
  decodeThreadId,
  decodeProjectId,
  decodePullRequestLinkId,
  decodeWindowId,
  type CodeProjectPullRequestSwitchTarget,
  type ProjectId,
} from "@octant/contracts";
import { pullRequestSwitchKey } from "@octant/domain/code-pull-request-switch-policy";
import {
  applyPullRequestLinkEvent,
  emptyPullRequestLinkRegistryState,
  forgeRepositoryFitsV1,
  forgeRepositoryFromV1Record,
  projectLinkHost,
  pullRequestLinkJournalEntry,
  resolvePullRequestLink,
  type PullRequestLinkRecord,
} from "@octant/domain/pull-request-identity-policy";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { openSqlite } from "../persistence/sqlitePort";
import {
  CodeProjectPullRequestSwitchService,
  type PullRequestAutoFixThreads,
} from "./codeProjectPullRequestSwitchService";
import {
  decodePullRequestLinkEnvelopeEvent,
  PullRequestLinkService,
} from "./pullRequestLinkService";

const NOW = "2026-12-15T10:00:00.000Z";
const ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const CORRELATION_ID = "00000000-0000-4000-8000-000000000002";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectP = decodeProjectId("10000000-0000-4000-8000-000000000001");
const projectQ = decodeProjectId("10000000-0000-4000-8000-000000000002");
const linkA = "a0000000-0000-4000-8000-000000000001";
const linkB = "b0000000-0000-4000-8000-000000000002";
const linkC = "c0000000-0000-4000-8000-000000000003";
const linkD = "d0000000-0000-4000-8000-000000000004";
const threadT1 = "20000000-0000-4000-8000-000000000001";
const threadT2 = "20000000-0000-4000-8000-000000000002";
const threadT3 = "20000000-0000-4000-8000-000000000003";
const threadT4 = "20000000-0000-4000-8000-000000000004";
const threadT5 = "20000000-0000-4000-8000-000000000005";
const SWITCHES = "code-project-pull-request-switches";

const directories: Array<string> = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

interface HistoricalRow {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventName: string;
  readonly payload: unknown;
  readonly actorKind?: "local-user" | "system";
}

/**
 * Seeds a fresh journal with rows exactly as a host wrote them, then opens it
 * through persistence so every row is decoded by the runtime registry.
 */
async function replayHistoricalRows<T>(
  prefix: string,
  rows: ReadonlyArray<HistoricalRow>,
  read: (journal: Journal) => Promise<T>,
): Promise<{ readonly quarantineCount: number; readonly journalHead: number; readonly read: T }> {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  directories.push(directory);
  const seeded = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(seeded, MIGRATIONS, () => NOW);
  const insert = seeded.prepare(`
    INSERT INTO event_journal (
      event_id, stream, aggregate_id, aggregate_version,
      event_name, event_version, correlation_id, actor_kind, actor_id,
      occurred_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
  `);
  const versions = new Map<string, number>();
  for (const [index, row] of rows.entries()) {
    const versionKey = `${row.aggregateType}:${row.aggregateId}`;
    const version = (versions.get(versionKey) ?? 0) + 1;
    versions.set(versionKey, version);
    insert.run(
      `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      row.aggregateType,
      row.aggregateId,
      version,
      row.eventName,
      CORRELATION_ID,
      row.actorKind ?? "local-user",
      ACTOR_ID,
      NOW,
      JSON.stringify(row.payload),
    );
  }
  seeded.close();
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const persistence = yield* Persistence;
        const status = persistence.status({ fresh: true });
        const result = yield* Effect.promise(() => read(persistence.journal));
        return {
          quarantineCount: status.quarantineCount,
          journalHead: status.journalHead,
          read: result,
        };
      }).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => NOW }))),
    ),
  );
}

/** A switch service whose authority admits every target as it is asked. */
function switchServiceOver(
  journal: Journal,
  links: PullRequestLinkService,
  knownRepositoryHost?: (projectId: ProjectId) => string | undefined,
): CodeProjectPullRequestSwitchService {
  const threads: PullRequestAutoFixThreads = {
    inspect: () => ({ status: "available", turnActive: false }),
    markOutsideContent: () => true,
    startTurn: vi.fn(async () => true),
    notifyPerson: vi.fn(async () => undefined),
  };
  return new CodeProjectPullRequestSwitchService({
    authority: {
      authorizePullRequest: async (_wid, target) => ({
        status: "authorized",
        host: knownRepositoryHost?.(target.projectId) ?? "github.com",
        canonicalTarget: target,
        linkedThreadIds: [threadT1, threadT2, threadT3, threadT4, threadT5],
      }),
      connectionRevoked: () => false,
      linkedPullRequests: async () => [],
      ...(knownRepositoryHost === undefined ? {} : { knownRepositoryHost }),
    },
    forge: {
      readAutoMergeSettings: async () => ({ status: "unavailable", reason: "unavailable" }),
      enableAutoMerge: async () => ({ status: "unavailable", reason: "unavailable" }),
      disableAutoMerge: async () => ({ status: "unavailable", reason: "unavailable" }),
      readCiLogs: async () => ({ status: "unavailable" }),
      planCiRerun: async () => ({ status: "unavailable" }),
      rerunCi: async () => ({ status: "unavailable" }),
      observe: async () => ({ status: "unavailable", reason: "error" }),
    },
    threads,
    journal,
    pullRequestLinks: links,
    clock: () => NOW,
    uuid: randomUUID,
  });
}

function target(
  projectId: ProjectId,
  repositoryOwner: string,
  repositoryName: string,
  number: number,
): CodeProjectPullRequestSwitchTarget {
  return decodeCodeProjectPullRequestSwitchTarget({
    projectId,
    repositoryOwner,
    repositoryName,
    number,
  });
}

/** The GitHub coordinates a link answers with, as GitHub readers see them. */
function githubView(link: PullRequestLinkRecord | undefined) {
  if (link === undefined) return undefined;
  return {
    linkId: String(link.linkId),
    status: link.status,
    host: link.host,
    repositoryOwner: link.repositoryOwner,
    repositoryName: link.repositoryName,
    number: link.number,
    pullRequestNodeId: link.pullRequestNodeId,
    baseRepositoryNodeId: link.baseRepositoryNodeId,
    threadIds: link.threadIds.map(String),
    url: link.url,
    headOwner: link.headOwner,
  };
}

const historicalRows: ReadonlyArray<HistoricalRow> = [
  // A github.com link with node IDs, a second thread, then a rename.
  {
    aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
    aggregateId: linkA,
    eventName: "checkout.pull-request-link-created@1",
    payload: {
      linkId: linkA,
      projectId: projectP,
      threadIds: [threadT1],
      host: "github.com",
      repositoryOwner: "Acme",
      repositoryName: "App",
      number: 7,
      url: "https://github.com/Acme/App/pull/7",
      baseBranch: "main",
      headOwner: "acme-bot",
      headBranch: "feature/seven",
      pullRequestNodeId: "PR_kwDOA7",
      baseRepositoryNodeId: "R_kgDOApp",
      linkedAt: "2026-11-01T10:00:00.000Z",
    },
  },
  {
    aggregateType: SWITCHES,
    aggregateId: "e0000000-0000-4000-8000-000000000001",
    eventName: "checkout.project-pull-request-merge-when-ready-recorded@1",
    payload: {
      target: { projectId: projectP, repositoryOwner: "Acme", repositoryName: "App", number: 7 },
      change: { kind: "enabled", method: "squash", headSha: "a".repeat(40) },
    },
  },
  {
    aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
    aggregateId: linkA,
    eventName: "checkout.pull-request-link-thread-attached@1",
    payload: { linkId: linkA, threadId: threadT2 },
  },
  {
    aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
    aggregateId: linkA,
    eventName: "checkout.pull-request-link-display-updated@1",
    payload: {
      linkId: linkA,
      repositoryOwner: "acme",
      repositoryName: "app-renamed",
      number: 7,
      url: "https://github.com/acme/app-renamed/pull/7",
    },
  },
  // A link made offline, without node IDs, that a later backfill completes.
  {
    aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
    aggregateId: linkB,
    eventName: "checkout.pull-request-link-created@1",
    payload: {
      linkId: linkB,
      projectId: projectP,
      threadIds: [threadT3],
      host: "github.com",
      repositoryOwner: "acme",
      repositoryName: "app-renamed",
      number: 8,
      linkedAt: "2026-11-02T10:00:00.000Z",
    },
  },
  {
    aggregateType: SWITCHES,
    aggregateId: "e0000000-0000-4000-8000-000000000002",
    eventName: "checkout.project-pull-request-auto-fix-recorded@1",
    payload: {
      target: {
        projectId: projectP,
        repositoryOwner: "acme",
        repositoryName: "app-renamed",
        number: 8,
      },
      threadId: threadT3,
      change: { kind: "enabled" },
    },
  },
  {
    aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
    aggregateId: linkB,
    eventName: "checkout.pull-request-link-forge-ids-backfilled@1",
    payload: { linkId: linkB, pullRequestNodeId: "PR_kwDOB8", baseRepositoryNodeId: "R_kgDOApp" },
  },
  // A duplicate of link A, made later and merged into it.
  {
    aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
    aggregateId: linkC,
    eventName: "checkout.pull-request-link-created@1",
    payload: {
      linkId: linkC,
      projectId: projectP,
      threadIds: [threadT4],
      host: "github.com",
      repositoryOwner: "acme",
      repositoryName: "app-renamed",
      number: 7,
      linkedAt: "2026-11-03T10:00:00.000Z",
    },
  },
  {
    aggregateType: SWITCHES,
    aggregateId: "e0000000-0000-4000-8000-000000000003",
    eventName: "checkout.project-pull-request-watch-recorded@1",
    payload: {
      target: {
        projectId: projectP,
        repositoryOwner: "acme",
        repositoryName: "app-renamed",
        number: 7,
      },
      threadId: threadT4,
      change: { kind: "enabled", baseline: [], until: "merged" },
    },
  },
  {
    aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
    aggregateId: linkC,
    eventName: "checkout.pull-request-link-merged-into@1",
    payload: {
      linkId: linkC,
      survivingLinkId: linkA,
      pullRequestNodeId: "PR_kwDOA7",
      baseRepositoryNodeId: "R_kgDOApp",
      movedThreadIds: [threadT4],
      disabledSwitches: ["watch"],
    },
  },
  {
    aggregateType: SWITCHES,
    aggregateId: "e0000000-0000-4000-8000-000000000004",
    eventName: "checkout.project-pull-request-watch-recorded@1",
    actorKind: "system",
    payload: {
      target: {
        projectId: projectP,
        repositoryOwner: "acme",
        repositoryName: "app-renamed",
        number: 7,
      },
      threadId: threadT4,
      change: { kind: "disabled" },
    },
  },
  // A GitHub Enterprise link whose host has a port, in its own Project.
  {
    aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
    aggregateId: linkD,
    eventName: "checkout.pull-request-link-created@1",
    payload: {
      linkId: linkD,
      projectId: projectQ,
      threadIds: [threadT5],
      host: "ghe.example.com:8443",
      repositoryOwner: "platform",
      repositoryName: "infra",
      number: 3,
      url: "https://ghe.example.com:8443/platform/infra/pull/3",
      pullRequestNodeId: "PR_ghe3",
      baseRepositoryNodeId: "R_gheInfra",
      linkedAt: "2026-11-04T10:00:00.000Z",
    },
  },
  {
    aggregateType: SWITCHES,
    aggregateId: "e0000000-0000-4000-8000-000000000005",
    eventName: "checkout.project-pull-request-watch-recorded@1",
    payload: {
      target: {
        projectId: projectQ,
        repositoryOwner: "platform",
        repositoryName: "infra",
        number: 3,
      },
      threadId: threadT5,
      change: { kind: "enabled", baseline: [{ kind: "review", key: "r1" }] },
    },
  },
  // Audit records, with and without a repository host.
  {
    aggregateType: "code-project-pull-request-merge",
    aggregateId: "f0000000-0000-4000-8000-000000000001",
    eventName: "checkout.project-pull-request-merge-recorded@1",
    payload: {
      projectId: projectP,
      repositoryOwner: "acme",
      repositoryName: "app-renamed",
      number: 7,
      method: "squash",
      headSha: "a".repeat(40),
      result: { status: "merged" },
    },
  },
  {
    aggregateType: "code-project-pull-request-merge",
    aggregateId: "f0000000-0000-4000-8000-000000000002",
    eventName: "checkout.project-pull-request-merge-recorded@1",
    payload: {
      projectId: projectQ,
      repositoryHost: "ghe.example.com:8443",
      repositoryOwner: "platform",
      repositoryName: "infra",
      number: 3,
      method: "merge",
      headSha: "b".repeat(40),
      caller: "remote-device",
      result: { status: "refused", reason: "stale" },
    },
  },
  {
    aggregateType: "code-project-pull-request-action",
    aggregateId: "f0000000-0000-4000-8000-000000000003",
    eventName: "checkout.project-pull-request-action-recorded@1",
    payload: {
      projectId: projectP,
      repositoryOwner: "acme",
      repositoryName: "app-renamed",
      number: 8,
      action: "comment",
      bodyBytes: 12,
      result: { status: "done" },
    },
  },
  {
    aggregateType: "code-project-pull-request-action",
    aggregateId: "f0000000-0000-4000-8000-000000000004",
    eventName: "checkout.project-pull-request-action-recorded@1",
    payload: {
      projectId: projectQ,
      repositoryHost: "ghe.example.com:8443",
      repositoryOwner: "platform",
      repositoryName: "infra",
      number: 3,
      action: "labels",
      labels: { add: ["ready"], remove: [] },
      result: { status: "done" },
    },
  },
  {
    aggregateType: "code-project-pull-request-stack-rebase",
    aggregateId: "f0000000-0000-4000-8000-000000000005",
    eventName: "checkout.project-pull-request-stack-rebase-recorded@1",
    payload: {
      projectId: projectP,
      repositoryOwner: "acme",
      repositoryName: "app-renamed",
      baseBranch: "main",
      baseTip: "c".repeat(40),
      layers: [
        {
          number: 7,
          headRepository: "acme/app-renamed",
          branch: "feature/seven",
          oldHead: "a".repeat(40),
          newHead: "d".repeat(40),
        },
        { number: 8, oldHead: "e".repeat(40) },
      ],
      result: { status: "rebased" },
    },
  },
];

describe("pull-request identity replay", () => {
  it("a journal written before the forge-neutral identity replays to the same pull-request links", async () => {
    let neutral: ReadonlyArray<Record<string, unknown>> = [];
    let auditRepositories: ReadonlyArray<Record<string, unknown>> = [];
    const replayed = await replayHistoricalRows(
      "octant-pr-identity-replay-",
      historicalRows,
      async (journal) => {
        const links = new PullRequestLinkService({ journal, uuid: randomUUID, clock: () => NOW });
        let state = emptyPullRequestLinkRegistryState();
        for (const envelope of journal.replayAggregateType({
          aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
          afterSequence: 0,
          limit: 1_000,
        })) {
          const decoded = decodePullRequestLinkEnvelopeEvent(envelope.eventName, envelope.payload);
          if (decoded !== undefined) {
            state = applyPullRequestLinkEvent(state, decoded, envelope.globalSequence);
          }
        }
        const switches = switchServiceOver(journal, links);
        const query = async (switchTarget: CodeProjectPullRequestSwitchTarget) => {
          const view = await switches.query(windowId, switchTarget);
          return {
            mergeWhenReady: view.mergeWhenReady.status,
            autoFix: view.autoFix.status,
            target: view.target,
          };
        };
        const linkA_ = links.findById(decodePullRequestLinkId(linkA));
        const linkD_ = links.findById(decodePullRequestLinkId(linkD));
        neutral = [linkA_, linkD_].map((link) => ({
          forge: link?.forge,
          host: link?.host,
          repositoryPath: link?.repositoryPath,
          changeRequestForgeId: link?.changeRequestForgeId,
          repositoryForgeId: link?.repositoryForgeId,
        }));
        auditRepositories = (
          [
            "code-project-pull-request-merge",
            "code-project-pull-request-action",
            "code-project-pull-request-stack-rebase",
          ] as const
        ).flatMap((aggregateType) =>
          journal
            .replayAggregateType({ aggregateType, afterSequence: 0, limit: 10 })
            .map((envelope) =>
              forgeRepositoryFromV1Record(
                envelope.payload as Parameters<typeof forgeRepositoryFromV1Record>[0],
              ),
            ),
        );
        return {
          byNodeIdA: githubView(links.findByForgeId(projectP, "PR_kwDOA7")),
          byNodeIdB: githubView(links.findByForgeId(projectP, "PR_kwDOB8")),
          byOldDisplay: githubView(
            links.resolveLink({
              projectId: projectP,
              repositoryOwner: "Acme",
              repositoryName: "App",
              number: 7,
            }),
          ),
          byNewDisplay: githubView(links.findByDisplay(projectP, "ACME", "App-Renamed", 7)),
          mergedC: githubView(links.findById(decodePullRequestLinkId(linkC))),
          enterprise: githubView(
            links.resolveLink({
              projectId: projectQ,
              repositoryOwner: "platform",
              repositoryName: "infra",
              number: 3,
            }),
          ),
          enterpriseOnGithubDotCom: githubView(
            links.resolveLink({
              projectId: projectQ,
              host: "github.com",
              repositoryOwner: "platform",
              repositoryName: "infra",
              number: 3,
            }),
          ),
          hostP: projectLinkHost(state, String(projectP)),
          hostQ: projectLinkHost(state, String(projectQ)),
          aliases: links.displayAliasesForLink(decodePullRequestLinkId(linkA)),
          switchA: await query(target(projectP, "acme", "app-renamed", 7)),
          switchB: await query(target(projectP, "acme", "app-renamed", 8)),
          switchD: await query(target(projectQ, "platform", "infra", 3)),
          threadWaitsT4: switches.threadWaits(decodeThreadId(threadT4)).length,
          threadWaitsT5: switches.threadWaits(decodeThreadId(threadT5)).length,
          keys: [
            pullRequestSwitchKey(target(projectP, "Acme", "App", 7)),
            pullRequestSwitchKey(target(projectQ, "platform", "infra", 3)),
          ],
        };
      },
    );
    expect(replayed.quarantineCount).toBe(0);
    expect(replayed.journalHead).toBe(historicalRows.length);
    expect(auditRepositories).toEqual([
      { forge: "github", host: "github.com", path: "acme/app-renamed" },
      { forge: "github", host: "ghe.example.com:8443", path: "platform/infra" },
      { forge: "github", host: "github.com", path: "acme/app-renamed" },
      { forge: "github", host: "ghe.example.com:8443", path: "platform/infra" },
      { forge: "github", host: "github.com", path: "acme/app-renamed" },
    ]);
    expect(neutral).toEqual([
      {
        forge: "github",
        host: "github.com",
        repositoryPath: "acme/app-renamed",
        changeRequestForgeId: "PR_kwDOA7",
        repositoryForgeId: "R_kgDOApp",
      },
      {
        forge: "github",
        host: "ghe.example.com:8443",
        repositoryPath: "platform/infra",
        changeRequestForgeId: "PR_ghe3",
        repositoryForgeId: "R_gheInfra",
      },
    ]);
    // Captured from the reader at the commit before the forge-neutral identity.
    expect(replayed.read).toEqual({
      byNodeIdA: {
        linkId: "a0000000-0000-4000-8000-000000000001",
        status: "active",
        host: "github.com",
        repositoryOwner: "acme",
        repositoryName: "app-renamed",
        number: 7,
        pullRequestNodeId: "PR_kwDOA7",
        baseRepositoryNodeId: "R_kgDOApp",
        threadIds: [
          "20000000-0000-4000-8000-000000000001",
          "20000000-0000-4000-8000-000000000002",
          "20000000-0000-4000-8000-000000000004",
        ],
        url: "https://github.com/acme/app-renamed/pull/7",
        headOwner: "acme-bot",
      },
      byNodeIdB: {
        linkId: "b0000000-0000-4000-8000-000000000002",
        status: "active",
        host: "github.com",
        repositoryOwner: "acme",
        repositoryName: "app-renamed",
        number: 8,
        pullRequestNodeId: "PR_kwDOB8",
        baseRepositoryNodeId: "R_kgDOApp",
        threadIds: ["20000000-0000-4000-8000-000000000003"],
      },
      byOldDisplay: {
        linkId: "a0000000-0000-4000-8000-000000000001",
        status: "active",
        host: "github.com",
        repositoryOwner: "acme",
        repositoryName: "app-renamed",
        number: 7,
        pullRequestNodeId: "PR_kwDOA7",
        baseRepositoryNodeId: "R_kgDOApp",
        threadIds: [
          "20000000-0000-4000-8000-000000000001",
          "20000000-0000-4000-8000-000000000002",
          "20000000-0000-4000-8000-000000000004",
        ],
        url: "https://github.com/acme/app-renamed/pull/7",
        headOwner: "acme-bot",
      },
      byNewDisplay: {
        linkId: "a0000000-0000-4000-8000-000000000001",
        status: "active",
        host: "github.com",
        repositoryOwner: "acme",
        repositoryName: "app-renamed",
        number: 7,
        pullRequestNodeId: "PR_kwDOA7",
        baseRepositoryNodeId: "R_kgDOApp",
        threadIds: [
          "20000000-0000-4000-8000-000000000001",
          "20000000-0000-4000-8000-000000000002",
          "20000000-0000-4000-8000-000000000004",
        ],
        url: "https://github.com/acme/app-renamed/pull/7",
        headOwner: "acme-bot",
      },
      mergedC: {
        linkId: "c0000000-0000-4000-8000-000000000003",
        status: "merged-into",
        host: "github.com",
        repositoryOwner: "acme",
        repositoryName: "app-renamed",
        number: 7,
        pullRequestNodeId: "PR_kwDOA7",
        baseRepositoryNodeId: "R_kgDOApp",
        threadIds: ["20000000-0000-4000-8000-000000000004"],
      },
      enterprise: {
        linkId: "d0000000-0000-4000-8000-000000000004",
        status: "active",
        host: "ghe.example.com:8443",
        repositoryOwner: "platform",
        repositoryName: "infra",
        number: 3,
        pullRequestNodeId: "PR_ghe3",
        baseRepositoryNodeId: "R_gheInfra",
        threadIds: ["20000000-0000-4000-8000-000000000005"],
        url: "https://ghe.example.com:8443/platform/infra/pull/3",
      },
      hostP: "github.com",
      hostQ: "ghe.example.com:8443",
      aliases: [
        {
          repositoryOwner: "acme",
          repositoryName: "app-renamed",
          number: 7,
        },
        {
          repositoryOwner: "Acme",
          repositoryName: "App",
          number: 7,
        },
      ],
      switchA: {
        mergeWhenReady: "off",
        autoFix: "off",
        target: {
          projectId: "10000000-0000-4000-8000-000000000001",
          repositoryOwner: "acme",
          repositoryName: "app-renamed",
          number: 7,
        },
      },
      switchB: {
        mergeWhenReady: "off",
        autoFix: "on",
        target: {
          projectId: "10000000-0000-4000-8000-000000000001",
          repositoryOwner: "acme",
          repositoryName: "app-renamed",
          number: 8,
        },
      },
      switchD: {
        mergeWhenReady: "off",
        autoFix: "off",
        target: {
          projectId: "10000000-0000-4000-8000-000000000002",
          repositoryOwner: "platform",
          repositoryName: "infra",
          number: 3,
        },
      },
      threadWaitsT4: 0,
      threadWaitsT5: 1,
      keys: [
        "10000000-0000-4000-8000-000000000001:acme/app#7",
        "10000000-0000-4000-8000-000000000002:platform/infra#3",
      ],
    });
  });
  it("a link journaled as @2 replays to the same record as its @1 twin", async () => {
    const v1Created = historicalRows[0];
    const v1Display = historicalRows[3];
    if (v1Created === undefined || v1Display === undefined) throw new Error("fixture rows");
    const v2Rows: ReadonlyArray<HistoricalRow> = [
      {
        aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
        aggregateId: linkA,
        eventName: CODE_PULL_REQUEST_LINK_CREATED_V2,
        payload: {
          linkId: linkA,
          projectId: projectP,
          threadIds: [threadT1],
          repository: {
            forge: "github",
            host: "github.com",
            path: "Acme/App",
            forgeId: "R_kgDOApp",
          },
          changeRequest: { number: 7, forgeId: "PR_kwDOA7" },
          url: "https://github.com/Acme/App/pull/7",
          baseBranch: "main",
          headOwner: "acme-bot",
          headBranch: "feature/seven",
          linkedAt: "2026-11-01T10:00:00.000Z",
        },
      },
      {
        aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
        aggregateId: linkA,
        eventName: CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED_V2,
        payload: {
          linkId: linkA,
          repositoryPath: "acme/app-renamed",
          number: 7,
          url: "https://github.com/acme/app-renamed/pull/7",
        },
      },
    ];
    const readLink = async (journal: Journal) => {
      const links = new PullRequestLinkService({ journal, uuid: randomUUID, clock: () => NOW });
      return {
        record: links.findById(decodePullRequestLinkId(linkA)),
        byOldDisplay: links.resolveLink({
          projectId: projectP,
          repositoryOwner: "Acme",
          repositoryName: "App",
          number: 7,
        })?.linkId,
      };
    };
    const fromV1 = await replayHistoricalRows(
      "octant-pr-identity-v1-",
      [v1Created, v1Display],
      readLink,
    );
    const fromV2 = await replayHistoricalRows("octant-pr-identity-v2-", v2Rows, readLink);
    expect(fromV2.quarantineCount).toBe(0);
    expect(fromV2.read.record).toBeDefined();
    expect(fromV2.read).toEqual(fromV1.read);

    // A writer appends @1 for this identity: the neutral events turn back into the @1 rows.
    const created = decodePullRequestLinkEnvelopeEvent(
      CODE_PULL_REQUEST_LINK_CREATED_V2,
      v2Rows[0]?.payload,
    );
    const display = decodePullRequestLinkEnvelopeEvent(
      CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED_V2,
      v2Rows[1]?.payload,
    );
    if (created === undefined || display === undefined) throw new Error("@2 rows decode");
    expect(pullRequestLinkJournalEntry(created, { forge: "github" })).toEqual({
      eventName: v1Created.eventName,
      payload: v1Created.payload,
    });
    expect(pullRequestLinkJournalEntry(display, { forge: "github" })).toEqual({
      eventName: v1Display.eventName,
      payload: v1Display.payload,
    });
  });

  it("a nested-path link and its merge record journaled as @2 replay with their path and host", async () => {
    const linkG = "e0000000-0000-4000-8000-0000000000aa";
    const repository = {
      forge: "gitlab",
      host: "gitlab.example.org:8443",
      path: "acme/platform/tools/deployer",
    };
    const createdPayload = {
      linkId: linkG,
      projectId: projectQ,
      threadIds: [threadT5],
      repository: { ...repository, forgeId: "4242" },
      changeRequest: { number: 12, forgeId: "987654" },
      url: "https://gitlab.example.org:8443/acme/platform/tools/deployer/-/merge_requests/12",
      headOwner: "acme/forks/tools",
      headBranch: "feature/nested",
      linkedAt: "2026-12-01T10:00:00.000Z",
    };
    const rows: ReadonlyArray<HistoricalRow> = [
      {
        aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
        aggregateId: linkG,
        eventName: CODE_PULL_REQUEST_LINK_CREATED_V2,
        payload: createdPayload,
      },
      {
        aggregateType: "code-project-pull-request-merge",
        aggregateId: "f0000000-0000-4000-8000-0000000000aa",
        eventName: CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED_V2,
        payload: {
          projectId: projectQ,
          repository,
          number: 12,
          method: "squash",
          headSha: "a".repeat(40),
          result: { status: "merged" },
        },
      },
      {
        aggregateType: "code-project-pull-request-action",
        aggregateId: "f0000000-0000-4000-8000-0000000000ab",
        eventName: CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED_V2,
        payload: {
          projectId: projectQ,
          repository,
          number: 12,
          action: "approve",
          result: { status: "done" },
        },
      },
      {
        aggregateType: "code-project-pull-request-stack-rebase",
        aggregateId: "f0000000-0000-4000-8000-0000000000ac",
        eventName: CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED_V2,
        payload: {
          projectId: projectQ,
          repository,
          baseBranch: "main",
          layers: [{ number: 12, oldHead: "a".repeat(40) }],
          result: { status: "up-to-date" },
        },
      },
      {
        aggregateType: SWITCHES,
        aggregateId: "e0000000-0000-4000-8000-0000000000ad",
        eventName: CODE_PROJECT_PULL_REQUEST_WATCH_RECORDED_V2,
        payload: {
          target: { projectId: projectQ, repositoryPath: repository.path, number: 12 },
          threadId: threadT5,
          change: { kind: "enabled", baseline: [] },
        },
      },
    ];
    const replayed = await replayHistoricalRows(
      "octant-pr-identity-nested-",
      rows,
      async (journal) => {
        const links = new PullRequestLinkService({ journal, uuid: randomUUID, clock: () => NOW });
        let state = emptyPullRequestLinkRegistryState();
        for (const envelope of journal.replayAggregateType({
          aggregateType: CODE_PULL_REQUEST_LINK_AGGREGATE,
          afterSequence: 0,
          limit: 1_000,
        })) {
          const decoded = decodePullRequestLinkEnvelopeEvent(envelope.eventName, envelope.payload);
          if (decoded !== undefined) {
            state = applyPullRequestLinkEvent(state, decoded, envelope.globalSequence);
          }
        }
        const merge = journal.replayAggregateType({
          aggregateType: "code-project-pull-request-merge",
          afterSequence: 0,
          limit: 10,
        });
        return {
          record: links.findById(decodePullRequestLinkId(linkG)),
          byPath: resolvePullRequestLink(state, {
            projectId: projectQ,
            repositoryPath: "ACME/Platform/Tools/Deployer",
            number: 12,
          })?.linkId,
          byGitlabId: resolvePullRequestLink(state, {
            projectId: projectQ,
            forge: "gitlab",
            pullRequestNodeId: "987654",
          })?.linkId,
          byGithubId: resolvePullRequestLink(state, {
            projectId: projectQ,
            pullRequestNodeId: "987654",
          })?.linkId,
          // The coordinates match too; the IDs were still read by another forge.
          byGithubIdAtPath: resolvePullRequestLink(state, {
            projectId: projectQ,
            host: "gitlab.example.org:8443",
            repositoryPath: "acme/platform/tools/deployer",
            number: 12,
            pullRequestNodeId: "987654",
          })?.linkId,
          byGithubRepositoryIdAtPath: resolvePullRequestLink(state, {
            projectId: projectQ,
            host: "gitlab.example.org:8443",
            repositoryPath: "acme/platform/tools/deployer",
            number: 12,
            baseRepositoryNodeId: "4242",
          })?.linkId,
          byGitlabIdAtPath: resolvePullRequestLink(state, {
            projectId: projectQ,
            forge: "gitlab",
            host: "gitlab.example.org:8443",
            repositoryPath: "acme/platform/tools/deployer",
            number: 12,
            pullRequestNodeId: "987654",
          })?.linkId,
          byGithubNodeLookup: links.findByForgeId(projectQ, "987654")?.linkId,
          hostQ: projectLinkHost(state, String(projectQ)),
          mergePayloads: merge.map((envelope) => envelope.payload),
          switchKey: pullRequestSwitchKey({
            projectId: projectQ,
            repositoryPath: repository.path,
            number: 12,
          }),
          watchWaits: switchServiceOver(journal, links).threadWaits(decodeThreadId(threadT5))
            .length,
        };
      },
    );
    expect(replayed.quarantineCount).toBe(0);
    expect(replayed.journalHead).toBe(rows.length);
    expect(replayed.read.record).toMatchObject({
      status: "active",
      forge: "gitlab",
      host: "gitlab.example.org:8443",
      repositoryPath: "acme/platform/tools/deployer",
      number: 12,
      changeRequestForgeId: "987654",
      repositoryForgeId: "4242",
      headOwner: "acme/forks/tools",
      threadIds: [threadT5],
    });
    expect(replayed.read.byPath).toBe(linkG);
    expect(replayed.read.byGitlabId).toBe(linkG);
    expect(replayed.read.byGithubId).toBeUndefined();
    expect(replayed.read.byGithubIdAtPath).toBeUndefined();
    expect(replayed.read.byGithubRepositoryIdAtPath).toBeUndefined();
    expect(replayed.read.byGitlabIdAtPath).toBe(linkG);
    expect(replayed.read.byGithubNodeLookup).toBeUndefined();
    expect(replayed.read.hostQ).toBe("gitlab.example.org:8443");
    expect(replayed.read.mergePayloads).toEqual([rows[1]?.payload]);
    expect(replayed.read.switchKey).toBe(
      "10000000-0000-4000-8000-000000000002:acme/platform/tools/deployer#12",
    );
    // A writer appends @2 for an identity @1 cannot hold.
    const nested = decodePullRequestLinkEnvelopeEvent(
      CODE_PULL_REQUEST_LINK_CREATED_V2,
      createdPayload,
    );
    if (nested === undefined) throw new Error("nested @2 row decodes");
    expect(pullRequestLinkJournalEntry(nested, repository).eventName).toBe(
      CODE_PULL_REQUEST_LINK_CREATED_V2,
    );
    expect(forgeRepositoryFitsV1(repository)).toBe(false);
    expect(forgeRepositoryFitsV1({ forge: "github", path: "acme/.github" })).toBe(true);
    expect(forgeRepositoryFitsV1({ forge: "github", path: "acme/platform/app" })).toBe(false);
    // Switches fold by GitHub owner and name until a later layer folds them by path.
    expect(replayed.read.watchWaits).toBe(0);
  });
});
