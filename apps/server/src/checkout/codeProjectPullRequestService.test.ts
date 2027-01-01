import {
  decodeProjectId,
  decodeWindowId,
  type CodeProjectPullRequestMergeRecorded,
  type CodeProjectPullRequestRow,
} from "@octant/contracts";
import { decodeThreadId } from "@octant/contracts/thread-id";
import type { ActivityDeliveryObserved } from "@octant/contracts/code-home-activity";
import {
  type CheckoutProjectLinkedThreadFact,
  withHandLinkedPullRequests,
} from "@octant/domain/code-project-pull-request-policy";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CacheStatsProjection, type CacheStatsRecorder } from "../cacheStatsProjection";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import type { RequiredChecksState } from "@octant/domain/code-pull-request-action-policy";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { CodeProjectPullRequestSnapshotStore } from "./codeProjectPullRequestSnapshotStore";
import {
  CodeProjectPullRequestService,
  journalPullRequestMerge,
  type CodeProjectPullRequestAuthorizedProject,
  type CodeProjectPullRequestMergePort,
  type CodeProjectPullRequestProjectSource,
  type PullRequestSnapshotListener,
} from "./codeProjectPullRequestService";
import { joinCheckoutBoardPullRequests } from "./threadBoardPullRequestJoin";
import type {
  ForgeActivePullRequestListResult,
  ForgeActivePullRequestRow,
  ForgePullRequestReviewResult,
} from "./forgePullRequestPorts";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectA = decodeProjectId("10000000-0000-4000-8000-000000000001");
const projectB = decodeProjectId("10000000-0000-4000-8000-000000000002");
const projectC = decodeProjectId("10000000-0000-4000-8000-000000000003");
const threadId = decodeThreadId("20000000-0000-4000-8000-000000000001");
const now = "2026-08-22T08:00:00.000Z";

function codeProject(input: {
  readonly id: typeof projectA;
  readonly name: string;
  readonly root: string;
}): CodeProjectPullRequestAuthorizedProject {
  return {
    id: input.id,
    name: input.name,
    type: "code",
    lifecycle: "active",
    binding: { canonicalRoot: input.root },
  };
}

function ghRow(overrides: Partial<ForgeActivePullRequestRow> = {}): ForgeActivePullRequestRow {
  return {
    number: 12,
    title: "List active pull requests",
    draft: false,
    state: "open",
    mergeability: "mergeable",
    author: "octocat",
    baseBranch: "development",
    headBranch: "feature/manual-refresh",
    updatedAt: "2026-08-22T07:00:00Z",
    url: "https://github.com/octant/octant/pull/12",
    checks: "passing",
    review: "approved",
    reviewRequestedFrom: [],
    failingChecks: [],
    crossRepository: false,
    ...overrides,
  };
}

function serviceFixture(options: {
  readonly projects?: ReadonlyArray<CodeProjectPullRequestAuthorizedProject>;
  readonly projectSource?: CodeProjectPullRequestProjectSource;
  readonly remotes?: Record<
    string,
    ReadonlyArray<{
      readonly name: string;
      readonly fetchUrl: string;
      readonly pushUrl: string;
    }>
  >;
  readonly remoteLookup?: (
    root: string,
  ) => Promise<
    | ReadonlyArray<{ readonly name: string; readonly fetchUrl: string; readonly pushUrl: string }>
    | undefined
  >;
  readonly list?: (
    request: {
      readonly host?: string;
      readonly owner: string;
      readonly name: string;
      readonly limit: number;
    },
    signal: AbortSignal,
  ) => Promise<ForgeActivePullRequestListResult>;
  readonly detail?: (
    request: {
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly maxDiffBytes: number;
    },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestReviewResult>;
  readonly journal?: { readonly append: ReturnType<typeof vi.fn> };
  readonly threads?: ReadonlyArray<CheckoutProjectLinkedThreadFact>;
  readonly knownPullRequests?: ReadonlyArray<{
    readonly number: number;
    readonly observedAt: string;
    readonly repository?: { readonly owner: string; readonly name: string };
  }>;
  readonly observeIssueClosure?: (
    request: {
      readonly owner: string;
      readonly name: string;
      readonly issueNumber: number;
      readonly closerNumber: number;
    },
    signal: AbortSignal,
  ) => Promise<{ readonly closedAt: string; readonly title: string } | undefined>;
  readonly observeViewerLogin?: (host: string, signal: AbortSignal) => Promise<string | undefined>;
  readonly baseRepository?: (request: {
    readonly owner: string;
    readonly name: string;
  }) => Promise<{ readonly nodeId: string } | undefined>;
  readonly merge?: CodeProjectPullRequestMergePort;
  readonly mergeJournal?: Journal;
  readonly recordMerge?: (record: CodeProjectPullRequestMergeRecorded) => void;
  readonly recordDelivery?: (observation: ActivityDeliveryObserved) => void;
  readonly requiredChecks?: (
    request: { readonly owner: string; readonly name: string; readonly number: number },
    signal: AbortSignal,
  ) => Promise<RequiredChecksState>;
  readonly clock?: () => string;
  readonly cacheStats?: CacheStatsRecorder;
  readonly snapshotStore?: CodeProjectPullRequestSnapshotStore;
  readonly onSnapshotRefreshed?: PullRequestSnapshotListener;
  readonly admittedHosts?: () => ReadonlySet<string>;
  readonly admittedHostsRead?: () => Promise<void>;
}) {
  const listActive = vi.fn(
    options.list ??
      (async () =>
        ({
          status: "ok",
          rows: [ghRow()],
        }) satisfies ForgeActivePullRequestListResult),
  );
  const observeReviewByIdentity = vi.fn(
    options.detail ??
      (async () => ({ status: "unavailable" }) satisfies ForgePullRequestReviewResult),
  );
  const journal = options.journal ?? { append: vi.fn() };
  const mergeJournal = options.mergeJournal;
  const listThreads = vi.fn(
    async () =>
      options.threads ?? [
        {
          threadId: String(threadId),
          projectId: String(projectA),
          title: "Manual refresh",
          repository: { owner: "octant", name: "octant" },
          checkoutId: "30000000-0000-4000-8000-000000000001",
          deliveryBranch: "feature/manual-refresh",
          pullRequestNumbers: options.knownPullRequests ?? [],
        },
      ],
  );
  const service = new CodeProjectPullRequestService({
    projects: options.projectSource ?? {
      bootstrap: async () => ({
        active: options.projects ?? [
          codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
          codeProject({ id: projectB, name: "Local notes", root: "/repos/notes" }),
        ],
      }),
    },
    remotes: {
      remotes: async (root) => {
        if (options.remoteLookup !== undefined) return options.remoteLookup(root);
        return (
          options.remotes?.[root] ??
          (root === "/repos/octant"
            ? [
                {
                  name: "origin",
                  fetchUrl: "https://github.com/octant/octant.git",
                  pushUrl: "https://github.com/octant/octant.git",
                },
              ]
            : [])
        );
      },
    },
    list: {
      listActive,
      ...(options.baseRepository === undefined
        ? {}
        : { observeBaseRepository: options.baseRepository }),
    },
    detail: {
      observeReviewByIdentity,
      ...(options.observeIssueClosure === undefined
        ? {}
        : { observeIssueClosure: options.observeIssueClosure }),
      ...(options.observeViewerLogin === undefined
        ? {}
        : { observeViewerLogin: options.observeViewerLogin }),
    },
    ...(options.merge === undefined ? {} : { merge: options.merge }),
    ...(options.recordMerge === undefined ? {} : { recordMerge: options.recordMerge }),
    ...(options.recordDelivery === undefined ? {} : { recordDelivery: options.recordDelivery }),
    ...(options.requiredChecks === undefined ? {} : { requiredChecks: options.requiredChecks }),
    ...(mergeJournal === undefined
      ? {}
      : {
          recordMerge: (record, actor) =>
            journalPullRequestMerge(mergeJournal, record, {
              uuid: () => crypto.randomUUID(),
              clock: () => now,
              ...(actor === undefined ? {} : { actor }),
            }),
        }),
    threads: {
      list: listThreads,
    },
    clock: options.clock ?? (() => now),
    ...(options.admittedHosts === undefined ? {} : { admittedHosts: options.admittedHosts }),
    ...(options.admittedHostsRead === undefined
      ? {}
      : { admittedHostsRead: options.admittedHostsRead }),
    ...(options.cacheStats === undefined ? {} : { cacheStats: options.cacheStats }),
    ...(options.snapshotStore === undefined ? {} : { snapshotStore: options.snapshotStore }),
    ...(options.onSnapshotRefreshed === undefined
      ? {}
      : { onSnapshotRefreshed: options.onSnapshotRefreshed }),
  });
  return { service, listActive, observeReviewByIdentity, journal, listThreads };
}

describe("CodeProjectPullRequestService", () => {
  it("returns authorized projects without invoking GitHub on a cached query", async () => {
    const { service, listActive, journal } = serviceFixture({});

    const view = await service.query(windowId, { version: 1 });

    expect(view.projects).toEqual([
      {
        kind: "connected",
        projectId: projectA,
        projectName: "Octant",
        repositoryOwner: "octant",
        repositoryName: "octant",
      },
      { kind: "unconnected", projectId: projectB, projectName: "Local notes" },
    ]);
    expect(view.rows).toEqual([]);
    expect(view.freshness).toEqual({ status: "empty" });
    expect(listActive).not.toHaveBeenCalled();
    expect(journal.append).not.toHaveBeenCalled();
  });

  it("leaves out the folder a thread without a Project got, until it has a remote", async () => {
    let remotes: ReadonlyArray<{ name: string; fetchUrl: string; pushUrl: string }> = [];
    const { service } = serviceFixture({
      projects: [
        {
          id: projectB,
          name: "hei",
          type: "code",
          lifecycle: "active",
          origin: "scratch",
          binding: { canonicalRoot: "/scratch/hei" },
        },
      ],
      remoteLookup: async () => remotes,
      clock: (() => {
        let minutes = 0;
        return () => new Date(Date.parse(now) + (minutes += 10) * 60_000).toISOString();
      })(),
    });

    expect((await service.query(windowId, { version: 1 })).projects).toEqual([]);

    const url = "https://github.com/octant/octant.git";
    remotes = [{ name: "origin", fetchUrl: url, pushUrl: url }];
    expect((await service.query(windowId, { version: 1 })).projects).toMatchObject([
      { kind: "connected", projectName: "No Project", repositoryName: "octant" },
    ]);
  });

  it.each([
    { folder: "whose remotes could not be read", remotes: undefined },
    {
      folder: "on neither GitHub nor GitLab",
      remotes: [
        {
          name: "origin",
          fetchUrl: "https://code.example.test/notes.git",
          pushUrl: "https://code.example.test/notes.git",
        },
      ],
    },
  ])("never names the folder of a thread without a Project $folder", async ({ remotes }) => {
    const { service } = serviceFixture({
      projects: [
        {
          id: projectB,
          name: "hei",
          type: "code",
          lifecycle: "active",
          origin: "scratch",
          binding: { canonicalRoot: "/scratch/hei" },
        },
      ],
      remoteLookup: async () => remotes,
    });

    const signal = new AbortController().signal;
    for (const view of [
      await service.query(windowId, { version: 1 }),
      await service.refresh(windowId, { kind: "refresh-all" }, signal),
    ]) {
      expect(view.projects).toEqual([]);
      expect(view.projectFreshness).toEqual([]);
    }
  });

  it("asks a Project's folder for its remotes once per minute, not on every board and list read", async () => {
    let nowMs = Date.parse(now);
    const remoteLookup = vi.fn(
      async (
        _root: string,
      ): Promise<ReadonlyArray<{ name: string; fetchUrl: string; pushUrl: string }>> => [],
    );
    const { service, listThreads } = serviceFixture({
      remoteLookup,
      clock: () => new Date(nowMs).toISOString(),
    });

    await service.query(windowId, { version: 1 });
    expect((await service.boardSnapshot(windowId)).rows).toEqual([]);
    expect(listThreads).not.toHaveBeenCalled();
    await service.query(windowId, { version: 1 });
    expect(remoteLookup.mock.calls.map(([root]) => root)).toEqual([
      "/repos/octant",
      "/repos/notes",
    ]);

    nowMs += 61_000;
    await service.query(windowId, { version: 1 });
    expect(remoteLookup).toHaveBeenCalledTimes(4);
  });

  describe("check snooze authorization", () => {
    const root = "/repos/octant";
    const project = codeProject({ id: projectA, name: "Octant", root });
    const connectedRepository = { host: "github.com", owner: "octant", repository: "octant" };
    const target = {
      projectId: projectA,
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    };
    const signal = new AbortController().signal;

    it.each([
      { cache: "board", active: [project] },
      { cache: "bootstrap", active: [{ ...project, connectedRepository }] },
    ])("rechecks the binding and remote inside the $cache cache window", async ({ active }) => {
      let url = "https://github.com/octant/octant.git";
      const remoteLookup = vi.fn(async () => [{ name: "origin", fetchUrl: url, pushUrl: url }]);
      const validatedCodeRoot = vi.fn(async () => root);
      const { service, listActive } = serviceFixture({
        projectSource: { bootstrap: async () => ({ active }), validatedCodeRoot },
        remoteLookup,
      });

      expect(await service.authorizePullRequest(windowId, target)).toMatchObject({
        status: "authorized",
      });
      expect(validatedCodeRoot).not.toHaveBeenCalled();
      expect(remoteLookup).toHaveBeenCalledTimes(active[0]?.connectedRepository ? 0 : 1);
      remoteLookup.mockClear();

      expect(await service.authorizePullRequest(windowId, target, signal)).toMatchObject({
        status: "authorized",
      });
      url = "https://github.com/octant/other.git";
      expect(await service.authorizePullRequest(windowId, target, signal)).toMatchObject({
        status: "not-authorized",
      });
      expect(validatedCodeRoot).toHaveBeenCalledTimes(2);
      expect(validatedCodeRoot).toHaveBeenCalledWith(projectA, signal);
      expect(remoteLookup).toHaveBeenCalledTimes(2);
      expect(listActive).not.toHaveBeenCalled();
    });

    it("keeps the freshly authorized host when a cached read runs during thread lookup", async () => {
      const url = "https://github.example.com/octant/octant.git";
      const { service, listThreads } = serviceFixture({
        projectSource: {
          bootstrap: async () => ({ active: [{ ...project, connectedRepository }] }),
          validatedCodeRoot: async () => root,
        },
        remoteLookup: async () => [{ name: "origin", fetchUrl: url, pushUrl: url }],
      });
      listThreads.mockImplementationOnce(async () => {
        await service.resolveRepository(projectA);
        return [];
      });
      expect(await service.authorizePullRequest(windowId, target, signal)).toMatchObject({
        status: "authorized",
        host: "github.example.com",
      });
    });

    it.each([
      { status: "unavailable", liveRoot: root },
      { status: "available", liveRoot: undefined },
      { status: "available", liveRoot: "/repos/other" },
    ] as const)(
      "refuses a cached repository with binding $status and live root $liveRoot",
      async ({ status, liveRoot }) => {
        const remoteLookup = vi.fn(async () => []);
        const { service, listThreads } = serviceFixture({
          projectSource: {
            bootstrap: async () => ({
              active: [{ ...project, connectedRepository }],
              availability: [{ projectId: projectA, status }],
            }),
            validatedCodeRoot: async () => liveRoot,
          },
          remoteLookup,
        });
        expect(await service.authorizePullRequest(windowId, target, signal)).toMatchObject({
          status: "not-authorized",
        });
        expect(remoteLookup).not.toHaveBeenCalled();
        expect(listThreads).not.toHaveBeenCalled();
      },
    );
  });

  it("shares an unreadable folder within one board read and picks up its pull requests on retry", async () => {
    const projects = Array.from({ length: 8 }, (_, index) =>
      codeProject({
        id: decodeProjectId(`10000000-0000-4000-8000-00000000000${index + 1}`),
        name: `Project ${index + 1}`,
        root: "/repos/octant",
      }),
    );
    let available = false;
    const url = "https://github.com/octant/octant.git";
    const remoteLookup = vi.fn(async () =>
      available ? [{ name: "origin", fetchUrl: url, pushUrl: url }] : undefined,
    );
    const { service } = serviceFixture({
      projects,
      remoteLookup,
      knownPullRequests: [{ number: 11, observedAt: now }],
    });

    expect((await service.boardSnapshot(windowId)).rows).toEqual([]);
    expect(remoteLookup).toHaveBeenCalledTimes(1);

    available = true;
    expect((await service.boardSnapshot(windowId)).rows).toMatchObject([
      { projectId: projectA, number: 11 },
    ]);
    expect(remoteLookup).toHaveBeenCalledTimes(2);
  });

  const mergeTwelve = {
    projectId: projectA,
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 12,
    method: "squash",
    headSha: "9".repeat(40),
  } as const;

  it("takes only the merged pull request out of the list after a merge, and it stays out after a restart", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
    try {
      const snapshotStore = new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json"));
      const mergeByIdentity = vi.fn(async () => ({ status: "merged" }) as const);
      const { service } = serviceFixture({
        snapshotStore,
        merge: { mergeByIdentity },
        list: async () => ({ status: "ok", rows: [ghRow(), ghRow({ number: 13 })] }),
      });
      const signal = new AbortController().signal;
      await service.refresh(windowId, { kind: "refresh-all" }, signal);
      const numbers = async (from: CodeProjectPullRequestService) =>
        (await from.query(windowId, { version: 1 })).rows.map((row) => row.number);
      expect(await numbers(service)).toEqual([12, 13]);

      expect((await service.merge(windowId, mergeTwelve, signal)).status).toBe("merged");

      expect(mergeByIdentity).toHaveBeenCalledWith(
        expect.objectContaining({ number: 12, headSha: "9".repeat(40) }),
        expect.any(AbortSignal),
      );
      expect(await numbers(service)).toEqual([13]);
      expect(await numbers(serviceFixture({ snapshotStore }).service)).toEqual([13]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not let a refresh that was already reading bring a merged pull request back", async () => {
    const asked = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const { service } = serviceFixture({
      merge: { mergeByIdentity: async () => ({ status: "merged" }) },
      list: async () => {
        asked.resolve();
        await answer.promise;
        return { status: "ok", rows: [ghRow(), ghRow({ number: 13 })] };
      },
    });
    const signal = new AbortController().signal;
    const refresh = service.refresh(windowId, { kind: "refresh-all" }, signal);
    await asked.promise;
    await service.merge(windowId, mergeTwelve, signal);
    answer.resolve();

    expect((await refresh).rows.map((row) => row.number)).toEqual([13]);
    const held = await service.query(windowId, { version: 1 });
    expect(held.rows.map((row) => row.number)).toEqual([13]);
  });

  describe("merge journal", () => {
    const mergeCommand = {
      projectId: projectA,
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
      method: "squash",
      headSha: "9".repeat(40),
    } as const;

    function openJournal() {
      const directory = mkdtempSync(join(tmpdir(), "octant-pull-request-merges-"));
      const connection = openSqlite(join(directory, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => now);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      return {
        journal,
        recorded: () =>
          journal
            .replay({ afterSequence: 0 as never, limit: 1000 })
            .filter(
              (event) => event.eventName === "checkout.project-pull-request-merge-recorded@1",
            ),
        close: () => {
          connection.close();
          rmSync(directory, { recursive: true, force: true });
        },
      };
    }

    it("journals a confirmed merge once, by the local user, with the approved head", async () => {
      const store = openJournal();
      try {
        const fixture = serviceFixture({
          merge: { mergeByIdentity: async () => ({ status: "merged" }) },
          mergeJournal: store.journal,
        });

        const outcome = await fixture.service.merge(
          windowId,
          mergeCommand,
          new AbortController().signal,
        );

        expect(outcome.status).toBe("merged");
        const events = store.recorded();
        expect(events).toHaveLength(1);
        expect(events[0]?.actor.kind).toBe("local-user");
        expect(events[0]?.payload).toEqual({ ...mergeCommand, result: { status: "merged" } });
      } finally {
        store.close();
      }
    });

    it("journals a merge from a device the host's own person paired with the device as its actor", async () => {
      const store = openJournal();
      try {
        const deviceId = "00000000-0000-4000-8000-0000000000d1";
        const device = { kind: "remote-device", actorId: deviceId, deviceId };
        const fixture = serviceFixture({
          merge: { mergeByIdentity: async () => ({ status: "merged" }) },
          mergeJournal: store.journal,
        });

        // Such a device is judged as a local window is; only the actor differs.
        const outcome = await fixture.service.merge(
          windowId,
          mergeCommand,
          new AbortController().signal,
          "local-window",
          device as never,
        );

        expect(outcome.status).toBe("merged");
        expect(store.recorded().map((event) => event.actor)).toEqual([device]);
      } finally {
        store.close();
      }
    });

    it("journals a refused merge with its reason when the head moved after review", async () => {
      const store = openJournal();
      try {
        const fixture = serviceFixture({
          merge: { mergeByIdentity: async () => ({ status: "refused", reason: "stale" }) },
          mergeJournal: store.journal,
        });

        const outcome = await fixture.service.merge(
          windowId,
          mergeCommand,
          new AbortController().signal,
        );

        expect(outcome).toEqual({ status: "refused", reason: "stale" });
        expect(store.recorded().map((event) => event.payload)).toEqual([
          { ...mergeCommand, result: { status: "refused", reason: "stale" } },
        ]);
      } finally {
        store.close();
      }
    });

    it("records a failed merge when GitHub's merge call throws", async () => {
      const store = openJournal();
      try {
        const fixture = serviceFixture({
          merge: {
            mergeByIdentity: async () => {
              throw new Error("gh: https://user:ghp_secret@github.com unreachable");
            },
          },
          mergeJournal: store.journal,
        });

        await expect(
          fixture.service.merge(windowId, mergeCommand, new AbortController().signal),
        ).rejects.toThrow("unreachable");

        const events = store.recorded();
        expect(events.map((event) => event.payload)).toEqual([
          { ...mergeCommand, result: { status: "failed", reason: "error" } },
        ]);
        expect(JSON.stringify(events)).not.toContain("ghp_secret");
      } finally {
        store.close();
      }
    });

    describe("from a paired phone or web client", () => {
      const confirmed = { ...mergeCommand, confirmed: true } as const;
      const signal = () => new AbortController().signal;

      it("merges on the person's confirmation when the required checks pass, and journals the remote caller", async () => {
        const store = openJournal();
        try {
          const mergeByIdentity = vi.fn(async () => ({ status: "merged" }) as const);
          const fixture = serviceFixture({
            merge: { mergeByIdentity },
            mergeJournal: store.journal,
            requiredChecks: async () => "passing",
          });

          const outcome = await fixture.service.merge(
            windowId,
            confirmed,
            signal(),
            "remote-device",
          );

          expect(outcome.status).toBe("merged");
          expect(mergeByIdentity).toHaveBeenCalledWith(
            expect.objectContaining({ number: 12, headSha: "9".repeat(40) }),
            expect.any(AbortSignal),
          );
          expect(store.recorded().map((event) => event.payload)).toEqual([
            { ...mergeCommand, caller: "remote-device", result: { status: "merged" } },
          ]);
        } finally {
          store.close();
        }
      });

      it("refuses without the confirmation and never reaches GitHub", async () => {
        const mergeByIdentity = vi.fn(async () => ({ status: "merged" }) as const);
        const fixture = serviceFixture({
          merge: { mergeByIdentity },
          requiredChecks: async () => "passing",
        });
        await expect(
          fixture.service.merge(windowId, mergeCommand, signal(), "remote-device"),
        ).resolves.toEqual({ status: "refused", reason: "not-confirmed" });
        expect(mergeByIdentity).not.toHaveBeenCalled();
      });

      it("refuses while a required check fails or is pending, or cannot be read", async () => {
        for (const [state, reason] of [
          ["failing", "checks-not-passing"],
          ["pending", "checks-not-passing"],
          ["unknown", "checks-unknown"],
        ] as const) {
          const mergeByIdentity = vi.fn(async () => ({ status: "merged" }) as const);
          const fixture = serviceFixture({
            merge: { mergeByIdentity },
            requiredChecks: async () => state,
          });
          await expect(
            fixture.service.merge(windowId, confirmed, signal(), "remote-device"),
          ).resolves.toEqual({ status: "refused", reason });
          expect(mergeByIdentity).not.toHaveBeenCalled();
        }
      });

      it("treats a host that cannot read checks as unknown, not as passing", async () => {
        const mergeByIdentity = vi.fn(async () => ({ status: "merged" }) as const);
        const fixture = serviceFixture({ merge: { mergeByIdentity } });
        await expect(
          fixture.service.merge(windowId, confirmed, signal(), "remote-device"),
        ).resolves.toEqual({ status: "refused", reason: "checks-unknown" });
        expect(mergeByIdentity).not.toHaveBeenCalled();
      });

      it("keeps the Project check first: a Project the window cannot merge in never reads checks", async () => {
        const requiredChecks = vi.fn(async () => "passing" as const);
        const fixture = serviceFixture({
          merge: { mergeByIdentity: async () => ({ status: "merged" }) },
          requiredChecks,
        });
        await expect(
          fixture.service.merge(
            windowId,
            { ...confirmed, projectId: projectC },
            signal(),
            "remote-device",
          ),
        ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
        expect(requiredChecks).not.toHaveBeenCalled();
      });
    });

    it("journals a refusal for a Project this window cannot merge in, without reaching GitHub", async () => {
      const store = openJournal();
      try {
        const mergeByIdentity = vi.fn(async () => ({ status: "merged" }) as const);
        const fixture = serviceFixture({ merge: { mergeByIdentity }, mergeJournal: store.journal });

        const outcome = await fixture.service.merge(
          windowId,
          { ...mergeCommand, projectId: projectC },
          new AbortController().signal,
        );

        expect(outcome).toEqual({ status: "refused", reason: "not-authorized" });
        expect(mergeByIdentity).not.toHaveBeenCalled();
        expect(store.recorded().map((event) => event.payload)).toEqual([
          {
            ...mergeCommand,
            projectId: projectC,
            result: { status: "refused", reason: "not-authorized" },
          },
        ]);
      } finally {
        store.close();
      }
    });
  });

  it("stops showing a merged pull request as open even when its journal record fails", async () => {
    const fixture = serviceFixture({
      merge: { mergeByIdentity: async () => ({ status: "merged" }) },
      recordMerge: () => {
        throw new Error("journal unavailable");
      },
    });
    await fixture.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    await expect(
      fixture.service.merge(
        windowId,
        {
          projectId: projectA,
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 12,
          method: "squash",
          headSha: "9".repeat(40),
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow("journal unavailable");

    const after = await fixture.service.query(windowId, { version: 1 });
    expect(after.rows.filter((row) => row.number === 12 && row.state === "open")).toEqual([]);
  });

  it("restores a successful snapshot after restart without contacting GitHub", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
    const path = join(root, "snapshot.json");
    try {
      const first = serviceFixture({
        snapshotStore: new CodeProjectPullRequestSnapshotStore(path),
      });
      await first.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

      const restarted = serviceFixture({
        snapshotStore: new CodeProjectPullRequestSnapshotStore(path),
        list: async () => {
          throw new Error("A cached query must not contact GitHub.");
        },
      });
      const view = await restarted.service.query(windowId, { version: 1 });
      expect(view.rows[0]).toMatchObject({ number: 12, title: "List active pull requests" });
      expect(view.freshness).toEqual({ status: "fresh", lastSuccessfulRefreshAt: now });
      expect(restarted.listActive).not.toHaveBeenCalled();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("restores private rows only for the same selected GitHub login", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
    try {
      const snapshotStore = new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json"));
      const open = (login?: string) =>
        serviceFixture({
          snapshotStore,
          projects: [
            {
              ...codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
              ...(login && { githubProfile: { host: "github.com", login } }),
            },
          ],
        }).service;
      await open("work").refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
      expect((await open("work").query(windowId, { version: 1 })).rows).toHaveLength(1);
      for (const login of [undefined, "personal"]) {
        const restarted = open(login);
        expect(restarted.observedAuthor(detailQuery)).toBeUndefined();
        const view = await restarted.query(windowId, { version: 1 });
        expect(view.rows).toEqual([]);
        expect(view.projectFreshness?.[0]?.freshness).toEqual({ status: "empty" });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("connects HTTPS, SCP-style, ssh and recognised Enterprise remotes and leaves a host gh has not admitted unconnected", async () => {
    const { service } = serviceFixture({
      projects: [
        codeProject({ id: projectA, name: "HTTPS", root: "/https" }),
        codeProject({ id: projectB, name: "SCP", root: "/scp" }),
        codeProject({ id: projectC, name: "SSH", root: "/ssh" }),
        codeProject({
          id: decodeProjectId("10000000-0000-4000-8000-000000000004"),
          name: "Enterprise",
          root: "/enterprise",
        }),
        codeProject({
          id: decodeProjectId("10000000-0000-4000-8000-000000000005"),
          name: "Unadmitted",
          root: "/unadmitted",
        }),
      ],
      remotes: {
        "/https": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/https.git",
            pushUrl: "https://github.com/octant/https.git",
          },
        ],
        "/scp": [
          {
            name: "origin",
            fetchUrl: "git@github.com:octant/scp.git",
            pushUrl: "git@github.com:octant/scp.git",
          },
        ],
        "/ssh": [
          {
            name: "origin",
            fetchUrl: "ssh://git@github.com/octant/ssh.git",
            pushUrl: "ssh://git@github.com/octant/ssh.git",
          },
        ],
        "/enterprise": [
          {
            name: "origin",
            fetchUrl: "https://github.example.com/octant/ent.git",
            pushUrl: "https://github.example.com/octant/ent.git",
          },
        ],
        "/unadmitted": [
          {
            name: "origin",
            fetchUrl: "https://code.example.com/octant/ent.git",
            pushUrl: "https://code.example.com/octant/ent.git",
          },
        ],
      },
    });

    const view = await service.query(windowId, { version: 1 });
    expect(view.projects.map((project) => [project.kind, project.projectName])).toEqual([
      ["connected", "HTTPS"],
      ["connected", "SCP"],
      ["connected", "SSH"],
      ["connected", "Enterprise"],
      ["unconnected", "Unadmitted"],
    ]);
  });

  it("does not guess a Project repository from conflicting remotes", async () => {
    const { service } = serviceFixture({
      projects: [codeProject({ id: projectA, name: "Ambiguous", root: "/ambiguous" })],
      remotes: {
        "/ambiguous": [
          {
            name: "origin",
            fetchUrl: "https://github.com/acme/one.git",
            pushUrl: "https://github.com/acme/one.git",
          },
          {
            name: "upstream",
            fetchUrl: "https://github.com/acme/two.git",
            pushUrl: "https://github.com/acme/two.git",
          },
        ],
      },
    });

    const view = await service.query(windowId, { version: 1 });

    expect(view.projects).toEqual([
      { kind: "unconnected", projectId: projectA, projectName: "Ambiguous" },
    ]);
  });

  it("resolves legacy repository remotes concurrently while preserving project order", async () => {
    const projects = [
      codeProject({ id: projectA, name: "First", root: "/repos/first" }),
      codeProject({ id: projectC, name: "Second", root: "/repos/second" }),
    ];
    const releases = new Map<string, () => void>();
    const started: string[] = [];
    const remoteLookup = vi.fn(
      async (
        root: string,
      ): Promise<ReadonlyArray<{ name: string; fetchUrl: string; pushUrl: string }>> => {
        started.push(root);
        await new Promise<void>((resolve) => releases.set(root, resolve));
        return [
          {
            name: "origin",
            fetchUrl: `https://github.com/octant/${root.split("/").at(-1)}.git`,
            pushUrl: `https://github.com/octant/${root.split("/").at(-1)}.git`,
          },
        ];
      },
    );
    const { service } = serviceFixture({ projects, remoteLookup });
    const pending = service.query(windowId, { version: 1 });

    await vi.waitFor(() => expect(started).toHaveLength(2));
    for (const release of releases.values()) release();

    const view = await pending;
    expect(view.projects.map((project) => project.projectName)).toEqual(["First", "Second"]);
    expect(remoteLookup).toHaveBeenCalledTimes(2);
  });

  it("refreshes repositories concurrently in stable project order", async () => {
    const order: string[] = [];
    const { service, listActive, journal } = serviceFixture({
      projects: [
        codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
        codeProject({ id: projectB, name: "Notes", root: "/repos/notes" }),
        codeProject({ id: projectC, name: "Docs", root: "/repos/docs" }),
      ],
      remotes: {
        "/repos/octant": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/octant.git",
            pushUrl: "https://github.com/octant/octant.git",
          },
        ],
        "/repos/notes": [],
        "/repos/docs": [
          {
            name: "origin",
            fetchUrl: "git@github.com:octant/docs.git",
            pushUrl: "git@github.com:octant/docs.git",
          },
        ],
      },
      list: async (request) => {
        order.push(`start:${request.owner}/${request.name}`);
        await Promise.resolve();
        order.push(`end:${request.owner}/${request.name}`);
        return { status: "ok", rows: [ghRow({ number: request.name === "docs" ? 4 : 12 })] };
      },
    });

    const view = await service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );

    expect(order).toEqual([
      "start:octant/octant",
      "start:octant/docs",
      "end:octant/octant",
      "end:octant/docs",
    ]);
    expect(listActive).toHaveBeenCalledTimes(2);
    expect(view.projects.some((project) => project.kind === "unconnected")).toBe(true);
    expect(view.rows.map((row) => row.number)).toEqual([12, 4]);
    expect(view.rows[0]?.linkedThreads).toEqual([{ threadId, title: "Manual refresh" }]);
    expect(view.freshness).toEqual({ status: "fresh", lastSuccessfulRefreshAt: now });
    expect(journal.append).not.toHaveBeenCalled();
  });

  it("bounds concurrent repository reads while keeping refresh parallel", async () => {
    const projects = Array.from({ length: 6 }, (_, index) =>
      codeProject({
        id: decodeProjectId(`10000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`),
        name: `Project ${String(index + 1)}`,
        root: `/repos/project-${String(index + 1)}`,
      }),
    );
    const releases: Array<() => void> = [];
    let active = 0;
    let maximumActive = 0;
    const { service, listActive } = serviceFixture({
      projects,
      remoteLookup: async (root) => [
        {
          name: "origin",
          fetchUrl: `https://github.com/octant/${root.split("/").at(-1)}.git`,
          pushUrl: `https://github.com/octant/${root.split("/").at(-1)}.git`,
        },
      ],
      list: async () => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await new Promise<void>((resolve) => releases.push(resolve));
        active -= 1;
        return { status: "ok", rows: [] };
      },
    });

    const refresh = service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(listActive).toHaveBeenCalledTimes(4));
    releases.splice(0).forEach((release) => release());
    await vi.waitFor(() => expect(listActive).toHaveBeenCalledTimes(6));
    releases.splice(0).forEach((release) => release());
    await refresh;

    expect(maximumActive).toBe(4);
  });

  it("keeps the Project workspace active-only while the board snapshot includes merged history", async () => {
    const { service } = serviceFixture({
      list: async () => ({
        status: "ok",
        rows: [
          ghRow({ number: 12, state: "open" }),
          ghRow({
            number: 11,
            state: "merged",
            mergeability: "unknown",
            updatedAt: "2026-08-22T06:00:00Z",
          }),
        ],
      }),
    });

    const workspace = await service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );
    const board = await service.boardSnapshot(windowId);

    expect(workspace.rows.map((row) => row.number)).toEqual([12]);
    expect(board.rows.map((row) => [row.number, row.state])).toEqual([
      [12, "open"],
      [11, "merged"],
    ]);
  });

  it("names only a thread's own linked pull requests that are still open for it to watch", async () => {
    const { service } = serviceFixture({
      list: async () => ({
        status: "ok",
        rows: [
          ghRow({ number: 12, state: "open" }),
          ghRow({ number: 11, state: "merged", mergeability: "unknown" }),
        ],
      }),
    });
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    expect(
      (await service.linkedPullRequests(windowId, threadId)).map((target) => target.number),
    ).toEqual([12]);
    expect(
      await service.linkedPullRequests(
        windowId,
        decodeThreadId("20000000-0000-4000-8000-0000000000ff"),
      ),
    ).toEqual([]);
  });

  it("refreshes the linked checkout when the person's Create reaches the board", async () => {
    const { service, listThreads } = serviceFixture({});
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const checkoutId = "30000000-0000-4000-8000-000000000002";
    listThreads.mockResolvedValue([
      {
        threadId,
        checkoutId,
        projectId: projectA,
        title: "Manual refresh",
        repository: { owner: "octant", name: "octant" },
        deliveryBranch: "feature/manual-refresh",
        pullRequestNumbers: [{ number: 12, observedAt: now, openedBy: "person" }],
      },
    ]);
    const board = await service.boardSnapshot(windowId);
    expect(board.rows.find((row) => row.number === 12)?.linkedThreads).toEqual([
      { threadId, title: "Manual refresh", openedByPerson: { checkoutId } },
    ]);
  });

  it("lists a thread that only read a pull request beside it, marked as not working on it", async () => {
    const readerId = "20000000-0000-4000-8000-0000000000ee";
    const { service } = serviceFixture({
      threads: [
        {
          threadId: String(threadId),
          projectId: String(projectA),
          title: "Manual refresh",
          repository: { owner: "octant", name: "octant" },
          checkoutId: "30000000-0000-4000-8000-000000000001",
          deliveryBranch: "feature/manual-refresh",
        },
        {
          threadId: readerId,
          projectId: String(projectA),
          title: "Assess the open pull requests",
          repository: { owner: "octant", name: "octant" },
          checkoutId: "30000000-0000-4000-8000-000000000001",
          deliveryBranch: "feature/assess",
          pullRequestNumbers: [
            { number: 12, observedAt: "2026-08-22T06:00:00Z", viewedOnly: true },
          ],
        },
      ],
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    const board = await service.boardSnapshot(windowId);
    expect(board.rows.find((row) => row.number === 12)?.linkedThreads).toEqual([
      { threadId, title: "Manual refresh" },
      { threadId: readerId, title: "Assess the open pull requests", viewedOnly: true },
    ]);
  });

  it("drops a reader's mark as soon as the thread writes to the pull request, before the next refresh", async () => {
    const readerId = "20000000-0000-4000-8000-0000000000ee";
    const reader = (
      pullRequestNumbers: NonNullable<CheckoutProjectLinkedThreadFact["pullRequestNumbers"]>,
    ): CheckoutProjectLinkedThreadFact => ({
      threadId: readerId,
      projectId: String(projectA),
      title: "Assess the open pull requests",
      repository: { owner: "octant", name: "octant" },
      checkoutId: "30000000-0000-4000-8000-000000000001",
      deliveryBranch: "feature/assess",
      pullRequestNumbers,
    });
    const { service, listThreads } = serviceFixture({
      threads: [reader([{ number: 12, observedAt: "2026-08-22T06:00:00Z", viewedOnly: true }])],
    });
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    // The thread then comments on it; the cached row still holds the refresh's mark.
    listThreads.mockResolvedValue([reader([{ number: 12, observedAt: "2026-08-22T07:00:00Z" }])]);
    const board = await service.boardSnapshot(windowId);

    expect(board.rows.find((row) => row.number === 12)?.linkedThreads).toEqual([
      { threadId: readerId, title: "Assess the open pull requests" },
    ]);
  });

  it("tells the host which of a thread's own pull requests a refresh recovered as merged outside Octant, and nothing once GitHub access is revoked", async () => {
    // A merge made on GitHub leaves the open list; the refresh recovers it by
    // the thread's journal-known number, which is how the put-away pass sees it.
    const { service, observeReviewByIdentity } = serviceFixture({
      knownPullRequests: [{ number: 11, observedAt: "2026-08-21T08:00:00Z" }],
      list: async () => ({ status: "ok", rows: [] }),
      detail: async () => ({
        ...observedDetail,
        pullRequest: {
          ...observedDetail.pullRequest,
          number: 11,
          url: "https://github.com/octant/octant/pull/11",
          title: "Merged pull request",
          state: "merged",
          mergeability: "unknown",
          updatedAt: "2026-08-22T07:30:00Z",
        },
      }),
    });
    expect(service.mergedPullRequestsForThread(String(threadId), () => true)).toEqual([]);

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    expect(observeReviewByIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ number: 11 }),
      expect.any(AbortSignal),
    );
    expect(service.cachedSettleThreadIds()).toContain(threadId);
    expect(service.mergedPullRequestsForThread(String(threadId), () => true)).toEqual([
      { host: "github.com", baseRepository: "octant/octant", number: 11 },
    ]);
    expect(
      service.mergedPullRequestsForThread("20000000-0000-4000-8000-0000000000ff", () => true),
    ).toEqual([]);
    // A merged pull request the thread is linked to but did not deliver (one
    // its tool calls only commented on) is left out by the caller's test.
    expect(service.mergedPullRequestsForThread(String(threadId), () => false)).toEqual([]);
    service.revokeGithub();
    expect(service.cachedSettleThreadIds()).toEqual([]);
    expect(service.mergedPullRequestsForThread(String(threadId), () => true)).toEqual([]);
  });

  it("reuses one board join for sidebar navigation reads until it ages out or a refresh replaces it", async () => {
    let clockMs = Date.parse(now);
    const remoteLookup = vi.fn(
      async (): Promise<ReadonlyArray<{ name: string; fetchUrl: string; pushUrl: string }>> => [
        {
          name: "origin",
          fetchUrl: "https://github.com/octant/octant.git",
          pushUrl: "https://github.com/octant/octant.git",
        },
      ],
    );
    const { service, listActive, listThreads } = serviceFixture({
      projects: [codeProject({ id: projectA, name: "Octant", root: "/repos/octant" })],
      remoteLookup,
      clock: () => new Date(clockMs).toISOString(),
    });

    const first = await service.navigationSnapshot(windowId);
    const second = await service.navigationSnapshot(windowId);

    expect(second).toBe(first);
    expect(remoteLookup).toHaveBeenCalledTimes(1);
    expect(listThreads).toHaveBeenCalledTimes(1);
    expect(listActive).not.toHaveBeenCalled();

    clockMs += 10_001;
    await service.navigationSnapshot(windowId);
    expect(listThreads).toHaveBeenCalledTimes(2);

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const refreshedCalls = listThreads.mock.calls.length;
    const afterRefresh = await service.navigationSnapshot(windowId);
    expect(listThreads.mock.calls.length).toBe(refreshedCalls + 1);
    expect(afterRefresh.rows.map((row) => row.number)).toEqual([12]);

    service.revokeGithub();
    await expect(service.navigationSnapshot(windowId)).resolves.toMatchObject({
      rows: [],
      githubRevoked: true,
    });
  });

  it("leaves a thread off a pull request a person unlinked, even on rows cached before the unlink", async () => {
    const unlinkedPullRequests: Array<{
      owner: string;
      repository: string;
      number: number;
      unlinkedAt: string;
    }> = [];
    const { service } = serviceFixture({
      threads: [
        {
          threadId: String(threadId),
          projectId: String(projectA),
          title: "Manual refresh",
          repository: { owner: "octant", name: "octant" },
          checkoutId: "30000000-0000-4000-8000-000000000001",
          deliveryBranch: "feature/manual-refresh",
          pullRequestNumbers: [],
          unlinkedPullRequests,
        },
      ],
    });
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const before = await service.boardSnapshot(windowId);
    expect(before.rows.find((row) => row.number === 12)?.linkedThreads).toEqual([
      { threadId, title: "Manual refresh" },
    ]);

    unlinkedPullRequests.push({
      owner: "octant",
      repository: "octant",
      number: 12,
      unlinkedAt: "2999-01-01T00:00:00Z",
    });
    const after = await service.boardSnapshot(windowId);
    expect(after.rows.find((row) => row.number === 12)?.linkedThreads ?? []).toEqual([]);
  });

  it("shows a pull request linked by hand at once, with what its page read, and as nobody's work", async () => {
    const threads: CheckoutProjectLinkedThreadFact[] = [];
    const fact = (linked: boolean): CheckoutProjectLinkedThreadFact => ({
      threadId: String(threadId),
      projectId: String(projectA),
      title: "Manual refresh",
      repository: { owner: "octant", name: "octant" },
      checkoutId: "30000000-0000-4000-8000-000000000001",
      deliveryBranch: "feature/manual-refresh",
      pullRequestNumbers: withHandLinkedPullRequests(
        [],
        linked
          ? [
              {
                owner: "octant",
                repository: "octant",
                number: 31,
                linkedAt: "2026-08-22T08:00:00Z",
              },
            ]
          : undefined,
      ),
    });
    threads.push(fact(false));
    const { service } = serviceFixture({
      threads,
      detail: async (request) =>
        request.number === 31
          ? {
              ...observedDetail,
              pullRequest: {
                ...observedDetail.pullRequest,
                number: 31,
                url: "https://github.com/octant/octant/pull/31",
                title: "Someone else's change",
                headBranch: "feature/elsewhere",
              },
            }
          : { status: "unavailable" },
    });
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const row = async () =>
      (await service.navigationSnapshot(windowId)).rows.find((entry) => entry.number === 31);
    expect(await row()).toBeUndefined();

    threads[0] = fact(true);
    expect(await row()).toBeUndefined();
    service.threadLinksChanged();
    expect(await row()).toMatchObject({
      title: "Pull request #31",
      state: "unknown",
      linkedThreads: [{ threadId, viewedOnly: true }],
    });

    await service.refreshDetail(
      windowId,
      {
        projectId: projectA,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 31,
      } as never,
      new AbortController().signal,
    );
    service.threadLinksChanged();
    expect(await row()).toMatchObject({
      title: "Someone else's change",
      state: "open",
      headBranch: "feature/elsewhere",
      linkedThreads: [{ threadId, viewedOnly: true }],
    });
  });

  it("says why a pull request outside the Project's repository cannot be linked", async () => {
    const { service } = serviceFixture({});
    const refusal = (repositoryOwner: string, repositoryName: string) =>
      service.linkRefusal(windowId, {
        projectId: projectA,
        repositoryOwner,
        repositoryName,
        number: 31,
      } as never);
    expect(await refusal("Octant", "octant")).toBeUndefined();
    expect(await refusal("someone", "else")).toBe(
      "This thread's Project reads pull requests from octant/octant only.",
    );
    service.revokeGithub();
    expect(await refusal("octant", "octant")).toBeUndefined();
  });

  it("links a thread to the pull request a tool call wrote to, and never to one outside the Project", async () => {
    const { service } = serviceFixture({
      knownPullRequests: [
        {
          number: 7,
          observedAt: "2026-08-21T08:00:00Z",
          repository: { owner: "OCTANT", name: "Octant" },
        },
        {
          number: 9,
          observedAt: "2026-08-21T09:00:00Z",
          repository: { owner: "someone-else", name: "private" },
        },
      ],
      detail: async (request) =>
        request.number === 7
          ? {
              ...observedDetail,
              pullRequest: {
                ...observedDetail.pullRequest,
                number: 7,
                url: "https://github.com/octant/octant/pull/7",
                title: "Merged by a tool call",
                state: "merged",
                mergeability: "unknown",
                headBranch: "feature/elsewhere",
                updatedAt: "2026-08-22T06:30:00Z",
              },
            }
          : { status: "unavailable" },
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const board = await service.boardSnapshot(windowId);

    expect(board.rows.map((row) => row.number).sort((a, b) => a - b)).toEqual([7, 12]);
    expect(board.rows.find((row) => row.number === 7)?.linkedThreads).toEqual([
      { threadId, title: "Manual refresh" },
    ]);
    expect(JSON.stringify(board.rows)).not.toContain("someone-else");
  });

  it("keeps another window's linked pull-request pairs when a window with disjoint thread visibility refreshes", async () => {
    // Window A's renderer can only see the Octant Project's threads; window B
    // only works in Docs. The snapshot they share must carry both Projects'
    // (thread, pull request) pairs no matter which window rebuilt it, so the
    // thread source is host-wide and both pairs survive A's refresh.
    const windowB = decodeWindowId("00000000-0000-4000-8000-000000000902");
    const docsThreadId = decodeThreadId("20000000-0000-4000-8000-000000000002");
    const fixture = serviceFixture({
      projects: [
        codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
        codeProject({ id: projectC, name: "Docs", root: "/repos/docs" }),
      ],
      remotes: {
        "/repos/octant": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/octant.git",
            pushUrl: "https://github.com/octant/octant.git",
          },
        ],
        "/repos/docs": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/docs.git",
            pushUrl: "https://github.com/octant/docs.git",
          },
        ],
      },
      threads: [
        {
          threadId: String(threadId),
          projectId: String(projectA),
          title: "Manual refresh",
          repository: { owner: "octant", name: "octant" },
          checkoutId: "30000000-0000-4000-8000-000000000001",
          deliveryBranch: "feature/manual-refresh",
        },
        {
          threadId: String(docsThreadId),
          projectId: String(projectC),
          title: "Docs delivery",
          repository: { owner: "octant", name: "docs" },
          checkoutId: "30000000-0000-4000-8000-000000000001",
          deliveryBranch: "feature/docs",
          pullRequestNumbers: [{ number: 7, observedAt: "2026-08-21T08:00:00Z" }],
        },
      ],
      list: async (request) =>
        request.name === "docs" ? { status: "ok", rows: [] } : { status: "ok", rows: [ghRow()] },
      detail: async (request) =>
        request.name === "docs" && request.number === 7
          ? {
              ...observedDetail,
              pullRequest: {
                ...observedDetail.pullRequest,
                number: 7,
                url: "https://github.com/octant/docs/pull/7",
                title: "Docs pull request",
                state: "merged",
                mergeability: "unknown",
                baseRepository: "octant/docs",
                headBranch: "feature/docs",
                updatedAt: "2026-08-22T06:30:00Z",
              },
            }
          : { status: "unavailable" },
    });

    await fixture.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    expect(fixture.listThreads).toHaveBeenCalled();
    expect(fixture.listThreads.mock.calls.every((call) => call.length === 0)).toBe(true);

    const board = await fixture.service.boardSnapshot(windowB);
    expect(board.rows.map((row) => [row.repositoryName, row.number, row.state])).toEqual([
      ["octant", 12, "open"],
      ["docs", 7, "merged"],
    ]);
    expect(board.rows[0]?.linkedThreads).toEqual([{ threadId, title: "Manual refresh" }]);
    expect(board.rows[1]?.linkedThreads).toEqual([
      { threadId: docsThreadId, title: "Docs delivery" },
    ]);
    expect(board.freshness).toEqual({ status: "fresh", lastSuccessfulRefreshAt: now });
  });

  it("carries line counts, check counts and merging from a refresh into each thread's board summary", async () => {
    const { service } = serviceFixture({
      list: async () => ({
        status: "ok",
        rows: [
          ghRow({
            additions: 2173,
            deletions: 296,
            checks: "pending",
            checkCounts: { passed: 19, total: 26 },
            merging: "queued",
          }),
        ],
      }),
    });
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const snapshot = await service.navigationSnapshot(windowId);
    const summaries = joinCheckoutBoardPullRequests({ threadId, snapshot });
    expect(summaries.items[0]).toMatchObject({
      additions: 2173,
      deletions: 296,
      checkCounts: { passed: 19, total: 26 },
      merging: "queued",
    });
  });

  it("reads the three facts of a journal-known pull request from its own observation, and none for one never observed", async () => {
    const { service } = serviceFixture({
      knownPullRequests: [
        { number: 11, observedAt: "2026-08-21T08:00:00Z" },
        { number: 10, observedAt: "2026-08-21T08:00:00Z" },
      ],
      list: async () => ({ status: "ok", rows: [] }),
      detail: async (request) =>
        request.number === 11
          ? {
              ...observedDetail,
              pullRequest: {
                ...observedDetail.pullRequest,
                number: 11,
                additions: 7,
                deletions: 3,
                checkCounts: { passed: 1, total: 2 },
                merging: "auto-merge" as const,
              },
            }
          : { status: "unavailable" },
    });
    const before = await service.boardSnapshot(windowId);
    expect(before.rows.every((row) => row.additions === undefined)).toBe(true);
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const rows = (await service.boardSnapshot(windowId)).rows;
    expect(rows.find((row) => row.number === 11)).toMatchObject({
      additions: 7,
      deletions: 3,
      checkCounts: { passed: 1, total: 2 },
      merging: "auto-merge",
    });
    const unobserved = rows.find((row) => row.number === 10);
    expect(unobserved?.state).toBe("unknown");
    expect(unobserved?.additions).toBe(undefined);
    expect(unobserved?.merging).toBe(undefined);
  });

  it("loads a snapshot written before the three facts existed and keeps them across a restart once recorded", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
    const path = join(root, "snapshot.json");
    try {
      const old = serviceFixture({ snapshotStore: new CodeProjectPullRequestSnapshotStore(path) });
      await old.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
      const written = readFileSync(path, "utf8");
      for (const key of ["additions", "deletions", "checkCounts", "merging"]) {
        expect(written).not.toContain(key);
      }
      const restored = serviceFixture({
        snapshotStore: new CodeProjectPullRequestSnapshotStore(path),
      });
      const oldRow = (await restored.service.query(windowId, { version: 1 })).rows[0];
      expect(oldRow?.number).toBe(12);
      expect(oldRow?.additions).toBe(undefined);

      const recorded = serviceFixture({
        snapshotStore: new CodeProjectPullRequestSnapshotStore(path),
        list: async () => ({
          status: "ok",
          rows: [ghRow({ additions: 4, deletions: 2, merging: "auto-merge" })],
        }),
      });
      await recorded.service.refresh(
        windowId,
        { kind: "refresh-all" },
        new AbortController().signal,
      );
      const again = serviceFixture({
        snapshotStore: new CodeProjectPullRequestSnapshotStore(path),
      });
      expect((await again.service.query(windowId, { version: 1 })).rows[0]).toMatchObject({
        additions: 4,
        deletions: 2,
        merging: "auto-merge",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reconstructs merged and closed board history on the first manual refresh after restart", async () => {
    const first = serviceFixture({
      knownPullRequests: [{ number: 11, observedAt: "2026-08-21T08:00:00Z" }],
      list: async () => ({ status: "ok", rows: [] }),
      detail: async () => ({
        ...observedDetail,
        pullRequest: {
          ...observedDetail.pullRequest,
          number: 11,
          url: "https://github.com/octant/octant/pull/11",
          title: "Merged pull request",
          state: "merged",
          mergeability: "unknown",
          updatedAt: "2026-08-22T07:30:00Z",
        },
      }),
    });
    const before = await first.service.boardSnapshot(windowId);
    expect(before.freshness).toEqual({ status: "stale" });
    expect(before.rows[0]).toMatchObject({ number: 11, state: "unknown" });
    expect(first.listActive).not.toHaveBeenCalled();
    expect(first.observeReviewByIdentity).not.toHaveBeenCalled();

    await first.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    expect(first.observeReviewByIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "octant", name: "octant", number: 11 }),
      expect.any(AbortSignal),
    );
    expect((await first.service.boardSnapshot(windowId)).rows[0]).toMatchObject({
      number: 11,
      state: "merged",
    });
  });

  it("a cadence observation skips re-observing identities the snapshot already knows are merged or closed", async () => {
    const fixture = serviceFixture({
      knownPullRequests: [{ number: 11, observedAt: "2026-08-21T08:00:00Z" }],
      list: async () => ({ status: "ok", rows: [] }),
      detail: async () => ({
        ...observedDetail,
        pullRequest: {
          ...observedDetail.pullRequest,
          number: 11,
          url: "https://github.com/octant/octant/pull/11",
          title: "Merged pull request",
          state: "merged",
          mergeability: "unknown",
          updatedAt: "2026-08-22T07:30:00Z",
        },
      }),
    });
    await fixture.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    expect(fixture.observeReviewByIdentity).toHaveBeenCalledTimes(1);

    const outcome = await fixture.service.observeForCadence(
      windowId,
      projectA,
      new AbortController().signal,
    );

    expect(outcome).toEqual({ status: "fresh" });
    expect(fixture.observeReviewByIdentity).toHaveBeenCalledTimes(1);
    expect((await fixture.service.boardSnapshot(windowId)).rows[0]).toMatchObject({
      number: 11,
      state: "merged",
    });
  });

  it("a cadence observation alone freshens the board join after a restart, with no explicit refresh", async () => {
    const fixture = serviceFixture({
      knownPullRequests: [{ number: 11, observedAt: "2026-08-21T08:00:00Z" }],
      list: async () => ({ status: "ok", rows: [] }),
      detail: async () => ({
        ...observedDetail,
        pullRequest: {
          ...observedDetail.pullRequest,
          number: 11,
          url: "https://github.com/octant/octant/pull/11",
          title: "Merged pull request",
          state: "merged",
          mergeability: "unknown",
          updatedAt: "2026-08-22T07:30:00Z",
        },
      }),
    });
    expect((await fixture.service.boardSnapshot(windowId)).freshness).toEqual({ status: "stale" });

    const outcome = await fixture.service.observeForCadence(
      windowId,
      projectA,
      new AbortController().signal,
    );

    expect(outcome).toEqual({ status: "fresh" });
    const board = await fixture.service.boardSnapshot(windowId);
    expect(board.freshness).toMatchObject({ status: "fresh" });
    expect(board.rows[0]).toMatchObject({ number: 11, state: "merged" });
  });

  it("explicit refresh still re-observes identities a cadence observation would skip", async () => {
    const fixture = serviceFixture({
      knownPullRequests: [{ number: 11, observedAt: "2026-08-21T08:00:00Z" }],
      list: async () => ({ status: "ok", rows: [] }),
      detail: async () => ({
        ...observedDetail,
        pullRequest: {
          ...observedDetail.pullRequest,
          number: 11,
          url: "https://github.com/octant/octant/pull/11",
          title: "Merged pull request",
          state: "merged",
          mergeability: "unknown",
          updatedAt: "2026-08-22T07:30:00Z",
        },
      }),
    });
    await fixture.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    await fixture.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    expect(fixture.observeReviewByIdentity).toHaveBeenCalledTimes(2);
  });

  it("a failed cadence observation reports failure as a value and keeps the last snapshot", async () => {
    let reachable = true;
    const fixture = serviceFixture({
      list: async () =>
        reachable
          ? ({ status: "ok", rows: [ghRow()] } satisfies ForgeActivePullRequestListResult)
          : ({ status: "timeout" } satisfies ForgeActivePullRequestListResult),
    });
    await fixture.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    reachable = false;

    const outcome = await fixture.service.observeForCadence(
      windowId,
      projectA,
      new AbortController().signal,
    );

    expect(outcome).toEqual({ status: "failed", reason: "timeout" });
    const view = await fixture.service.query(windowId, { version: 1 });
    expect(view.rows).toHaveLength(1);
    expect(view.freshness).toMatchObject({ status: "stale", staleReason: "timeout" });
  });

  it("a cadence observation still in flight cannot overwrite an explicit refresh that follows it", async () => {
    let releaseCadenceRead: () => void = () => undefined;
    const cadenceReadGate = new Promise<void>((resolve) => {
      releaseCadenceRead = resolve;
    });
    let listCalls = 0;
    const fixture = serviceFixture({
      list: async () => {
        listCalls += 1;
        if (listCalls === 1) {
          // Stand in for a slow GitHub read racing a user's explicit refresh.
          await cadenceReadGate;
          return { status: "ok", rows: [ghRow({ title: "Older cadence read" })] };
        }
        return { status: "ok", rows: [ghRow({ title: "Newer explicit read" })] };
      },
    });

    const cadence = fixture.service.observeForCadence(
      windowId,
      projectA,
      new AbortController().signal,
    );
    const explicit = fixture.service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );
    releaseCadenceRead();
    await Promise.all([cadence, explicit]);

    const view = await fixture.service.query(windowId, { version: 1 });
    expect(view.rows.map((row) => row.title)).toEqual(["Newer explicit read"]);
  });

  const pinnedProject = {
    ...codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
    githubProfile: { host: "github.com", login: "work" },
  };
  const otherProject = {
    ...codeProject({ id: projectB, name: "Other", root: "/repos/other" }),
    connectedRepository: { host: "github.com", owner: "octant", repository: "other" },
  };
  const pinnedOtherProject = {
    ...otherProject,
    githubProfile: { host: "github.com", login: "personal" },
  };

  it.each([
    { observing: projectA, phase: "list" },
    { observing: projectB, phase: "list" },
    { observing: projectB, phase: "bootstrap" },
  ])(
    "invalidates only the changed login's pending cadence read (observing $observing during $phase)",
    async ({ observing, phase }) => {
      let login = "work";
      let changed:
        | Parameters<NonNullable<CodeProjectPullRequestProjectSource["onGithubProfileChanged"]>>[0]
        | undefined;
      const started = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      const { service } = serviceFixture({
        projectSource: {
          bootstrap: async () => {
            const active = [
              { ...pinnedProject, githubProfile: { host: "github.com", login } },
              otherProject,
            ];
            if (phase === "bootstrap") {
              started.resolve();
              await finish.promise;
            }
            return { active };
          },
          onGithubProfileChanged(listener) {
            changed = listener;
            return () => {
              changed = undefined;
            };
          },
        },
        list: async ({ name }) => {
          if (phase === "list") {
            started.resolve();
            await finish.promise;
          }
          return {
            status: "ok",
            rows: [ghRow({ url: `https://github.com/octant/${name}/pull/12` })],
          };
        },
      });
      const pending = service.observeForCadence(windowId, observing, new AbortController().signal);
      await started.promise;
      login = "personal";
      changed?.(projectA, { host: "github.com", login });
      finish.resolve();
      const outcome = await pending;
      const view = await service.query(windowId, { version: 1 });
      if (observing === projectB) {
        expect(outcome).toEqual({ status: "fresh" });
        expect(view.rows.map((row) => row.projectId)).toEqual([projectB]);
      } else {
        expect(outcome).toEqual({ status: "failed", reason: "disconnected" });
        expect(view.rows).toEqual([]);
      }
    },
  );

  it("uses the pinned Enterprise login without an active host login and retains rows on timeout", async () => {
    const host = "acme.ghe.com";
    const url = `https://${host}/octant/octant.git`;
    let reachable = true;
    const { service, listActive } = serviceFixture({
      projects: [{ ...pinnedProject, githubProfile: { host, login: "work" } }],
      remotes: { "/repos/octant": [{ name: "origin", fetchUrl: url, pushUrl: url }] },
      list: async () =>
        reachable
          ? { status: "ok", rows: [ghRow({ url: `https://${host}/octant/octant/pull/12` })] }
          : { status: "timeout" },
    });
    const signal = new AbortController().signal;
    expect(await service.observeForCadence(windowId, projectA, signal)).toEqual({
      status: "fresh",
    });
    expect(listActive.mock.calls[0]?.[0]).toMatchObject({ projectId: projectA, host });
    reachable = false;
    expect(await service.observeForCadence(windowId, projectA, signal)).toEqual({
      status: "failed",
      reason: "timeout",
    });
    expect(service.connectionRevoked(host, projectA)).toBe(false);
    const cached = await service.query(windowId, { version: 1 });
    expect(cached.rows).toHaveLength(1);
    expect(cached.projectFreshness?.[0]?.freshness).toMatchObject({
      status: "stale",
      staleReason: "timeout",
    });
  });

  it("a signed-out Project login quiets only that Project on a shared GitHub host", async () => {
    const fixture = serviceFixture({
      projects: [
        {
          ...codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
          githubProfile: { host: "github.com", login: "work" },
        },
        codeProject({ id: projectB, name: "Other", root: "/repos/other" }),
      ],
      remotes: {
        "/repos/other": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/other.git",
            pushUrl: "https://github.com/octant/other.git",
          },
        ],
      },
      list: async ({ name }) =>
        name === "octant"
          ? { status: "unauthorized", signedOut: true }
          : { status: "ok", rows: [ghRow({ url: "https://github.com/octant/other/pull/12" })] },
    });
    await fixture.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const view = await fixture.service.query(windowId, { version: 1 });
    expect(view.rows.map((row) => row.projectId)).toEqual([projectB]);
    expect(JSON.stringify(view)).toContain("github-signed-out");
    expect((await fixture.service.boardSnapshot(windowId)).githubRevoked).toBe(false);
    expect(fixture.service.connectionRevoked("github.com", projectA)).toBe(true);
    expect(fixture.service.connectionRevoked("github.com", projectB)).toBe(false);
  });

  it("keeps the pinned Project's checks and watches available when the default login signs out", async () => {
    const { service, listThreads } = serviceFixture({
      projects: [
        {
          ...codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
          githubProfile: { host: "github.com", login: "work" },
        },
        codeProject({ id: projectB, name: "Other", root: "/repos/other" }),
      ],
      remotes: {
        "/repos/other": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/other.git",
            pushUrl: "https://github.com/octant/other.git",
          },
        ],
      },
      list: async ({ name }) =>
        name === "other"
          ? { status: "unauthorized", signedOut: true }
          : { status: "ok", rows: [ghRow()] },
      detail: async () => observedDetail,
    });
    listThreads.mockImplementationOnce(async () => {
      await service.revokeGithubDotCom();
      return [];
    });
    const view = await service.refreshDetail(windowId, detailQuery, new AbortController().signal);
    expect(view.detail.state).toBe("observed");
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    expect(service.connectionRevoked("github.com")).toBe(true);
    expect(service.connectionRevoked("github.com", projectB)).toBe(true);
    expect(service.connectionRevoked("github.com", projectA)).toBe(false);
    expect(service.connectionRevoked(undefined, projectA)).toBe(false);
    await service.revokeGithubDotCom();
    expect((await service.queryDetail(windowId, detailQuery)).detail.state).toBe("observed");
  });

  it("an unauthorized cadence observation reports the full stop and revokes cached GitHub facts", async () => {
    const fixture = serviceFixture({
      list: async () => ({ status: "unauthorized" }) satisfies ForgeActivePullRequestListResult,
    });

    const outcome = await fixture.service.observeForCadence(
      windowId,
      projectA,
      new AbortController().signal,
    );

    expect(outcome).toEqual({ status: "unauthorized" });
    expect((await fixture.service.boardSnapshot(windowId)).githubRevoked).toBe(true);
  });

  it("labels each Project's recorded background refresh state on the list view", async () => {
    const { service } = serviceFixture({});
    service.recordBackgroundRefreshState({ projectId: projectA, state: "scheduled" });

    const view = await service.query(windowId, { version: 1 });

    expect(view.backgroundRefresh).toEqual([{ projectId: projectA, state: "scheduled" }]);
  });

  it("drops both Projects' cached reads when recovering known identities discovers two sign-outs", async () => {
    let active = true;
    const { service, observeReviewByIdentity } = serviceFixture({
      projects: [pinnedProject, pinnedOtherProject],
      threads: [projectA, projectB].map((projectId, index) => ({
        projectId,
        threadId: `20000000-0000-4000-8000-00000000000${index + 1}`,
        checkoutId: `30000000-0000-4000-8000-00000000000${index + 1}`,
        title: "Manual refresh",
        repository: { owner: "octant", name: projectId === projectA ? "octant" : "other" },
        pullRequestNumbers: [{ number: 12, observedAt: now }],
      })),
      list: async ({ name }) => ({
        status: "ok",
        rows: active ? [ghRow({ url: `https://github.com/octant/${name}/pull/12` })] : [],
      }),
      detail: async () => (active ? observedDetail : { status: "unauthorized", signedOut: true }),
    });
    const signal = new AbortController().signal;
    expect((await service.refresh(windowId, { kind: "refresh-all" }, signal)).rows).toHaveLength(2);
    expect((await service.refreshDetail(windowId, detailQuery, signal)).detail.state).toBe(
      "observed",
    );
    observeReviewByIdentity.mockClear();
    active = false;
    const view = await service.refresh(windowId, { kind: "refresh-all" }, signal);
    expect(observeReviewByIdentity).toHaveBeenCalledTimes(2);
    expect(view.rows).toEqual([]);
    expect(view.projectFreshness?.map(({ freshness }) => freshness.staleReason)).toEqual([
      "github-signed-out",
      "github-signed-out",
    ]);
    expect((await service.boardSnapshot(windowId)).rows).toEqual([]);
    expect((await service.queryDetail(windowId, detailQuery)).detail).toEqual({
      state: "unavailable",
    });
  });

  it("keeps a timed-out Project's rows without masking a simultaneous sign-out in another Project", async () => {
    let connected = true;
    const { service } = serviceFixture({
      projects: [pinnedProject, pinnedOtherProject],
      list: async ({ name }) => {
        if (connected)
          return {
            status: "ok",
            rows: [ghRow({ url: `https://github.com/octant/${name}/pull/12` })],
          };
        return name === "octant"
          ? { status: "timeout" }
          : { status: "unauthorized", signedOut: true };
      },
    });
    const signal = new AbortController().signal;
    expect((await service.refresh(windowId, { kind: "refresh-all" }, signal)).rows).toHaveLength(2);
    connected = false;
    const view = await service.refresh(windowId, { kind: "refresh-all" }, signal);
    expect(view.rows.map((row) => row.projectId)).toEqual([projectA]);
    expect(service.connectionRevoked("github.com", projectA)).toBe(false);
    expect(service.connectionRevoked("github.com", projectB)).toBe(true);
    expect(view.projectFreshness?.map(({ freshness }) => freshness.staleReason)).toEqual([
      "timeout",
      "github-signed-out",
    ]);
  });

  it("keeps an unresolved known identity unknown and stale after refresh", async () => {
    const fixture = serviceFixture({
      knownPullRequests: [{ number: 11, observedAt: "2026-08-21T08:00:00Z" }],
      list: async () => ({ status: "ok", rows: [] }),
      detail: async () => ({ status: "unavailable" }),
    });

    const linked = await fixture.service.query(windowId, { version: 1, threadId });
    expect(linked.rows.map((row) => row.number)).toEqual([11]);
    await fixture.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const board = await fixture.service.boardSnapshot(windowId);

    expect(board.rows[0]).toMatchObject({ number: 11, state: "unknown" });
    expect(board.freshness).toMatchObject({ status: "stale", staleReason: "refresh-failed" });
  });

  it("does not treat a refresh-failed known-identity recovery as a successful list refresh", async () => {
    const clock = { ms: Date.parse(now) };
    const cacheStats = new CacheStatsProjection({
      now: () => clock.ms,
      clock: () => new Date(clock.ms).toISOString(),
    });
    const listed: ForgeActivePullRequestListResult = { status: "ok", rows: [ghRow()] };
    let detail: ForgePullRequestReviewResult = {
      ...observedDetail,
      pullRequest: {
        ...observedDetail.pullRequest,
        number: 11,
        url: "https://github.com/octant/octant/pull/11",
        title: "Merged pull request",
        state: "merged",
      },
    };
    const fixture = serviceFixture({
      knownPullRequests: [{ number: 11, observedAt: "2026-08-21T08:00:00Z" }],
      list: async () => listed,
      detail: async () => detail,
      clock: () => new Date(clock.ms).toISOString(),
      cacheStats,
    });

    const first = await fixture.service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );
    const firstRefreshAt = new Date(clock.ms).toISOString();
    expect(first.freshness).toEqual({ status: "fresh", lastSuccessfulRefreshAt: firstRefreshAt });
    expect(cacheStats.read()).toEqual([
      expect.objectContaining({
        key: "pull-request-list",
        lastRefreshAt: firstRefreshAt,
        failureStreak: 0,
      }),
    ]);

    clock.ms += 60_000;
    detail = { status: "unavailable" };
    const second = await fixture.service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );
    expect(second.freshness).toMatchObject({ status: "stale", staleReason: "refresh-failed" });
    expect(cacheStats.read()).toEqual([
      expect.objectContaining({
        key: "pull-request-list",
        lastRefreshAt: firstRefreshAt,
        failureStreak: 0,
      }),
    ]);
    // What was read of it before stands: no answer does not undo a merge.
    expect((await fixture.service.boardSnapshot(windowId)).rows).toContainEqual(
      expect.objectContaining({ number: 11, title: "Merged pull request", state: "merged" }),
    );
  });

  it("bounds restart-recovered identities before returning a board snapshot", async () => {
    const knownPullRequests = Array.from({ length: 101 }, (_, index) => ({
      number: index + 1,
      observedAt: `2026-08-21T${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}:00Z`,
    }));
    const fixture = serviceFixture({ knownPullRequests });

    const board = await fixture.service.boardSnapshot(windowId);

    expect(board.rows).toHaveLength(100);
    expect(board.rows[0]?.number).toBe(101);
    expect(board.rows.at(-1)?.number).toBe(2);
  });

  it("refreshes only the requested Project and leaves the other cached rows in place", async () => {
    const fresh: number[][] = [];
    const { service, listActive } = serviceFixture({
      onSnapshotRefreshed: (_, rows) => fresh.push(rows.map((row) => row.number)),
      projects: [
        codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
        codeProject({ id: projectC, name: "Docs", root: "/repos/docs" }),
      ],
      remotes: {
        "/repos/octant": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/octant.git",
            pushUrl: "https://github.com/octant/octant.git",
          },
        ],
        "/repos/docs": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/docs.git",
            pushUrl: "https://github.com/octant/docs.git",
          },
        ],
      },
      list: async (request) => ({
        status: "ok",
        rows: [ghRow({ number: request.name === "docs" ? 4 : 12, title: request.name })],
      }),
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    listActive.mockClear();
    const view = await service.refresh(
      windowId,
      { kind: "refresh-project", projectId: projectC },
      new AbortController().signal,
    );

    expect(listActive).toHaveBeenCalledTimes(1);
    expect(listActive.mock.calls[0]?.[0]).toMatchObject({ owner: "octant", name: "docs" });
    expect(view.rows.map((row) => row.number)).toEqual([12, 4]);
    expect(fresh.at(-1)).toEqual([4]);
  });

  describe("when a person opens a list of pull requests", () => {
    const opened = { kind: "refresh-all", occasion: "opened" } as const;
    const signal = new AbortController().signal;
    const remoteOf = (name: string) => {
      const url = `https://github.com/octant/${name}.git`;
      return [{ name: "origin", fetchUrl: url, pushUrl: url }];
    };
    const twoProjects = {
      projects: [
        codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
        codeProject({ id: projectC, name: "Docs", root: "/repos/docs" }),
      ],
      remotes: { "/repos/octant": remoteOf("octant"), "/repos/docs": remoteOf("docs") },
    };
    const enterpriseDocs = "https://code.example.com/octant/docs.git";
    const docsPage = { ...detailQuery, projectId: projectC, repositoryName: "docs" };
    const docsReview = {
      ...observedDetail,
      pullRequest: { ...observedDetail.pullRequest, baseRepository: "octant/docs" },
    };
    /** A host whose clock the test moves, and the repositories it was asked for since last time. */
    const openedFixture = (options: Parameters<typeof serviceFixture>[0]) => {
      const clock = { seconds: 0 };
      const fixture = serviceFixture({
        ...options,
        clock: () => new Date(Date.parse(now) + clock.seconds * 1_000).toISOString(),
      });
      const asked = () => {
        const names = fixture.listActive.mock.calls.map(([request]) => request.name);
        fixture.listActive.mockClear();
        return names;
      };
      return { ...fixture, clock, asked };
    };

    it("reads only the Projects whose last read is half a minute old", async () => {
      const { service, clock, asked } = openedFixture(twoProjects);
      await service.refresh(windowId, opened, signal);
      expect(asked()).toEqual(["octant", "docs"]);

      clock.seconds = 20;
      await service.refresh(windowId, { kind: "refresh-project", projectId: projectC }, signal);
      expect(asked()).toEqual(["docs"]);
      await service.refresh(windowId, opened, signal);
      expect(asked()).toEqual([]);

      clock.seconds = 30;
      const view = await service.refresh(windowId, opened, signal);
      expect(asked()).toEqual(["octant"]);
      expect(view.rows.map((row) => row.projectId)).toEqual([projectA, projectC]);
      expect(view.freshness.status).toBe("fresh");
    });

    it("asks once when two lists are opened at the same moment", async () => {
      const { service, asked } = openedFixture({});
      const views = await Promise.all([
        service.refresh(windowId, opened, signal),
        service.refresh(windowId, opened, signal),
      ]);
      expect(asked()).toEqual(["octant"]);
      expect(views.map(({ rows }) => rows.length)).toEqual([1, 1]);
    });

    it("drops a pull request merged on GitHub, and does not read a merged one it knows again", async () => {
      let rows = [ghRow({ number: 11 })];
      const { service, clock, observeReviewByIdentity } = openedFixture({
        knownPullRequests: [{ number: 11, observedAt: "2026-08-21T08:00:00Z" }],
        list: async () => ({ status: "ok", rows }),
        detail: async () => ({
          ...observedDetail,
          pullRequest: {
            ...observedDetail.pullRequest,
            number: 11,
            url: "https://github.com/octant/octant/pull/11",
            state: "merged",
          },
        }),
      });
      expect((await service.refresh(windowId, opened, signal)).rows).toHaveLength(1);

      rows = [];
      clock.seconds = 30;
      expect((await service.refresh(windowId, opened, signal)).rows).toEqual([]);
      expect((await service.boardSnapshot(windowId)).rows).toMatchObject([
        { number: 11, state: "merged" },
      ]);
      clock.seconds = 60;
      await service.refresh(windowId, opened, signal);
      expect(observeReviewByIdentity).toHaveBeenCalledTimes(1);
      // Nor after somebody looked at its own page.
      await service.refreshDetail(windowId, { ...detailQuery, number: 11 }, signal);
      clock.seconds = 90;
      await service.refresh(windowId, opened, signal);
      expect(observeReviewByIdentity).toHaveBeenCalledTimes(2);
    });

    it("lets a repository that fails hold back no other, and waits longer each time before asking it", async () => {
      let gone = false;
      const { service, clock, asked } = openedFixture({
        ...twoProjects,
        list: async ({ name }) =>
          gone && name === "octant"
            ? { status: "timeout" }
            : { status: "ok", rows: [ghRow({ title: gone ? "Later" : "Earlier" })] },
      });
      await service.refresh(windowId, opened, signal);
      gone = true;
      clock.seconds = 60;
      const view = await service.refresh(windowId, opened, signal);
      expect(view.rows.map((row) => row.title)).toEqual(["Earlier", "Later"]);
      expect(view.freshness.status).toBe("fresh");
      expect(view.projectFreshness?.map(({ freshness }) => freshness)).toMatchObject([
        { status: "stale", staleReason: "timeout", lastSuccessfulRefreshAt: now },
        { status: "fresh" },
      ]);
      asked();

      // Half a minute after the first failure, a whole one after the second.
      for (const [seconds, names] of [
        [90, ["octant", "docs"]],
        [120, ["docs"]],
        [150, ["octant", "docs"]],
      ] as const) {
        clock.seconds = seconds;
        await service.refresh(windowId, opened, signal);
        expect(asked(), String(seconds)).toEqual(names);
      }
      // The person's own Refresh waits for nothing.
      await service.refresh(windowId, { kind: "refresh-all" }, signal);
      expect(asked()).toEqual(["octant", "docs"]);
    });

    it("waits until a rate limit lifts", async () => {
      let limited = true;
      const { service, clock, asked } = openedFixture({
        list: async () =>
          limited
            ? { status: "rate-limited", retryAfterSeconds: 600 }
            : { status: "ok", rows: [ghRow()] },
      });
      await service.refresh(windowId, opened, signal);
      asked();
      limited = false;
      clock.seconds = 599;
      expect((await service.refresh(windowId, opened, signal)).rows).toEqual([]);
      expect(asked()).toEqual([]);
      clock.seconds = 600;
      expect((await service.refresh(windowId, opened, signal)).rows).toHaveLength(1);
    });

    /** A thread that knows this many merged pull requests of its repository, the newest first. */
    const knowsMerged = (projectId: typeof projectA, name: string, count: number) => ({
      threadId: `20000000-0000-4000-8000-0000000000${String(projectId).slice(-2)}`,
      projectId: String(projectId),
      title: "Long history",
      repository: { owner: "octant", name },
      checkoutId: "30000000-0000-4000-8000-000000000001",
      deliveryBranch: "feature/next",
      pullRequestNumbers: Array.from({ length: count }, (_, index) => ({
        number: 1_000 + index,
        observedAt: new Date(Date.parse(now) - index * 60_000).toISOString(),
      })),
    });
    const readsAsMerged = async ({ name, number }: { name: string; number: number }) => ({
      ...observedDetail,
      pullRequest: {
        ...observedDetail.pullRequest,
        number,
        url: `https://github.com/octant/${name}/pull/${number}`,
        baseRepository: `octant/${name}`,
        state: "merged" as const,
      },
    });

    /** Two Projects on one repository, each with a thread that knows its pull request. */
    const oneRepository = {
      ...twoProjects,
      remotes: { "/repos/octant": remoteOf("octant"), "/repos/docs": remoteOf("octant") },
      threads: [projectA, projectC].map((projectId) => ({
        ...knowsMerged(projectId, "octant", 0),
        pullRequestNumbers: [{ number: 12, observedAt: now }],
      })),
    };

    it("keeps an older open one beside any number of merged ones, and reads no merged one again", async () => {
      let docsFails = false;
      const { service, clock, observeReviewByIdentity } = openedFixture({
        ...twoProjects,
        threads: [knowsMerged(projectA, "octant", 120), knowsMerged(projectC, "docs", 120)],
        list: async ({ name }) => {
          if (name === "octant") return { status: "ok", rows: [ghRow()] };
          if (docsFails) return { status: "timeout" };
          return { status: "ok", rows: [ghRow({ number: 4, updatedAt: "2026-07-30T08:00:00Z" })] };
        },
        detail: readsAsMerged,
      });
      const numbers = async (command: Parameters<typeof service.refresh>[1] = opened) =>
        (await service.refresh(windowId, command, signal)).rows.map((row) => row.number);
      expect(await numbers()).toEqual([12, 4]);
      expect(observeReviewByIdentity).toHaveBeenCalledTimes(98);

      // From here on the two Projects are due at different times.
      clock.seconds = 20;
      expect(await numbers({ kind: "refresh-project", projectId: projectC })).toEqual([12, 4]);
      observeReviewByIdentity.mockClear();
      for (const seconds of [30, 50, 60, 80, 110]) {
        clock.seconds = seconds;
        docsFails = seconds >= 80;
        expect(await numbers(), String(seconds)).toEqual([12, 4]);
      }
      expect(observeReviewByIdentity).not.toHaveBeenCalled();
    });

    it("keeps a thread's own pull requests on its card beside a hundred open ones of others", async () => {
      const { service } = openedFixture({
        knownPullRequests: [{ number: 900, observedAt: "2026-08-21T07:59:00Z" }],
        list: async ({ limit }) => ({
          status: "ok",
          rows: Array.from({ length: Math.min(100, limit) }, (_, index) =>
            ghRow({ number: index + 1, headBranch: `feature/other-${index + 1}` }),
          ),
        }),
      });
      await service.refresh(windowId, opened, signal);
      const { rows } = await service.boardSnapshot(windowId);
      expect(rows).toHaveLength(100);
      expect(rows.find((row) => row.number === 900)?.linkedThreads).toMatchObject([{ threadId }]);
      // The one Babysit would watch.
      expect(await service.linkedPullRequests(windowId, threadId)).toMatchObject([{ number: 900 }]);
      // The list itself still shows every open one.
      expect((await service.query(windowId, { version: 1 })).rows).toHaveLength(100);
    });

    it("lists a Project added a moment after the others were read", async () => {
      const active = [twoProjects.projects[0]!];
      const { service, clock, asked } = openedFixture({
        ...twoProjects,
        projectSource: { bootstrap: async () => ({ active }) },
        threads: [knowsMerged(projectA, "octant", 120)],
        list: async ({ name }) => ({
          status: "ok",
          rows: [
            name === "octant" ? ghRow() : ghRow({ number: 4, updatedAt: "2026-07-30T08:00:00Z" }),
          ],
        }),
        detail: readsAsMerged,
      });
      await service.refresh(windowId, opened, signal);
      asked();
      active.push(twoProjects.projects[1]!);
      clock.seconds = 10;
      const view = await service.refresh(windowId, opened, signal);
      expect(asked()).toEqual(["docs"]);
      expect(view.rows.map((row) => row.number)).toEqual([12, 4]);
      expect(view.projectFreshness?.map(({ freshness }) => freshness.status)).toEqual([
        "fresh",
        "fresh",
      ]);
    });

    it("finds out first what became of one that left the list, however many newer ones others know", async () => {
      let docs = [ghRow({ number: 4 })];
      const { service, clock, observeReviewByIdentity } = openedFixture({
        ...twoProjects,
        threads: [
          knowsMerged(projectA, "octant", 120),
          {
            ...knowsMerged(projectC, "docs", 0),
            pullRequestNumbers: [{ number: 4, observedAt: "2026-06-01T08:00:00Z" }],
          },
        ],
        list: async ({ name }) => ({ status: "ok", rows: name === "docs" ? docs : [] }),
        detail: async (request) => {
          const read = await readsAsMerged(request);
          return request.name === "octant"
            ? read
            : { ...read, pullRequest: { ...read.pullRequest, updatedAt: now } };
        },
      });
      await service.refresh(windowId, opened, signal);
      observeReviewByIdentity.mockClear();
      docs = [];
      clock.seconds = 30;
      await service.refresh(windowId, opened, signal);
      expect(
        observeReviewByIdentity.mock.calls.map(([{ name, number }]) => [name, number]),
      ).toEqual([["docs", 4]]);
      expect((await service.boardSnapshot(windowId)).rows).toContainEqual(
        expect.objectContaining({ projectId: projectC, number: 4, state: "merged" }),
      );
    });

    it("takes a read its window gave up on for no failure of GitHub's", async () => {
      for (const given of ["the list", "a known pull request"] as const) {
        const leaving = new AbortController();
        const cutOff = (reading: AbortSignal) =>
          new Promise<void>((resolve) => {
            if (reading === leaving.signal) reading.addEventListener("abort", () => resolve());
            else resolve();
          });
        const { service, listActive, observeReviewByIdentity } = openedFixture({
          ...twoProjects,
          threads: [knowsMerged(projectA, "octant", 1)],
          list: async (_request, reading) => {
            if (given !== "the list") return { status: "ok", rows: [ghRow()] };
            await cutOff(reading);
            return reading.aborted ? { status: "disconnected" } : { status: "ok", rows: [ghRow()] };
          },
          detail: async (request, reading) => {
            await cutOff(reading);
            return reading.aborted ? { status: "unavailable" } : readsAsMerged(request);
          },
        });
        const left = service.refresh(windowId, opened, leaving.signal);
        const waiting = service.refresh(windowId, opened, signal);
        await vi.waitFor(() =>
          expect(given === "the list" ? listActive : observeReviewByIdentity).toHaveBeenCalled(),
        );
        leaving.abort();
        expect((await left).freshness, given).toEqual({ status: "empty" });
        // The window that waited its turn has the list read for it at once.
        const view = await waiting;
        expect(view.freshness, given).toEqual({ status: "fresh", lastSuccessfulRefreshAt: now });
        expect(view.rows, given).toHaveLength(2);
      }
    });

    it("asks again which issue a merge closed when the window left before GitHub had said", async () => {
      const leaving = new AbortController();
      const recordDelivery = vi.fn();
      const closure = vi.fn(async (_issue: unknown, reading: AbortSignal) => {
        if (reading !== leaving.signal) return { closedAt: "2026-08-21T07:00:00Z", title: "Crash" };
        await new Promise((resolve) => reading.addEventListener("abort", resolve, { once: true }));
        return undefined;
      });
      const { service } = openedFixture({
        knownPullRequests: [{ number: 11, observedAt: now }],
        list: async () => ({ status: "ok", rows: [] }),
        detail: async () => ({
          ...observedDetail,
          pullRequest: {
            ...observedDetail.pullRequest,
            number: 11,
            url: "https://github.com/octant/octant/pull/11",
            state: "merged",
            mergedAt: "2026-08-21T07:00:00Z",
            mergedBy: "octocat",
            closingIssueNumbers: [34],
          },
        }),
        observeIssueClosure: closure,
        recordDelivery,
      });
      const left = service.refresh(windowId, opened, leaving.signal);
      await vi.waitFor(() => expect(closure).toHaveBeenCalled());
      leaving.abort();
      await left;
      await service.refresh(windowId, opened, signal);
      expect(recordDelivery).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "issues-closed", number: 34 }),
      );
    });

    it("asks once more what a merge closed after a pull request's own page read it, in every Project", async () => {
      const recordDelivery = vi.fn();
      let merged = false;
      let githubSays = false;
      let answers = true;
      const { service, clock, observeReviewByIdentity } = openedFixture({
        ...oneRepository,
        list: async () => ({ status: "ok", rows: merged ? [] : [ghRow()] }),
        detail: async () =>
          answers
            ? {
                ...observedDetail,
                pullRequest: {
                  ...observedDetail.pullRequest,
                  state: "merged",
                  mergedAt: "2026-08-22T07:30:00Z",
                  mergedBy: "octocat",
                  closingIssueNumbers: [34],
                },
              }
            : { status: "unavailable" },
        observeIssueClosure: async () =>
          githubSays ? { closedAt: "2026-08-22T07:30:00Z", title: "Crash" } : undefined,
        recordDelivery,
      });
      await service.refresh(windowId, opened, signal);
      merged = true;
      await service.refreshDetail(windowId, detailQuery, signal);
      expect((await service.query(windowId, { version: 1 })).rows).toEqual([]);

      // A try GitHub does not answer is not that once, and leaves both as they are.
      answers = false;
      clock.seconds = 30;
      await service.refresh(windowId, opened, signal);
      expect((await service.boardSnapshot(windowId)).rows).toMatchObject([
        { projectId: projectA, state: "merged" },
        { projectId: projectC, state: "merged" },
      ]);
      answers = true;
      githubSays = true;
      recordDelivery.mockClear();
      observeReviewByIdentity.mockClear();
      clock.seconds = 60;
      await service.refresh(windowId, opened, signal);
      const recorded = recordDelivery.mock.calls.map(([{ projectId, kind }]) => [projectId, kind]);
      expect(recorded.map(String).toSorted()).toEqual(
        [projectA, projectC].flatMap((projectId) => [
          `${projectId},issues-closed`,
          `${projectId},prs-merged`,
        ]),
      );
      clock.seconds = 90;
      await service.refresh(windowId, opened, signal);
      expect(observeReviewByIdentity).toHaveBeenCalledTimes(2);
    });

    it("records a merge in every Project also when Octant restarts before the next list", async () => {
      const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
      try {
        const snapshotStore = new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json"));
        let merged = false;
        const start = () => {
          const recordDelivery = vi.fn();
          const fixture = openedFixture({
            ...oneRepository,
            snapshotStore,
            list: async () => ({ status: "ok", rows: merged ? [] : [ghRow()] }),
            detail: async () => ({
              ...observedDetail,
              pullRequest: {
                ...observedDetail.pullRequest,
                state: "merged",
                mergedAt: "2026-08-22T07:30:00Z",
                mergedBy: "octocat",
              },
            }),
            recordDelivery,
          });
          const recordedFor = () => recordDelivery.mock.calls.map(([{ projectId }]) => projectId);
          return { ...fixture, recordedFor };
        };
        const first = start();
        await first.service.refresh(windowId, opened, signal);
        merged = true;
        await first.service.refreshDetail(windowId, detailQuery, signal);
        expect(first.recordedFor()).toEqual([projectA]);

        const second = start();
        expect((await second.service.boardSnapshot(windowId)).rows).toMatchObject([
          { state: "merged" },
          { state: "merged" },
        ]);
        second.clock.seconds = 30;
        await second.service.refresh(windowId, opened, signal);
        expect(second.recordedFor()).toEqual([projectA, projectC]);

        const third = start();
        third.clock.seconds = 60;
        await third.service.refresh(windowId, opened, signal);
        expect(third.listActive).toHaveBeenCalled();
        expect(third.observeReviewByIdentity).not.toHaveBeenCalled();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("leaves a merge to the next list when its page's window closed before GitHub had said all", async () => {
      const leaving = new AbortController();
      const { service } = openedFixture({
        detail: async () => ({
          ...observedDetail,
          pullRequest: {
            ...observedDetail.pullRequest,
            state: "merged",
            mergedAt: "2026-08-22T07:30:00Z",
            mergedBy: "octocat",
            closingIssueNumbers: [34],
          },
        }),
        observeIssueClosure: async () => {
          leaving.abort();
          return undefined;
        },
        recordDelivery: vi.fn(),
      });
      await service.refresh(windowId, opened, signal);
      await service.refreshDetail(windowId, detailQuery, leaving.signal);
      expect((await service.boardSnapshot(windowId)).rows).toMatchObject([{ state: "open" }]);
    });

    it.each([
      ["another repository", "https://github.com/octant/renamed-away.git"],
      ["the same name on another host", "https://code.example.com/octant/octant.git"],
    ])(
      "asks at once again when a Project that could not be read points at %s",
      async (_, before) => {
        let remotes = [{ name: "origin", fetchUrl: before, pushUrl: before }];
        const { service, clock, asked } = openedFixture({
          remoteLookup: async (root) => (root === "/repos/octant" ? remotes : []),
          admittedHosts: () => new Set(["code.example.com"]),
          list: async ({ host, name }) =>
            host === "github.com" && name === "octant"
              ? { status: "ok", rows: [ghRow()] }
              : { status: "disconnected" },
        });
        for (const seconds of [0, 30, 90, 210]) {
          clock.seconds = seconds;
          await service.refresh(windowId, opened, signal);
        }
        expect(asked()).toHaveLength(4);
        remotes = remoteOf("octant");
        clock.seconds = 271;
        expect((await service.refresh(windowId, opened, signal)).rows).toHaveLength(1);
      },
    );

    it.each([
      { meanwhile: "its folder gave no answer", waits: true },
      { meanwhile: "it had one of them alone", waits: false },
      { meanwhile: "the list of Projects named the one it had", waits: false },
    ])(
      "holds the look-up of a Project's two repositories back when $meanwhile: $waits",
      async ({ meanwhile, waits }) => {
        const two = [
          { ...remoteOf("octant")[0]!, name: "upstream" },
          { ...remoteOf("renamed")[0]!, name: "origin" },
        ];
        const connectedRepository = { host: "github.com", owner: "octant", repository: "renamed" };
        let changed = false;
        const lookup = vi.fn(async () => undefined);
        const { service, clock } = openedFixture({
          projectSource: {
            bootstrap: async () => ({
              active: [
                {
                  ...twoProjects.projects[0]!,
                  ...(changed && meanwhile.startsWith("the list") ? { connectedRepository } : {}),
                },
              ],
            }),
          },
          remoteLookup: async () => (!changed ? two : waits ? undefined : two.slice(1)),
          baseRepository: lookup,
        });
        for (const seconds of [0, 30, 90, 210]) {
          clock.seconds = seconds;
          await service.refresh(windowId, opened, signal);
        }
        changed = true;
        clock.seconds = 271;
        await service.query(windowId, { version: 1 });
        changed = false;
        clock.seconds = 332;
        lookup.mockClear();
        await service.refresh(windowId, opened, signal);
        expect(lookup).toHaveBeenCalledTimes(waits ? 0 : 1);
      },
    );

    it("looks up a Project's two repositories no more often than one that fails", async () => {
      const lookup = vi.fn(async ({ owner }: { readonly owner: string }) => ({ nodeId: owner }));
      const remotes = [
        { ...remoteOf("octant")[0]!, name: "upstream" },
        {
          name: "origin",
          fetchUrl: "https://github.com/someone/octant.git",
          pushUrl: "https://github.com/someone/octant.git",
        },
      ];
      const { service, clock } = openedFixture({
        remotes: { "/repos/octant": remotes },
        baseRepository: lookup,
      });
      const lookedUpAt = async (
        seconds: number,
        command: Parameters<typeof service.refresh>[1] = opened,
      ) => {
        clock.seconds = seconds;
        lookup.mockClear();
        await service.refresh(windowId, command, signal);
        return lookup.mock.calls.length;
      };
      expect(await lookedUpAt(0)).toBe(2);
      expect(await lookedUpAt(5)).toBe(0);
      expect(await lookedUpAt(29)).toBe(0);
      expect(await lookedUpAt(30)).toBe(2);
      expect(await lookedUpAt(89)).toBe(0);
      // The person's own Refresh asks, and so does a change of remotes.
      expect(await lookedUpAt(89, { kind: "refresh-all" })).toBe(2);
      remotes[1] = {
        name: "origin",
        fetchUrl: "https://github.com/someone-else/octant.git",
        pushUrl: "https://github.com/someone-else/octant.git",
      };
      expect(await lookedUpAt(150)).toBe(2);
    });

    it("looks the two repositories up at once for a pull request's own page", async () => {
      let known = false;
      const { service } = openedFixture({
        remotes: {
          "/repos/octant": [
            { ...remoteOf("octant")[0]!, name: "upstream" },
            { ...remoteOf("renamed")[0]!, name: "origin" },
          ],
        },
        baseRepository: async () => (known ? { nodeId: "R_octant" } : undefined),
        detail: async () => observedDetail,
      });
      await service.refresh(windowId, opened, signal);
      known = true;
      const page = await service.refreshDetail(windowId, detailQuery, signal);
      expect(page.detail.state).toBe("observed");
    });

    it("keeps the pull requests of a Project whose folder could not be read for a moment", async () => {
      let readable = true;
      const { service, clock, asked } = openedFixture({
        ...twoProjects,
        remoteLookup: async (root) =>
          root === "/repos/octant" ? remoteOf("octant") : readable ? remoteOf("docs") : undefined,
      });
      await service.refresh(windowId, opened, signal);
      asked();
      readable = false;
      clock.seconds = 70;
      // Where its repository is stands unproven meanwhile, so nothing of it is shown.
      const meanwhile = await service.refresh(windowId, opened, signal);
      expect(asked()).toEqual(["octant"]);
      expect(meanwhile.rows.map((row) => row.projectId)).toEqual([projectA]);
      readable = true;
      const { rows } = await service.query(windowId, { version: 1 });
      expect(rows.map((row) => row.projectId)).toEqual([projectA, projectC]);
      // It is also as old as it was: read a moment ago, it is not read again.
      clock.seconds = 80;
      await service.refresh(windowId, { kind: "refresh-project", projectId: projectC }, signal);
      readable = false;
      await service.refresh(windowId, { kind: "refresh-project", projectId: projectA }, signal);
      readable = true;
      asked();
      clock.seconds = 90;
      const view = await service.refresh(windowId, opened, signal);
      expect(asked()).toEqual([]);
      expect(view.rows.map((row) => row.projectId)).toEqual([projectA, projectC]);
    });

    it("keeps them though the folder answers another window while the list still waits", async () => {
      const waiting = Promise.withResolvers<void>();
      let later = false;
      let looks = 0;
      const { service, clock } = openedFixture({
        ...twoProjects,
        remoteLookup: async (root) => {
          if (root === "/repos/octant") {
            if (later) await waiting.promise;
            return remoteOf("octant");
          }
          if (!later) return remoteOf("docs");
          looks += 1;
          return looks === 1 ? undefined : remoteOf("docs");
        },
      });
      await service.refresh(windowId, opened, signal);
      later = true;
      clock.seconds = 70;
      const opening = service.refresh(windowId, opened, signal);
      await vi.waitFor(() => expect(looks).toBe(1));
      const elsewhere = service.query(windowId, { version: 1 });
      await vi.waitFor(() => expect(looks).toBe(2));
      waiting.resolve();
      await Promise.all([opening, elsewhere]);
      const { rows } = await service.query(windowId, { version: 1 });
      expect(rows.map((row) => row.projectId)).toEqual([projectA, projectC]);
    });

    it("lets a Project whose folder is gone take no room from the others", async () => {
      let gone = false;
      const { service, clock } = openedFixture({
        ...twoProjects,
        threads: [knowsMerged(projectA, "octant", 20)],
        remoteLookup: async (root) =>
          root === "/repos/octant" ? remoteOf("octant") : gone ? undefined : remoteOf("docs"),
        list: async ({ name, limit }) => ({
          status: "ok",
          rows: Array.from(
            { length: Math.min(name === "docs" ? 90 : gone ? 30 : 5, limit) },
            (_, index) =>
              ghRow({
                number: index + 1,
                updatedAt: name === "docs" ? "2026-08-22T07:30:00Z" : "2026-08-01T07:00:00Z",
              }),
          ),
        }),
        detail: readsAsMerged,
      });
      await service.refresh(windowId, opened, signal);
      gone = true;
      clock.seconds = 70;
      const view = await service.refresh(windowId, opened, signal);
      expect(view.rows).toHaveLength(30);
      expect(view.pullRequestsTruncated).toBe(false);
      const { rows } = await service.boardSnapshot(windowId);
      expect(rows.filter((row) => row.state === "merged")).toHaveLength(20);
      // What had room of its own is there again with the folder, and says it is not all.
      gone = false;
      const back = await service.query(windowId, { version: 1 });
      expect(back.rows.filter((row) => row.projectId === projectC)).toHaveLength(50);
      expect(back.pullRequestsTruncated).toBe(true);
    });

    it("keeps nothing of a Project nobody has read since the start, whose host a sign-out could not reach", async () => {
      const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
      try {
        const store = new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json"));
        const earlier = openedFixture({ ...twoProjects, snapshotStore: store });
        await earlier.service.refresh(windowId, opened, signal);
        let readable = false;
        const { service, asked, clock } = openedFixture({
          ...twoProjects,
          snapshotStore: store,
          remoteLookup: async (folder) =>
            folder === "/repos/octant"
              ? remoteOf("octant")
              : readable
                ? remoteOf("docs")
                : undefined,
        });
        clock.seconds = 40;
        await service.refresh(windowId, opened, signal);
        expect(store.load()?.rows.map((row) => row.projectId)).toEqual([projectA]);
        readable = true;
        asked();
        await service.refresh(windowId, opened, signal);
        expect(asked()).toEqual(["docs"]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("writes nothing back after a sign-out of a Project whose folder it could not ask whose it was", async () => {
      const project = {
        ...twoProjects.projects[0]!,
        githubProfile: { host: "github.com", login: "work" },
      };
      for (const next of ["its own page", "a list", "the other Project"] as const) {
        const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
        try {
          const store = new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json"));
          const shared = { projects: [project, twoProjects.projects[1]!], snapshotStore: store };
          const earlier = openedFixture({ ...twoProjects, ...shared });
          await earlier.service.refresh(windowId, opened, signal);
          expect(store.load()?.rows.map((row) => row.projectId)).toEqual([projectA, projectC]);

          let readable = false;
          const { service, clock } = openedFixture({
            ...shared,
            remoteLookup: async (folder) =>
              folder === "/repos/octant"
                ? remoteOf("octant")
                : readable
                  ? remoteOf("docs")
                  : undefined,
            list: async ({ name }) =>
              name === "docs" ? { status: "unauthorized" } : { status: "ok", rows: [ghRow()] },
            detail: async () => ({
              ...observedDetail,
              pullRequest: { ...observedDetail.pullRequest, state: "merged" },
            }),
          });
          await service.revokeGithubDotCom();
          expect(store.load()).toBeUndefined();
          clock.seconds = 70;
          if (next === "its own page") await service.refreshDetail(windowId, detailQuery, signal);
          else {
            readable = true;
            const only = { kind: "refresh-project", projectId: projectA } as const;
            await service.refresh(windowId, next === "a list" ? opened : only, signal);
          }
          expect(
            store.load()?.rows.map((row) => row.projectId),
            next,
          ).toEqual([projectA]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    });

    it("reads a Project at once when it is back in the list after being archived", async () => {
      const active = [...twoProjects.projects];
      const { service, clock, asked } = openedFixture({
        ...twoProjects,
        projectSource: { bootstrap: async () => ({ active }) },
      });
      await service.refresh(windowId, opened, signal);
      const archived = active.splice(1);
      clock.seconds = 10;
      await service.refresh(windowId, { kind: "refresh-project", projectId: projectA }, signal);
      asked();
      active.push(...archived);
      clock.seconds = 12;
      const view = await service.refresh(windowId, opened, signal);
      expect(asked()).toEqual(["docs"]);
      expect(view.rows.map((row) => row.projectId)).toEqual([projectA, projectC]);
    });

    it.each(["archived", "without a repository", "on a host gh was signed out of"])(
      "asks at once again for a Project that was %s, however often it had failed before",
      async (left) => {
        const onEnterprise = [
          { name: "origin", fetchUrl: enterpriseDocs, pushUrl: enterpriseDocs },
        ];
        let away = false;
        const { service, clock, asked } = openedFixture({
          projectSource: {
            bootstrap: async () => ({
              active: twoProjects.projects.slice(0, away && left === "archived" ? 1 : 2),
            }),
          },
          remoteLookup: async (root) =>
            root === "/repos/octant"
              ? remoteOf("octant")
              : left === "without a repository"
                ? away
                  ? []
                  : remoteOf("docs")
                : onEnterprise,
          admittedHosts: () =>
            new Set(away && left === "on a host gh was signed out of" ? [] : ["code.example.com"]),
          list: async ({ name }) =>
            name === "docs" ? { status: "timeout" } : { status: "ok", rows: [ghRow()] },
        });
        for (const seconds of [0, 30, 90, 210]) {
          clock.seconds = seconds;
          await service.refresh(windowId, opened, signal);
        }
        expect(asked().filter((name) => name === "docs")).toHaveLength(4);
        clock.seconds = 280;
        await service.refresh(windowId, opened, signal);
        expect(asked()).toEqual(["octant"]);

        // Any list that was drawn meanwhile saw it gone.
        away = true;
        clock.seconds = 341;
        await service.query(windowId, { version: 1 });
        away = false;
        clock.seconds = 402;
        await service.refresh(windowId, opened, signal);
        expect(asked()).toEqual(["octant", "docs"]);
      },
    );

    it("knows GitHub's hosts before it decides which Projects are on GitHub", async () => {
      const url = "https://code.example.com/octant/octant.git";
      let hosts: ReadonlySet<string> = new Set();
      const { service, asked } = openedFixture({
        remotes: { "/repos/octant": [{ name: "origin", fetchUrl: url, pushUrl: url }] },
        admittedHosts: () => hosts,
        admittedHostsRead: async () => {
          hosts = new Set(["code.example.com"]);
        },
      });
      const view = await service.refresh(windowId, opened, signal);
      expect(asked()).toEqual(["octant"]);
      expect(view.rows).toHaveLength(1);
    });

    it("reads at once again after GitHub was signed out and in", async () => {
      const { service, clock, asked } = openedFixture(twoProjects);
      for (const signOut of [
        async () => service.revokeGithub(),
        async () => service.revokeGithubDotCom(),
      ]) {
        clock.seconds += 60;
        await service.refresh(windowId, opened, signal);
        asked();
        await signOut();
        clock.seconds += 5;
        // The one read by hand first does not stand in for the other.
        await service.refresh(windowId, { kind: "refresh-project", projectId: projectA }, signal);
        expect(asked()).toEqual(["octant"]);
        const view = await service.refresh(windowId, opened, signal);
        expect(asked()).toEqual(["docs"]);
        expect(view.rows.map((row) => row.projectId)).toEqual([projectA, projectC]);
      }
    });

    it("asks at once again after GitHub was signed out and in, however often it had failed before", async () => {
      const ownLogin = { githubProfile: { host: "github.com", login: "work" } };
      for (const other of [{}, ownLogin]) {
        let answers = false;
        const { service, clock, asked } = openedFixture({
          ...twoProjects,
          projects: [twoProjects.projects[0]!, { ...twoProjects.projects[1]!, ...other }],
          list: async () =>
            answers ? { status: "ok", rows: [ghRow()] } : { status: "disconnected" },
        });
        for (const seconds of [0, 30, 90, 210]) {
          clock.seconds = seconds;
          await service.refresh(windowId, opened, signal);
        }
        expect(asked()).toHaveLength(8);
        await service.revokeGithubDotCom();
        answers = true;
        clock.seconds = 215;
        await service.refresh(windowId, opened, signal);
        // A Project with a login of its own was not signed out, and waits on.
        expect(asked()).toEqual(other === ownLogin ? ["octant"] : ["octant", "docs"]);
      }
    });

    it("looks a Project's two repositories up at once again after GitHub was signed out and in", async () => {
      const ownLogin = { githubProfile: { host: "github.com", login: "work" } };
      for (const other of [{}, ownLogin]) {
        let signedIn = false;
        const { service, clock } = openedFixture({
          projects: [twoProjects.projects[0]!, { ...twoProjects.projects[1]!, ...other }],
          remotes: {
            ...twoProjects.remotes,
            "/repos/octant": [
              { ...remoteOf("octant")[0]!, name: "upstream" },
              { ...remoteOf("renamed")[0]!, name: "origin" },
            ],
          },
          baseRepository: async () => (signedIn ? { nodeId: "R_octant" } : undefined),
        });
        const first = await service.refresh(windowId, opened, signal);
        expect(first.rows.map((row) => row.projectId)).toEqual([projectC]);
        await service.revokeGithubDotCom();
        signedIn = true;
        clock.seconds = 5;
        const view = await service.refresh(windowId, opened, signal);
        expect(view.rows.map((row) => row.projectId)).toEqual([projectA, projectC]);
      }
    });

    it.each([
      { meanwhile: "answers", rows: [ghRow()] },
      { meanwhile: "gives no answer", rows: [ghRow()] },
      { meanwhile: "answers, and that had no pull request", rows: [] },
    ])(
      "keeps nothing of a Project whose Enterprise host is signed out while its folder $meanwhile, and reads it at once when it is back",
      async ({ meanwhile, rows }) => {
        const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
        try {
          const store = new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json"));
          let away = false;
          const { service, clock, asked } = openedFixture({
            projects: [twoProjects.projects[1]!],
            remoteLookup: async () =>
              away && meanwhile === "gives no answer"
                ? undefined
                : [{ name: "origin", fetchUrl: enterpriseDocs, pushUrl: enterpriseDocs }],
            admittedHosts: () => new Set(away ? [] : ["code.example.com"]),
            list: async () => ({ status: "ok", rows }),
            snapshotStore: store,
          });
          await service.refresh(windowId, opened, signal);
          expect(asked()).toEqual(["docs"]);
          expect(store.load()?.rows).toHaveLength(rows.length);
          away = true;
          clock.seconds = 70;
          await service.refresh(windowId, opened, signal);
          expect(store.load()).toMatchObject({ rows: [], projectFreshness: [] });

          away = false;
          clock.seconds = 71;
          const { projectFreshness } = await service.query(windowId, { version: 1 });
          expect(projectFreshness?.map(({ freshness }) => freshness)).toEqual([
            { status: "empty" },
          ]);
          expect((await service.refresh(windowId, opened, signal)).rows).toHaveLength(rows.length);
          expect(asked()).toEqual(["docs"]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      },
    );

    it.each([
      { moved: "the same name on github.com", next: remoteOf("docs"), signedOut: false },
      { moved: "the same name on github.com", next: remoteOf("docs"), signedOut: true },
      { moved: "no repository", next: [], signedOut: true },
    ])(
      "keeps nothing read on an Enterprise host of a Project that has $moved now, signed out: $signedOut",
      async ({ next, signedOut }) => {
        const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
        try {
          const store = new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json"));
          const onEnterprise = [
            { name: "origin", fetchUrl: enterpriseDocs, pushUrl: enterpriseDocs },
          ];
          let remotes = onEnterprise;
          let away = false;
          const { service, clock } = openedFixture({
            projects: [twoProjects.projects[1]!],
            remoteLookup: async () => remotes,
            admittedHosts: () => new Set(away ? [] : ["code.example.com"]),
            detail: async () => docsReview,
            snapshotStore: store,
          });
          const shown = async () => ({
            rows: (await service.query(windowId, { version: 1 })).rows.length,
            page: (await service.queryDetail(windowId, docsPage)).detail.state,
          });
          await service.refresh(windowId, opened, signal);
          await service.refreshDetail(windowId, docsPage, signal);
          expect(await shown()).toEqual({ rows: 1, page: "observed" });

          // Any list that was drawn meanwhile saw its host signed out.
          away = signedOut;
          await service.query(windowId, { version: 1 });
          remotes = next;
          clock.seconds = 70;
          expect(await shown()).toEqual({ rows: 0, page: "empty" });
          expect(store.load()?.rows).toEqual([]);

          remotes = onEnterprise;
          away = false;
          clock.seconds = 140;
          expect(await shown()).toEqual({ rows: 0, page: "empty" });
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      },
    );

    it("brings nothing back with a page that was asked for before its Enterprise host was signed out and in", async () => {
      const answer = Promise.withResolvers<typeof docsReview>();
      let away = false;
      const { service, observeReviewByIdentity } = openedFixture({
        projects: [twoProjects.projects[1]!],
        remotes: {
          "/repos/docs": [{ name: "origin", fetchUrl: enterpriseDocs, pushUrl: enterpriseDocs }],
        },
        admittedHosts: () => new Set(away ? [] : ["code.example.com"]),
        detail: () => answer.promise,
      });
      const page = service.refreshDetail(windowId, docsPage, signal);
      await vi.waitFor(() => expect(observeReviewByIdentity).toHaveBeenCalledOnce());
      away = true;
      await service.refresh(windowId, opened, signal);
      away = false;
      await service.query(windowId, { version: 1 });
      answer.resolve(docsReview);
      await page;
      expect((await service.queryDetail(windowId, docsPage)).detail.state).toBe("empty");
    });

    it.each(["their Enterprise host was signed out and in", "it was archived and back"])(
      "looks a Project's two repositories up at once again after %s",
      async (event) => {
        let away = false;
        let signedIn = false;
        const { service } = openedFixture({
          projectSource: {
            bootstrap: async () => ({
              active:
                away && event === "it was archived and back" ? [] : [twoProjects.projects[1]!],
            }),
          },
          remotes: {
            "/repos/docs": ["docs", "renamed"].map((name) => {
              const url = `https://code.example.com/octant/${name}.git`;
              return { name, fetchUrl: url, pushUrl: url };
            }),
          },
          admittedHosts: () => new Set(away ? [] : ["code.example.com"]),
          baseRepository: async () => (signedIn ? { nodeId: "R_docs" } : undefined),
        });
        expect((await service.refresh(windowId, opened, signal)).rows).toEqual([]);
        away = true;
        await service.query(windowId, { version: 1 });
        away = false;
        signedIn = true;
        expect((await service.refresh(windowId, opened, signal)).rows).toHaveLength(1);
      },
    );

    it("keeps what the file holds of a Project whose folder is gone while GitHub gives no answer", async () => {
      const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
      try {
        const store = new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json"));
        const earlier = openedFixture({ ...twoProjects, snapshotStore: store });
        await earlier.service.refresh(windowId, opened, signal);
        let readable = false;
        const { service, clock } = openedFixture({
          ...twoProjects,
          snapshotStore: store,
          remoteLookup: async (folder) =>
            folder === "/repos/octant"
              ? remoteOf("octant")
              : readable
                ? remoteOf("docs")
                : undefined,
          list: async () => ({ status: "disconnected" }),
        });
        clock.seconds = 40;
        await service.refresh(windowId, opened, signal);
        readable = true;
        const { rows } = await service.query(windowId, { version: 1 });
        expect(rows.map((row) => row.projectId)).toEqual([projectA, projectC]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("keeps the pull requests of a Project with a login of its own through github.com's sign-out, though its folder gave no answer", async () => {
      const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
      try {
        const shared = {
          projects: [
            { ...twoProjects.projects[0]!, githubProfile: { host: "github.com", login: "work" } },
            twoProjects.projects[1]!,
          ],
          snapshotStore: new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json")),
        };
        const earlier = openedFixture({ ...twoProjects, ...shared });
        await earlier.service.refresh(windowId, opened, signal);
        let readable = false;
        const { service } = openedFixture({
          ...shared,
          remoteLookup: async (folder) =>
            folder === "/repos/docs" ? remoteOf("docs") : readable ? remoteOf("octant") : undefined,
        });
        await service.revokeGithubDotCom();
        readable = true;
        const { rows } = await service.query(windowId, { version: 1 });
        expect(rows.map((row) => row.projectId)).toEqual([projectA]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it.each(["a sign-out", "a list that is opened"])(
      "keeps no pull request's own page of an archived Project through %s",
      async (event) => {
        const own = { githubProfile: { host: "github.com", login: "work" } };
        const active = [{ ...twoProjects.projects[0]!, ...own }, twoProjects.projects[1]!];
        const { service, clock } = openedFixture({
          ...twoProjects,
          projectSource: { bootstrap: async () => ({ active }) },
          list: async () => ({ status: "ok", rows: [] }),
          detail: async () => docsReview,
        });
        await service.refresh(windowId, opened, signal);
        const read = await service.refreshDetail(windowId, docsPage, signal);
        expect(read.detail.state).toBe("observed");
        const archived = active.splice(1);
        await service.query(windowId, { version: 1 });
        if (event === "a sign-out") await service.revokeGithubDotCom();
        // Nothing is due yet, and no login left.
        else await service.refresh(windowId, opened, signal);
        active.push(...archived);
        clock.seconds = 60;
        await service.refresh(windowId, opened, signal);
        expect((await service.queryDetail(windowId, docsPage)).detail.state).toBe("empty");
      },
    );

    it("reads at once again after a pull request's own page found GitHub signed out", async () => {
      const githubProfile = { host: "github.com", login: "work" };
      for (const [own, staleReason] of [
        [{}, "disconnected"],
        [{ githubProfile }, "github-signed-out"],
      ] as const) {
        const { service, clock, asked } = openedFixture({
          projects: [{ ...twoProjects.projects[0]!, ...own }],
          detail: async () => ({ status: "unauthorized", signedOut: true }),
        });
        await service.refresh(windowId, opened, signal);
        await service.refreshDetail(windowId, detailQuery, signal);
        const signedOut = await service.query(windowId, { version: 1 });
        expect(signedOut.rows).toEqual([]);
        expect(signedOut.projectFreshness).toEqual([
          { projectId: projectA, freshness: { status: "stale", staleReason } },
        ]);
        asked();
        clock.seconds = 10;
        const view = await service.refresh(windowId, opened, signal);
        expect(asked(), staleReason).toEqual(["octant"]);
        expect(view.rows).toHaveLength(1);
      }
    });

    it("reads at once again after a list found GitHub signed out, however often it was opened since", async () => {
      const githubProfile = { host: "github.com", login: "work" };
      for (const own of [{}, { githubProfile }]) {
        let signedIn = true;
        const { service, clock } = openedFixture({
          projects: [{ ...twoProjects.projects[0]!, ...own }],
          list: async () =>
            signedIn ? { status: "ok", rows: [ghRow()] } : { status: "unauthorized" },
        });
        await service.refresh(windowId, opened, signal);
        signedIn = false;
        for (const seconds of [60, 120, 240]) {
          clock.seconds = seconds;
          expect((await service.refresh(windowId, opened, signal)).rows).toEqual([]);
        }
        signedIn = true;
        clock.seconds = 241;
        expect((await service.refresh(windowId, opened, signal)).rows).toHaveLength(1);
      }
    });

    it("looks a Project's two repositories up at once with its new login", async () => {
      let login = "personal";
      const { service, clock } = openedFixture({
        projectSource: {
          bootstrap: async () => ({
            active: [{ ...twoProjects.projects[0]!, githubProfile: { host: "github.com", login } }],
          }),
        },
        remotes: {
          "/repos/octant": [
            { ...remoteOf("octant")[0]!, name: "upstream" },
            { ...remoteOf("renamed")[0]!, name: "origin" },
          ],
        },
        baseRepository: async () => (login === "work" ? { nodeId: "R_octant" } : undefined),
      });
      expect((await service.refresh(windowId, opened, signal)).rows).toEqual([]);
      login = "work";
      clock.seconds = 5;
      expect((await service.refresh(windowId, opened, signal)).rows).toHaveLength(1);
    });

    it("tries a Project's new login at once, however often the one before it failed", async () => {
      const project = twoProjects.projects[0]!;
      let login = "personal";
      const { service, clock, asked } = openedFixture({
        projectSource: {
          bootstrap: async () => ({
            active: [{ ...project, githubProfile: { host: "github.com", login } }],
          }),
        },
        list: async () =>
          login === "work" ? { status: "ok", rows: [ghRow()] } : { status: "disconnected" },
      });
      for (const seconds of [0, 30, 90, 210, 450]) {
        clock.seconds = seconds;
        await service.refresh(windowId, opened, signal);
      }
      expect(asked()).toHaveLength(5);
      login = "work";
      clock.seconds = 455;
      const view = await service.refresh(windowId, opened, signal);
      expect(asked()).toEqual(["octant"]);
      expect(view.rows).toHaveLength(1);
    });

    it("says the list was cut until the Project that was cut is read again", async () => {
      let octant = 101;
      const { service, clock, asked } = openedFixture({
        ...twoProjects,
        list: async ({ name, limit }) => ({
          status: "ok",
          rows:
            name === "docs"
              ? []
              : Array.from({ length: Math.min(octant, limit) }, (_, index) =>
                  ghRow({ number: index + 1 }),
                ),
        }),
      });
      const cut = async (command: Parameters<typeof service.refresh>[1] = opened) => {
        const view = await service.refresh(windowId, command, signal);
        expect((await service.query(windowId, { version: 1 })).pullRequestsTruncated).toBe(
          view.pullRequestsTruncated,
        );
        return view.pullRequestsTruncated;
      };
      expect(await cut()).toBe(true);
      clock.seconds = 20;
      expect(await cut({ kind: "refresh-project", projectId: projectC })).toBe(true);
      asked();
      octant = 40;
      clock.seconds = 30;
      expect(await cut()).toBe(false);
      expect(asked()).toEqual(["octant"]);
    });
  });

  it("does not treat an untouched connected Project as an authoritative empty snapshot", async () => {
    const fixture = serviceFixture({
      projects: [
        codeProject({ id: projectA, name: "AuroraDocs", root: "/repos/aurora" }),
        codeProject({ id: projectC, name: "Divetools", root: "/repos/divetools" }),
      ],
      remotes: {
        "/repos/aurora": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/aurora.git",
            pushUrl: "https://github.com/octant/aurora.git",
          },
        ],
        "/repos/divetools": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/divetools.git",
            pushUrl: "https://github.com/octant/divetools.git",
          },
        ],
      },
      list: async (request) =>
        request.name === "aurora"
          ? { status: "ok", rows: [] }
          : { status: "ok", rows: [ghRow({ number: 98, title: "Divetools PR" })] },
    });

    const refreshed = await fixture.service.refresh(
      windowId,
      { kind: "refresh-project", projectId: projectA },
      new AbortController().signal,
    );

    expect(refreshed.freshness).toMatchObject({ status: "fresh" });
    expect(refreshed.rows).toEqual([]);
    expect(refreshed.projectFreshness).toEqual([
      {
        projectId: projectA,
        freshness: { status: "empty", lastSuccessfulRefreshAt: now },
      },
      { projectId: projectC, freshness: { status: "empty" } },
    ]);
    expect(fixture.listActive).toHaveBeenCalledTimes(1);
    expect(fixture.listActive).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "octant", name: "aurora" }),
      expect.any(AbortSignal),
    );
  });

  it("bounds the combined cache when one Project is refreshed", async () => {
    let selectedRefresh = false;
    const fixture = serviceFixture({
      projects: [
        codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
        codeProject({ id: projectC, name: "Docs", root: "/repos/docs" }),
      ],
      remotes: {
        "/repos/octant": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/octant.git",
            pushUrl: "https://github.com/octant/octant.git",
          },
        ],
        "/repos/docs": [
          {
            name: "origin",
            fetchUrl: "https://github.com/octant/docs.git",
            pushUrl: "https://github.com/octant/docs.git",
          },
        ],
      },
      list: async (request) => ({
        status: "ok",
        rows: Array.from(
          { length: selectedRefresh && request.name === "docs" ? 100 : 50 },
          (_, index) => ghRow({ number: index + 1, title: `${request.name} ${index + 1}` }),
        ),
      }),
    });

    await fixture.service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    selectedRefresh = true;
    const view = await fixture.service.refresh(
      windowId,
      { kind: "refresh-project", projectId: projectC },
      new AbortController().signal,
    );

    expect(view.rows).toHaveLength(100);
    expect(view.pullRequestsTruncated).toBe(true);
  });

  it("labels refresh when more than 25 connected repositories or 100 pull requests are present", async () => {
    const projects = Array.from({ length: 26 }, (_, index) =>
      codeProject({
        id: decodeProjectId(`10000000-0000-4000-8000-0000000000${String(index).padStart(2, "0")}`),
        name: `Repo ${index}`,
        root: `/repos/r${index}`,
      }),
    );
    const remotes = Object.fromEntries(
      projects.map((project, index) => [
        `/repos/r${index}`,
        [
          {
            name: "origin",
            fetchUrl: `https://github.com/octant/r${index}.git`,
            pushUrl: `https://github.com/octant/r${index}.git`,
          },
        ],
      ]),
    );
    const many = serviceFixture({
      projects,
      remotes,
      list: async () => ({ status: "ok", rows: [ghRow({ number: 1 })] }),
    });
    const truncatedRepos = await many.service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );
    expect(many.listActive).toHaveBeenCalledTimes(25);
    expect(truncatedRepos.repositoriesTruncated).toBe(true);
    expect(truncatedRepos.pullRequestsTruncated).toBe(false);

    const overflow = serviceFixture({
      list: async (request) => ({
        status: "ok",
        rows: Array.from({ length: request.limit }, (_, index) =>
          ghRow({ number: index + 1, title: `PR ${index + 1}` }),
        ),
      }),
    });
    const truncatedPrs = await overflow.service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );
    expect(truncatedPrs.rows).toHaveLength(100);
    expect(truncatedPrs.pullRequestsTruncated).toBe(true);
  });

  it("spends one pull-request read budget across every repository, not one budget each", async () => {
    const projects = Array.from({ length: 25 }, (_, index) =>
      codeProject({
        id: decodeProjectId(`10000000-0000-4000-8000-0000000000${String(index).padStart(2, "0")}`),
        name: `Repo ${index}`,
        root: `/repos/r${index}`,
      }),
    );
    const remotes = Object.fromEntries(
      projects.map((project, index) => [
        `/repos/r${index}`,
        [
          {
            name: "origin",
            fetchUrl: `https://github.com/octant/r${index}.git`,
            pushUrl: `https://github.com/octant/r${index}.git`,
          },
        ],
      ]),
    );
    let requestedRows = 0;
    const busy = serviceFixture({
      projects,
      remotes,
      list: async (request) => {
        requestedRows += request.limit;
        return {
          status: "ok",
          rows: Array.from({ length: request.limit }, (_, index) =>
            ghRow({ number: index + 1, title: `PR ${index + 1}` }),
          ),
        };
      },
    });

    const view = await busy.service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );

    expect(view.rows).toHaveLength(100);
    // Every repository is still contacted, so an unauthorized or rate-limited
    // one cannot hide behind the budget.
    expect(busy.listActive).toHaveBeenCalledTimes(25);
    // A per-repository budget asked for 25 * 101 rows to keep 100.
    expect(requestedRows).toBeLessThan(1000);
  });

  it("keeps the last authorized snapshot when GitHub rate-limits, times out, or returns malformed output", async () => {
    let next: ForgeActivePullRequestListResult = { status: "ok", rows: [ghRow()] };
    const { service } = serviceFixture({
      list: async () => next,
    });
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    next = { status: "rate-limited", retryAfterSeconds: 30 };
    const rateLimited = await service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );
    expect(rateLimited.rows).toHaveLength(1);
    expect(rateLimited.rows[0]?.title).toBe("List active pull requests");
    expect(rateLimited.freshness).toEqual({
      status: "stale",
      staleReason: "rate-limited",
      lastSuccessfulRefreshAt: now,
      retryAfter: "2026-08-22T08:00:30.000Z",
    });

    next = { status: "timeout" };
    expect(
      (await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal))
        .freshness,
    ).toMatchObject({
      status: "stale",
      staleReason: "timeout",
      lastSuccessfulRefreshAt: now,
    });

    next = { status: "malformed" };
    expect(
      (await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal))
        .freshness,
    ).toMatchObject({
      status: "stale",
      staleReason: "malformed",
    });

    next = { status: "disconnected" };
    const disconnected = await service.refresh(
      windowId,
      { kind: "refresh-all" },
      new AbortController().signal,
    );
    expect(disconnected.rows[0]?.title).toBe("List active pull requests");
    expect(disconnected.freshness.staleReason).toBe("disconnected");

    const cached = await service.query(windowId, { version: 1 });
    expect(cached.rows[0]?.title).toBe("List active pull requests");
    expect(cached.freshness.status).toBe("stale");
  });

  it("notifies the snapshot observer with the refreshed rows after a successful refresh", async () => {
    const observed: Array<ReadonlyArray<CodeProjectPullRequestRow>> = [];
    const { service } = serviceFixture({
      list: async () => ({ status: "ok", rows: [ghRow({ checks: "failing" })] }),
      onSnapshotRefreshed: (rows) => observed.push(rows),
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    expect(observed).toHaveLength(1);
    expect(observed[0]).toHaveLength(1);
    expect(observed[0]?.[0]).toMatchObject({
      number: 12,
      checks: "failing",
      linkedThreads: [{ threadId, title: "Manual refresh" }],
    });
  });

  it("notifies the snapshot observer when a cadence observation replaces the snapshot", async () => {
    const observed: Array<ReadonlyArray<CodeProjectPullRequestRow>> = [];
    const { service } = serviceFixture({
      list: async () => ({ status: "ok", rows: [ghRow({ checks: "failing" })] }),
      onSnapshotRefreshed: (rows) => observed.push(rows),
    });

    const outcome = await service.observeForCadence(
      windowId,
      projectA,
      new AbortController().signal,
    );

    expect(outcome).toEqual({ status: "fresh" });
    expect(observed).toHaveLength(1);
    expect(observed[0]?.[0]).toMatchObject({
      number: 12,
      checks: "failing",
      linkedThreads: [{ threadId, title: "Manual refresh" }],
    });
  });

  it("does not notify the snapshot observer when a refresh fails", async () => {
    const observed: Array<ReadonlyArray<CodeProjectPullRequestRow>> = [];
    const { service } = serviceFixture({
      list: async () => ({ status: "timeout" }),
      onSnapshotRefreshed: (rows) => observed.push(rows),
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);

    expect(observed).toHaveLength(0);
  });

  it("drops private pull-request facts when GitHub authority is revoked", async () => {
    const { service } = serviceFixture({});
    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    service.revokeGithub();

    const view = await service.query(windowId, { version: 1 });
    expect(view.rows).toEqual([]);
    expect(JSON.stringify(view)).not.toContain("List active pull requests");
    expect(JSON.stringify(view)).not.toContain("octocat");
    expect(JSON.stringify(view)).not.toContain("feature/manual-refresh");
    expect(view.freshness).toEqual({ status: "stale", staleReason: "disconnected" });
  });

  it("refuses to commit a refresh whose GitHub read finished after authority was revoked", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
    const path = join(root, "snapshot.json");
    try {
      const store = new CodeProjectPullRequestSnapshotStore(path);
      let releaseList = (): void => {};
      const listReached = new Promise<void>((resolve) => {
        releaseList = resolve;
      });
      let allowList = (): void => {};
      const listDeferred = new Promise<void>((resolve) => {
        allowList = resolve;
      });
      const { service } = serviceFixture({
        snapshotStore: store,
        list: async () => {
          releaseList();
          await listDeferred;
          return { status: "ok", rows: [ghRow()] } satisfies ForgeActivePullRequestListResult;
        },
      });

      const refreshing = service.refresh(
        windowId,
        { kind: "refresh-all" },
        new AbortController().signal,
      );
      await listReached;
      service.revokeGithub();
      allowList();
      const view = await refreshing;

      expect(view.rows).toEqual([]);
      expect(JSON.stringify(view)).not.toContain("List active pull requests");
      expect(view.freshness).toEqual({ status: "stale", staleReason: "disconnected" });
      expect(store.load()).toBeUndefined();
      expect(await service.query(windowId, { version: 1 })).toMatchObject({ rows: [] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps review requests from the same list read and does not ask GitHub again to group them", async () => {
    const { service, listActive } = serviceFixture({
      list: async () => ({
        status: "ok",
        rows: [ghRow({ reviewRequestedFrom: ["reviewer"] })],
      }),
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const callsAfterRefresh = listActive.mock.calls.length;
    const view = await service.query(windowId, { version: 1 });

    expect(view.rows[0]?.reviewRequestedFrom).toEqual(["reviewer"]);
    expect(listActive.mock.calls.length).toBe(callsAfterRefresh);
  });

  it("carries when each pull request was opened into the snapshot the page reads", async () => {
    const { service } = serviceFixture({
      list: async () => ({
        status: "ok",
        rows: [ghRow({ createdAt: "2026-08-01T09:30:00Z" }), ghRow({ number: 13 })],
      }),
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const view = await service.query(windowId, { version: 1 });

    expect(view.rows.find((row) => row.number === 12)?.createdAt).toBe("2026-08-01T09:30:00Z");
    expect(view.rows.find((row) => row.number === 13)).not.toHaveProperty("createdAt");
  });

  it("says which pull request comes from a fork and leaves a same-repository row as it was", async () => {
    const { service } = serviceFixture({
      list: async () => ({
        status: "ok",
        rows: [ghRow({ crossRepository: true }), ghRow({ number: 13 })],
      }),
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const view = await service.query(windowId, { version: 1 });

    expect(view.rows.find((row) => row.number === 12)?.crossRepository).toBe(true);
    expect(view.rows.find((row) => row.number === 13)).not.toHaveProperty("crossRepository");
  });

  it("keeps failing checks from the same list read and does not ask again for them", async () => {
    const { service, listActive } = serviceFixture({
      list: async () => ({
        status: "ok",
        rows: [
          ghRow({
            checks: "failing",
            failingChecks: [
              {
                name: "web tests",
                completedAt: "2026-08-22T07:40:00Z",
              },
            ],
          }),
        ],
      }),
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const callsAfterRefresh = listActive.mock.calls.length;
    const view = await service.query(windowId, { version: 1 });

    expect(view.rows[0]?.failingChecks).toEqual([
      {
        name: "web tests",
        completedAt: "2026-08-22T07:40:00Z",
      },
    ]);
    expect(listActive.mock.calls.length).toBe(callsAfterRefresh);
  });

  it("shows a remote window only the projects that window was granted", async () => {
    const remoteWindow = decodeWindowId("00000000-0000-4000-8000-000000000990");
    const granted = codeProject({ id: projectC, name: "Docs", root: "/repos/docs" });
    const hostProjects = [
      codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
      granted,
    ];
    const service = new CodeProjectPullRequestService({
      projects: {
        bootstrap: async (id) => ({
          active: String(id) === String(remoteWindow) ? [granted] : hostProjects,
        }),
      },
      remotes: {
        remotes: async (root) => [
          {
            name: "origin",
            fetchUrl:
              root === "/repos/docs"
                ? "https://github.com/octant/docs.git"
                : "https://github.com/octant/octant.git",
            pushUrl:
              root === "/repos/docs"
                ? "https://github.com/octant/docs.git"
                : "https://github.com/octant/octant.git",
          },
        ],
      },
      list: {
        listActive: async (request) => ({
          status: "ok",
          rows: [
            ghRow({
              number: request.name === "docs" ? 4 : 12,
              title: request.name,
              author: request.name === "docs" ? "remote-author" : "host-author",
            }),
          ],
        }),
      },
      detail: { observeReviewByIdentity: async () => ({ status: "unavailable" }) },
      threads: { list: async () => [] },
      clock: () => now,
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    const remote = await service.query(remoteWindow, { version: 1 });
    const host = await service.query(windowId, { version: 1 });

    expect(remote.projects.map((project) => project.projectName)).toEqual(["Docs"]);
    expect(remote.rows.map((row) => row.repositoryName)).toEqual(["docs"]);
    expect(remote.rows.some((row) => row.repositoryName === "octant")).toBe(false);
    expect(host.rows.map((row) => row.repositoryName).toSorted()).toEqual(["docs", "octant"]);
  });

  it("drops a Project's cached rows once that Project is no longer authorized", async () => {
    let active: ReadonlyArray<CodeProjectPullRequestAuthorizedProject> = [
      codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
      codeProject({ id: projectC, name: "Docs", root: "/repos/docs" }),
    ];
    const service = new CodeProjectPullRequestService({
      projects: { bootstrap: async () => ({ active }) },
      remotes: {
        remotes: async (root) =>
          root === "/repos/notes"
            ? []
            : [
                {
                  name: "origin",
                  fetchUrl:
                    root === "/repos/docs"
                      ? "https://github.com/octant/docs.git"
                      : "https://github.com/octant/octant.git",
                  pushUrl:
                    root === "/repos/docs"
                      ? "https://github.com/octant/docs.git"
                      : "https://github.com/octant/octant.git",
                },
              ],
      },
      list: {
        listActive: async (request) => ({
          status: "ok",
          rows: [ghRow({ number: request.name === "docs" ? 4 : 12, title: request.name })],
        }),
      },
      detail: { observeReviewByIdentity: async () => ({ status: "unavailable" }) },
      threads: { list: async () => [] },
      clock: () => now,
    });

    await service.refresh(windowId, { kind: "refresh-all" }, new AbortController().signal);
    active = [codeProject({ id: projectC, name: "Docs", root: "/repos/docs" })];
    const view = await service.query(windowId, { version: 1 });
    expect(view.projects.map((project) => project.projectName)).toEqual(["Docs"]);
    expect(view.rows.map((row) => row.repositoryName)).toEqual(["docs"]);
    expect(view.rows.some((row) => row.repositoryName === "octant")).toBe(false);
  });

  const detailQuery = {
    projectId: projectA,
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 12,
  } as const;

  const observedDetail = {
    status: "observed",
    freshness: "fresh",
    ambiguous: false,
    staleSections: [],
    pullRequest: {
      number: 12,
      url: "https://github.com/octant/octant/pull/12",
      title: "List active pull requests",
      state: "open",
      baseRepository: "octant/octant",
      baseBranch: "development",
      headRepository: "octant",
      headBranch: "feature/manual-refresh",
      headSha: "9".repeat(40),
      author: "octocat",
      matchesDeliveryBranch: false,
    },
    description: "Verified implementation.",
    diff: "diff --git a/x b/x\n",
    diffTruncated: false,
    commits: [{ oid: "a".repeat(40), messageHeadline: "feat: refresh", author: "octocat" }],
    files: [{ path: "apps/server/src/x.ts", additions: 5, deletions: 1 }],
    checks: [{ name: "web tests", state: "success" }],
    reviews: [{ author: "reviewer", state: "approved", body: "LGTM" }],
    comments: [{ author: "octocat", body: "Ready." }],
  } satisfies ForgePullRequestReviewResult;

  it("returns authorized detail from cache without invoking GitHub on query", async () => {
    const { service, observeReviewByIdentity } = serviceFixture({
      detail: async () => observedDetail,
    });

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);
    observeReviewByIdentity.mockClear();
    const view = await service.queryDetail(windowId, detailQuery);

    expect(observeReviewByIdentity).not.toHaveBeenCalled();
    expect(view.detail).toMatchObject({
      state: "observed",
      number: 12,
      description: "Verified implementation.",
      diff: "diff --git a/x b/x\n",
    });
    expect(view.linkedThreads).toEqual([{ threadId, title: "Manual refresh" }]);
    expect(view.freshness).toEqual({ status: "fresh", lastSuccessfulRefreshAt: now });
  });

  it("takes a pull request out of the list in every Project on its repository once its own read says it is merged", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
    try {
      const url = "https://github.com/octant/octant.git";
      const origin = [{ name: "origin", fetchUrl: url, pushUrl: url }];
      const open = () =>
        serviceFixture({
          snapshotStore: new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json")),
          projects: [
            codeProject({ id: projectA, name: "Octant", root: "/repos/octant" }),
            codeProject({ id: projectC, name: "Octant again", root: "/repos/again" }),
          ],
          remotes: { "/repos/octant": origin, "/repos/again": origin },
          list: async () => ({ status: "ok", rows: [ghRow(), ghRow({ number: 13 })] }),
          detail: async () => ({
            ...observedDetail,
            pullRequest: { ...observedDetail.pullRequest, state: "merged" },
          }),
        }).service;
      const service = open();
      const signal = new AbortController().signal;
      await service.refresh(windowId, { kind: "refresh-all" }, signal);
      const listed = async (from: CodeProjectPullRequestService) =>
        (await from.query(windowId, { version: 1 })).rows
          .map((row) => `${row.projectName} ${row.number}`)
          .sort();
      expect(await listed(service)).toHaveLength(4);

      await service.refreshDetail(windowId, detailQuery, signal);

      expect(await listed(service)).toEqual(["Octant 13", "Octant again 13"]);
      expect(await listed(open())).toEqual(["Octant 13", "Octant again 13"]);
      const held = (await service.boardSnapshot(windowId)).rows.filter((row) => row.number === 12);
      expect(held).toMatchObject([
        { projectName: "Octant", state: "merged" },
        { projectName: "Octant again", state: "merged" },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("records a merged delivery whose GitHub title exceeds the delivery limit", async () => {
    const recordDelivery = vi.fn();
    // 100 CJK characters are 300 UTF-8 bytes, past the contract's 256; the
    // observation must record the delivery with the title cut on a boundary
    // rather than dropping the whole record.
    const longTitle = "\u754C".repeat(100);
    const { service } = serviceFixture({
      recordDelivery,
      detail: async () =>
        ({
          ...observedDetail,
          pullRequest: {
            ...observedDetail.pullRequest,
            state: "merged",
            title: longTitle,
            // gh's real export drops the milliseconds the contract expects.
            mergedAt: "2026-08-22T08:00:00Z",
            mergedBy: "octocat",
          },
        }) satisfies ForgePullRequestReviewResult,
    });

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);

    expect(recordDelivery).toHaveBeenCalledTimes(1);
    expect(recordDelivery.mock.calls[0]?.[0]).toMatchObject({
      kind: "prs-merged",
      number: 12,
      occurredAt: "2026-08-22T08:00:00.000Z",
      title: "\u754C".repeat(85),
      mergedBy: "octocat",
    });
  });

  it("trims a delivery title cut to the byte limit before recording", async () => {
    const recordDelivery = vi.fn();
    const { service } = serviceFixture({
      recordDelivery,
      detail: async () =>
        ({
          ...observedDetail,
          pullRequest: {
            ...observedDetail.pullRequest,
            state: "merged",
            title: `${"a".repeat(255)} rest`,
            mergedAt: "2026-08-22T08:00:00Z",
            mergedBy: "octocat",
          },
        }) satisfies ForgePullRequestReviewResult,
    });

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);

    expect(recordDelivery).toHaveBeenCalledTimes(1);
    expect(recordDelivery.mock.calls[0]?.[0]).toMatchObject({
      kind: "prs-merged",
      title: "a".repeat(255),
    });
  });

  it("confirms each closing issue once and journals it for every linked thread", async () => {
    const recordDelivery = vi.fn();
    let inFlight = 0;
    let maxInFlight = 0;
    const observeIssueClosure = vi.fn(
      async (request: {
        readonly owner: string;
        readonly name: string;
        readonly issueNumber: number;
        readonly closerNumber: number;
      }) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 0));
        inFlight -= 1;
        return { closedAt: "2026-08-22T09:00:00Z", title: `Issue ${request.issueNumber}` };
      },
    );
    const witnesses = [
      "20000000-0000-4000-8000-000000000001",
      "20000000-0000-4000-8000-000000000002",
      "20000000-0000-4000-8000-000000000003",
    ].map(
      (id, index) =>
        ({
          threadId: id,
          projectId: String(projectA),
          title: `Witness ${index + 1}`,
          repository: { owner: "octant", name: "octant" },
          checkoutId: "30000000-0000-4000-8000-000000000001",
          deliveryBranch: "feature/manual-refresh",
          pullRequestNumbers: [],
        }) satisfies CheckoutProjectLinkedThreadFact,
    );
    const { service } = serviceFixture({
      recordDelivery,
      observeIssueClosure,
      threads: witnesses,
      detail: async () =>
        ({
          ...observedDetail,
          pullRequest: {
            ...observedDetail.pullRequest,
            state: "merged",
            mergedAt: "2026-08-22T08:00:00Z",
            mergedBy: "octocat",
            // The duplicate must not double the confirmation read.
            closingIssueNumbers: [101, 102, 101],
          },
        }) satisfies ForgePullRequestReviewResult,
    });

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);

    expect(observeIssueClosure).toHaveBeenCalledTimes(2);
    expect(observeIssueClosure.mock.calls.map(([request]) => request.issueNumber)).toEqual([
      101, 102,
    ]);
    // The confirmation reads stay inside the bounded GitHub fan-out.
    expect(maxInFlight).toBeLessThanOrEqual(4);
    const closures = recordDelivery.mock.calls.filter(
      ([delivery]) => delivery.kind === "issues-closed",
    );
    expect(closures).toHaveLength(6);
    expect(closures.map(([delivery]) => `${delivery.threadId}:${delivery.number}`).sort()).toEqual([
      "20000000-0000-4000-8000-000000000001:101",
      "20000000-0000-4000-8000-000000000001:102",
      "20000000-0000-4000-8000-000000000002:101",
      "20000000-0000-4000-8000-000000000002:102",
      "20000000-0000-4000-8000-000000000003:101",
      "20000000-0000-4000-8000-000000000003:102",
    ]);
  });

  it("records a merged delivery performed by a GitHub app actor", async () => {
    const recordDelivery = vi.fn();
    const { service } = serviceFixture({
      recordDelivery,
      detail: async () =>
        ({
          ...observedDetail,
          pullRequest: {
            ...observedDetail.pullRequest,
            state: "merged",
            mergedAt: "2026-08-22T08:00:00Z",
            mergedBy: "github-actions[bot]",
          },
        }) satisfies ForgePullRequestReviewResult,
    });

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);

    expect(recordDelivery).toHaveBeenCalledTimes(1);
    expect(recordDelivery.mock.calls[0]?.[0]).toMatchObject({
      kind: "prs-merged",
      mergedBy: "github-actions[bot]",
    });
  });

  it.each(["not a login", "octocat[bot", "octocat[bot][bot]", "[bot]octocat"])(
    "skips the delivery when the merger login is not a GitHub actor (%s)",
    async (mergedBy) => {
      const recordDelivery = vi.fn();
      const { service } = serviceFixture({
        recordDelivery,
        detail: async () =>
          ({
            ...observedDetail,
            pullRequest: {
              ...observedDetail.pullRequest,
              state: "merged",
              mergedAt: "2026-08-22T08:00:00Z",
              mergedBy,
            },
          }) satisfies ForgePullRequestReviewResult,
      });

      await service.refreshDetail(windowId, detailQuery, new AbortController().signal);

      expect(recordDelivery).not.toHaveBeenCalled();
    },
  );

  it("keeps the last authorized detail when refresh fails", async () => {
    let next: ForgePullRequestReviewResult = observedDetail;
    const { service } = serviceFixture({
      detail: async () => next,
    });

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);
    next = { status: "unavailable" };
    const view = await service.refreshDetail(windowId, detailQuery, new AbortController().signal);

    expect(view.detail).toMatchObject({ state: "observed", title: "List active pull requests" });
    expect(view.freshness).toEqual({
      status: "stale",
      staleReason: "refresh-failed",
      lastSuccessfulRefreshAt: now,
    });
  });

  it("keeps the last authorized detail when an identity observation is partial", async () => {
    let next: ForgePullRequestReviewResult = observedDetail;
    const { service } = serviceFixture({ detail: async () => next });

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);
    next = {
      ...observedDetail,
      freshness: "stale",
      ambiguous: true,
      staleSections: ["description", "checks"],
      pullRequest: {
        ...observedDetail.pullRequest,
        title: "",
        baseBranch: "",
        headBranch: "",
      },
    };
    const view = await service.refreshDetail(windowId, detailQuery, new AbortController().signal);

    expect(view.detail).toMatchObject({ state: "observed", title: "List active pull requests" });
    expect(view.freshness).toMatchObject({ status: "stale", staleReason: "refresh-failed" });
  });

  it("drops cached detail when GitHub authority is revoked", async () => {
    const { service } = serviceFixture({
      detail: async () => observedDetail,
    });
    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);
    service.revokeGithub();

    const view = await service.queryDetail(windowId, detailQuery);
    expect(view.detail).toEqual({ state: "unavailable" });
    expect(JSON.stringify(view)).not.toContain("Verified implementation.");
    expect(view.freshness).toEqual({ status: "stale", staleReason: "disconnected" });
  });

  it("drops only the signed-out Project's private reads when detail refresh discovers sign-out first", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-pull-requests-"));
    try {
      const snapshotStore = new CodeProjectPullRequestSnapshotStore(join(root, "snapshot.json"));
      let next: ForgePullRequestReviewResult = observedDetail;
      const open = () =>
        serviceFixture({
          snapshotStore,
          projects: [pinnedProject, otherProject],
          list: async ({ name }) => ({
            status: "ok",
            rows: [ghRow({ url: `https://github.com/octant/${name}/pull/12` })],
          }),
          detail: async () => next,
        }).service;
      const service = open();
      const signal = new AbortController().signal;
      await service.refresh(windowId, { kind: "refresh-all" }, signal);
      expect((await service.refreshDetail(windowId, detailQuery, signal)).detail).toMatchObject({
        state: "observed",
        diff: observedDetail.diff,
      });
      expect((await service.navigationSnapshot(windowId)).rows).toHaveLength(2);
      next = { status: "unauthorized", signedOut: true };
      const refreshed = await service.refreshDetail(windowId, detailQuery, signal);
      expect(refreshed.detail).toEqual({ state: "unavailable" });
      expect(refreshed.freshness).toEqual({ status: "stale", staleReason: "github-signed-out" });
      expect((await service.queryDetail(windowId, detailQuery)).detail).toEqual({
        state: "unavailable",
      });
      expect(service.observedAuthor(detailQuery)).toBeUndefined();
      expect(service.connectionRevoked("github.com", projectA)).toBe(true);
      expect(service.connectionRevoked("github.com", projectB)).toBe(false);
      expect((await service.navigationSnapshot(windowId)).rows.map((row) => row.projectId)).toEqual(
        [projectB],
      );
      const view = await service.query(windowId, { version: 1 });
      expect(
        view.projectFreshness?.find((entry) => entry.projectId === projectA)?.freshness,
      ).toMatchObject({ status: "stale", staleReason: "github-signed-out" });
      expect(
        (await open().query(windowId, { version: 1 })).rows.map((row) => row.projectId),
      ).toEqual([projectB]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("discards an in-flight private diff when a different login reads the Project", async () => {
    const project = codeProject({ id: projectA, name: "Octant", root: "/repos/octant" });
    let login = "work";
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<ForgePullRequestReviewResult>();
    const { service } = serviceFixture({
      projectSource: {
        bootstrap: async () => ({
          active: [{ ...project, githubProfile: { host: "github.com", login } }],
        }),
      },
      detail: async () => {
        started.resolve();
        return finish.promise;
      },
    });
    const pending = service.refreshDetail(windowId, detailQuery, new AbortController().signal);
    await started.promise;
    login = "personal";
    expect((await service.queryDetail(windowId, detailQuery)).detail.state).toBe("empty");
    finish.resolve(observedDetail);
    expect((await pending).detail.state).not.toBe("observed");
    expect((await service.queryDetail(windowId, detailQuery)).detail.state).toBe("empty");
    expect(service.observedAuthor(detailQuery)).toBeUndefined();
  });

  it("forgets navigation and in-flight cached detail immediately when the login is cleared", async () => {
    const project = codeProject({ id: projectA, name: "Octant", root: "/repos/octant" });
    let selected = true;
    let changed:
      | Parameters<NonNullable<CodeProjectPullRequestProjectSource["onGithubProfileChanged"]>>[0]
      | undefined;
    const { service, listThreads } = serviceFixture({
      projectSource: {
        bootstrap: async () => ({
          active: [
            selected
              ? { ...project, githubProfile: { host: "github.com", login: "work" } }
              : project,
          ],
        }),
        onGithubProfileChanged(listener) {
          changed = listener;
          return () => {
            changed = undefined;
          };
        },
      },
      detail: async () => observedDetail,
    });
    const signal = new AbortController().signal;
    await service.refresh(windowId, { kind: "refresh-all" }, signal);
    await service.refreshDetail(windowId, detailQuery, signal);
    expect((await service.navigationSnapshot(windowId)).rows).toHaveLength(1);
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    listThreads.mockImplementationOnce(async () => {
      started.resolve();
      await resume.promise;
      return [];
    });
    const pending = service.queryDetail(windowId, detailQuery);
    await started.promise;
    selected = false;
    changed?.(projectA, undefined);
    resume.resolve();
    expect((await pending).detail.state).toBe("unavailable");
    expect((await service.navigationSnapshot(windowId)).rows).toEqual([]);
  });

  it("reports the observed pull request author and returns undefined when unobserved or revoked", async () => {
    const { service } = serviceFixture({
      detail: async () => observedDetail,
    });
    expect(service.observedAuthor(detailQuery)).toBeUndefined();

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);
    expect(service.observedAuthor(detailQuery)).toBe("octocat");

    service.revokeGithub();
    expect(service.observedAuthor(detailQuery)).toBeUndefined();
  });

  it("reads the signed-in viewer login from the pull request detail port and fails closed when unavailable", async () => {
    const observeViewerLogin = vi.fn(async () => "  henrik  ");
    const { service } = serviceFixture({ observeViewerLogin });
    // Before the Project's host is resolved, no host is asked.
    expect(
      await service.observeViewerLogin(projectA, new AbortController().signal),
    ).toBeUndefined();
    await service.resolveRepositoryHost(projectA);
    expect(await service.observeViewerLogin(projectA, new AbortController().signal)).toBe("henrik");

    const aborted = new AbortController();
    aborted.abort();
    expect(await service.observeViewerLogin(projectA, aborted.signal)).toBeUndefined();

    service.revokeGithub();
    expect(
      await service.observeViewerLogin(projectA, new AbortController().signal),
    ).toBeUndefined();
    expect(observeViewerLogin).toHaveBeenCalledTimes(1);

    const absent = serviceFixture({});
    expect(
      await absent.service.observeViewerLogin(projectA, new AbortController().signal),
    ).toBeUndefined();

    const throwing = serviceFixture({
      observeViewerLogin: async () => {
        throw new Error("gh failed");
      },
    });
    expect(
      await throwing.service.observeViewerLogin(projectA, new AbortController().signal),
    ).toBeUndefined();
  });

  it("does not re-read every Project's remotes to open a pull request", async () => {
    const remoteLookup = vi.fn(async (root: string) =>
      root === "/repo-a"
        ? [
            {
              name: "origin",
              fetchUrl: "https://github.com/octant/octant.git",
              pushUrl: "https://github.com/octant/octant.git",
            },
          ]
        : [
            {
              name: "origin",
              fetchUrl: "https://github.com/octant/other.git",
              pushUrl: "https://github.com/octant/other.git",
            },
          ],
    );
    const { service } = serviceFixture({
      projects: [
        codeProject({ id: projectA, name: "Octant", root: "/repo-a" }),
        codeProject({ id: projectB, name: "Other", root: "/repo-b" }),
      ],
      remoteLookup,
      detail: async () => observedDetail,
    });

    await service.queryDetail(windowId, detailQuery);
    expect(remoteLookup).toHaveBeenCalledWith("/repo-a");
    expect(remoteLookup).not.toHaveBeenCalledWith("/repo-b");
    expect(remoteLookup).toHaveBeenCalledTimes(1);

    await service.refreshDetail(windowId, detailQuery, new AbortController().signal);
    expect(remoteLookup).not.toHaveBeenCalledWith("/repo-b");
    expect(remoteLookup).toHaveBeenCalledTimes(1);
  });
});
