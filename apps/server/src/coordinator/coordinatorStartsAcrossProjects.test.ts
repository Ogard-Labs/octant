import {
  decodeThreadId,
  decodeWindowId,
  type CheckoutSettings,
  type Project,
} from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { approvedWorkingFolderId } from "../approvedWorkingFolders";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import {
  acrossProjects,
  AWAY,
  AWAY_REMOVED,
  AWAY_SCOPE,
  AWAY_WORKER,
  checkoutThread,
  codeProject,
  COORDINATOR,
  ELSEWHERE,
  HOME,
  HOME_WORKER,
  PROVIDER,
  scopeEntry,
  windowId,
  type AcrossProjectsHarness,
} from "./coordinatorAcrossProjects.test-support";
import type { CoordinatorServicePorts } from "./coordinatorService";

const opened: AcrossProjectsHarness[] = [];
afterEach(() => {
  for (const harness of opened.splice(0)) harness.close();
});
const unasked = { coordinatorStarting: "start-without-asking" } as CheckoutSettings;
const harness = (scope?: unknown, extra: Partial<CoordinatorServicePorts> = {}) => {
  const made = acrossProjects(scope, { hostDispatchWindowId: ROUTINE_HOST_SCOPE_ID, ...extra });
  made.settings = unasked;
  opened.push(made);
  return made;
};
const start = (h: AcrossProjectsHarness, fields: Record<string, unknown> = {}, id?: string) =>
  h.service.start({
    callerThreadId: COORDINATOR,
    windowId,
    fields: { operation: "start", title: "Fix it", prompt: "Fix the build.", ...fields },
    profileAllowsStart: true,
    scopeOrigin: {},
    ...(id === undefined ? {} : { assignmentId: id }),
  });
const creations = (h: AcrossProjectsHarness) =>
  h.executed.flatMap(({ command, ...rest }) =>
    command.kind === THREAD_COMMAND.checkout.createManaged ? [{ command, ...rest }] : [],
  );
const setScope = (h: AcrossProjectsHarness, coordinatorScope: unknown) =>
  h.threads.set(COORDINATOR, {
    ...h.threads.get(COORDINATOR),
    coordinatorScope,
  } as never);

const FOLDER_ROOT = "/repos/shared-docs";
const withFolder = codeProject(AWAY, {
  extraFolders: [{ canonicalRoot: FOLDER_ROOT, addedAt: "2026-12-30T12:00:00.000Z" }],
});
const FOLDER = String(approvedWorkingFolderId(withFolder as never, FOLDER_ROOT));

describe("starting a worker in another Project", () => {
  it("makes it there, from that Project's own branch, under the host", async () => {
    const h = harness();
    const answer = await start(h, { projectId: AWAY });
    expect(answer.isError).toBe(false);
    const [made] = creations(h);
    expect(made?.windowId).toBe(ROUTINE_HOST_SCOPE_ID);
    expect(made?.context).toMatchObject({ coordinatorThreadId: COORDINATOR });
    expect(made?.command).toMatchObject({
      projectId: AWAY,
      bindingRevisionId: `7${AWAY.slice(1)}`,
      sourceBranch: "trunk-2",
      startFromOrigin: false,
      deliveryTarget: {
        proposedBaseBranch: "trunk-2",
        remoteName: "origin",
        proposedBaseRepository: "local/Project 2",
      },
    });
    expect(answer.result).toMatchObject({
      status: "started",
      reference: `${String(made?.command.threadId)}@${AWAY}`,
    });
    expect(h.service.workersOf(COORDINATOR)?.workers).toHaveLength(3);
  });

  it.each(["reviews", "retries"])(
    "names no worker in %s that a person moved out of the scope, as a coordinator in one Project may",
    async (field) => {
      for (const [scope, allowed] of [
        [AWAY_SCOPE, false],
        [null, true],
      ] as const) {
        const h = harness(scope, {
          readRoles: () =>
            ({
              host: {
                slots: [
                  {
                    id: "default",
                    candidates: [
                      { hostId: windowId, providerInstanceId: PROVIDER, modelId: "model-a" },
                    ],
                  },
                ],
                jobSlots: [],
              },
            }) as never,
          candidateFacts: () => ({
            label: "Model",
            providerName: "Provider",
            providerKind: "provider",
            allowed: true,
            toolsVerified: true,
            readsImages: true,
          }),
        });
        h.threads.set(
          HOME_WORKER,
          checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR, projectId: ELSEWHERE }),
        );
        const answer = await start(h, { task: "feature", size: "normal", [field]: HOME_WORKER });
        expect(answer.isError).toBe(!allowed);
        if (!allowed) {
          expect(answer.result).toMatchObject({
            reason: "policy",
            message: `${field} names no worker this coordinator started.`,
          });
        }
        expect(creations(h)).toHaveLength(allowed ? 1 : 0);
      }
    },
  );

  it("leaves a home start on the coordinator's own branch and window", async () => {
    const hostDispatchWindowId = decodeWindowId("10000000-0000-4000-8000-0000000000ff");
    const h = harness(AWAY_SCOPE, { hostDispatchWindowId });
    expect((await start(h)).isError).toBe(false);
    expect((await start(h, { projectId: AWAY })).isError).toBe(false);
    const { proposedBaseRepository } = checkoutThread(COORDINATOR).deliveryTarget;
    expect(creations(h)).toMatchObject([
      {
        windowId,
        command: {
          projectId: HOME,
          sourceBranch: "main",
          deliveryTarget: { proposedBaseRepository },
        },
      },
      { windowId: hostDispatchWindowId, command: { projectId: AWAY, sourceBranch: "trunk-2" } },
    ]);
  });

  it.each([
    ["outside the scope", AWAY_SCOPE, ELSEWHERE],
    ["with no scope", null, AWAY],
    ["the person removed", AWAY_REMOVED, AWAY],
  ])("refuses a Project %s and makes nothing", async (_name, scope, projectId) => {
    const h = harness(scope);
    const answer = await start(h, { projectId });
    expect(answer).toMatchObject({ isError: true, result: { reason: "policy" } });
    expect(h.executed).toEqual([]);
  });

  it.each([
    ["archived", { lifecycle: "archived" }],
    ["closed to agents in other Projects", { crossProjectThreadReads: "disabled" }],
  ])("refuses a Project that is %s", async (_name, overrides) => {
    const h = harness();
    h.projects.set(AWAY, codeProject(AWAY, overrides));
    expect(await start(h, { projectId: AWAY })).toMatchObject({
      isError: true,
      result: { reason: "unavailable" },
    });
    expect(h.executed).toEqual([]);
  });

  it("names the Project that refuses the model only to a turn with the scope", async () => {
    const h = harness();
    h.refusedModels.add(`${AWAY} ${PROVIDER}:model-b`);
    const told = async (scopeOrigin?: object, fields = {}) =>
      JSON.stringify(
        await h.service.start({
          callerThreadId: COORDINATOR,
          windowId,
          fields: { operation: "start", title: "Fix it", prompt: "Fix it.", ...fields },
          profileAllowsStart: true,
          scopeOrigin,
        } as never),
      );
    const other = { providerInstanceId: PROVIDER, modelId: "model-b" };
    expect(await told({}, other)).toContain("The provider rule of Project 2");
    expect(await told(undefined, other)).not.toContain("Project 2");
    h.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`);
    expect(await told({})).toContain("The provider rule of Project 2");
    const unnamed = await told();
    expect(unnamed).toContain("A Project this coordinator works in does not allow this model.");
    expect(unnamed).not.toContain("Project 2");
  });

  it("holds every model to the provider rule of every Project, at home too", async () => {
    for (const [refusing, projectId] of [
      [AWAY, HOME],
      [HOME, AWAY],
      [AWAY, AWAY],
    ]) {
      const h = harness();
      h.refusedModels.add(`${String(refusing)} ${PROVIDER}:model-b`);
      const named = { projectId, providerInstanceId: PROVIDER, modelId: "model-b" };
      expect(await start(h, named)).toMatchObject({
        isError: true,
        result: { reason: "model-not-eligible" },
      });
      expect(h.executed).toEqual([]);
      expect((await start(h, { projectId })).isError).toBe(false);
    }
  });

  it("stops at the spend ceiling of either Project", async () => {
    for (const spent of [HOME, AWAY]) {
      const h = harness(AWAY_SCOPE, {
        spendCeilingAvailable: ({ projectId }) =>
          String(projectId) === spent ? { ok: false, message: "Spent." } : { ok: true },
      });
      expect(await start(h, { projectId: AWAY })).toMatchObject({
        isError: true,
        result: { message: "Spent." },
      });
      expect(h.executed).toEqual([]);
    }
  });

  it("starts nothing unasked where either Project asks first", async () => {
    for (const asks of [HOME, AWAY]) {
      const h = harness();
      h.settings = {
        ...unasked,
        coordinatorStartingByProject: { [asks]: "propose-for-approval" },
      } as CheckoutSettings;
      await start(h, { projectId: AWAY });
      expect(creations(h)).toEqual([]);
    }
  });

  it("begins in a folder the person chose, and never swaps one that is gone", async () => {
    const scope = {
      projects: [scopeEntry(AWAY)],
      folders: [{ projectId: AWAY, folderId: FOLDER }],
    };
    const h = harness(scope);
    h.projects.set(AWAY, withFolder);
    const call = { projectId: AWAY, workingFolderId: FOLDER };
    expect((await start(h, call)).isError).toBe(false);
    expect(creations(h)[0]?.command).toMatchObject(call);
    expect(h.service.contextFor(COORDINATOR, { holdsScope: true })).toContain(
      `  - folder ${FOLDER}: shared-docs`,
    );

    h.projects.set(AWAY, codeProject(AWAY));
    expect(await start(h, call)).toMatchObject({ result: { reason: "unavailable" } });
    h.projects.set(AWAY, withFolder);
    setScope(h, AWAY_SCOPE);
    expect(await start(h, call)).toMatchObject({ result: { reason: "policy" } });
    expect(creations(h)).toHaveLength(1);
  });

  it("keeps a review, and a branch taken from a worker, in that worker's Project", async () => {
    const h = harness();
    for (const fields of [
      { projectId: AWAY, reviews: HOME_WORKER },
      { reviews: AWAY_WORKER },
      { after: [AWAY_WORKER], baseFromDependency: true },
    ]) {
      expect(await start(h, fields)).toMatchObject({ result: { reason: "policy" } });
    }
    expect(h.executed).toEqual([]);
  });

  it("answers a repeated call with the worker it already made there", async () => {
    const h = harness();
    const id = "50000000-0000-4000-8000-0000000000aa";
    await start(h, { projectId: AWAY }, id);
    expect((await start(h, { projectId: AWAY }, id)).result).toMatchObject({
      reference: `${id}@${AWAY}`,
    });
    expect(creations(h)).toHaveLength(1);
  });

  it("tells the coordinator where it may start work, and nothing of a closed Project", () => {
    const h = harness();
    const open = h.service.contextFor(COORDINATOR, { holdsScope: true });
    expect(open).toContain(`- ${HOME}: Project 1 (this Project)`);
    expect(open).toContain(`- ${AWAY}: Project 2`);
    h.projects.set(AWAY, codeProject(AWAY, { lifecycle: "archived" }));
    const closed = h.service.contextFor(COORDINATOR, { holdsScope: true });
    expect(closed).toContain(`- ${AWAY}: closed to you now`);
    expect(closed).not.toContain("Project 2");
    expect(harness(null).service.contextFor(COORDINATOR, { holdsScope: true })).not.toContain(
      "projectId",
    );
  });
});

describe("a change while the worker is being made", () => {
  const changes: ReadonlyArray<
    readonly [string, (h: AcrossProjectsHarness) => void, ReadonlyArray<string>]
  > = [
    ["the person removes the Project", (h) => setScope(h, AWAY_REMOVED), [AWAY]],
    [
      "the person removes the Project and adds it again",
      (h) => setScope(h, { projects: [scopeEntry(AWAY, ELSEWHERE)] }),
      [AWAY],
    ],
    [
      "the Project closes to agents in others",
      (h) => h.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" })),
      [AWAY],
    ],
    [
      "a Project in scope refuses the model",
      (h) => h.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`),
      [AWAY, HOME],
    ],
    [
      "the person stops the coordinator",
      (h) => {
        const { coordinator: _role, ...stopped } = h.threads.get(COORDINATOR) ?? {};
        h.threads.set(COORDINATOR, stopped as never);
      },
      [AWAY],
    ],
    [
      "the Project begins to ask first",
      (h) => {
        h.settings = {
          ...unasked,
          coordinatorStartingByProject: { [AWAY]: "propose-for-approval" },
        } as CheckoutSettings;
      },
      [AWAY],
    ],
  ];
  it.each(changes)("makes no worker when %s", async (_name, change, projectIds) => {
    for (const projectId of projectIds) {
      const h = harness();
      h.whileCreating = () => change(h);
      const before = h.threads.size;
      expect((await start(h, { projectId })).isError).toBe(true);
      expect(h.threads.size).toBe(before);
      expect(h.hostTurns).toEqual([]);
    }
  });
});

describe("a worker a person moved to another Project", () => {
  it.each(["reviews", "retries"])(
    "is still one its one-Project coordinator may name in %s",
    async (field) => {
      const h = harness(null, {
        readRoles: () => ({
          host: {
            slots: ["default", "deep", "slow"].map((id) => ({
              id,
              candidates: [{ hostId: windowId, providerInstanceId: PROVIDER, modelId: "model-a" }],
            })),
            jobSlots: [],
          } as never,
        }),
        candidateFacts: () => ({
          label: "Model",
          providerName: "Provider",
          providerKind: "provider",
          allowed: true,
          toolsVerified: true,
          readsImages: true,
        }),
      });
      const answer = await start(h, {
        task: "feature",
        size: "hard",
        [field]: `${AWAY_WORKER}@${AWAY}`,
      });
      expect(JSON.stringify(answer.result)).not.toContain("names no worker");
      // One another coordinator started stays refused.
      h.threads.set(AWAY_WORKER, {
        ...h.threads.get(AWAY_WORKER),
        coordinatorThreadId: HOME_WORKER,
      } as never);
      const foreign = await start(h, { task: "feature", size: "hard", [field]: AWAY_WORKER });
      expect(JSON.stringify(foreign.result)).toContain("names no worker");
    },
  );
});

describe("a replacement model for a worker in another Project", () => {
  const MODEL = (modelId: string) => ({ hostId: windowId, providerInstanceId: PROVIDER, modelId });
  const offered = async (moved: "moved" | "refused" = "refused") => {
    const asked: string[] = [];
    let failed = false;
    const moves: string[] = [];
    const h: AcrossProjectsHarness = harness(AWAY_SCOPE, {
      readRoles: (projectId) => {
        asked.push(String(projectId));
        return {
          host: {
            slots: [
              { id: "default", candidates: [MODEL("model-a")] },
              { id: "deep", askBeforeUsing: true, candidates: [MODEL("model-b")] },
            ],
            jobSlots: [],
          },
        } as never;
      },
      candidateFacts: (_project: Project, { modelId }) => ({
        label: String(modelId),
        providerName: "Provider",
        providerKind: "provider",
        allowed: true,
        toolsVerified: true,
        readsImages: true,
        ...(failed && String(modelId) === "model-a" ? { notReady: "provider-down" as const } : {}),
      }),
      firstTurnFailedBeforeWork: () => failed,
      moveWorkerToModel: async (mover, candidate) => {
        moves.push(String(candidate.modelId));
        if (moved === "moved")
          h.threads.set(String(mover.id), { ...mover, modelId: candidate.modelId } as never);
        return moved;
      },
    });
    const answer = await start(h, { projectId: AWAY, task: "feature", size: "normal" });
    const worker = String((answer.result as { reference: string }).reference).split("@")[0] ?? "";
    failed = true;
    h.states.set(worker, "idle");
    h.turns.set(worker, { id: "turn-1", status: "failed" } as never);
    await h.service.sweep();
    return { h, asked, moves, worker: decodeThreadId(worker) };
  };
  const approve = (
    h: AcrossProjectsHarness,
    canAct?: (projectId: unknown) => boolean,
    decidedFrom?: typeof windowId,
  ) => {
    const [review] = h.service.fallbackReviewsOf(COORDINATOR);
    if (review === undefined) throw new Error("No replacement was offered.");
    return h.service.resolveFallbackReview(
      COORDINATOR,
      {
        kind: "approve-first-turn-fallback",
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      } as never,
      undefined,
      canAct,
      decidedFrom,
    );
  };

  it.each([
    ["a local window", {}],
    ["a device paired at Full", { deviceId: String(windowId) }],
    ["a device below Full", undefined],
  ])("starts the worker again with the origin of %s that decided it", async (_from, origin) => {
    const { h, moves, worker } = await offered("moved");
    h.windowOrigins.set(String(windowId), origin);
    const before = h.hostTurns.length;
    await approve(h, undefined, windowId);
    expect(moves).toEqual(["model-b"]);
    expect(h.hostTurns.slice(before)).toEqual([
      expect.objectContaining({ threadId: String(worker), scopeOrigin: origin }),
    ]);
  });

  it("reads the roles of the Project the worker goes to", async () => {
    expect(new Set((await offered()).asked)).toEqual(new Set([AWAY]));
  });

  it("is decided only from a window that shows that Project", async () => {
    const { h, moves } = await offered();
    expect(await approve(h, (projectId) => String(projectId) === HOME)).toMatchObject({
      status: "refused",
      message: expect.stringContaining("Open the worker"),
    });
    expect(moves).toEqual([]);
  });

  it("is refused once another Project in the scope refuses the model", async () => {
    const { h, moves } = await offered();
    h.refusedModels.add(`${HOME} ${PROVIDER}:model-b`);
    expect(await approve(h)).toMatchObject({
      status: "refused",
      message: expect.stringContaining("The provider rule of Project 1"),
    });
    expect(moves).toEqual([]);
  });
});
