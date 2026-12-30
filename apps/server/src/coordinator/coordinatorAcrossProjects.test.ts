import { afterEach, describe, expect, it } from "vitest";
import {
  acrossProjects,
  AWAY,
  AWAY_REMOVED,
  AWAY_SCOPE,
  AWAY_WORKER,
  codeProject,
  COORDINATOR,
  HOME,
  HOME_WORKER,
  PROVIDER,
  type AcrossProjectsHarness,
} from "./coordinatorAcrossProjects.test-support";

const opened: AcrossProjectsHarness[] = [];
afterEach(() => {
  for (const harness of opened.splice(0)) harness.close();
});
const harness = (...input: Parameters<typeof acrossProjects>) => {
  const made = acrossProjects(...input);
  opened.push(made);
  return made;
};
const shut = {
  "is archived": (h: AcrossProjectsHarness) =>
    h.projects.set(AWAY, codeProject(AWAY, { lifecycle: "archived" })),
  "is closed to agents in other Projects": (h: AcrossProjectsHarness) =>
    h.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" })),
  "no longer admits the coordinator's model": (h: AcrossProjectsHarness) =>
    h.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`),
};

describe("a coordinator's workers across Projects", () => {
  it("lists workers at home, in scope and in a removed Project, each under its own Project", () => {
    for (const scope of [AWAY_SCOPE, AWAY_REMOVED]) {
      const h = harness(scope);
      const context = h.service.contextFor(COORDINATOR) ?? "";
      expect(context).toContain(`- ${HOME_WORKER}@${HOME}: idle`);
      expect(context).toContain(`- ${AWAY_WORKER}@${AWAY}: idle`);
      expect(h.service.workersOf(COORDINATOR)?.workers).toHaveLength(2);
      expect(h.service.isWorkerOfCoordinator(AWAY_WORKER)).toBe(true);
    }
  });

  it("leaves out a worker in another Project when the coordinator has no scope", () => {
    const h = harness();
    h.threads.set(COORDINATOR, {
      ...h.threads.get(COORDINATOR)!,
      coordinatorScope: undefined,
    } as never);
    expect(h.service.contextFor(COORDINATOR)).not.toContain(AWAY_WORKER);
    expect(h.service.isWorkerOfCoordinator(AWAY_WORKER)).toBe(false);
  });

  it.each(Object.entries(shut))("says nothing of a worker whose Project %s", (_name, close) => {
    const h = harness();
    close(h);
    const context = h.service.contextFor(COORDINATOR) ?? "";
    expect(context).not.toContain(AWAY_WORKER);
    expect(context).toContain("1 of your workers is in a Project that is closed to you now.");
    expect(context).toContain(`- ${HOME_WORKER}@${HOME}: idle`);
  });

  it("wakes the coordinator for a worker in another Project", async () => {
    const h = harness();
    h.states.set(AWAY_WORKER, "working");
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
    h.states.set(AWAY_WORKER, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    expect(h.service.contextFor(COORDINATOR)).toContain(`- ${AWAY_WORKER}@${AWAY} became idle`);
  });

  it("holds a change back while the Project is closed and tells it once it opens", async () => {
    const h = harness();
    h.states.set(AWAY_WORKER, "working");
    await h.service.sweep();
    h.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    h.states.set(AWAY_WORKER, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
    h.projects.set(AWAY, codeProject(AWAY));
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
  });

  it("keeps a noticed change that a Project closed over before the turn could carry it", async () => {
    const h = harness();
    h.states.set(AWAY_WORKER, "working");
    h.states.set(COORDINATOR, "working");
    await h.service.sweep();
    h.states.set(AWAY_WORKER, "idle");
    await h.service.sweep();
    h.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    expect(h.service.contextFor(COORDINATOR)).not.toContain(AWAY_WORKER);
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
    h.projects.set(AWAY, codeProject(AWAY));
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    expect(h.service.contextFor(COORDINATOR)).toContain(`${AWAY_WORKER}@${AWAY} became idle`);
  });
});
