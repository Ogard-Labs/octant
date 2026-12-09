import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED,
  decodeEventActor,
  decodeProjectId,
  decodeWindowId,
  type CodeProjectPullRequestStackRebaseCommand,
} from "@octant/contracts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  CodeProjectPullRequestStackRebaseService,
  forkRemoteUrl,
} from "./codeProjectPullRequestStackRebase";
import type { StackRebaseGitResult } from "./stackRebaseGitPort";

const now = "2026-12-09T12:00:00.000Z";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const signal = () => new AbortController().signal;
const headA = "a".repeat(40);
const headB = "b".repeat(40);
const closers: Array<() => void> = [];

afterEach(() => {
  for (const close of closers.splice(0)) close();
});

const command: CodeProjectPullRequestStackRebaseCommand = {
  projectId,
  repositoryOwner: "octant",
  repositoryName: "octant",
  confirmed: true,
  baseBranch: "main",
  items: [
    { number: 1, headSha: headA },
    { number: 2, headSha: headB },
  ],
};

function fixture(
  options: {
    readonly fork?: { readonly owner: string; readonly pushable: boolean };
    readonly git?: StackRebaseGitResult | (() => Promise<StackRebaseGitResult>);
    readonly strict?: boolean;
  } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "octant-stack-rebase-service-"));
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  closers.push(() => {
    connection.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const pulls: Record<number, { headBranch: string; baseBranch: string; headSha: string }> = {
    1: { headBranch: "a", baseBranch: "main", headSha: headA },
    2: { headBranch: "b", baseBranch: "a", headSha: headB },
  };
  const rebase = vi.fn(async () => {
    const result = options.git ?? {
      status: "rebased" as const,
      baseTip: "c".repeat(40),
      layers: [
        { number: 1, oldHead: headA, newHead: "d".repeat(40) },
        { number: 2, oldHead: headB, newHead: "e".repeat(40) },
      ],
      divergedBranches: ["b"],
    };
    return typeof result === "function" ? result() : result;
  });
  const service = new CodeProjectPullRequestStackRebaseService({
    authority: {
      authorizePullRequest: async () => ({
        status: "authorized",
        host: "github.com",
        linkedThreadIds: [],
      }),
    },
    forge: {
      summary: async ({ number }) => {
        const pull = pulls[number];
        return pull === undefined
          ? { status: "unavailable" }
          : { status: "read", state: "open", ...pull };
      },
      headPushTarget: async ({ number }) =>
        number === 2 && options.fork !== undefined
          ? {
              status: "read",
              owner: options.fork.owner,
              name: "octant",
              crossRepository: true,
              pushable: options.fork.pushable,
            }
          : {
              status: "read",
              owner: "octant",
              name: "octant",
              crossRepository: false,
              pushable: true,
            },
    },
    folder: () => ({ repositoryRoot: "/repository", strict: options.strict === true }),
    git: {
      remotes: async () => [{ name: "origin", url: "git@github.com:octant/octant.git" }],
      rebase,
    },
    record: (record, actor) =>
      journal.append({
        aggregate: {
          aggregateType: "code-project-pull-request-stack-rebase",
          aggregateId: crypto.randomUUID(),
        },
        expectedVersion: 0,
        events: [
          {
            eventId: crypto.randomUUID(),
            eventName: CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED,
            eventVersion: 1,
            correlationId: crypto.randomUUID(),
            actor: actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
            occurredAt: now,
            payload: record,
          },
        ],
      }),
  });
  const recorded = () =>
    journal
      .replay({ afterSequence: 0 as never, limit: 100 })
      .filter((event) => event.eventName === CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED);
  return { service, rebase, recorded };
}

describe("CodeProjectPullRequestStackRebaseService", () => {
  it("rebases a stack the person confirmed and journals each layer's old and new head with who asked", async () => {
    const { service, rebase, recorded } = fixture();
    const device = decodeEventActor({
      kind: "remote-device",
      actorId: "20000000-0000-4000-8000-000000000001",
      deviceId: "20000000-0000-4000-8000-000000000002",
    });

    await expect(
      service.rebaseStack(windowId, command, signal(), "local-window", device),
    ).resolves.toEqual({
      status: "rebased",
      layers: [
        { number: 1, oldHead: headA, newHead: "d".repeat(40) },
        { number: 2, oldHead: headB, newHead: "e".repeat(40) },
      ],
      divergedBranches: ["b"],
    });
    expect(rebase).toHaveBeenCalledWith(
      {
        repositoryRoot: "/repository",
        git: "host",
        baseRepository: "origin",
        baseBranch: "main",
        layers: [
          { number: 1, branch: "a", headSha: headA, repository: "origin" },
          { number: 2, branch: "b", headSha: headB, repository: "origin" },
        ],
      },
      expect.anything(),
    );
    const [event] = recorded();
    expect(event?.actor).toEqual(device);
    expect(event?.payload).toMatchObject({
      baseBranch: "main",
      baseTip: "c".repeat(40),
      result: { status: "rebased" },
      layers: [
        { number: 1, headRepository: "octant/octant", branch: "a", newHead: "d".repeat(40) },
        { number: 2, headRepository: "octant/octant", branch: "b", newHead: "e".repeat(40) },
      ],
    });
  });

  it("refuses a caller who is not the person before reading anything", async () => {
    const { service, rebase, recorded } = fixture();
    await expect(
      service.rebaseStack(windowId, command, signal(), "remote-device"),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    expect(rebase).not.toHaveBeenCalled();
    expect(recorded()).toEqual([]);
  });

  it("refuses the whole stack when one fork head cannot be pushed", async () => {
    const { service, rebase, recorded } = fixture({ fork: { owner: "someone", pushable: false } });
    await expect(service.rebaseStack(windowId, command, signal(), "local-window")).resolves.toEqual(
      { status: "refused", reason: "head-not-pushable" },
    );
    expect(rebase).not.toHaveBeenCalled();
    expect(recorded()[0]?.payload).toMatchObject({
      result: { status: "refused", reason: "head-not-pushable" },
    });
  });

  it("pushes a fork head to the fork's address over the base remote's transport", async () => {
    const { service, rebase } = fixture({
      fork: { owner: "someone", pushable: true },
      strict: true,
    });
    await service.rebaseStack(windowId, command, signal(), "local-window");
    expect(rebase).toHaveBeenCalledWith(
      expect.objectContaining({
        git: "confined",
        layers: [
          expect.objectContaining({ number: 1, repository: "origin" }),
          expect.objectContaining({ number: 2, repository: "git@github.com:someone/octant.git" }),
        ],
      }),
      expect.anything(),
    );
  });

  it("refuses a confirmed head that moved, and a stack on another base", async () => {
    const { service, rebase } = fixture();
    await expect(
      service.rebaseStack(
        windowId,
        { ...command, items: [{ number: 1, headSha: headB }] },
        signal(),
        "local-window",
      ),
    ).resolves.toEqual({ status: "refused", reason: "stale" });
    await expect(
      service.rebaseStack(
        windowId,
        { ...command, baseBranch: "release" },
        signal(),
        "local-window",
      ),
    ).resolves.toEqual({ status: "refused", reason: "base-changed" });
    expect(rebase).not.toHaveBeenCalled();
  });

  it("runs one rebase per repository at a time and answers busy to a second", async () => {
    let release: (result: StackRebaseGitResult) => void = () => undefined;
    const { service } = fixture({
      git: () =>
        new Promise<StackRebaseGitResult>((resolve) => {
          release = resolve;
        }),
    });
    const first = service.rebaseStack(windowId, command, signal(), "local-window");
    await vi.waitFor(() => expect(release).not.toBe(undefined));
    await expect(service.rebaseStack(windowId, command, signal(), "local-window")).resolves.toEqual(
      { status: "busy" },
    );
    release({ status: "up-to-date", baseTip: "c".repeat(40) });
    await expect(first).resolves.toEqual({ status: "up-to-date" });
  });

  it("reports a conflict with its layer and paths and pushes nothing", async () => {
    const { service, recorded } = fixture({
      git: { status: "conflict", number: 2, paths: ["b.txt"], baseTip: "c".repeat(40) },
    });
    await expect(service.rebaseStack(windowId, command, signal(), "local-window")).resolves.toEqual(
      { status: "conflict", number: 2, paths: ["b.txt"] },
    );
    expect(recorded()[0]?.payload).toMatchObject({ result: { status: "conflict", number: 2 } });
  });

  it("journals a new head only for layers a refused push had already moved", async () => {
    const { service, recorded } = fixture({
      git: {
        status: "push-refused",
        baseTip: "c".repeat(40),
        layers: [
          { number: 1, oldHead: headA, newHead: "d".repeat(40) },
          { number: 2, oldHead: headB, newHead: "e".repeat(40) },
        ],
        moved: [1],
      },
    });
    await expect(service.rebaseStack(windowId, command, signal(), "local-window")).resolves.toEqual(
      { status: "push-refused", moved: [1] },
    );
    expect(recorded()[0]?.payload).toMatchObject({
      layers: [
        { number: 1, newHead: "d".repeat(40) },
        expect.not.objectContaining({ newHead: expect.anything() }),
      ],
    });
  });
});

describe("forkRemoteUrl", () => {
  it("writes the fork's address in the form the base remote uses", () => {
    expect(
      forkRemoteUrl("https://github.com/octant/octant.git", "octant", "octant", "me", "fork"),
    ).toBe("https://github.com/me/fork.git");
    expect(
      forkRemoteUrl("git@ghe.example.com:Octant/octant", "octant", "octant", "me", "octant"),
    ).toBe("git@ghe.example.com:me/octant");
    expect(forkRemoteUrl("/local/path", "octant", "octant", "me", "octant")).toBeUndefined();
  });
});
