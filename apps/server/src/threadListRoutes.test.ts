import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeThreadBoardPullRequestSummaries,
  decodeWindowId,
  GlobalSequence,
  UtcTimestamp,
} from "@octant/contracts";
import { Schema } from "effect";
import type { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import {
  THREAD_LIST_PAGE_SIZE,
  THREAD_LIST_SETTLED_NEWEST,
  type ThreadListPage,
  type ThreadListRow,
} from "@octant/contracts/thread-list";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { describe, expect, it } from "vitest";
import {
  AGENT_ACCESS_ORIGIN,
  createRemoteDevicePrincipal,
  type ClientPrincipal,
} from "./clientPrincipal";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import {
  pageThreadList,
  ThreadListService,
  type ThreadListSources,
} from "./threadList/threadListService";
import { createThreadListRouteHandler } from "./threadListRoutes";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000a01");
const NOW = Date.parse("2026-12-13T12:00:00.000Z");
const HOUR = 3_600_000;

type Mode = ThreadRoute;
const MODES: ReadonlyArray<Mode> = ["chat", "work", "code"];

interface Seed {
  readonly id: string;
  readonly title?: string;
  readonly mode: Mode;
  readonly lifecycle: "active" | "archived";
  readonly updatedAt: UtcTimestamp;
  readonly completedAt?: UtcTimestamp;
  readonly autoSettle?: ThreadListRow["autoSettle"];
  readonly settledBy?: ThreadListRow["settledBy"];
  readonly markedDoneAt?: UtcTimestamp;
  readonly completionConfirmed?: boolean;
  readonly snoozeUntil?: UtcTimestamp;
  readonly quietUpdate?: { readonly at: UtcTimestamp; readonly activityAt: UtcTimestamp };
  readonly settledFrom?: { readonly at: UtcTimestamp; readonly activityAt: UtcTimestamp };
  /** A checkout thread's last turn as its activity entry lists it, a folder thread's as its runtime row does. */
  readonly lastTurnAt?: UtcTimestamp;
  readonly executing?: boolean;
  readonly awaitingInput?: boolean;
  readonly failed?: boolean;
  readonly coordinator?: boolean;
  readonly directorThreadId?: string;
  readonly routineBackgroundOnly?: true;
  readonly notableLastSequence?: number;
  readonly toolsOff?: true;
  readonly pinned?: boolean;
  readonly withPullRequest?: boolean;
}

const linkedPullRequest = {
  kind: "linked",
  freshness: "fresh",
  number: 42,
  url: "https://github.com/example/project/pull/42",
  baseRepository: "example/project",
  baseBranch: "main",
  headBranch: "feat",
  state: "open",
  matchesDeliveryBranch: true,
} as const;
const pullRequestSummaries = decodeThreadBoardPullRequestSummaries({
  items: [
    {
      identity: {
        projectId: "00000000-0000-4000-8000-000000000a02",
        repositoryOwner: "example",
        repositoryName: "project",
        number: 42,
      },
      title: "A change",
      state: "open",
      checks: "passing",
      review: "approved",
      mergeability: "mergeable",
      freshness: "fresh",
      readyToMerge: true,
    },
  ],
  hiddenCount: 0,
});

/** Indexes 52 to 99 and 100 to 5,899 are settled. */
const SETTLED = 5_848;

const sequence = Schema.decodeSync(GlobalSequence);
const decodeUtcTimestamp = Schema.decodeSync(UtcTimestamp);
const iso = (ms: number) => decodeUtcTimestamp(new Date(ms).toISOString());

/**
 * 6,000 threads: 40 active, 10 snoozed, a settled thread that runs and one that
 * waits, 5,848 settled one hour apart, and 100 archived.
 */
function seedSixThousand(): ReadonlyArray<Seed> {
  const seeds: Seed[] = [];
  for (let index = 0; index < 6_000; index += 1) {
    const mode = MODES[index % 3] ?? "chat";
    const id = `${mode}-${index}`;
    const updatedAt = iso(NOW - index * 1_000);
    if (index < 40) seeds.push({ id, mode, lifecycle: "active", updatedAt });
    else if (index < 50) {
      seeds.push({ id, mode, lifecycle: "active", updatedAt, snoozeUntil: iso(NOW + 30 * HOUR) });
    } else if (index === 50) {
      seeds.push({
        id,
        mode,
        lifecycle: "active",
        updatedAt,
        completedAt: iso(NOW - 400 * HOUR),
        executing: true,
      });
    } else if (index === 51) {
      seeds.push({
        id,
        mode,
        lifecycle: "active",
        updatedAt,
        completedAt: iso(NOW - 401 * HOUR),
        awaitingInput: true,
      });
    } else if (index >= 5_900) seeds.push({ id, mode, lifecycle: "archived", updatedAt });
    else
      seeds.push({
        id,
        mode,
        lifecycle: "active",
        updatedAt,
        completedAt: iso(NOW - (index - 100) * HOUR - 60_000),
      });
  }
  return seeds;
}

function sourcesFor(seeds: ReadonlyArray<Seed>, board?: "fails"): ThreadListSources {
  const ofMode = (mode: Mode) => seeds.filter((seed) => seed.mode === mode);
  const thread = (seed: Seed) => ({
    id: seed.id,
    title: seed.title ?? `Thread ${seed.id}`,
    lifecycle: seed.lifecycle,
    updatedAt: seed.updatedAt,
    version: 4,
    providerInstanceId: "provider-1",
    ...(seed.pinned === undefined ? {} : { pinned: seed.pinned }),
    ...(seed.toolsOff ? { toolsOff: true as const } : {}),
    ...(seed.completedAt === undefined ? {} : { completedAt: seed.completedAt }),
    autoSettle: seed.autoSettle,
    settledBy: seed.settledBy,
    markedDoneAt: seed.markedDoneAt,
    completionConfirmed: seed.completionConfirmed,
    ...(seed.snoozeUntil === undefined
      ? {}
      : { snooze: { until: seed.snoozeUntil, at: seed.updatedAt } }),
    ...(seed.quietUpdate === undefined ? {} : { quietUpdate: seed.quietUpdate }),
    ...(seed.settledFrom === undefined ? {} : { settledFrom: seed.settledFrom }),
    ...(seed.directorThreadId === undefined
      ? {}
      : { coordinatorDirection: { coordinatorThreadId: seed.directorThreadId } }),
  });
  const runtime = (seed: Seed) => ({
    threadId: seed.id,
    executing: seed.executing === true,
    ...(seed.executing
      ? { turnStartedAt: iso(NOW - HOUR), turnProgress: { completed: 2, total: 4 } }
      : {}),
    ...(seed.awaitingInput === true
      ? { awaitingInput: true as const, awaitingKind: "approval" as const }
      : {}),
    ...(seed.failed === true ? { latestTurnFailed: true as const } : {}),
    ...(seed.routineBackgroundOnly === true ? { routineBackgroundOnly: true as const } : {}),
    ...(seed.notableLastSequence === undefined
      ? {}
      : { notableLastSequence: sequence(seed.notableLastSequence) }),
  });
  const chatSeeds = ofMode("chat");
  const inSlice = chatSeeds.filter((seed) => seed.lifecycle === "active").slice(0, 1_000);
  return {
    now: () => NOW,
    chat: {
      listSearchableThreads: () => chatSeeds.map(thread),
      navigation: () => ({
        threads: inSlice.map((seed) => ({
          ...runtime(seed),
          id: seed.id,
          lastSequence: sequence(9),
        })),
      }),
      navigationRows: () =>
        chatSeeds
          .filter((seed) => seed.lifecycle === "active")
          .map((seed) => ({ ...runtime(seed), id: seed.id, lastSequence: sequence(9) })),
    },
    work: {
      listSearchableThreads: () => ofMode("work").map(thread),
      navigation: async () => ({
        threads: ofMode("work")
          .filter((seed) => seed.lifecycle !== "archived")
          .map(thread),
        runtime: ofMode("work").map((seed) => ({
          ...runtime(seed),
          ...(seed.lastTurnAt === undefined ? {} : { lastTurnAt: seed.lastTurnAt }),
        })),
        coordinatorThreadIds: ofMode("work")
          .filter((seed) => seed.coordinator)
          .map((seed) => seed.id),
      }),
    },
    code: {
      listSearchableThreads: () => ofMode("code").map(thread),
      navigation: async () => ({
        threads: ofMode("code")
          .filter((seed) => seed.lifecycle !== "archived")
          .map(thread),
        runtime: ofMode("code").map(runtime),
        activity: ofMode("code").map((seed) => ({
          threadId: seed.id,
          lastSequence: sequence(7),
          ...(seed.lastTurnAt === undefined ? {} : { lastTurnAt: seed.lastTurnAt }),
        })),
        plannerThreadIds: ofMode("code")
          .filter((seed) => seed.coordinator)
          .map((seed) => seed.id),
      }),
      queryBoard: async () => {
        if (board === "fails") throw new Error("board unavailable");
        return {
          cards: ofMode("code").map((seed) => ({
            threadId: seed.id,
            projectId: "project-1",
            reviewState: { freshness: "fresh", state: "approved" as const },
            worktree: {
              kind: "available" as const,
              head: { kind: "branch" as const, name: "feat" },
            },
            pullRequestSummaries: seed.withPullRequest
              ? pullRequestSummaries
              : { items: [], hiddenCount: 0 },
            linkedPullRequest: seed.withPullRequest
              ? linkedPullRequest
              : { kind: "none" as const, freshness: "fresh" as const },
          })),
        };
      },
    },
  };
}

function route(
  seeds: ReadonlyArray<Seed>,
  board?: "fails",
  readPositions?: (mode: Mode) => ReadonlyMap<string, ThreadReadState>,
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  return createThreadListRouteHandler({
    service: new ThreadListService(sourcesFor(seeds, board)),
    windowAuthorityStore: store,
    now: () => 1,
    ...(readPositions === undefined ? {} : { readPositions }),
  });
}

function localRequest(search = ""): Request {
  return new Request(`http://127.0.0.1/api/thread-list${search}`, {
    headers: { "x-octant-window-capability": capability },
  });
}

function deviceRequest(principal: ClientPrincipal, search = ""): Request {
  const request = new Request(`http://127.0.0.1/api/thread-list${search}`);
  bindPrincipalRouteContext(request, {
    principal,
    scopeId: decodeWindowId("22222222-2222-4222-8222-222222222222"),
  });
  return request;
}

function device(input: {
  readonly admittedBy?: "host-person";
  readonly accessLevel?: "read-only";
  readonly origin?: string;
}): ClientPrincipal {
  return createRemoteDevicePrincipal({
    hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
    deviceId: "22222222-2222-4222-8222-222222222222" as DeviceId,
    credentialGeneration: 1,
    origin: input.origin ?? "https://octant.example",
    protocolVersion: 1,
    capabilityDigest: "b".repeat(64),
    sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
    ...(input.admittedBy === undefined ? {} : { admittedBy: input.admittedBy }),
    ...(input.accessLevel === undefined ? {} : { accessLevel: input.accessLevel }),
  });
}

async function read(response: Response | undefined): Promise<ThreadListPage> {
  expect(response?.status).toBe(200);
  return (await response?.json()) as ThreadListPage;
}

const keys = (page: ThreadListPage) => page.rows.map((row) => `${row.mode}:${row.threadId}`);

describe("thread list", () => {
  it("names the coordinator a person put a thread under, and calls the thread no worker", async () => {
    const row = { mode: "code", lifecycle: "active", updatedAt: iso(NOW) } as const;
    const page = await read(
      await route([
        { ...row, id: "lead", coordinator: true },
        { ...row, id: "put", directorThreadId: "lead" },
      ])(localRequest()),
    );
    const put = page.rows.find(({ threadId }) => threadId === "put");
    expect(put?.directorThreadId).toBe("lead");
    expect(put).not.toHaveProperty("coordinatorThreadId");
  });

  it("sends one changed row, with a complete replacement across restarts and scopes", async () => {
    const row = { mode: "code", lifecycle: "active", updatedAt: iso(NOW) } as const;
    const changed = { ...row, id: "one", title: "Earlier" };
    const seeds = [changed, { ...row, id: "two" }];
    const handler = route(seeds);
    const legacy = await handler(localRequest());
    expect(legacy?.headers.get("x-octant-list-changes")).toBe("1");
    expect((await read(legacy)).rows).toHaveLength(2);
    const first = (await (await handler(localRequest("?changes=start")))?.json()) as {
      readonly cursor: string;
    };
    expect(first).toMatchObject({ kind: "full", value: { rows: expect.any(Array) } });
    const search = `?changes=${first.cursor}`;
    changed.title = "New turn";
    for (const response of [
      await route(seeds)(localRequest(search)),
      await handler(localRequest(search + "&modes=code")),
      await handler(deviceRequest(device({ admittedBy: "host-person" }), search)),
    ]) {
      expect(await response?.json()).toMatchObject({
        kind: "full",
        value: { rows: expect.any(Array) },
      });
    }
    expect(
      (
        await handler(
          deviceRequest(device({ admittedBy: "host-person", accessLevel: "read-only" }), search),
        )
      )?.status,
    ).toBe(403);
    expect(await (await handler(localRequest(search)))?.json()).toMatchObject({
      kind: "delta",
      base: first.cursor,
      value: { rows: [{ threadId: "one", title: "New turn" }] },
    });
    for (const bad of [
      "?changes=x",
      "?changes=start&changes=start",
      "?shelf=settled&changes=start",
      "?shelf=archived&changes=start",
    ]) {
      expect((await handler(localRequest(bad)))?.status).toBe(400);
    }
  });

  it("sends Reopen only for unsettled legacy marks and preserves the person's settle settings", async () => {
    const active = { lifecycle: "active", updatedAt: iso(NOW) } as const;
    const handler = route([
      { ...active, mode: "code", id: "ordinary", withPullRequest: true },
      { ...active, mode: "code", id: "marked", markedDoneAt: iso(NOW) },
      { ...active, mode: "work", id: "confirmed", completionConfirmed: true, autoSettle: "never" },
      {
        ...active,
        mode: "work",
        id: "settled",
        completionConfirmed: true,
        completedAt: iso(NOW),
        settledBy: "marked-done",
      },
    ]);
    const page = await read(await handler(deviceRequest(device({ admittedBy: "host-person" }))));
    const rows = new Map(page.rows.map((row) => [row.threadId, row]));
    expect(rows.get("marked")).toMatchObject({ legacyDone: true });
    expect(rows.get("confirmed")).toMatchObject({ legacyDone: true, autoSettle: "never" });
    expect(rows.get("ordinary")).not.toHaveProperty("legacyDone");
    expect(rows.get("settled")).not.toHaveProperty("legacyDone");
    expect(rows.get("settled")?.settledBy).toBe("marked-done");
  });

  it("keeps Tools off on the paired phone's current and archived Chat rows", async () => {
    const chat = { mode: "chat", lifecycle: "active", updatedAt: iso(NOW) } as const;
    const handler = route([
      { ...chat, id: "ordinary" },
      { ...chat, id: "restricted", toolsOff: true },
      { ...chat, id: "older", lifecycle: "archived", toolsOff: true },
    ]);
    const phone = device({ admittedBy: "host-person" });
    const current = await read(await handler(deviceRequest(phone)));
    expect(current.rows.find((row) => row.threadId === "ordinary")).not.toHaveProperty("toolsOff");
    expect(current.rows.find((row) => row.threadId === "restricted")?.toolsOff).toBe(true);
    const archive = await read(await handler(deviceRequest(phone, "?shelf=archived")));
    expect(archive.rows).toMatchObject([{ threadId: "older", toolsOff: true }]);
  });

  it("lists every active and snoozed thread, the newest 300 settled, and a cursor for the rest, never an archived thread", async () => {
    const page = await read(await route(seedSixThousand())(localRequest()));
    expect(page.shelf).toBe("current");
    expect(page.rows.some((row) => row.lifecycle === "archived")).toBe(false);
    const settled = page.rows.filter((row) => row.completedAt !== undefined);
    // 300 newest settled, and the running and waiting settled threads count as current instead.
    expect(
      settled.filter((row) => row.executing !== true && row.awaitingInput !== true),
    ).toHaveLength(300);
    expect(page.rows).toHaveLength(40 + 10 + 2 + 300);
    expect(page.olderSettled?.count).toBe(SETTLED - 300);
    expect(page.truncated).toBeUndefined();
    expect(page.rows.find((row) => row.executing)).toMatchObject({
      turnStartedAt: iso(NOW - HOUR),
      turnProgress: { completed: 2, total: 4 },
    });
    expect(page.rows.find((row) => row.awaitingInput)?.awaitingKind).toBe("approval");
  });

  it("reads the Chat navigation rows once however many unsettled Chats lie past the navigation slice", async () => {
    const seeds: Seed[] = Array.from({ length: 1_500 }, (_, index) => ({
      id: `chat-${index}`,
      mode: "chat" as const,
      lifecycle: "active" as const,
      updatedAt: iso(NOW - index * 1_000),
    }));
    const sources = sourcesFor(seeds);
    const reads: string[] = [];
    const navigationRows = sources.chat.navigationRows;
    const counted: ThreadListSources = {
      ...sources,
      chat: {
        ...sources.chat,
        navigation: () => {
          reads.push("bounded");
          return sources.chat.navigation();
        },
        navigationRows: () => {
          reads.push("all");
          return navigationRows();
        },
      },
    };
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const handler = createThreadListRouteHandler({
      service: new ThreadListService(counted),
      windowAuthorityStore: store,
      now: () => 1,
    });
    const page = await read(await handler(localRequest()));
    expect(page.rows).toHaveLength(1_500);
    expect(reads).toEqual(["all"]);
    expect(page.rows.at(-1)?.lastSequence).toBe(9);
  });

  it("keeps the Chat runtime cutoff for older settled rows and skips runtime for Archive", async () => {
    const active = { mode: "chat", lifecycle: "active", updatedAt: iso(NOW) } as const;
    const seeds: Seed[] = [
      { ...active, id: "archived", lifecycle: "archived" },
      ...Array.from({ length: 1_000 }, (_, i) => ({ ...active, id: String(i) })),
      { ...active, id: "older", completedAt: iso(NOW - HOUR) },
    ];
    const sources = sourcesFor(seeds);
    const reads: string[] = [];
    const service = new ThreadListService({
      ...sources,
      chat: {
        ...sources.chat,
        navigation: () => {
          reads.push("bounded");
          return sources.chat.navigation();
        },
        navigationRows: () => {
          reads.push("all");
          return sources.chat.navigationRows();
        },
      },
    });
    const modes = ["chat"] as const;
    const archive = await service.read(windowId, { shelf: "archived", modes });
    expect(archive.rows.map((row) => row.threadId)).toEqual(["archived"]);
    expect(reads).toEqual([]);
    const bounded = await service.read(windowId, { shelf: "current", modes });
    expect(bounded.rows.at(-1)?.lastSequence).toBeUndefined();
    expect(reads).toEqual(["bounded"]);
    const expanded = await new ThreadListService(
      sourcesFor([...seeds, { ...active, id: "later", snoozeUntil: iso(NOW + HOUR) }]),
    ).read(windowId, { shelf: "current", modes });
    expect(expanded.rows.find((row) => row.threadId === "older")?.lastSequence).toBeUndefined();
    expect(expanded.rows.find((row) => row.threadId === "later")?.lastSequence).toBe(9);
  });

  it("holds every thread settled in the last 48 hours even when more than 300 are", async () => {
    const seeds: Seed[] = Array.from({ length: 500 }, (_, index) => ({
      id: `code-${index}`,
      mode: "code" as const,
      lifecycle: "active" as const,
      updatedAt: iso(NOW - index * 60_000),
      completedAt: iso(NOW - index * 60_000),
    }));
    const page = await read(await route(seeds)(localRequest()));
    expect(page.rows).toHaveLength(500);
    expect(page.olderSettled).toBeUndefined();
  });

  it("lists a settled thread that is running or waiting with the current threads", async () => {
    const page = await read(await route(seedSixThousand())(localRequest()));
    expect(page.rows.find((row) => row.executing === true)?.completedAt).toBeDefined();
    expect(page.rows.find((row) => row.awaitingInput === true)?.completedAt).toBeDefined();
  });

  it("pages older settled threads from the cursor without repeating or skipping one", async () => {
    const handler = route(seedSixThousand());
    const first = await read(await handler(localRequest()));
    const seen = new Set(keys(first));
    let before = first.olderSettled?.before;
    let pages = 0;
    let total = 0;
    while (before !== undefined) {
      const page = await read(
        await handler(localRequest(`?shelf=settled&before=${encodeURIComponent(before)}`)),
      );
      expect(page.shelf).toBe("settled");
      expect(page.rows.length).toBeLessThanOrEqual(300);
      for (const key of keys(page)) {
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
      total += page.rows.length;
      before = page.next?.before;
      pages += 1;
    }
    expect(total).toBe(SETTLED - 300);
    expect(pages).toBe(Math.ceil((SETTLED - 300) / 300));
  });

  it("keeps identities, read positions and coordinator filters across a tied page boundary", async () => {
    const newer: Seed[] = Array.from({ length: THREAD_LIST_SETTLED_NEWEST - 1 }, (_, index) => ({
      id: `newer-${index}`,
      mode: "work",
      lifecycle: "active",
      updatedAt: iso(NOW - 60 * HOUR),
      completedAt: iso(NOW - 60 * HOUR),
    }));
    const tied = MODES.map((mode): Seed => ({
      id: "same",
      mode,
      coordinator: mode !== "chat",
      lifecycle: "active",
      updatedAt: iso(NOW - 61 * HOUR),
      completedAt: iso(NOW - 61 * HOUR),
    }));
    const handler = route(
      [...newer, ...tied],
      undefined,
      (mode) =>
        new Map([
          ["same", { readThrough: MODES.indexOf(mode) + 1, markedUnread: mode === "work" }],
        ]),
    );
    const phone = device({ admittedBy: "host-person" });
    for (const request of [localRequest, (query = "") => deviceRequest(phone, query)]) {
      const first = await read(await handler(request()));
      const boundary = first.olderSettled;
      if (!boundary) throw new Error("Expected the tied rows to span two pages");
      expect(boundary.count).toBe(2);
      const rest = await read(await handler(request(`?shelf=settled&before=${boundary.before}`)));
      expect(rest.next).toBeUndefined();
      const same = [...first.rows, ...rest.rows].filter((row) => row.threadId === "same");
      expect(same).toMatchObject([
        { mode: "chat", readThrough: 1 },
        { mode: "work", readThrough: 2, markedUnread: true, coordinator: true },
        { mode: "code", readThrough: 3, coordinator: true },
      ]);
    }
  });

  it("pages archived threads only on their own shelf and narrows by mode", async () => {
    const handler = route(seedSixThousand());
    const archived = await read(await handler(localRequest("?shelf=archived")));
    expect(archived.rows).toHaveLength(100);
    expect(new Set(archived.rows.map((row) => row.mode))).toEqual(new Set(MODES));
    expect(archived.rows.every((row) => row.lifecycle === "archived")).toBe(true);
    const codeOnly = await read(await handler(localRequest("?modes=code")));
    expect(codeOnly.rows.every((row) => row.mode === "code")).toBe(true);
  });

  it.each(["archived", "settled"] as const)(
    "keeps every %s row once across pins and a rename between phone reads",
    async (shelf) => {
      const stamp = iso(NOW - 72 * HOUR);
      const seed = (id: string): Seed => ({
        mode: "work",
        id,
        updatedAt: stamp,
        ...(shelf === "archived"
          ? { lifecycle: "archived" }
          : { lifecycle: "active", completedAt: stamp }),
      });
      const changed = (id: string, at: UtcTimestamp): Seed => ({
        ...seed(id),
        updatedAt: at,
        quietUpdate: { at, activityAt: stamp },
      });
      const leading = Array.from({ length: THREAD_LIST_PAGE_SIZE - 1 }, (_, i) => seed(`a-${i}`));
      const seeds = [
        ...leading,
        { ...changed("boundary", iso(NOW - HOUR)), pinned: true },
        seed("pin"),
        seed("rename"),
      ];
      const handler = route(seeds);
      const phone = device({ admittedBy: "host-person" });
      const first = await read(await handler(deviceRequest(phone, `?shelf=${shelf}`)));
      expect(first.rows.at(-1)?.threadId).toBe("boundary");
      const cursor = first.next?.before;
      if (cursor === undefined) throw new Error("Expected a second page");
      seeds.splice(
        leading.length,
        3,
        changed("boundary", iso(NOW)),
        { ...changed("pin", iso(NOW)), pinned: true },
        { ...changed("rename", iso(NOW)), title: "Renamed" },
      );
      const second = await read(
        await handler(deviceRequest(phone, `?shelf=${shelf}&before=${cursor}`)),
      );
      expect(second.rows).toMatchObject([
        { threadId: "pin", pinned: true },
        { threadId: "rename", title: "Renamed" },
      ]);
      expect(second.next).toBeUndefined();
      expect(new Set([...keys(first), ...keys(second)]).size).toBe(seeds.length);
    },
  );

  it("uses activity when a settled row lacks a completion time and preserves a recorded completion", () => {
    // The current shelf policy only admits rows with completedAt. Exercise the
    // pager's fallback without changing which rows belong to that shelf.
    const activityAt = iso(NOW - 3 * HOUR);
    const at = iso(NOW);
    const row: ThreadListRow = {
      mode: "chat",
      threadId: "quiet",
      title: "Quiet",
      lifecycle: "active",
      version: 1,
      updatedAt: at,
      quietUpdate: { at, activityAt },
    };
    const completed = { ...row, threadId: "completed", completedAt: iso(NOW - 2 * HOUR) };
    const later = { ...row, threadId: "later", updatedAt: iso(NOW - HOUR) };
    expect(
      pageThreadList([row, completed, later], "settled").rows.map((item) => item.threadId),
    ).toEqual(["later", "completed", "quiet"]);
  });

  it("resumes an older host's archive by update time, even when an earlier row is quiet", async () => {
    const at = iso(NOW);
    const activityAt = iso(NOW - 4 * HOUR);
    const row = { lifecycle: "archived", mode: "chat" } as const;
    const handler = route([
      { ...row, id: "already-seen", updatedAt: at, quietUpdate: { at, activityAt } },
      { ...row, id: "boundary", updatedAt: iso(NOW - HOUR) },
      { ...row, id: "next", updatedAt: iso(NOW - 2 * HOUR) },
    ]);
    const before = Buffer.from(`${iso(NOW - HOUR)}\0chat\0boundary`).toString("base64url");
    const page = await read(await handler(localRequest(`?shelf=archived&before=${before}`)));
    expect(keys(page)).toEqual(["chat:next"]);
    expect(keys(await read(await handler(localRequest("?shelf=archived"))))).toEqual([
      "chat:boundary",
      "chat:next",
      "chat:already-seen",
    ]);
  });

  it("carries pins for every kind to the phone, keeping equal IDs separate", async () => {
    const handler = route(
      MODES.map((mode) => ({
        id: "same",
        mode,
        lifecycle: "active",
        updatedAt: iso(NOW),
        pinned: mode !== "code",
      })),
    );
    const page = await read(
      await handler(deviceRequest(device({ admittedBy: "host-person" }), "")),
    );
    expect(page.rows.filter((row) => row.pinned).map((row) => row.mode)).toEqual(["chat", "work"]);
    expect(page.rows.find((row) => row.mode === "code")).not.toHaveProperty("pinned");
  });

  it("carries what a pin, a rename or a snooze recorded, and leaves it out of a row that has none", async () => {
    const pinnedAt = iso(NOW);
    const lastMoved = iso(NOW - 72 * HOUR);
    const seeds: Seed[] = [
      {
        id: "chat-pinned",
        mode: "chat",
        lifecycle: "active",
        updatedAt: pinnedAt,
        quietUpdate: { at: pinnedAt, activityAt: lastMoved },
      },
      { id: "work-untouched", mode: "work", lifecycle: "active", updatedAt: lastMoved },
    ];
    const page = await read(await route(seeds)(localRequest()));
    // The two have the same activity time, so the mode breaks the tie.
    expect(keys(page)).toEqual(["chat:chat-pinned", "work:work-untouched"]);
    expect(page.rows[0]?.quietUpdate).toEqual({ at: pinnedAt, activityAt: lastMoved });
    expect(page.rows[1]).not.toHaveProperty("quietUpdate");
  });

  it("carries a checkout or folder thread's last turn, which its update time does not follow", async () => {
    const made = iso(NOW - 72 * HOUR);
    const lastTurn = iso(NOW - 5 * 60_000);
    const seeds: Seed[] = [
      {
        id: "code-worked",
        mode: "code",
        lifecycle: "active",
        updatedAt: made,
        lastTurnAt: lastTurn,
      },
      { id: "code-only-read", mode: "code", lifecycle: "active", updatedAt: made },
      {
        id: "work-worked",
        mode: "work",
        lifecycle: "active",
        updatedAt: made,
        lastTurnAt: lastTurn,
      },
      { id: "work-untouched", mode: "work", lifecycle: "active", updatedAt: made },
      { id: "chat", mode: "chat", lifecycle: "active", updatedAt: made },
    ];
    const page = await read(await route(seeds)(localRequest()));
    const row = (id: string) => page.rows.find((entry) => entry.threadId === id);
    // The record stood still through three days of turns; the row says when
    // the last one moved, and a reader ages the row by the later of the two.
    expect(row("code-worked")).toMatchObject({ updatedAt: made, lastTurnAt: lastTurn });
    expect(row("code-only-read")).not.toHaveProperty("lastTurnAt");
    expect(row("work-worked")).toMatchObject({ updatedAt: made, lastTurnAt: lastTurn });
    expect(row("work-untouched")).not.toHaveProperty("lastTurnAt");
    expect(row("chat")).not.toHaveProperty("lastTurnAt");
  });

  it("carries what a Settle recorded for its Undo, so a phone may ask to keep the row's age", async () => {
    const settledAt = iso(NOW - HOUR);
    const lastMoved = iso(NOW - 72 * HOUR);
    const seeds: Seed[] = [
      {
        id: "code-settled",
        mode: "code",
        lifecycle: "active",
        updatedAt: settledAt,
        completedAt: settledAt,
        settledFrom: { at: settledAt, activityAt: lastMoved },
      },
      {
        id: "work-settled-before",
        mode: "work",
        lifecycle: "active",
        updatedAt: settledAt,
        completedAt: settledAt,
      },
    ];
    const page = await read(await route(seeds)(localRequest("?shelf=settled")));
    const row = (id: string) => page.rows.find((entry) => entry.threadId === id);
    expect(row("code-settled")?.settledFrom).toEqual({ at: settledAt, activityAt: lastMoved });
    expect(row("work-settled-before")).not.toHaveProperty("settledFrom");
  });

  it("keeps review, branch and pull requests on the matching phone row while the board is available", async () => {
    const seeds: Seed[] = [
      { mode: "code", id: "other", lifecycle: "active", updatedAt: iso(NOW) },
      {
        mode: "code",
        id: "linked",
        lifecycle: "active",
        updatedAt: iso(NOW - HOUR),
        withPullRequest: true,
      },
    ];
    const phone = device({ admittedBy: "host-person" });
    const withBoard = await read(await route(seeds)(deviceRequest(phone, "?modes=code")));
    expect(withBoard.rows[0]?.linkedPullRequest?.kind).toBe("none");
    expect(withBoard.rows[1]).toMatchObject({
      threadId: "linked",
      reviewState: "approved",
      branch: "feat",
      pullRequestSummaries,
      linkedPullRequest,
    });
    const without = await read(await route(seeds, "fails")(deviceRequest(phone, "?modes=code")));
    expect(without.rows[0]?.reviewState).toBeUndefined();
    expect(without.rows[1]?.linkedPullRequest).toBeUndefined();
    expect(without.rows[1]?.pullRequestSummaries).toBeUndefined();
    expect(without.rows.length).toBe(withBoard.rows.length);
  });

  it("reads just the phone's board fields in the same window when supported", async () => {
    const sources = sourcesFor([
      {
        mode: "code",
        id: "linked",
        lifecycle: "active",
        updatedAt: iso(NOW),
        withPullRequest: true,
      },
    ]);
    const query = { shelf: "current", modes: ["code"] } as const;
    const expected = await new ThreadListService(sources).read(windowId, query);
    const reads: string[] = [];
    const listed = await sources.code.navigation(windowId);
    const cached = decodeThreadBoardPullRequestSummaries({ items: [], hiddenCount: 0 });
    const navigation = {
      ...listed,
      runtime: listed.runtime.map((row) => ({ ...row, pullRequestSummaries: cached })),
    };
    const snapshots: Array<typeof navigation> = [];
    const service = new ThreadListService({
      ...sources,
      code: {
        ...sources.code,
        navigation: () => navigation,
        queryThreadListBoard: async (id, snapshot) => {
          snapshots.push(snapshot);
          reads.push(id);
          if (reads.length > 1) throw new Error("board unavailable");
          return (await sources.code.queryBoard?.(id, { version: 1 }))?.cards ?? [];
        },
        queryBoard: () => {
          reads.push("full board");
          throw new Error("unexpected board read");
        },
      },
    });
    expect(await service.read(windowId, query)).toEqual(expected);
    const degraded = await service.read(windowId, query);
    expect(degraded.rows[0]?.threadId).toBe("linked");
    expect(degraded.rows[0]?.linkedPullRequest).toBeUndefined();
    expect(degraded.rows[0]?.pullRequestSummaries).toEqual(cached);
    await service.read(windowId, { ...query, shelf: "settled" });
    await service.read(windowId, { ...query, shelf: "archived" });
    expect(snapshots[0]).toBe(navigation);
    expect(reads).toEqual([windowId, windowId]);
  });

  it("keeps the 20,000 most recently active rows, including turns and excluding a quiet pin", async () => {
    const seeds: Seed[] = Array.from({ length: 19_999 }, (_, index) => ({
      id: `work-${index}`,
      mode: "work" as const,
      lifecycle: "active" as const,
      updatedAt: iso(NOW - index * 1_000),
    }));
    const at = iso(NOW + HOUR);
    const activityAt = iso(NOW - 12 * HOUR);
    const work = { mode: "work", lifecycle: "active" } as const;
    seeds.push(
      { ...work, id: "pinned", pinned: true, updatedAt: at, quietUpdate: { at, activityAt } },
      { ...work, id: "older", updatedAt: iso(NOW - 9 * HOUR) },
      { ...work, id: "worked", updatedAt: activityAt, lastTurnAt: iso(NOW - 8 * HOUR) },
    );
    const page = await read(await route(seeds)(localRequest("?modes=work")));
    expect(page.rows).toHaveLength(20_000);
    expect(page.truncated).toBe(true);
    expect(page.rows[0]?.threadId).toBe("work-0");
    expect(page.rows.at(-1)?.threadId).toBe("worked");
    expect(keys(page)).not.toContain("work:pinned");
  });

  it("refuses an unknown query, a repeated key and a malformed cursor", async () => {
    const handler = route(seedSixThousand());
    for (const search of [
      "?flavour=1",
      "?shelf=current&shelf=archived",
      "?shelf=settled&before=not%20a%20cursor",
      "?shelf=settled&before=%00",
      "?before=AAAA",
      "?modes=code,code",
      "?modes=mail",
    ]) {
      expect((await handler(localRequest(search)))?.status, search).toBe(400);
    }
  });

  it("carries how far the person has read each row to their window and the phone they paired", async () => {
    const asked: Mode[] = [];
    const handler = route(seedSixThousand(), undefined, (mode) => {
      asked.push(mode);
      return mode === "code"
        ? new Map([["code-2", { readThrough: 40, markedUnread: false }]])
        : mode === "work"
          ? new Map([["work-1", { readThrough: 7, markedUnread: true }]])
          : new Map();
    });
    for (const request of [localRequest(), deviceRequest(device({ admittedBy: "host-person" }))]) {
      asked.length = 0;
      const page = await read(await handler(request));
      // Each mode's positions are looked up once per read.
      expect([...asked].sort()).toEqual(["chat", "code", "work"]);
      const row = (id: string) => page.rows.find((entry) => entry.threadId === id);
      expect(row("code-2")).toMatchObject({ readThrough: 40 });
      expect(row("code-2")).not.toHaveProperty("markedUnread");
      expect(row("work-1")).toMatchObject({ readThrough: 7, markedUnread: true });
      // A thread the person has not read anywhere yet.
      expect(row("chat-0")).toMatchObject({ readThrough: 0 });
    }
    // A list narrowed to some modes reads only those modes' positions.
    asked.length = 0;
    await read(await handler(localRequest("?modes=work")));
    expect(asked).toEqual(["work"]);
  });

  it("answers a device the host's person paired and refuses every other device", async () => {
    const handler = route(seedSixThousand());
    expect((await handler(deviceRequest(device({ admittedBy: "host-person" }))))?.status).toBe(200);
    for (const principal of [
      device({ admittedBy: "host-person", accessLevel: "read-only" }),
      device({}),
      device({ origin: AGENT_ACCESS_ORIGIN }),
    ]) {
      const response = await handler(deviceRequest(principal));
      expect(response?.status).toBe(403);
      expect(JSON.stringify(await response?.json())).not.toContain("Thread chat");
    }
  });

  it("marks only the folder thread with a visible pending request on the phone", async () => {
    const work = { mode: "work", lifecycle: "active", updatedAt: iso(NOW) } as const;
    const handler = route([
      { ...work, id: "asking", awaitingInput: true },
      { ...work, id: "quiet" },
    ]);
    const page = await read(
      await handler(deviceRequest(device({ admittedBy: "host-person" }), "?modes=work")),
    );
    expect(page.rows[0]).toMatchObject({
      threadId: "asking",
      awaitingInput: true,
      awaitingKind: "approval",
    });
    expect(page.rows[1]).not.toHaveProperty("awaitingKind");
    expect(page.rows[1]).not.toHaveProperty("awaitingInput");
  });

  it("carries routineBackgroundOnly and notableLastSequence onto coordinator rows in the thread list", async () => {
    const handler = route([
      {
        mode: "code",
        id: "coord-with-notable",
        lifecycle: "active",
        updatedAt: iso(NOW),
        coordinator: true,
        routineBackgroundOnly: true,
        notableLastSequence: 5,
      },
      {
        mode: "code",
        id: "coord-routine-only",
        lifecycle: "active",
        updatedAt: iso(NOW - 1_000),
        coordinator: true,
        routineBackgroundOnly: true,
      },
    ]);
    const page = await read(
      await handler(deviceRequest(device({ admittedBy: "host-person" }), "?modes=code")),
    );
    expect(page.rows.find((row) => row.threadId === "coord-with-notable")).toMatchObject({
      coordinator: true,
      lastSequence: 7,
      routineBackgroundOnly: true,
      notableLastSequence: 5,
    });
    const routineOnly = page.rows.find((row) => row.threadId === "coord-routine-only");
    expect(routineOnly).toMatchObject({
      coordinator: true,
      lastSequence: 7,
      routineBackgroundOnly: true,
    });
    expect(routineOnly?.notableLastSequence).toBeUndefined();
  });
});
