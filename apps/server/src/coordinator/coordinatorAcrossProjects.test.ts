import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { createCoordinatorEscalationJournal } from "./coordinatorEscalationJournal";
import {
  acrossProjects,
  AWAY,
  AWAY_REMOVED,
  AWAY_SCOPE,
  AWAY_WORKER,
  checkoutThread,
  codeProject,
  COORDINATOR,
  HOME,
  HOME_WORKER,
  NOW,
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
    const h = harness(null);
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

describe("who may read a coordinator's workers across Projects", () => {
  const read = (h: AcrossProjectsHarness, personReads?: (projectId: unknown) => boolean) => {
    const graph = h.service.workspaceGraphSnapshot(COORDINATOR, {
      canViewProject: (projectId) => String(projectId) === HOME,
      ...(personReads === undefined ? {} : { personReads }),
    });
    return graph?.nodes.find((node) => node.assignmentId === AWAY_WORKER);
  };

  it("shows a worker in scope to the person, and hides it from any other viewer", () => {
    const h = harness();
    expect(read(h)).toMatchObject({ restricted: true, title: "Restricted assignment" });
    const shown = read(h, () => true);
    expect(shown?.restricted).toBeUndefined();
    expect(shown?.destination).toMatchObject({ projectId: AWAY, projectName: "Project 2" });
  });

  it("hides it again once its Project is not active, or the worker is outside the scope", () => {
    expect(read(harness(), () => false)).toMatchObject({ restricted: true });
    expect(read(harness(null), () => true)).toMatchObject({ restricted: true });
  });

  it("widens nothing for a viewer that does not hold the coordinator's own Project", () => {
    const graph = harness().service.workspaceGraphSnapshot(COORDINATOR, {
      canViewProject: () => false,
      personReads: () => true,
    });
    expect(graph?.nodes.find((node) => node.assignmentId === AWAY_WORKER)).toMatchObject({
      restricted: true,
    });
  });

  it("covers only the coordinator's own workers", () => {
    const h = harness();
    expect(h.service.scopeCoversWorker(COORDINATOR, AWAY_WORKER)).toBe(true);
    h.threads.set(AWAY_WORKER, checkoutThread(AWAY_WORKER, { projectId: AWAY }));
    expect(h.service.scopeCoversWorker(COORDINATOR, AWAY_WORKER)).toBe(false);
  });
});

describe("messages between a coordinator and its workers across Projects", () => {
  it("joins the two while the Project is open to them, each way", () => {
    for (const scope of [AWAY_SCOPE, AWAY_REMOVED]) {
      const h = harness(scope);
      expect(h.service.coordinatorReach(COORDINATOR, AWAY_WORKER)).toBe("directs");
      expect(h.service.coordinatorReach(AWAY_WORKER, COORDINATOR)).toBe("answers");
    }
  });

  it.each(Object.entries(shut))("closes both ways when the Project %s", (_name, close) => {
    const h = harness();
    close(h);
    expect(h.service.coordinatorReach(COORDINATOR, AWAY_WORKER)).toBe("closed");
    expect(h.service.coordinatorReach(AWAY_WORKER, COORDINATOR)).toBe("closed");
  });

  it("sends nothing to a home worker whose model another Project in scope refuses", () => {
    const h = harness();
    expect(h.service.coordinatorReach(COORDINATOR, HOME_WORKER)).toBeUndefined();
    h.threads.set(
      HOME_WORKER,
      checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR, modelId: "model-b" }),
    );
    h.refusedModels.add(`${AWAY} ${PROVIDER}:model-b`);
    expect(h.service.coordinatorReach(COORDINATOR, HOME_WORKER)).toBe("closed");
    // What it reports back carries nothing of the other Project.
    expect(h.service.coordinatorReach(HOME_WORKER, COORDINATOR)).toBeUndefined();
  });

  it("leaves a coordinator in one Project, and its worker a person moved, to the ordinary rules", () => {
    const h = harness(null);
    h.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`);
    expect(h.service.coordinatorReach(COORDINATOR, HOME_WORKER)).toBeUndefined();
    expect(h.service.coordinatorReach(COORDINATOR, AWAY_WORKER)).toBeUndefined();
  });

  it("ends between two Projects when the person stops the coordinator", () => {
    const h = harness();
    h.threads.set(COORDINATOR, checkoutThread(COORDINATOR));
    expect(h.service.coordinatorReach(COORDINATOR, AWAY_WORKER)).toBe("closed");
    expect(h.service.coordinatorReach(AWAY_WORKER, COORDINATOR)).toBe("closed");
    expect(h.service.coordinatorReach(COORDINATOR, HOME_WORKER)).toBeUndefined();
  });
});

describe("a worker's request across Projects", () => {
  const asking = () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-across-requests-"));
    const connection = openSqlite(join(directory, "events.sqlite3"));
    applyMigrations(connection, MIGRATIONS, () => NOW);
    const registries = createPhase1RuntimeRegistries();
    const clock = () => NOW;
    const escalations = createCoordinatorEscalationJournal({
      journal: new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock,
      }),
      connection,
      clock,
    });
    const messages: string[] = [];
    const h = harness(AWAY_SCOPE, {
      escalations,
      uuid: randomUUID,
      sendEscalationMessage: ({ fromThreadId, toThreadId, text }) => {
        if (h.service.coordinatorReach(fromThreadId, toThreadId) === "closed")
          return { status: "refused", message: "closed" };
        messages.push(text);
        return { status: "sent" };
      },
    });
    opened.push({
      close: () => {
        connection.close();
        rmSync(directory, { recursive: true, force: true });
      },
    } as AcrossProjectsHarness);
    const escalate = () =>
      h.service.escalate({
        callerThreadId: AWAY_WORKER,
        fields: {
          operation: "escalate",
          kind: "scope-change",
          summary: "Should I change the menu?",
        },
      });
    return { h, escalations, messages, escalate };
  };

  it("wakes the coordinator in its own Project and names the worker's", async () => {
    const { h, escalations, messages, escalate } = asking();
    expect((await escalate()).isError).toBe(false);
    expect(messages).toHaveLength(1);
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
    expect(escalations.openFor(AWAY_WORKER)[0]?.projectId).toBe(AWAY);
  });

  it("goes to the person while the Project is closed to the coordinator, and tells it nothing", async () => {
    const { h, messages, escalate } = asking();
    h.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    expect((await escalate()).result).toMatchObject({ asked: "person" });
    await h.service.sweep();
    expect(messages).toEqual([]);
    expect(h.hostTurns).toEqual([]);
    expect(h.service.escalationsForPerson()).toHaveLength(1);
    expect(h.service.contextFor(COORDINATOR)).not.toContain(AWAY_WORKER);
  });

  it("passes an open request to the person when the person stops the coordinator", async () => {
    const { h, escalate } = asking();
    await escalate();
    h.threads.set(COORDINATOR, checkoutThread(COORDINATOR));
    await h.service.sweep();
    expect(h.service.escalationsForPerson().map(({ worker }) => String(worker.id))).toEqual([
      AWAY_WORKER,
    ]);
  });
});
