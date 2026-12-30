import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeWindowId, type CheckoutSettings } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentMessageBodyStore } from "../agentMessage/agentMessageBodyStore";
import { AgentMessageProjection } from "../agentMessage/agentMessageProjection";
import { AgentMessageService } from "../agentMessage/agentMessageService";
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
  COORDINATOR,
  endTurn,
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
      expect(first).toHaveLength(1);
      expect([queue, first[0]?.scopeOrigin]).toEqual([queue, origin]);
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
