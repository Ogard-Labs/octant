import type { CheckoutSettings } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acrossProjects,
  AWAY,
  AWAY_REMOVED,
  AWAY_SCOPE,
  AWAY_WORKER,
  codeProject,
  COORDINATOR,
  endTurn,
  HOME,
  HOME_WORKER,
  NOW,
  PROVIDER,
  type AcrossProjectsHarness,
} from "./coordinatorAcrossProjects.test-support";

const opened: AcrossProjectsHarness[] = [];
afterEach(() => {
  for (const h of opened.splice(0)) h.close();
});
const host = (...input: Parameters<typeof acrossProjects>) => {
  const made = acrossProjects(...input);
  opened.push(made);
  return made;
};
const change = (h: AcrossProjectsHarness, id: string, fields: Record<string, unknown>) =>
  h.threads.set(id, { ...h.threads.get(id), ...fields } as never);
const evidence = (h: AcrossProjectsHarness) =>
  h.service.workspaceGraphSnapshot(COORDINATOR, { canViewProject: () => true })?.doneWhen ?? [];

const shut = [
  [
    "archived",
    (h: AcrossProjectsHarness) =>
      h.projects.set(AWAY, codeProject(AWAY, { lifecycle: "archived" })),
    "closed to this coordinator",
  ],
  [
    "shut to agents",
    (h: AcrossProjectsHarness) =>
      h.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" })),
    "closed to this coordinator",
  ],
  [
    "refusing the model",
    (h: AcrossProjectsHarness) => h.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`),
    "closed to this coordinator",
  ],
  [
    "out of scope",
    (h: AcrossProjectsHarness) => change(h, COORDINATOR, { coordinatorScope: AWAY_REMOVED }),
    "outside",
  ],
] as const;

describe("Done when across Projects", () => {
  const threadDone = { items: [{ kind: "thread-done", threadId: AWAY_WORKER }] };
  const PR = { repositoryOwner: "octant", repositoryName: "site", number: 7 };
  const merged = { items: [{ kind: "pull-request-merged", ...PR }] };
  const observe = () => vi.fn(async () => ({ status: "observed", state: "merged" }) as const);
  const workerPullRequestHead = (id: string) =>
    id === AWAY_WORKER ? ({ ...PR, state: "merged" } as const) : undefined;

  it("holds once its worker in the other Project settles", async () => {
    const h = host();
    change(h, COORDINATOR, { coordinatorDoneWhen: threadDone });
    await h.service.sweep();
    expect(h.hostTurns.at(-1)?.prompt).toContain(`thread ${AWAY_WORKER} is not settled`);
    const turns = h.hostTurns.length;
    change(h, AWAY_WORKER, { completedAt: NOW });
    h.clock += 3_600_000;
    await h.service.sweep();
    expect(h.hostTurns.slice(turns).some(({ prompt }) => prompt.includes("not settled"))).toBe(
      false,
    );
    expect(evidence(h)).toMatchObject([{ met: true, workerThreadId: AWAY_WORKER }]);
  });

  it.each(shut)("never counts a settled worker while its Project is %s", async (_n, close, why) => {
    const h = host();
    change(h, COORDINATOR, { coordinatorDoneWhen: threadDone });
    change(h, AWAY_WORKER, { completedAt: NOW, title: "Private title" });
    close(h);
    await h.service.sweep();
    const told = h.hostTurns.map(({ prompt }) => prompt).join("\n");
    expect(told).toContain(why);
    expect(told).not.toContain("Private title");
    const [item] = evidence(h);
    expect(item).toMatchObject({ met: false, settled: false });
    expect(item?.statusReason).toContain("does not count");
    expect(item?.label).not.toContain("Private title");
  });

  it("reads another thread in the Project in scope as not found", async () => {
    const h = host();
    change(h, COORDINATOR, { coordinatorDoneWhen: threadDone });
    change(h, AWAY_WORKER, { completedAt: NOW, coordinatorThreadId: undefined });
    await h.service.sweep();
    expect(h.hostTurns.at(-1)?.prompt).toContain(`thread ${AWAY_WORKER} was not found`);
    expect(evidence(h)).toMatchObject([{ met: false }]);
    // The same thread counts once it is the coordinator's own worker.
    change(h, AWAY_WORKER, { coordinatorThreadId: COORDINATOR });
    h.clock += 3_600_000;
    await h.service.sweep();
    expect(evidence(h)).toMatchObject([{ met: true }]);
  });

  it("reads a worker's pull request through the worker's Project", async () => {
    const observePullRequest = observe();
    const h = host(AWAY_SCOPE, { observePullRequest, workerPullRequestHead });
    change(h, COORDINATOR, { coordinatorDoneWhen: merged });
    await h.service.sweep();
    expect(observePullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: AWAY }),
      expect.anything(),
    );
    expect(evidence(h)).toMatchObject([{ met: true }]);
  });

  it.each(shut)(
    "never counts a worker's pull request while its Project is %s",
    async (_n, close, why) => {
      const observePullRequest = observe();
      const h = host(AWAY_SCOPE, { observePullRequest, workerPullRequestHead });
      change(h, COORDINATOR, { coordinatorDoneWhen: merged });
      close(h);
      await h.service.sweep();
      expect(observePullRequest).not.toHaveBeenCalled();
      expect(h.hostTurns.map(({ prompt }) => prompt).join("\n")).toContain(why);
      expect(evidence(h)).toMatchObject([
        { met: false, statusReason: expect.stringContaining("does not count") },
      ]);
    },
  );

  it("does not count a pull request whose Project the person removes during the read", async () => {
    let h: AcrossProjectsHarness | undefined;
    const made = host(AWAY_SCOPE, {
      workerPullRequestHead,
      observePullRequest: async () => {
        if (h !== undefined) change(h, COORDINATOR, { coordinatorScope: AWAY_REMOVED });
        return { status: "observed", state: "merged" };
      },
    });
    h = made;
    change(h, COORDINATOR, { coordinatorDoneWhen: merged });
    await h.service.sweep();
    expect(h.hostTurns.map(({ prompt }) => prompt).join("\n")).toContain("outside");
    expect(evidence(h)).toMatchObject([{ met: false }]);
  });
});

describe("automatic review across Projects", () => {
  const REVIEWER = "60000000-0000-4000-8000-000000000010";
  const candidate = (providerInstanceId: string, modelId: string) => ({
    hostId: "00000000-0000-4000-8000-0000000000aa",
    providerInstanceId,
    modelId,
  });
  const readRoles = vi.fn(() => ({
    host: {
      slots: [
        { id: "default", candidates: [candidate(PROVIDER, "model-a")] },
        { id: "slow", candidates: [candidate(REVIEWER, "reviewer-model")] },
      ] as never,
      jobSlots: [],
    },
  }));
  const propose = vi.fn(() => ({ status: "refused", message: "Not in this test." }) as const);
  const reviewing = (settings: Record<string, unknown>) => {
    propose.mockClear();
    const h = host(AWAY_SCOPE, {
      propose,
      autoReviewWindowId: "10000000-0000-4000-8000-000000000001" as never,
      threadEvidence: (threads) =>
        new Map(threads.map((t) => [String(t.id), { changedFiles: 2 }])) as never,
      readRoles,
      candidateFacts: (_project, model) => ({
        label: String(model.modelId),
        providerKind: String(model.providerInstanceId) === REVIEWER ? "codex" : "claude-code",
        providerName: "Provider",
        allowed: true,
        toolsVerified: true,
        readsImages: true,
        contextTokens: 200_000,
      }),
    });
    h.settings = { coordinatorStarting: "start-without-asking", ...settings } as CheckoutSettings;
    return h;
  };
  const finish = async (
    h: AcrossProjectsHarness,
    worker: string,
    origin: Parameters<typeof endTurn>[2] = { from: {} },
  ) => {
    h.states.set(worker, "working");
    await h.service.sweep();
    endTurn(h, worker, origin);
    await h.service.sweep();
  };
  const made = (h: AcrossProjectsHarness) =>
    h.executed.flatMap(({ command }) =>
      command.kind === THREAD_COMMAND.checkout.createManaged ? [String(command.projectId)] : [],
    );
  const onAway = { coordinatorAutoReviewByProject: { [AWAY]: true } };

  it("runs in the reviewed worker's Project, under that Project's choice and roles", async () => {
    const h = reviewing(onAway);
    await finish(h, HOME_WORKER);
    expect(made(h)).toEqual([]);
    readRoles.mockClear();
    await finish(h, AWAY_WORKER);
    expect(made(h)).toEqual([AWAY]);
    expect(readRoles).toHaveBeenCalledWith(AWAY);
  });

  it.each([HOME, AWAY])("starts none while %s asks before starting workers", async (projectId) => {
    const h = reviewing({
      ...onAway,
      coordinatorStartingByProject: { [projectId]: "propose-for-approval" },
    });
    await finish(h, AWAY_WORKER);
    expect(made(h)).toEqual([]);
    expect(propose).not.toHaveBeenCalled();
    // The same work gets its review where neither Project asks.
    const free = reviewing(onAway);
    await finish(free, AWAY_WORKER);
    expect(made(free)).toEqual([AWAY]);
  });

  it("starts none for a worker in a Project out of scope", async () => {
    const h = reviewing(onAway);
    change(h, COORDINATOR, { coordinatorScope: AWAY_REMOVED });
    await finish(h, AWAY_WORKER);
    expect(made(h)).toEqual([]);
    expect(propose).not.toHaveBeenCalled();
    expect(h.executed).toEqual([]);
    const kept = reviewing(onAway);
    await finish(kept, AWAY_WORKER);
    expect(made(kept)).toEqual([AWAY]);
  });

  it("starts none in another Project for a turn without the scope, and one at home as before", async () => {
    const lost = { deviceId: "10000000-0000-4000-8000-0000000000d1" };
    for (const from of [undefined, lost]) {
      const h = reviewing({ coordinatorAutoReview: true });
      h.loweredDevices.add(lost.deviceId);
      await finish(h, AWAY_WORKER, { from });
      await h.service.sweep();
      expect(h.executed).toEqual([]);
      await finish(h, HOME_WORKER, { from });
      expect(made(h)).toEqual([HOME]);
    }
  });

  it("waits while the Project is closed and starts once it opens", async () => {
    const h = reviewing(onAway);
    h.states.set(AWAY_WORKER, "working");
    await h.service.sweep();
    endTurn(h, AWAY_WORKER);
    h.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    await h.service.sweep();
    expect(made(h)).toEqual([]);
    h.projects.set(AWAY, codeProject(AWAY));
    await h.service.sweep();
    expect(made(h)).toEqual([AWAY]);
  });
});
