import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  decodeEventActor,
  decodeProjectId,
  decodeUtcTimestamp,
  decodeWindowId,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestMergeOutcome,
} from "@octant/contracts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  CodeProjectPullRequestActionService,
  journalPullRequestAction,
  type CodeProjectPullRequestActionForge,
  type CodeProjectPullRequestGitlabActions,
} from "./codeProjectPullRequestActionService";

const now = "2026-10-31T12:00:00.000Z";
const mergedAt = decodeUtcTimestamp(now);
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const otherProjectId = decodeProjectId("10000000-0000-4000-8000-000000000003");
const target = {
  projectId,
  repositoryOwner: "octant",
  repositoryName: "octant",
  number: 12,
} as const;
const signal = () => new AbortController().signal;

function openJournal() {
  const directory = mkdtempSync(join(tmpdir(), "octant-pull-request-actions-"));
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
        .filter((event) => event.eventName === "checkout.project-pull-request-action-recorded@1"),
    close: () => {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

function fixture(
  options: {
    readonly forge?: Partial<CodeProjectPullRequestActionForge>;
    readonly authorized?: "authorized" | "not-authorized" | "disconnected";
    readonly merge?: (number: number) => CodeProjectPullRequestMergeOutcome;
    readonly summaries?: Record<
      number,
      { state: "open" | "closed" | "merged"; headBranch: string; baseBranch: string }
    >;
    /** A merge GitHub takes without landing it, as a required merge queue does. */
    readonly lands?: boolean;
  } = {},
) {
  const store = openJournal();
  // What GitHub holds, as merging and retargeting leave it.
  const live = new Map(
    Object.entries(options.summaries ?? {}).map(([number, summary]) => [
      Number(number),
      { ...summary },
    ]),
  );
  const done = { status: "done" } as const;
  const forge = {
    editLabels: vi.fn(options.forge?.editLabels ?? (async () => done)),
    comment: vi.fn(options.forge?.comment ?? (async () => done)),
    replyToReviewThread: vi.fn(options.forge?.replyToReviewThread ?? (async () => done)),
    retarget: vi.fn(
      options.forge?.retarget ??
        (async (request: { readonly number: number; readonly baseBranch: string }) => {
          const summary = live.get(request.number);
          if (summary !== undefined) summary.baseBranch = request.baseBranch;
          return done;
        }),
    ),
    review: vi.fn(options.forge?.review ?? (async () => done)),
    requestReviewers: vi.fn(options.forge?.requestReviewers ?? (async () => done)),
    edit: vi.fn(options.forge?.edit ?? (async () => done)),
    react: vi.fn(options.forge?.react ?? (async () => done)),
    readContext: vi.fn(
      options.forge?.readContext ??
        (async () => ({
          status: "read" as const,
          labels: ["bug"],
          repositoryLabels: ["bug", "p1"],
          reviewThreads: [],
        })),
    ),
    setState: vi.fn(options.forge?.setState ?? (async () => done)),
    summary: vi.fn(
      options.forge?.summary ??
        (async (request: { readonly number: number }) => {
          const summary = live.get(request.number);
          return summary === undefined
            ? ({ status: "unavailable" } as const)
            : ({
                status: "read",
                headSha: "a".repeat(40),
                mergeability: "mergeable",
                ...summary,
              } as const);
        }),
    ),
  };
  const authority = {
    authorizePullRequest: vi.fn(async () =>
      options.authorized === "not-authorized"
        ? ({ status: "not-authorized" } as const)
        : options.authorized === "disconnected"
          ? ({ status: "disconnected" } as const)
          : ({ status: "authorized", host: "github.com", linkedThreadIds: [] } as const),
    ),
  };
  const merge = vi.fn(
    async (
      _window: unknown,
      command: { readonly number: number; readonly baseBranch?: string | undefined },
      _signal: AbortSignal,
      _caller: "local-window" | "remote-device",
    ) => {
      const outcome =
        options.merge?.(command.number) ??
        ({
          status: "merged",
          number: command.number,
          method: "squash",
          mergedAt,
        } as const);
      const summary = live.get(command.number);
      if (outcome.status === "merged" && options.lands !== false && summary !== undefined) {
        summary.state = "merged";
      }
      return outcome;
    },
  );
  const wait = vi.fn(async () => undefined);
  const service = new CodeProjectPullRequestActionService({
    authority,
    forge,
    merge,
    wait,
    record: (record, actor) =>
      journalPullRequestAction(store.journal, record, {
        uuid: () => crypto.randomUUID(),
        clock: () => now,
        ...(actor === undefined ? {} : { actor }),
      }),
  });
  return { service, forge, authority, live, merge, store, wait };
}

describe("project pull-request actions", () => {
  it.each([
    [
      { kind: "labels", ...target, add: ["bug"], remove: ["wip"] },
      "editLabels",
      {
        host: "github.com",
        owner: "octant",
        name: "octant",
        number: 12,
        add: ["bug"],
        remove: ["wip"],
      },
    ],
    [
      { kind: "comment", ...target, body: "Thanks." },
      "comment",
      { host: "github.com", owner: "octant", name: "octant", number: 12, body: "Thanks." },
    ],
    [
      { kind: "reply", ...target, reviewThreadId: "PRRT_1", body: "Fixed." },
      "replyToReviewThread",
      {
        host: "github.com",
        owner: "octant",
        name: "octant",
        number: 12,
        threadNodeId: "PRRT_1",
        body: "Fixed.",
      },
    ],
    [
      { kind: "close", ...target },
      "setState",
      { host: "github.com", owner: "octant", name: "octant", number: 12, state: "closed" },
    ],
    [
      { kind: "reopen", ...target },
      "setState",
      { host: "github.com", owner: "octant", name: "octant", number: 12, state: "open" },
    ],
  ] as const)(
    "does a %j for the local user and journals it once",
    async (command, method, call) => {
      const { service, forge, store } = fixture();
      try {
        const outcome = await service.act(
          windowId,
          command as CodeProjectPullRequestActionCommand,
          signal(),
          "local-window",
        );
        expect(outcome).toEqual({ status: "done" });
        expect(forge[method]).toHaveBeenCalledWith({ ...call, projectId }, expect.any(AbortSignal));
        const events = store.recorded();
        expect(events).toHaveLength(1);
        expect(events[0]?.actor.kind).toBe("local-user");
        expect(events[0]?.payload).toMatchObject({
          number: 12,
          action: command.kind,
          result: { status: "done" },
        });
      } finally {
        store.close();
      }
    },
  );

  describe("reviews", () => {
    const head = "a".repeat(40);
    const open = { 12: { state: "open" as const, headBranch: "feature/x", baseBranch: "main" } };

    it("approves or requests changes on the head the person read, and journals only the note's length", async () => {
      const { service, forge, store } = fixture({ summaries: open });
      try {
        expect(
          await service.act(
            windowId,
            { kind: "approve", ...target, headSha: head },
            signal(),
            "local-window",
          ),
        ).toEqual({ status: "done" });
        expect(forge.review).toHaveBeenLastCalledWith(
          {
            projectId,
            host: "github.com",
            owner: "octant",
            name: "octant",
            number: 12,
            event: "approve",
            headSha: head,
          },
          expect.any(AbortSignal),
        );
        await service.act(
          windowId,
          { kind: "request-changes", ...target, headSha: head, body: "rename the secret flag" },
          signal(),
          "local-window",
        );
        expect(forge.review).toHaveBeenLastCalledWith(
          expect.objectContaining({ event: "request-changes", body: "rename the secret flag" }),
          expect.any(AbortSignal),
        );
        const text = JSON.stringify(store.recorded());
        expect(text).not.toContain("secret flag");
        expect(store.recorded().map((event) => event.payload)).toMatchObject([
          { action: "approve", result: { status: "done" } },
          { action: "request-changes", bodyBytes: 22, result: { status: "done" } },
        ]);
      } finally {
        store.close();
      }
    });

    it("answers stale when the head moves between the read and the post", async () => {
      let reads = 0;
      const { service, forge, store } = fixture({
        forge: {
          summary: async () => {
            reads += 1;
            return {
              status: "read",
              state: "open",
              headBranch: "feature/x",
              baseBranch: "main",
              headSha: reads === 1 ? head : "b".repeat(40),
            };
          },
        },
      });
      try {
        expect(
          await service.act(
            windowId,
            { kind: "approve", ...target, headSha: head },
            signal(),
            "local-window",
          ),
        ).toEqual({ status: "refused", reason: "stale" });
        expect(forge.review).toHaveBeenCalledTimes(1);
        expect(store.recorded()[0]?.payload).toMatchObject({
          result: { status: "refused", reason: "stale" },
        });
      } finally {
        store.close();
      }
    });

    it("answers stale to a line-comment review for a head that moved and posts none of its comments", async () => {
      const { service, forge, store } = fixture({ summaries: open });
      try {
        expect(
          await service.act(
            windowId,
            {
              kind: "review-comment",
              ...target,
              headSha: "b".repeat(40),
              comments: [{ path: "src/a.ts", side: "RIGHT", line: 3, body: "Rename this" }],
            },
            signal(),
            "local-window",
          ),
        ).toEqual({ status: "refused", reason: "stale" });
        expect(forge.review).not.toHaveBeenCalled();
        expect(JSON.stringify(store.recorded())).not.toContain("Rename this");
      } finally {
        store.close();
      }
    });

    it("refuses a review for a head that moved, a closed pull request, and a paired device", async () => {
      const moved = fixture({ summaries: open });
      const closed = fixture({
        summaries: { 12: { state: "closed", headBranch: "feature/x", baseBranch: "main" } },
      });
      try {
        expect(
          await moved.service.act(
            windowId,
            { kind: "approve", ...target, headSha: "b".repeat(40) },
            signal(),
            "local-window",
          ),
        ).toEqual({ status: "refused", reason: "stale" });
        expect(
          await closed.service.act(
            windowId,
            { kind: "approve", ...target, headSha: head },
            signal(),
            "local-window",
          ),
        ).toEqual({ status: "refused", reason: "not-open" });
        expect(
          await moved.service.act(
            windowId,
            { kind: "approve", ...target, headSha: head },
            signal(),
            "remote-device",
          ),
        ).toEqual({ status: "refused", reason: "not-authorized" });
        expect(moved.forge.review).not.toHaveBeenCalled();
        expect(closed.forge.review).not.toHaveBeenCalled();
      } finally {
        moved.store.close();
        closed.store.close();
      }
    });
  });

  it("a GitHub action still journals the first version byte for byte", async () => {
    const { service, store } = fixture();
    try {
      await service.act(
        windowId,
        { kind: "comment", ...target, body: "Thanks." },
        signal(),
        "local-window",
      );
      const all = store.journal.replay({ afterSequence: 0 as never, limit: 1000 });
      expect(all.map((event) => event.eventName)).toEqual([
        "checkout.project-pull-request-action-recorded@1",
      ]);
      // Key order included: a journal written before the GitLab fork reads the same.
      expect(JSON.stringify(all[0]?.payload)).toBe(
        '{"projectId":"10000000-0000-4000-8000-000000000001","repositoryOwner":"octant","repositoryName":"octant","number":12,"action":"comment","bodyBytes":7,"result":{"status":"done"}}',
      );
    } finally {
      store.close();
    }
  });

  it("journals a comment's length and never its text", async () => {
    const { service, store } = fixture();
    try {
      await service.act(
        windowId,
        { kind: "comment", ...target, body: "secret plan for the release" },
        signal(),
        "local-window",
      );
      const text = JSON.stringify(store.recorded());
      expect(text).not.toContain("secret plan");
      expect(store.recorded()[0]?.payload).toMatchObject({ bodyBytes: 27 });
    } finally {
      store.close();
    }
  });

  it("journals an action from a device the host's own person paired with the device as its actor, and a local window's as the local user", async () => {
    const { service, store } = fixture();
    try {
      const deviceId = "00000000-0000-4000-8000-0000000000d1";
      const device = { kind: "remote-device", actorId: deviceId, deviceId };
      const comment = { kind: "comment", ...target, body: "Looks right." } as const;
      await service.act(windowId, comment, signal(), "local-window", device as never);
      await service.act(windowId, comment, signal(), "local-window");
      expect(store.recorded().map((event) => event.actor)).toEqual([
        device,
        expect.objectContaining({ kind: "local-user" }),
      ]);
    } finally {
      store.close();
    }
  });

  it("refuses a paired device before looking at the Project, and keeps the refusal", async () => {
    const { service, forge, authority, store } = fixture();
    try {
      const outcome = await service.act(
        windowId,
        { kind: "close", ...target },
        signal(),
        "remote-device",
      );
      expect(outcome).toEqual({ status: "refused", reason: "not-authorized" });
      expect(authority.authorizePullRequest).not.toHaveBeenCalled();
      expect(forge.setState).not.toHaveBeenCalled();
      expect(store.recorded().map((event) => event.payload)).toMatchObject([
        { action: "close", result: { status: "refused", reason: "not-authorized" } },
      ]);
    } finally {
      store.close();
    }
  });

  it("refuses a Project that does not connect the repository and reports a signed-out GitHub as unavailable", async () => {
    const stranger = fixture({ authorized: "not-authorized" });
    const revoked = fixture({ authorized: "disconnected" });
    try {
      const command = { kind: "comment", ...target, projectId: otherProjectId, body: "x" } as const;
      expect(await stranger.service.act(windowId, command, signal(), "local-window")).toEqual({
        status: "refused",
        reason: "not-authorized",
      });
      expect(await revoked.service.act(windowId, command, signal(), "local-window")).toEqual({
        status: "unavailable",
        reason: "disconnected",
      });
      expect(stranger.forge.comment).not.toHaveBeenCalled();
      expect(revoked.forge.comment).not.toHaveBeenCalled();
      expect(stranger.store.recorded()).toHaveLength(1);
      expect(revoked.store.recorded()).toHaveLength(1);
    } finally {
      stranger.store.close();
      revoked.store.close();
    }
  });

  it("passes the forge's honest refusal through and journals it", async () => {
    const { service, store } = fixture({
      forge: { setState: async () => ({ status: "refused", reason: "merged" }) },
    });
    try {
      expect(
        await service.act(windowId, { kind: "reopen", ...target }, signal(), "local-window"),
      ).toEqual({ status: "refused", reason: "merged" });
      expect(store.recorded()[0]?.payload).toMatchObject({
        result: { status: "refused", reason: "merged" },
      });
    } finally {
      store.close();
    }
  });

  it("records the attempt as failed, without the error text, when the forge call throws", async () => {
    const { service, store } = fixture({
      forge: {
        comment: async () => {
          throw new Error("https://user:ghp_secret@github.com");
        },
      },
    });
    try {
      await expect(
        service.act(windowId, { kind: "comment", ...target, body: "x" }, signal(), "local-window"),
      ).rejects.toThrow();
      expect(store.recorded()).toHaveLength(1);
      expect(JSON.stringify(store.recorded())).not.toContain("ghp_secret");
    } finally {
      store.close();
    }
  });
});

describe("pull-request action context", () => {
  it("reads labels and review threads for the local window and journals nothing", async () => {
    const f = fixture();
    await expect(
      f.service.readContext(windowId, target, signal(), "local-window"),
    ).resolves.toEqual({
      status: "read",
      labels: ["bug"],
      repositoryLabels: ["bug", "p1"],
      reviewThreads: [],
    });
    expect(f.forge.readContext).toHaveBeenCalledWith(
      { projectId, host: "github.com", owner: "octant", name: "octant", number: 12 },
      expect.any(AbortSignal),
    );
    expect(f.store.recorded()).toHaveLength(0);
    f.store.close();
  });

  it("refuses a paired device and a Project outside the repository before reading the forge", async () => {
    const remote = fixture();
    await expect(
      remote.service.readContext(windowId, target, signal(), "remote-device"),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    const outside = fixture({ authorized: "not-authorized" });
    await expect(
      outside.service.readContext(windowId, target, signal(), "local-window"),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    expect(remote.forge.readContext).not.toHaveBeenCalled();
    expect(outside.forge.readContext).not.toHaveBeenCalled();
    remote.store.close();
    outside.store.close();
  });
});

describe("stack merge", () => {
  const command = (numbers: ReadonlyArray<number>) =>
    ({
      projectId,
      repositoryOwner: "octant",
      repositoryName: "octant",
      method: "squash",
      confirmed: true,
      items: numbers.map((number) => ({ number, headSha: "a".repeat(40) })),
    }) as const;
  const chain = {
    1: { state: "open", headBranch: "a", baseBranch: "main" },
    2: { state: "open", headBranch: "b", baseBranch: "a" },
    3: { state: "open", headBranch: "c", baseBranch: "b" },
  } as const;

  it("merges a chain from the bottom, one at a time, as the caller who asked", async () => {
    const { service, merge, store } = fixture({ summaries: chain });
    try {
      expect(
        await service.mergeStack(windowId, command([1, 2, 3]), signal(), "remote-device"),
      ).toEqual({
        status: "merged",
        merged: [1, 2, 3],
      });
      expect(merge.mock.calls.map(([, merged, , caller]) => [merged.number, caller])).toEqual([
        [1, "remote-device"],
        [2, "remote-device"],
        [3, "remote-device"],
      ]);
      expect(merge.mock.calls[0]?.[1]).toMatchObject({ confirmed: true, headSha: "a".repeat(40) });
    } finally {
      store.close();
    }
  });

  it("points each child at the branch the stack lands on before merging it", async () => {
    const { service, forge, merge, store } = fixture({ summaries: chain });
    try {
      await service.mergeStack(windowId, command([1, 2, 3]), signal(), "local-window");
      expect(
        forge.retarget.mock.calls.map(([request]) => [request.number, request.baseBranch]),
      ).toEqual([
        [2, "main"],
        [3, "main"],
      ]);
      expect(forge.retarget.mock.invocationCallOrder[0]).toBeLessThan(
        merge.mock.invocationCallOrder[1] ?? 0,
      );
    } finally {
      store.close();
    }
  });

  it("stops before merging a child it could not retarget", async () => {
    const { service, merge, store } = fixture({
      summaries: chain,
      forge: { retarget: async () => ({ status: "refused", reason: "failed" }) },
    });
    try {
      expect(await service.mergeStack(windowId, command([1, 2]), signal(), "local-window")).toEqual(
        {
          status: "stopped",
          merged: [1],
          stoppedAt: 2,
          outcome: { status: "unavailable", reason: "unavailable" },
        },
      );
      expect(merge).toHaveBeenCalledTimes(1);
    } finally {
      store.close();
    }
  });

  it("stops at a layer GitHub took but has not landed, and leaves the one above it alone", async () => {
    const { service, forge, merge, store } = fixture({ summaries: chain, lands: false });
    try {
      expect(
        await service.mergeStack(windowId, command([1, 2, 3]), signal(), "local-window"),
      ).toEqual({
        status: "stopped",
        merged: [],
        stoppedAt: 1,
        outcome: { status: "not-landed" },
      });
      expect(merge).toHaveBeenCalledTimes(1);
      expect(forge.retarget).not.toHaveBeenCalled();
    } finally {
      store.close();
    }
  });

  it("waits for GitHub to work out a retargeted layer's mergeability before merging it", async () => {
    const reads: Record<number, number> = {};
    const layers: Record<number, { state: "open" | "merged"; headBranch: string; base: string }> = {
      1: { state: "open", headBranch: "a", base: "main" },
      2: { state: "open", headBranch: "b", base: "a" },
    };
    const { service, merge, store, wait } = fixture({
      merge: (number) => {
        const layer = layers[number];
        // The single merge refuses anything GitHub does not call mergeable yet.
        if (number === 2 && (reads[2] ?? 0) < 4) {
          return { status: "refused", reason: "not-mergeable" };
        }
        if (layer !== undefined) layer.state = "merged";
        return { status: "merged", number, method: "squash", mergedAt };
      },
      forge: {
        retarget: async (request) => {
          const layer = layers[request.number];
          if (layer !== undefined) layer.base = request.baseBranch;
          return { status: "done" };
        },
        summary: async (request) => {
          reads[request.number] = (reads[request.number] ?? 0) + 1;
          const layer = layers[request.number];
          if (layer === undefined) return { status: "unavailable" };
          return {
            status: "read",
            state: layer.state,
            headBranch: layer.headBranch,
            baseBranch: layer.base,
            headSha: "a".repeat(40),
            mergeability:
              request.number === 2 && layer.base === "main" && (reads[2] ?? 0) < 4
                ? "unknown"
                : "mergeable",
          };
        },
      },
    });
    try {
      expect(await service.mergeStack(windowId, command([1, 2]), signal(), "local-window")).toEqual(
        { status: "merged", merged: [1, 2] },
      );
      expect(wait).toHaveBeenCalled();
      expect(merge).toHaveBeenCalledTimes(2);
    } finally {
      store.close();
    }
  });

  it("still sees the last of ten layers land after GitHub was slow about every one before it", async () => {
    const layers = Array.from({ length: 10 }, (_, index) => ({
      state: "open" as "open" | "merged",
      base: index === 0 ? "main" : `layer-${String(index)}`,
      readsSinceMerge: 0,
    }));
    const { service, store, wait } = fixture({
      merge: (number) => {
        const layer = layers[number - 1];
        if (layer !== undefined) layer.state = "merged";
        return { status: "merged", number, method: "squash", mergedAt };
      },
      forge: {
        retarget: async (request) => {
          const layer = layers[request.number - 1];
          if (layer !== undefined) layer.base = request.baseBranch;
          return { status: "done" };
        },
        summary: async (request) => {
          const layer = layers[request.number - 1];
          if (layer === undefined) return { status: "unavailable" };
          // The first read after a merge still shows it open.
          const landed = layer.state === "merged" && layer.readsSinceMerge++ > 0;
          return {
            status: "read",
            state: landed ? "merged" : "open",
            headBranch: `layer-${String(request.number)}`,
            baseBranch: layer.base,
            headSha: "a".repeat(40),
            mergeability: "unknown",
          };
        },
      },
    });
    try {
      const numbers = layers.map((_, index) => index + 1);
      expect(
        await service.mergeStack(windowId, command(numbers), signal(), "local-window"),
      ).toEqual({ status: "merged", merged: numbers });
      // 1.5 seconds each: the request answers well inside the host's 255.
      expect(wait.mock.calls.length).toBeLessThanOrEqual(80);
    } finally {
      store.close();
    }
  });

  it("holds every layer to the branch the person confirmed", async () => {
    const { service, merge, store } = fixture({ summaries: chain });
    try {
      await service.mergeStack(
        windowId,
        { ...command([1, 2]), baseBranch: "main" },
        signal(),
        "local-window",
      );
      expect(merge.mock.calls.map(([, merged]) => merged.baseBranch)).toEqual(["main", "main"]);
    } finally {
      store.close();
    }
  });

  it("refuses a stack whose bottom was pointed at another branch, or whose head moved, before merging anything", async () => {
    const { service, forge, live, merge, store } = fixture({ summaries: chain });
    try {
      const bottom = live.get(1);
      if (bottom !== undefined) bottom.baseBranch = "release";
      expect(
        await service.mergeStack(
          windowId,
          { ...command([1, 2, 3]), baseBranch: "main" },
          signal(),
          "local-window",
        ),
      ).toEqual({ status: "refused", reason: "base-changed" });
      const moved = command([1, 2, 3]);
      expect(
        await service.mergeStack(
          windowId,
          {
            ...moved,
            items: moved.items.map((item) =>
              item.number === 3 ? { ...item, headSha: "b".repeat(40) } : item,
            ),
          },
          signal(),
          "local-window",
        ),
      ).toEqual({ status: "refused", reason: "stale" });
      expect(merge).not.toHaveBeenCalled();
      expect(forge.retarget).not.toHaveBeenCalled();
    } finally {
      store.close();
    }
  });

  it("refuses a stack that is not one chain before merging anything", async () => {
    const { service, merge, store } = fixture({
      summaries: { ...chain, 3: { state: "open", headBranch: "c", baseBranch: "main" } },
    });
    try {
      expect(
        await service.mergeStack(windowId, command([1, 2, 3]), signal(), "local-window"),
      ).toEqual({
        status: "refused",
        reason: "not-a-chain",
      });
      expect(await service.mergeStack(windowId, command([1, 1]), signal(), "local-window")).toEqual(
        {
          status: "refused",
          reason: "duplicate",
        },
      );
      expect(merge).not.toHaveBeenCalled();
    } finally {
      store.close();
    }
  });

  it("refuses a stack with a closed or unreadable member before merging anything", async () => {
    const { service, merge, store } = fixture({
      summaries: { ...chain, 2: { state: "closed", headBranch: "b", baseBranch: "a" } },
    });
    try {
      expect(await service.mergeStack(windowId, command([1, 2]), signal(), "local-window")).toEqual(
        {
          status: "refused",
          reason: "unreadable",
        },
      );
      expect(await service.mergeStack(windowId, command([1, 9]), signal(), "local-window")).toEqual(
        {
          status: "refused",
          reason: "unreadable",
        },
      );
      expect(merge).not.toHaveBeenCalled();
    } finally {
      store.close();
    }
  });

  it("refuses a pull request outside the connected repository before reading any", async () => {
    const { service, forge, merge, store } = fixture({
      authorized: "not-authorized",
      summaries: chain,
    });
    try {
      expect(await service.mergeStack(windowId, command([1, 2]), signal(), "local-window")).toEqual(
        {
          status: "refused",
          reason: "not-authorized",
        },
      );
      expect(forge.summary).not.toHaveBeenCalled();
      expect(merge).not.toHaveBeenCalled();
    } finally {
      store.close();
    }
  });

  it("stops at the first pull request that does not merge and says what landed", async () => {
    const { service, merge, store } = fixture({
      summaries: chain,
      merge: (number) =>
        number === 2
          ? { status: "refused", reason: "checks-not-passing" }
          : { status: "merged", number, method: "squash", mergedAt },
    });
    try {
      expect(
        await service.mergeStack(windowId, command([1, 2, 3]), signal(), "local-window"),
      ).toEqual({
        status: "stopped",
        merged: [1],
        stoppedAt: 2,
        // It was pointed at main before its checks were read, and stays there.
        retargetedTo: "main",
        outcome: { status: "refused", reason: "checks-not-passing" },
      });
      expect(merge).toHaveBeenCalledTimes(2);
    } finally {
      store.close();
    }
  });

  it("submits batched inline line comments, reviewer requests, reactions, and enforces optimistic body-hash conflict checks on edit", async () => {
    const head = "a".repeat(40);
    const liveHash = "1".repeat(64);
    const staleHash = "2".repeat(64);
    const { service, forge, store } = fixture({
      forge: {
        summary: async () => ({
          status: "read",
          state: "open",
          headBranch: "feature/x",
          baseBranch: "main",
          headSha: head,
          bodySha256: liveHash,
          updatedAt: "2026-10-31T12:00:00Z",
          mergeability: "mergeable",
        }),
      },
    });
    const deviceActor = decodeEventActor({
      kind: "remote-device",
      actorId: "00000000-0000-4000-8000-000000000917",
      deviceId: "00000000-0000-4000-8000-000000000917",
    });
    try {
      await expect(
        service.act(
          windowId,
          {
            kind: "review-comment",
            ...target,
            headSha: head,
            comments: [{ path: "src/a.ts", side: "RIGHT", line: 10, body: "secret nit" }],
          },
          signal(),
          "local-window",
          deviceActor,
        ),
      ).resolves.toEqual({ status: "done" });

      await expect(
        service.act(
          windowId,
          { kind: "request-reviewers", ...target, add: ["alice"], remove: [] },
          signal(),
          "local-window",
          deviceActor,
        ),
      ).resolves.toEqual({ status: "done" });

      // Stale body hash must be refused BEFORE calling forge.edit.
      await expect(
        service.act(
          windowId,
          { kind: "edit", ...target, body: "- [x] Done", expectedBodySha256: staleHash },
          signal(),
          "local-window",
          deviceActor,
        ),
      ).resolves.toEqual({ status: "refused", reason: "stale" });
      expect(forge.edit).not.toHaveBeenCalled();

      // Matching body hash succeeds.
      await expect(
        service.act(
          windowId,
          { kind: "edit", ...target, body: "- [x] Done", expectedBodySha256: liveHash },
          signal(),
          "local-window",
          deviceActor,
        ),
      ).resolves.toEqual({ status: "done" });
      expect(forge.edit).toHaveBeenCalledTimes(1);

      await expect(
        service.act(
          windowId,
          { kind: "react", ...target, subjectId: "PR_12", content: "ROCKET" },
          signal(),
          "local-window",
          deviceActor,
        ),
      ).resolves.toEqual({ status: "done" });

      const events = store.recorded();
      expect(events).toHaveLength(5);
      expect(events.every((event) => event.actor.kind === "remote-device")).toBe(true);
      // Free-text comment or description body is never written to the journal.
      expect(JSON.stringify(events)).not.toContain("secret nit");
      expect(JSON.stringify(events)).not.toContain("- [x] Done");
      expect(events[0]?.payload).toMatchObject({ action: "review-comment", lineCommentCount: 1 });
      expect(events[2]?.payload).toMatchObject({
        action: "edit",
        result: { status: "refused", reason: "stale" },
      });
      expect(events[4]?.payload).toMatchObject({ action: "react", reaction: "ROCKET" });
    } finally {
      store.close();
    }
  });
});

describe("project pull-request actions on GitLab", () => {
  const gitlabTarget = {
    projectId,
    forge: "gitlab",
    repositoryOwner: "group/sub",
    repositoryName: "app",
    number: 12,
  } as const;

  function gitlabFixture(gitlab?: CodeProjectPullRequestGitlabActions) {
    const { service: _unused, store, ...rest } = fixture();
    const record = vi.fn();
    const service = new CodeProjectPullRequestActionService({
      authority: rest.authority,
      forge: rest.forge,
      merge: rest.merge,
      record,
      ...(gitlab === undefined ? {} : { gitlab }),
    });
    store.close();
    return { service, record, ...rest };
  }

  it("a GitLab action is answered by the GitLab path before any GitHub authorization or record", async () => {
    const act = vi.fn(async () => ({ status: "done" }) as const);
    const readContext = vi.fn(
      async () => ({ status: "refused", reason: "not-authorized" }) as const,
    );
    const { service, record, authority, forge } = gitlabFixture({ act, readContext });
    const command = { kind: "close", ...gitlabTarget } as const;
    const query = gitlabTarget;
    await expect(service.act(windowId, command, signal(), "local-window")).resolves.toEqual({
      status: "done",
    });
    await expect(service.readContext(windowId, query, signal(), "local-window")).resolves.toEqual({
      status: "refused",
      reason: "not-authorized",
    });
    expect(act).toHaveBeenCalledWith(
      windowId,
      command,
      expect.anything(),
      "local-window",
      undefined,
    );
    expect(readContext).toHaveBeenCalledWith(windowId, query, expect.anything(), "local-window");
    expect(authority.authorizePullRequest).not.toHaveBeenCalled();
    expect(forge.setState).not.toHaveBeenCalled();
    expect(forge.readContext).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it("a GitLab merge and stack merge are answered by the GitLab path before any GitHub merge, authorization or record", async () => {
    const merge = vi.fn(async () => ({ status: "queued", number: 12 }) as const);
    const mergeStack = vi.fn(
      async () =>
        ({
          status: "stopped",
          merged: [],
          stoppedAt: 12,
          outcome: { status: "not-landed" },
        }) as const,
    );
    const fixtureWithGitlab = gitlabFixture({
      act: vi.fn(),
      readContext: vi.fn(),
      merge,
      mergeStack,
    });
    const { service, record, authority, forge } = fixtureWithGitlab;
    const mergeCommand = {
      ...gitlabTarget,
      method: "squash",
      headSha: "a".repeat(40),
    } as const;
    const stackCommand = {
      projectId,
      forge: "gitlab",
      repositoryOwner: "group/sub",
      repositoryName: "app",
      method: "merge",
      confirmed: true,
      items: [{ number: 12, headSha: "a".repeat(40) }],
    } as const;
    await expect(service.merge(windowId, mergeCommand, signal(), "local-window")).resolves.toEqual({
      status: "queued",
      number: 12,
    });
    await expect(
      service.mergeStack(windowId, stackCommand, signal(), "local-window"),
    ).resolves.toEqual({
      status: "stopped",
      merged: [],
      stoppedAt: 12,
      outcome: { status: "not-landed" },
    });
    expect(merge).toHaveBeenCalledWith(
      windowId,
      mergeCommand,
      expect.anything(),
      "local-window",
      undefined,
    );
    expect(mergeStack).toHaveBeenCalledWith(
      windowId,
      stackCommand,
      expect.anything(),
      "local-window",
      undefined,
    );
    expect(fixtureWithGitlab.merge).not.toHaveBeenCalled();
    expect(authority.authorizePullRequest).not.toHaveBeenCalled();
    expect(forge.summary).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it("a GitHub merge through the same path reaches GitHub's merge unchanged", async () => {
    const gitlabMerge = vi.fn();
    const { service, merge } = gitlabFixture({
      act: vi.fn(),
      readContext: vi.fn(),
      merge: gitlabMerge,
    });
    const command = {
      projectId,
      repositoryOwner: "octo",
      repositoryName: "app",
      number: 7,
      method: "squash",
      headSha: "a".repeat(40),
    } as const;
    await service.merge(windowId, command, signal(), "remote-device");
    expect(merge).toHaveBeenCalledWith(
      windowId,
      command,
      expect.anything(),
      "remote-device",
      undefined,
    );
    expect(gitlabMerge).not.toHaveBeenCalled();
  });

  it("a GitLab merge Octant rebased answers the person stale in the contract's own fields", async () => {
    const { service } = gitlabFixture({
      act: vi.fn(),
      readContext: vi.fn(),
      merge: vi.fn(
        async () =>
          ({
            status: "refused",
            reason: "stale",
            currentHeadSha: "b".repeat(40),
            rebased: true,
          }) as const,
      ),
    });
    await expect(
      service.merge(
        windowId,
        { ...gitlabTarget, method: "merge", headSha: "a".repeat(40) },
        signal(),
        "local-window",
      ),
    ).resolves.toStrictEqual({ status: "refused", reason: "stale" });
  });

  it("a GitLab action on a host without the GitLab path is refused and never recorded as GitHub's", async () => {
    const { service, record, authority } = gitlabFixture();
    await expect(
      service.act(
        windowId,
        { kind: "comment", ...gitlabTarget, body: "Hi" },
        signal(),
        "local-window",
      ),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    await expect(
      service.readContext(windowId, gitlabTarget, signal(), "local-window"),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    expect(authority.authorizePullRequest).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});
