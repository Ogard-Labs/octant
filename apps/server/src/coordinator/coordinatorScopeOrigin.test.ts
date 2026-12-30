import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeProjectId, decodeWindowId, type CheckoutSettings } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentMessageBodyStore } from "../agentMessage/agentMessageBodyStore";
import { AgentMessageProjection } from "../agentMessage/agentMessageProjection";
import { AgentMessageService } from "../agentMessage/agentMessageService";
import { approvedWorkingFolderId } from "../approvedWorkingFolders";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import {
  coordinatorScopeOriginOf,
  turnHoldsCoordinatorScope,
  type TurnScopeFacts,
} from "../turnScope";
import {
  acrossProjects,
  acrossProjectsWithPlanner,
  AWAY,
  AWAY_SCOPE,
  AWAY_WORKER,
  checkoutThread,
  codeProject,
  COORDINATOR,
  endTurn,
  HOME,
  HOME_WORKER,
  NOW,
  PROVIDER,
  windowId,
  type AcrossProjectsHarness,
} from "./coordinatorAcrossProjects.test-support";
import { createCoordinatorEscalationJournal } from "./coordinatorEscalationJournal";
import { createCoordinatorWakeJournal } from "./coordinatorWakeJournal";

const closing: Array<() => void> = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});
const opened = <T extends { readonly close: () => void }>(made: T): T => {
  closing.push(made.close);
  return made;
};
const host = (...input: Parameters<typeof acrossProjects>) => opened(acrossProjects(...input));
const FULL = "10000000-0000-4000-8000-0000000000d1";
const RESTRICTED = "10000000-0000-4000-8000-0000000000d2";
const device = { deviceId: FULL };
const facts: TurnScopeFacts = {
  registeredWindowIds: () => [windowId],
  isPairedDeviceScope: (id) => [FULL, RESTRICTED].includes(String(id)),
  isRestrictedDeviceScope: (id) => String(id) === RESTRICTED,
};
/** Where a turn, or an act, came from, by who is behind it. */
const origins = [
  ["the person's", {}],
  ["a Full device's", device],
  ["nobody's with the scope", undefined],
] as const;

/** The mailbox over the same journal, so a message sent wakes as on the host. */
function mailbox(h: ReturnType<typeof acrossProjectsWithPlanner>) {
  const root = mkdtempSync(join(tmpdir(), "octant-origin-mail-"));
  closing.push(() => rmSync(root, { recursive: true, force: true }));
  return new AgentMessageService({
    journal: h.journal,
    connection: h.connection,
    uuid: randomUUID,
    clock: () => NOW,
    actor: { kind: "local-user", actorId: randomUUID() },
    projection: new AgentMessageProjection(),
    bodyStore: new AgentMessageBodyStore(root),
    resolveEndpoint: (id) => {
      const thread = h.base.threads.get(id);
      return thread && { mode: "code", projectId: String(thread.projectId), terminal: false };
    },
    coordinatorReach: (from, to) => h.coordinator().coordinatorReach(from, to),
    scopeOriginStands: (origin) => turnHoldsCoordinatorScope(origin, facts),
    recordExternalContentIngestion: () => ({
      kind: "recorded",
      taint: { externalContentIngested: true, ingestedSources: ["agent-message"] },
    }),
    openModes: ["chat", "work", "code"],
  } as ConstructorParameters<typeof AgentMessageService>[0]);
}

describe("a chain that a device's message started", () => {
  it.each([
    ["a device below Full", RESTRICTED, undefined, HOME_WORKER],
    ["the person's own window", String(windowId), {}, HOME_WORKER],
    ["the person's own window, to another Project", String(windowId), {}, AWAY_WORKER],
    ["a Full device, to another Project", FULL, device, AWAY_WORKER],
  ])("keeps the scope of %s to the coordinator's second wake", async (_n, from, origin, worker) => {
    const h = opened(acrossProjectsWithPlanner());
    const mail = mailbox(h);
    const send = async (sender: string, recipient: string, coordinatorScopeOrigin: unknown) => {
      const [answer] = await mail.send({
        senderThreadId: sender,
        recipients: [{ threadId: recipient }],
        body: "Go on.",
        coordinatorScopeOrigin,
      } as never);
      expect(answer?.status).toBe("sent");
    };
    // The message from the device runs a turn on the coordinator, which writes
    // to its worker; the worker's turn answers.
    await send(COORDINATOR, worker, coordinatorScopeOriginOf(decodeWindowId(from), facts));
    await vi.waitFor(() => expect(h.base.hostTurns).toHaveLength(1));
    await send(worker, COORDINATOR, h.base.turnOrigins.get("turn-1"));
    await vi.waitFor(() => expect(h.base.hostTurns).toHaveLength(2));
    expect(h.base.hostTurns).toMatchObject([
      { threadId: worker, scopeOrigin: origin },
      { threadId: COORDINATOR, scopeOrigin: origin },
    ]);
    const second = h.base.hostTurns[1]?.scopeOrigin;
    const roster = h
      .coordinator()
      .contextFor(COORDINATOR, { holdsScope: turnHoldsCoordinatorScope(second, facts) });
    expect(roster?.includes(AWAY_WORKER)).toBe(origin !== undefined);
  });
});

describe("the wake for a worker's change", () => {
  const works = async (h: AcrossProjectsHarness, worker: string) => {
    h.states.set(worker, "working");
    await h.service.sweep();
  };

  it.each(origins)("at home carries %s origin from the turn that caused it", async (_n, origin) => {
    const h = host();
    await works(h, HOME_WORKER);
    endTurn(h, HOME_WORKER, { from: origin });
    await h.service.sweep();
    expect(h.hostTurns).toMatchObject([{ threadId: COORDINATOR, scopeOrigin: origin }]);
    expect(h.hostTurns[0]?.scopeOrigin).toEqual(origin);
  });

  it.each([
    ["no origin", undefined],
    ["a device's that is no longer Full", device],
  ])("in another Project waits for a turn that may hear of it after %s", async (_n, origin) => {
    const h = host();
    h.loweredDevices.add(FULL);
    await works(h, AWAY_WORKER);
    endTurn(h, AWAY_WORKER, { from: origin });
    for (let sweep = 0; sweep < 3; sweep += 1) {
      h.clock += 60_000;
      await h.service.sweep();
    }
    expect(h.hostTurns).toEqual([]);
    expect(h.service.contextFor(COORDINATOR, { holdsScope: false })).not.toContain(AWAY_WORKER);
    expect(h.service.contextFor(COORDINATOR, { holdsScope: true })).toContain(
      `${AWAY_WORKER}@${AWAY} became idle`,
    );
  });

  it.each(origins)(
    "carries %s origin when it was settled, not its last turn's",
    async (_n, origin) => {
      for (const settledBy of ["person", "agent", "marked-done"]) {
        const h = host();
        await works(h, HOME_WORKER);
        endTurn(h, HOME_WORKER, { from: origin === undefined ? {} : undefined });
        h.threads.set(
          HOME_WORKER,
          checkoutThread(HOME_WORKER, {
            coordinatorThreadId: COORDINATOR,
            completedAt: NOW,
            settledBy,
          }),
        );
        h.ports.scopeOrigins?.record(HOME_WORKER, { subject: "settled", id: NOW }, origin);
        await h.service.sweep();
        expect(h.hostTurns).toHaveLength(1);
        expect(h.hostTurns[0]?.scopeOrigin).toEqual(origin);
      }
    },
  );

  it("carries none for a settle nobody recorded", async () => {
    const h = host();
    await works(h, HOME_WORKER);
    endTurn(h, HOME_WORKER);
    h.threads.set(
      HOME_WORKER,
      checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR, completedAt: NOW }),
    );
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    expect(h.hostTurns[0]?.scopeOrigin).toBeUndefined();
  });
});

describe("a wake the host cut short", () => {
  it.each(origins)("starts again with %s origin", async (_n, origin) => {
    let hangs = true;
    const h = opened(
      acrossProjectsWithPlanner(AWAY_SCOPE, {
        startHostTurn: async (threadId, prompt, _sender, scopeOrigin) => {
          if (hangs) return new Promise<never>(() => undefined);
          h.base.hostTurns.push({ threadId: String(threadId), prompt, scopeOrigin });
          return { status: "started", operationId: "again" };
        },
      }),
    );
    Object.assign(h.base.ports, {
      wakes: createCoordinatorWakeJournal({
        journal: h.journal,
        connection: h.connection,
        clock: () => NOW,
      }),
    });
    h.restart();
    h.base.states.set(HOME_WORKER, "working");
    await h.coordinator().sweep();
    endTurn(h.base, HOME_WORKER, { from: origin });
    void h.coordinator().sweep();
    await vi.waitFor(() => expect(h.base.ports.wakes?.open()).toHaveLength(1));
    hangs = false;
    h.restart();
    const [wake] = h.base.ports.wakes?.open() ?? [];
    expect(await h.coordinator().continueWakeAfterRestart(wake!)).toEqual({ kind: "dispatched" });
    expect(h.base.hostTurns).toMatchObject([{ threadId: COORDINATOR }]);
    expect(h.base.hostTurns[0]?.scopeOrigin).toEqual(origin);
  });
});

describe("a worker's request", () => {
  it.each(origins)(
    "wakes its coordinator with %s origin from the turn that made it",
    async (_n, origin) => {
      const sent = vi.fn(async () => ({ status: "sent" }) as const);
      const h = opened(acrossProjectsWithPlanner(AWAY_SCOPE, { sendEscalationMessage: sent }));
      Object.assign(h.base.ports, {
        escalations: createCoordinatorEscalationJournal({
          journal: h.journal,
          connection: h.connection,
          clock: () => NOW,
        }),
      });
      h.restart();
      const asks = (callerThreadId: string) =>
        h.coordinator().escalate({
          callerThreadId,
          fields: { operation: "escalate", kind: "scope-change", summary: "May I?" },
          scopeOrigin: origin,
        });
      expect((await asks(HOME_WORKER)).isError).toBe(false);
      expect(sent).toHaveBeenCalledWith(expect.objectContaining({ scopeOrigin: origin }));
      expect(h.base.hostTurns).toHaveLength(1);
      expect(h.base.hostTurns[0]?.scopeOrigin).toEqual(origin);
      // From another Project it goes nowhere without the scope, and waits for the person.
      expect((await asks(AWAY_WORKER)).isError).toBe(false);
      expect(sent).toHaveBeenCalledTimes(origin === undefined ? 1 : 2);
    },
  );
});

describe("the first message of a worker", () => {
  const start = (h: AcrossProjectsHarness, scopeOrigin: unknown, fields = {}) =>
    h.service.start({
      callerThreadId: COORDINATOR,
      windowId,
      fields: { operation: "start", title: "Fix it", prompt: "Fix it.", ...fields },
      profileAllowsStart: true,
      scopeOrigin,
    } as never);
  const unasked = { coordinatorStarting: "start-without-asking" } as CheckoutSettings;

  it.each(origins)("carries %s origin from the turn that started it", async (_n, origin) => {
    const h = host(AWAY_SCOPE, { hostDispatchWindowId: ROUTINE_HOST_SCOPE_ID });
    h.settings = unasked;
    expect((await start(h, origin)).isError).toBe(false);
    expect(h.hostTurns).toHaveLength(1);
    expect(h.hostTurns[0]?.scopeOrigin).toEqual(origin);
  });

  it.each(origins)("carries %s origin from the turn that queued it", async (_n, origin) => {
    const h = opened(acrossProjectsWithPlanner());
    h.base.settings = unasked;
    h.base.states.set(HOME_WORKER, "working");
    const answer = await h.coordinator().start({
      callerThreadId: COORDINATOR,
      windowId,
      fields: { operation: "start", title: "Fix it", prompt: "Fix it.", after: [HOME_WORKER] },
      profileAllowsStart: true,
      scopeOrigin: origin,
    });
    expect(answer).toMatchObject({ isError: false, result: { status: "queued" } });
    h.base.hostTurns.length = 0;
    // What let it go is another turn, which lends it nothing.
    endTurn(h.base, HOME_WORKER, { from: origin === undefined ? {} : undefined });
    h.base.threads.set(
      HOME_WORKER,
      checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR, completedAt: NOW }),
    );
    h.restart();
    await h.coordinator().sweep();
    const first = h.base.hostTurns.filter(({ prompt }) => prompt === "Fix it.");
    expect(first).toHaveLength(1);
    expect(first[0]?.scopeOrigin).toEqual(origin);
  });

  it.each(origins)("carries %s standing when that person approved it", async (_n, origin) => {
    for (const queue of [false, true]) {
      const h = opened(acrossProjectsWithPlanner());
      h.base.settings = { coordinatorStarting: "propose-for-approval" } as CheckoutSettings;
      if (origin !== undefined) h.base.windowOrigins.set(String(windowId), origin);
      else h.base.windowOrigins.set(String(windowId), undefined);
      if (queue) h.base.states.set(HOME_WORKER, "working");
      const answer = await h.coordinator().start({
        callerThreadId: COORDINATOR,
        windowId,
        fields: {
          operation: "start",
          title: "Fix it",
          prompt: "Fix it.",
          projectId: AWAY,
          ...(queue ? { after: [HOME_WORKER] } : {}),
        },
        profileAllowsStart: true,
        // The turn that proposed it does not decide.
        scopeOrigin: {},
      });
      const proposalId = (answer.result as { proposalId: string }).proposalId;
      const { proposal, proposalVersion } = h
        .planner()
        .readView(windowId, AWAY)
        .proposals.find((entry) => String(entry.proposal.id) === proposalId)!;
      h.shown.delete(AWAY);
      const home = checkoutThread(COORDINATOR);
      const outcome = await h.planner().resolveProposal(windowId, {
        proposalId,
        expectedVersion: proposalVersion,
        ...(queue
          ? { kind: "queue-planner-work-proposal" }
          : {
              kind: "confirm-planner-work-proposal",
              creation: {
                kind: THREAD_COMMAND.checkout.createManaged,
                threadId: "20000000-0000-4000-8000-0000000000aa",
                projectId: proposal.projectId,
                bindingRevisionId: home.bindingRevisionId,
                title: proposal.title,
                providerInstanceId: PROVIDER,
                modelId: "model-a",
                executionPolicy: "approval-gated",
                permissionPersistence: "current-session",
                deliveryTarget: { ...home.deliveryTarget, branchIntent: "octant/fix-it" },
                sourceBranch: "main",
                startFromOrigin: true,
              },
            }),
      } as never);
      expect(outcome.status).toBe(queue ? "queued" : "confirmed");
      if (queue) {
        h.base.threads.set(
          HOME_WORKER,
          checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR, completedAt: NOW }),
        );
        h.base.states.set(HOME_WORKER, "idle");
        await h.coordinator().sweep();
      }
      const first = h.base.hostTurns.filter(({ prompt }) => prompt === "Fix it.");
      if (queue && origin === undefined) {
        // Nobody with the scope stands behind it, so it makes nothing there.
        expect(first).toEqual([]);
        continue;
      }
      expect(first).toHaveLength(1);
      expect([queue, first[0]?.scopeOrigin]).toEqual([queue, origin]);
    }
  });
});

describe("queued work for another Project, once its device lost Full access", () => {
  const LOST = "no longer has Full access";
  /** Work queued after the home worker, by the coordinator alone or approved by a person. */
  async function queued(
    starting: "start-without-asking" | "propose-for-approval",
    projectId: string,
    from: { readonly deviceId?: string } | undefined = device,
    /** Work in an extra folder at home, which needs the scope as another Project does. */
    inFolder = false,
  ) {
    const root = "/repos/shared-docs";
    const home = codeProject(HOME, { extraFolders: [{ canonicalRoot: root, addedAt: NOW }] });
    const folderId = String(approvedWorkingFolderId(home as never, root));
    const h = opened(
      acrossProjectsWithPlanner(
        inFolder ? { projects: [], folders: [{ projectId: HOME, folderId }] } : AWAY_SCOPE,
      ),
    );
    if (inFolder) h.base.projects.set(HOME, home);
    h.base.settings = { coordinatorStarting: starting } as CheckoutSettings;
    h.base.windowOrigins.set(String(windowId), from);
    h.base.states.set(HOME_WORKER, "working");
    const answer = await h.coordinator().start({
      callerThreadId: COORDINATOR,
      windowId,
      fields: {
        operation: "start",
        title: "Fix it",
        prompt: "Fix it.",
        projectId,
        ...(inFolder ? { workingFolderId: folderId } : {}),
        after: [HOME_WORKER],
      },
      profileAllowsStart: true,
      scopeOrigin: from,
    } as never);
    const id = (answer.result as { proposalId?: string }).proposalId ?? "";
    const entry = () =>
      h
        .planner()
        .readView(windowId, decodeProjectId(projectId))
        .proposals.find(({ proposal }) => String(proposal.id) === id)!;
    if (starting === "propose-for-approval") {
      const outcome = await h.planner().resolveProposal(windowId, {
        kind: "queue-planner-work-proposal",
        proposalId: id,
        expectedVersion: entry().proposalVersion,
      } as never);
      expect(outcome.status).toBe("queued");
    }
    expect(h.queued().map(({ status }) => status)).toEqual(["queued"]);
    h.base.threads.set(
      HOME_WORKER,
      checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR, completedAt: NOW }),
    );
    h.base.states.set(HOME_WORKER, "idle");
    const before = h.base.threads.size;
    return { h, entry, made: () => h.base.threads.size - before };
  }

  it.each([
    ["is open", false],
    ["is closed", true],
  ])("ends what the coordinator queued on its own when the Project %s", async (_name, closed) => {
    const { h, made } = await queued("start-without-asking", AWAY);
    h.base.loweredDevices.add(FULL);
    if (closed)
      h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    h.restart();
    await h.coordinator().sweep();
    expect(made()).toBe(0);
    expect(h.queued()).toMatchObject([
      { status: "cancelled", reason: expect.stringContaining(LOST) },
    ]);
  });

  it("holds what a person approved from that device, for the person, with the reason", async () => {
    const { h, entry, made } = await queued("propose-for-approval", AWAY);
    h.base.loweredDevices.add(FULL);
    await h.coordinator().sweep();
    expect(made()).toBe(0);
    expect(entry().proposal).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining(LOST) },
    });
    expect(h.queued().map(({ status }) => status)).toEqual(["cancelled"]);
  });

  it.each(["start-without-asking", "propose-for-approval"] as const)(
    "makes nothing when the device loses it while the worktree is made (%s)",
    async (starting) => {
      const { h, made } = await queued(starting, AWAY);
      const { executeCode } = h.base.ports;
      Object.assign(h.base.ports, {
        executeCode: async (...input: Parameters<typeof executeCode>) => {
          if (input[1].kind === THREAD_COMMAND.checkout.createManaged)
            h.base.loweredDevices.add(FULL);
          return executeCode(...input);
        },
      });
      h.restart();
      await h.coordinator().sweep();
      await h.coordinator().sweep();
      expect(made()).toBe(0);
      expect(h.queued()).toMatchObject([
        { status: "cancelled", reason: expect.stringContaining(LOST) },
      ]);
    },
  );

  it.each([
    ["before it starts", "start-without-asking", false],
    ["before it starts", "propose-for-approval", false],
    ["while its worktree is made", "start-without-asking", true],
    ["while its worktree is made", "propose-for-approval", true],
  ] as const)(
    "makes nothing in an extra folder at home when it is lost %s (%s)",
    async (_name, starting, late) => {
      const { h, entry, made } = await queued(starting, HOME, device, true);
      if (!late) h.base.loweredDevices.add(FULL);
      h.base.whileCreating = () => void h.base.loweredDevices.add(FULL);
      await h.coordinator().sweep();
      await h.coordinator().sweep();
      expect(made()).toBe(0);
      expect(h.queued()).toMatchObject([
        { status: "cancelled", reason: expect.stringContaining(LOST) },
      ]);
      if (starting === "propose-for-approval")
        expect(entry().proposal).toMatchObject({
          status: "pending",
          held: { reason: expect.stringContaining(LOST) },
        });
    },
  );

  it("still makes one in that folder while the device stands", async () => {
    const { h, made } = await queued("start-without-asking", HOME, device, true);
    await h.coordinator().sweep();
    expect(made()).toBe(1);
  });

  it("makes a worker at home as before, and away while the device stands", async () => {
    for (const [projectId, lowered] of [
      [HOME, true],
      [AWAY, false],
    ] as const) {
      const { h, made } = await queued("start-without-asking", projectId);
      if (lowered) h.base.loweredDevices.add(FULL);
      await h.coordinator().sweep();
      expect(made()).toBe(1);
      expect(h.queued().map(({ status }) => status)).toEqual(["dispatched"]);
    }
  });
});

describe("a start that names work in another Project from a turn without the scope", () => {
  const NOBODY = "20000000-0000-4000-8000-0000000000fe";
  const candidate = {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    providerInstanceId: PROVIDER,
    modelId: "model-a",
  };
  const withRoles: Parameters<typeof acrossProjects>[1] = {
    readRoles: () => ({
      host: { slots: [{ id: "default", candidates: [candidate] }] as never, jobSlots: [] },
    }),
  };
  const at = (id: string) => `${id}@${AWAY}`;
  /** The answer to a start that names this id, with the id itself taken out. */
  const answered = async (
    h: AcrossProjectsHarness,
    id: string,
    fields: Record<string, unknown>,
    scopeOrigin?: { readonly deviceId?: string },
  ) => {
    const answer = await h.service.start({
      callerThreadId: COORDINATOR,
      windowId,
      fields: { operation: "start", title: "Fix it", prompt: "Fix it.", ...fields },
      profileAllowsStart: true,
      scopeOrigin,
    } as never);
    return JSON.stringify(answer).replaceAll(id, "ID");
  };

  it.each([
    ["after", (id: string) => ({ after: [at(id)] })],
    ["after, with its branch", (id: string) => ({ after: [at(id)], baseFromDependency: true })],
    ["retries", (id: string) => ({ task: "feature", retries: at(id) })],
    ["reviews", (id: string) => ({ task: "review", reviews: at(id) })],
  ])("answers as for an id nobody has, in %s", async (field, fields) => {
    for (const change of [
      {},
      { completedAt: NOW, settledBy: "person" },
      { lifecycle: "archived" },
      // A person moved it out of the scope since.
      { projectId: "40000000-0000-4000-8000-0000000000cc" },
    ] as const) {
      const h = host(AWAY_SCOPE, field.startsWith("after") ? {} : withRoles);
      h.settings = { coordinatorStarting: "start-without-asking" } as CheckoutSettings;
      h.threads.set(
        AWAY_WORKER,
        checkoutThread(AWAY_WORKER, {
          coordinatorThreadId: COORDINATOR,
          projectId: AWAY,
          ...change,
        } as never),
      );
      const unknown = await answered(h, NOBODY, fields(NOBODY));
      expect(unknown).toContain('"isError":true');
      expect(await answered(h, AWAY_WORKER, fields(AWAY_WORKER))).toBe(unknown);
      if (field === "after" || !("projectId" in change))
        expect(await answered(h, AWAY_WORKER, fields(AWAY_WORKER), {})).not.toBe(unknown);
    }
  });

  it("answers the same for work there that only waits in the queue or for a person", async () => {
    for (const starting of ["start-without-asking", "propose-for-approval"] as const) {
      const h = opened(acrossProjectsWithPlanner());
      h.base.settings = { coordinatorStarting: starting } as CheckoutSettings;
      h.base.states.set(HOME_WORKER, "working");
      const first = await h.coordinator().start({
        callerThreadId: COORDINATOR,
        windowId,
        fields: {
          operation: "start",
          title: "Elsewhere",
          prompt: "Fix it.",
          projectId: AWAY,
          after: [HOME_WORKER],
        },
        profileAllowsStart: true,
        scopeOrigin: {},
      } as never);
      const { stagedStartId, proposalId } = first.result as Record<string, string>;
      const id = stagedStartId ?? proposalId ?? "";
      expect(id).not.toBe("");
      const names = (named: string, scopeOrigin?: object) =>
        h
          .coordinator()
          .start({
            callerThreadId: COORDINATOR,
            windowId,
            fields: { operation: "start", title: "Next", prompt: "Go.", after: [named] },
            profileAllowsStart: true,
            scopeOrigin,
          } as never)
          .then((answer) => JSON.stringify(answer).replaceAll(named, "ID"));
      expect(await names(id)).toBe(await names(NOBODY));
      expect(await names(id, {})).not.toBe(await names(NOBODY));
    }
  });
});

describe("a wake for the coordinator's own run or condition", () => {
  it.each(origins)("carries %s origin from what changed a playbook run", async (_n, origin) => {
    const changed = new Set([COORDINATOR]);
    const h = host(AWAY_SCOPE, {
      playbooks: {
        changedThreads: () => [...changed],
        settleChanged: (id: string) => void changed.delete(id),
        changeOrigin: () => origin,
      } as never,
    });
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    expect(h.hostTurns[0]?.scopeOrigin).toEqual(origin);
  });

  it.each(origins)("carries %s standing when that person set the Done when", async (_n, origin) => {
    const h = opened(acrossProjectsWithPlanner());
    h.base.windowOrigins.set(String(windowId), origin);
    const condition = { items: [{ kind: "thread-done", threadId: AWAY_WORKER }] };
    await h.person({ kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen, doneWhen: condition });
    expect(h.base.threads.get(COORDINATOR)?.coordinatorDoneWhen).toBeDefined();
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toHaveLength(1);
    expect(h.base.hostTurns[0]?.scopeOrigin).toEqual(origin);
  });

  it("carries none for a condition nobody recorded", async () => {
    const h = host();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorScope: AWAY_SCOPE,
        coordinatorDoneWhen: { items: [{ kind: "thread-done", threadId: HOME_WORKER }] },
      }),
    );
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    expect(h.hostTurns[0]?.scopeOrigin).toBeUndefined();
  });
});
