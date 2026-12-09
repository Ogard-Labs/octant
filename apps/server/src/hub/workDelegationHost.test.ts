import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import {
  AgentProfileId,
  BindingRevisionId,
  DelegationRequestId,
  ProjectId,
  UtcTimestamp,
  WorkThreadId,
  decodeEventActor,
  decodeWindowId,
  decodeWorkTurnId,
  decodeWorkTurnRequestId,
  type DelegatedAuthority,
} from "@octant/contracts";
import {
  createWorkDelegationHost,
  type DelegationProjectFacts,
  type DelegationTurnFacts,
  type WorkDelegationServices,
} from "./workDelegationHost";
import type { PeerDelegationHost } from "./peerDelegationService";

const decodeProjectId = Schema.decodeUnknownSync(ProjectId);
const decodeRevisionId = Schema.decodeUnknownSync(BindingRevisionId);
const decodeThreadId = Schema.decodeUnknownSync(WorkThreadId);
const decodeRequestId = Schema.decodeUnknownSync(DelegationRequestId);
const decodeProfileId = Schema.decodeUnknownSync(AgentProfileId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const PROJECT = decodeProjectId("11111111-1111-4111-8111-111111111111");
const SCOPE = decodeWindowId("55555555-5555-4555-8555-555555555555");
const THREAD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function project(
  type: DelegationProjectFacts["type"],
  lifecycle: DelegationProjectFacts["lifecycle"] = "active",
): DelegationProjectFacts {
  return {
    type,
    lifecycle,
    bindingHistory: [{ revisionId: decodeRevisionId("66666666-6666-4666-8666-666666666666") }],
  };
}

const DELEGATED_TURN = "99999999-9999-4999-8999-999999999999";
const FOLLOW_UP_TURN = "12121212-1212-4212-8212-121212121212";

function turn(
  status: DelegationTurnFacts["status"],
  response?: string,
  turnId: string = DELEGATED_TURN,
): DelegationTurnFacts {
  return {
    requestId: decodeWorkTurnRequestId(
      turnId === DELEGATED_TURN
        ? "77777777-7777-4777-8777-777777777777"
        : "13131313-1313-4313-8313-131313131313",
    ),
    threadId: decodeThreadId("88888888-8888-4888-8888-888888888888"),
    turnId: decodeWorkTurnId(turnId),
    status,
    updatedAt: decodeTimestamp("2026-10-29T08:00:00.000Z"),
    ...(response === undefined ? {} : { response }),
  };
}

function services(overrides: Partial<WorkDelegationServices> = {}) {
  const executed: unknown[] = [];
  const firstTurns: Array<{ command: unknown; options: unknown }> = [];
  const cancelled: unknown[] = [];
  const ids = [
    THREAD,
    "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  ];
  const base: WorkDelegationServices = {
    readProject: () => project("work"),
    isWorkEnabled: () => true,
    threads: {
      execute: async (_scope, command) => {
        executed.push(command);
        return { kind: "thread-created", thread: { id: THREAD } };
      },
      bootstrap: async () => ({
        settings: {
          defaultProviderInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          defaultModelId: "model-a",
        },
      }),
    },
    turns: {
      startFirstTurn: async (_scope, command, options) => {
        firstTurns.push({ command, options });
        return { kind: "accepted" };
      },
      turns: async () => [turn("running")],
      cancelFirstTurn: async (_scope, command) => {
        cancelled.push(command);
        return { kind: "turn-cancelled" };
      },
    },
    scope: SCOPE,
    helperRunRefusal: () => undefined,
    uuid: () => ids.shift() ?? "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    ...overrides,
  };
  return { host: createWorkDelegationHost(base), executed, firstTurns, cancelled };
}

const authority: DelegatedAuthority = { mode: "work", posture: "approval-gated" };
const input: Parameters<PeerDelegationHost["startThread"]>[0] = {
  requestId: decodeRequestId("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"),
  senderName: "Laptop A",
  projectId: PROJECT,
  task: "Summarize the notes.\nThen list the open questions.",
  authority,
  profilesRestricted: false,
  admissionCurrent: () => true,
};

describe("the Work thread a delegation becomes on the receiving spoke", () => {
  it("creates an ordinary Work thread in the Project and asks before every edit", async () => {
    const { host, executed, firstTurns } = services();

    const started = await host.startThread(input);

    expect(started).toEqual({
      status: "started",
      threadId: THREAD,
      turnId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    });
    expect(firstTurns[0]?.command).toMatchObject({
      turnId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    });
    expect(executed[0]).toMatchObject({
      kind: "create-work-thread",
      projectId: PROJECT,
      title: "Laptop A: Summarize the notes.",
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      modelId: "model-a",
      workingDirectory: ".",
    });
    expect(firstTurns[0]?.command).toMatchObject({
      kind: "start-work-thread-turn",
      prompt: input.task,
      authority: { confinementPosture: "project-root-confined", workingDirectory: "." },
    });
    expect(firstTurns[0]?.options).toEqual({
      accessCeiling: "ask-first",
      admissionCurrent: expect.any(Function),
    });
  });

  it("creates no thread when the sender's grant has already ended", async () => {
    const { host, executed, firstTurns } = services();

    const started = await host.startThread({ ...input, admissionCurrent: () => false });

    expect(started).toEqual({ status: "refused", kind: "delegation-not-granted" });
    expect(executed).toHaveLength(0);
    expect(firstTurns).toHaveLength(0);
  });

  it("hands the first turn a live check, and refuses when the grant ended before the provider ran", async () => {
    let current = true;
    let providerRuns = 0;
    const { host } = services({
      turns: {
        startFirstTurn: async (_scope, _command, options) => {
          // The grant ends while the turn is being prepared; the turn service
          // rechecks before it reaches the provider.
          current = false;
          if (options?.admissionCurrent?.() === false) throw new Error("no longer current");
          providerRuns += 1;
          return { kind: "accepted" };
        },
        turns: async () => [],
        cancelFirstTurn: async () => ({ kind: "turn-cancelled" }),
      },
    });

    const started = await host.startThread({ ...input, admissionCurrent: () => current });

    expect(started).toEqual({ status: "refused", kind: "delegation-not-granted" });
    expect(providerRuns).toBe(0);
  });

  it("offers a Work Project only Work, up to Full access, and only asking first under Strict", () => {
    expect(services().host.projectAuthority(PROJECT)).toEqual({
      projectId: PROJECT,
      modes: ["work"],
      ceiling: "full-access",
    });
    expect(services({ strict: () => true }).host.projectAuthority(PROJECT)).toEqual({
      projectId: PROJECT,
      modes: ["work"],
      ceiling: "approval-gated",
    });
    expect(
      services({ readProject: () => project("code") }).host.projectAuthority(PROJECT),
    ).toMatchObject({ modes: [] });
    expect(
      services({ readProject: () => project("chat") }).host.projectAuthority(PROJECT),
    ).toBeUndefined();
    expect(
      services({ readProject: () => project("work", "archived") }).host.projectAuthority(PROJECT),
    ).toBeUndefined();
  });

  it("runs at the level the grant allowed, on this host's provider of the kind the sender named", async () => {
    const choices: unknown[] = [];
    const { host, executed, firstTurns } = services({
      chooseProvider: (_projectId, choice) => {
        choices.push(choice);
        return {
          providerInstanceId: "abababab-abab-4bab-8bab-abababababab",
          modelId: "model-b",
          modelOptionValues: { effort: "high" },
        };
      },
    });

    const started = await host.startThread({
      ...input,
      authority: { mode: "work", posture: "auto" },
      model: { providerKind: "claude", modelId: "model-b", reasoning: "high" },
    });

    expect(started).toMatchObject({ status: "started" });
    expect(choices).toEqual([{ providerKind: "claude", modelId: "model-b", reasoning: "high" }]);
    expect(executed[0]).toMatchObject({
      kind: "create-work-thread",
      access: "auto",
      providerInstanceId: "abababab-abab-4bab-8bab-abababababab",
      modelId: "model-b",
      modelOptionValues: { effort: "high" },
    });
    expect(firstTurns[0]?.options).toMatchObject({ accessCeiling: "auto" });

    const plan = services();
    await plan.host.startThread({ ...input, authority: { mode: "work", posture: "plan" } });
    expect(plan.executed[0]).toMatchObject({ access: "plan" });
    expect(plan.firstTurns[0]?.options).toMatchObject({ accessCeiling: "plan" });
  });

  it("runs a named model on whichever provider here offers it under the full-member grant, and keeps a grant that names its profiles on the default provider", async () => {
    // The Work default is a Claude instance offering model-a and model-c; a
    // second provider here is Codex, offering model-x.
    const offered: Record<string, { readonly kind: string; readonly models: string[] }> = {
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa": { kind: "claude", models: ["model-a", "model-c"] },
      "abababab-abab-4bab-8bab-abababababab": { kind: "codex", models: ["model-x"] },
    };
    const { host, executed } = services({
      chooseProvider: (_projectId, choice, instanceId) => {
        const match = Object.entries(offered).find(
          ([id, provider]) =>
            (instanceId === undefined || id === instanceId) &&
            provider.kind === choice.providerKind &&
            (choice.modelId === undefined || provider.models.includes(choice.modelId)),
        );
        return match === undefined
          ? undefined
          : { providerInstanceId: match[0], modelId: choice.modelId ?? match[1].models[0] ?? "" };
      },
    });
    const run = (
      model: { readonly providerKind: string; readonly modelId: string },
      profilesRestricted = false,
    ) =>
      host.startThread({
        ...input,
        authority: { mode: "work", posture: "auto" },
        model,
        profilesRestricted,
      });

    expect(await run({ providerKind: "claude", modelId: "model-c" })).toMatchObject({
      status: "started",
    });
    expect(executed[0]).toMatchObject({
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      modelId: "model-c",
    });
    // The full-member grant names no profiles: the Codex provider here runs it.
    expect(await run({ providerKind: "codex", modelId: "model-x" })).toMatchObject({
      status: "started",
    });
    expect(executed[1]).toMatchObject({
      providerInstanceId: "abababab-abab-4bab-8bab-abababababab",
      modelId: "model-x",
    });
    // A grant that names its provider profiles keeps the helper on the default.
    expect(await run({ providerKind: "codex", modelId: "model-x" }, true)).toEqual({
      status: "refused",
      kind: "profile-not-granted",
    });
    expect(await run({ providerKind: "claude", modelId: "model-z" })).toEqual({
      status: "refused",
      kind: "provider-unavailable",
    });
    expect(executed).toHaveLength(2);
  });

  it("refuses what Work cannot run: a named profile, a Code request, a model no provider here may run, or no default provider", async () => {
    const { host, executed } = services({ chooseProvider: () => undefined });

    expect(
      await host.startThread({ ...input, model: { providerKind: "claude", modelId: "model-z" } }),
    ).toEqual({ status: "refused", kind: "provider-unavailable" });
    expect(
      await host.startThread({
        ...input,
        authority: {
          mode: "work",
          posture: "approval-gated",
          profileId: decodeProfileId("ffffffff-ffff-4fff-8fff-ffffffffffff"),
        },
      }),
    ).toEqual({ status: "refused", kind: "provider-unavailable" });
    expect(
      await host.startThread({ ...input, authority: { mode: "code", posture: "approval-gated" } }),
    ).toEqual({ status: "refused", kind: "mode-unavailable" });
    const noDefault = services({
      threads: { execute: async () => ({}), bootstrap: async () => ({ settings: undefined }) },
    });
    expect(await noDefault.host.startThread(input)).toEqual({
      status: "refused",
      kind: "provider-unavailable",
    });
    expect(executed).toEqual([]);
    expect(noDefault.executed).toEqual([]);
  });

  it("starts no thread when this host's Work default is a provider that refuses helper runs", async () => {
    const { host, executed, firstTurns } = services({
      helperRunRefusal: (providerInstanceId) =>
        providerInstanceId === "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
          ? "Google doesn't support Google Antigravity as a helper agent."
          : undefined,
    });

    expect(await host.startThread(input)).toEqual({
      status: "refused",
      kind: "provider-unavailable",
    });
    expect(executed).toEqual([]);
    expect(firstTurns).toEqual([]);
  });

  it("refuses a delegation and starts nothing while Work is turned off on this host", async () => {
    let workOn = false;
    const { host, executed, firstTurns } = services({ isWorkEnabled: () => workOn });

    expect(host.projectAuthority(PROJECT)).toBeUndefined();
    expect(await host.startThread(input)).toEqual({ status: "refused", kind: "mode-unavailable" });
    expect(executed).toEqual([]);
    expect(firstTurns).toEqual([]);

    workOn = true;
    expect(host.projectAuthority(PROJECT)).toMatchObject({ modes: ["work"] });
    expect(await host.startThread(input)).toMatchObject({ status: "started" });
  });

  it("starts no turn when Work is turned off after the thread was created", async () => {
    let workOn = true;
    const created: unknown[] = [];
    const { host, firstTurns } = services({
      isWorkEnabled: () => workOn,
      threads: {
        execute: async (_scope, command) => {
          created.push(command);
          workOn = false;
          return { kind: "thread-created", thread: { id: THREAD } };
        },
        bootstrap: async () => ({
          settings: {
            defaultProviderInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            defaultModelId: "model-a",
          },
        }),
      },
    });

    expect(await host.startThread(input)).toEqual({ status: "refused", kind: "mode-unavailable" });
    expect(created).toHaveLength(1);
    expect(firstTurns).toEqual([]);
  });

  it("reports the child's state and final message as its turn has them, and interrupts only a turn still going", async () => {
    const running = services();
    expect(await running.host.readThread(THREAD, DELEGATED_TURN)).toMatchObject({
      state: "running",
      artifacts: [],
    });
    expect(await running.host.interrupt(THREAD, DELEGATED_TURN)).toBe("interrupted");
    expect(running.cancelled).toHaveLength(1);

    const waiting = services({
      turns: { ...baseTurns(), turns: async () => [turn("waiting")] },
    });
    expect(await waiting.host.readThread(THREAD, DELEGATED_TURN)).toMatchObject({
      state: "waiting-for-approval",
    });

    const finished = services({
      turns: { ...baseTurns(), turns: async () => [turn("completed", "All done.")] },
    });
    expect(await finished.host.readThread(THREAD, DELEGATED_TURN)).toMatchObject({
      state: "completed",
      finalMessage: "All done.",
    });
    expect(await finished.host.interrupt(THREAD, DELEGATED_TURN)).toBe("already-finished");
  });

  it("keeps reporting the delegated turn's own outcome after a person continues the thread", async () => {
    const { host } = services({
      turns: {
        ...baseTurns(),
        turns: async () => [
          turn("completed", "All done."),
          turn("running", "Working on the follow-up.", FOLLOW_UP_TURN),
        ],
      },
    });

    expect(await host.readThread(THREAD, DELEGATED_TURN)).toMatchObject({
      state: "completed",
      finalMessage: "All done.",
    });
  });

  it("never interrupts a person's follow-up turn when the delegated turn already finished", async () => {
    const cancelled: unknown[] = [];
    const { host } = services({
      turns: recordingTurns(
        [turn("completed", "All done."), turn("running", undefined, FOLLOW_UP_TURN)],
        cancelled,
      ),
    });

    expect(await host.interrupt(THREAD, DELEGATED_TURN)).toBe("already-finished");
    expect(cancelled).toEqual([]);
  });

  it("interrupts the delegated turn itself while a follow-up waits behind it", async () => {
    const cancelled: unknown[] = [];
    const { host } = services({
      turns: recordingTurns(
        [turn("running"), turn("accepted", undefined, FOLLOW_UP_TURN)],
        cancelled,
      ),
    });

    expect(await host.interrupt(THREAD, DELEGATED_TURN)).toBe("interrupted");
    expect(cancelled).toEqual([expect.objectContaining({ turnId: DELEGATED_TURN })]);
  });

  it("reports a delegated turn that is no longer on the thread as unavailable", async () => {
    const { host } = services({
      turns: { ...baseTurns(), turns: async () => [turn("running", undefined, FOLLOW_UP_TURN)] },
    });

    expect(await host.readThread(THREAD, DELEGATED_TURN)).toBeUndefined();
    expect(await host.interrupt(THREAD, DELEGATED_TURN)).toBe("unavailable");
  });

  it("marks a peer-delegated Work thread before starting its first turn so person memory is withheld", async () => {
    const withheld = new Set<string>();
    const order: string[] = [];
    const { host } = services({
      onDelegatedThreadCreated: (threadId) => {
        withheld.add(threadId);
        order.push(`marked:${threadId}`);
      },
      turns: {
        ...baseTurns(),
        startFirstTurn: async (_scope, command) => {
          const { threadId } = command as { readonly threadId: string };
          order.push(`started:${threadId}:withheld=${String(withheld.has(threadId))}`);
          return { kind: "accepted" };
        },
      },
    });

    const started = await host.startThread(input);

    expect(started).toMatchObject({ status: "started", threadId: THREAD });
    expect(order).toEqual([`marked:${THREAD}`, `started:${THREAD}:withheld=true`]);
  });

  describe("a follow-up from the member that started the thread", () => {
    const sender = decodeEventActor({
      kind: "peer-agent",
      actorId: "14141414-1414-4414-8414-141414141414",
      memberId: "15151515-1515-4515-8515-151515151515",
      threadId: "16161616-1616-4616-8616-161616161616",
    });
    const followUp = {
      threadId: THREAD,
      turnId: DELEGATED_TURN,
      message: "Now the April notes.",
      authority: { mode: "work", posture: "approval-gated" } as const,
      sender,
      admissionCurrent: () => true,
      roomForTurn: async () => true,
    };
    const finishedThread = {
      turns: { ...baseTurns(), turns: async () => [turn("completed", "All done.")] },
      readThread: () => ({
        projectId: PROJECT,
        bindingRevisionId: decodeRevisionId("66666666-6666-4666-8666-666666666666"),
        providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        modelId: "model-a",
      }),
    };

    it("steers into the delegated turn only, never into a turn a person started", async () => {
      const steered: string[] = [];
      const steer = async (_threadId: string, turnId: string) => {
        steered.push(turnId);
        return "steered" as const;
      };
      const delegated = services({ steer, turns: recordingTurns([turn("running")], []) });
      const persons = services({
        steer,
        turns: recordingTurns(
          [turn("completed", "All done."), turn("running", undefined, FOLLOW_UP_TURN)],
          [],
        ),
      });

      expect(await delegated.host.continueThread?.(followUp)).toEqual({ status: "steered" });
      expect(await persons.host.continueThread?.(followUp)).toEqual({
        status: "refused",
        kind: "thread-busy",
      });
      expect(steered).toEqual([DELEGATED_TURN]);
    });

    it("steers nothing into a running delegated turn while Work is turned off on this host", async () => {
      const steered: string[] = [];
      const { host } = services({
        isWorkEnabled: () => false,
        steer: async (_threadId: string, turnId: string) => {
          steered.push(turnId);
          return "steered" as const;
        },
        turns: recordingTurns([turn("running")], []),
      });

      expect(await host.continueThread?.(followUp)).toEqual({
        status: "refused",
        kind: "thread-unavailable",
      });
      expect(steered).toEqual([]);
    });

    it("starts no follow-up turn when this host holds no room for another delegation", async () => {
      const started: unknown[] = [];
      const { host } = services({
        ...finishedThread,
        turns: {
          ...finishedThread.turns,
          startFirstTurn: async (_scope, command) => {
            started.push(command);
            return { kind: "accepted" };
          },
        },
      });

      expect(await host.continueThread?.({ ...followUp, roomForTurn: async () => false })).toEqual({
        status: "refused",
        kind: "too-many-open-delegations",
      });
      expect(started).toEqual([]);
    });

    it("starts a new turn on a finished thread that asks before every edit", async () => {
      const options: unknown[] = [];
      const { host } = services({
        ...finishedThread,
        turns: {
          ...finishedThread.turns,
          startFirstTurn: async (_scope, _command, startOptions) => {
            options.push(startOptions);
            return { kind: "accepted" };
          },
        },
      });

      expect(await host.continueThread?.(followUp)).toMatchObject({ status: "started" });
      expect(options).toEqual([expect.objectContaining({ accessCeiling: "ask-first" })]);
    });

    it("starts no follow-up turn on a provider that keeps peer work off a personal sign-in", async () => {
      const started: unknown[] = [];
      const { host } = services({
        ...finishedThread,
        turns: {
          ...finishedThread.turns,
          startFirstTurn: async (_scope, command) => {
            started.push(command);
            return { kind: "accepted" };
          },
        },
        helperRunRefusal: () => "A personal sign-in runs no helper.",
      });

      expect(await host.continueThread?.(followUp)).toEqual({
        status: "refused",
        kind: "provider-unavailable",
      });
      expect(started).toEqual([]);
    });

    it("starts no follow-up turn on a thread the person here marked Done or archived", async () => {
      for (const closed of [{ done: true }, { archived: true }] as const) {
        const started: unknown[] = [];
        const { host } = services({
          ...finishedThread,
          readThread: () => ({ ...finishedThread.readThread(), ...closed }),
          turns: {
            ...finishedThread.turns,
            startFirstTurn: async (_scope, command) => {
              started.push(command);
              return { kind: "accepted" };
            },
          },
        });

        expect(await host.continueThread?.(followUp)).toEqual({
          status: "refused",
          kind: "thread-closed",
        });
        expect(started).toEqual([]);
      }
    });
  });
});

/** The thread's turns as given, with every cancel the host sends kept in `cancelled`. */
function recordingTurns(
  turns: ReadonlyArray<DelegationTurnFacts>,
  cancelled: unknown[],
): WorkDelegationServices["turns"] {
  return {
    ...baseTurns(),
    turns: async () => turns,
    cancelFirstTurn: async (_scope, command) => {
      cancelled.push(command);
      return { kind: "turn-cancelled" };
    },
  };
}

function baseTurns(): WorkDelegationServices["turns"] {
  return {
    startFirstTurn: async () => ({ kind: "accepted" }),
    turns: async () => [],
    cancelFirstTurn: async () => ({ kind: "turn-cancelled" }),
  };
}
