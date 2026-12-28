import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeThreadWithCheckout,
  decodeWindowId,
  decodeThreadWithFolderGrant,
  type ThreadWithCheckout,
  type ProviderExecutionPolicy,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  configureSandboxRestrictionsAuthority,
  type SandboxRestrictionsAuthority,
} from "../process/sandboxRuntimePolicy";
import { holdSecretValue } from "../process/secretRedaction";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { childHost } from "../agentRun/agentRunChildTools.test-support";
import { ThreadSecretService, type ThreadSecretCaller } from "../threadSecrets/threadSecretService";
import {
  childThreadSecrets,
  closeSecretCardsOnMessage,
  recordDeclineReasonAsMessageSent,
  checkoutThreadSecrets,
  checkoutThreadUsesHandle,
  threadSecretReach,
  folderThreadSecrets,
  type ThreadSecretTurnFacts,
} from "./threadSecrets";

const now = "2026-11-24T12:00:00.000Z";
const windowId = decodeWindowId("92000000-0000-4000-8000-000000000001");
const base = {
  id: "92000000-0000-4000-8000-000000000002",
  projectId: "92000000-0000-4000-8000-000000000003",
  bindingRevisionId: "92000000-0000-4000-8000-000000000004",
  title: "Publish",
  lifecycle: "active",
  providerInstanceId: "92000000-0000-4000-8000-000000000005",
  modelId: "model-a",
  version: 1,
  createdAt: now,
  updatedAt: now,
};
const checkoutThread = (over: Record<string, unknown> = {}): ThreadWithCheckout =>
  decodeThreadWithCheckout({
    ...base,
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "92000000-0000-4000-8000-000000000006",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/publish",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    ...over,
  });
const folderThread = (over: Record<string, unknown> = {}): ThreadWithFolderGrant =>
  decodeThreadWithFolderGrant({ ...base, ...over });

const services: ThreadSecretService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.close();
  configureSandboxRestrictionsAuthority(undefined);
});

function setup(over: Partial<Omit<ThreadSecretTurnFacts, "service">> = {}) {
  const service = new ThreadSecretService({
    uuid: () => crypto.randomUUID(),
    now: () => 0,
    journal: { record: () => undefined, history: () => ({ open: [], lastLifetimes: new Map() }) },
    hold: holdSecretValue,
  });
  services.push(service);
  const request = vi
    .spyOn(service, "request")
    .mockImplementation(async () => ({ status: "refused", failure: "unavailable", note: "" }));
  const facts: ThreadSecretTurnFacts = {
    service,
    composition: undefined,
    resolveStrict: () => false,
    keepsSandbox: () => false,
    isHarnessProvider: () => false,
    windowCurrent: () => true,
    platform: "darwin",
    ...over,
  };
  const state = {
    code: checkoutThread() as ThreadWithCheckout | undefined,
    work: folderThread() as ThreadWithFolderGrant | undefined,
    posture: "approval-gated" as ProviderExecutionPolicy,
  };
  const offer = {
    code: (routineRun = false) =>
      checkoutThreadSecrets(facts, {
        windowId,
        thread: checkoutThread(),
        readThread: () => state.code,
        folders: ["/project"],
        routineRun,
      }),
    work: (routineRun = false) =>
      folderThreadSecrets(facts, {
        windowId,
        thread: folderThread(),
        readThread: () => state.work,
        projectRoot: "/project",
        turnId: "turn",
        routineRun,
        posture: () => state.posture,
      }),
  };
  /** What the service would be told about the thread when the agent asks. */
  const asked = async (mode: "code" | "work") => {
    const operations = offer[mode]();
    const reply = await operations?.requestSecret({
      operation: "request-secret",
      name: "TOKEN",
      label: "Deploy token",
      kind: "token",
      reason: "Publish.",
      delivery: "file",
    });
    const caller = request.mock.calls.at(-1)?.[0] as ThreadSecretCaller | undefined;
    return { reply, caller, operations };
  };
  return { state, offer, asked, request };
}

describe("thread secrets in a checkout or folder turn", () => {
  it.each(["code", "work"] as const)(
    "keeps the tool in Plan and refuses its use there (%s)",
    async (mode) => {
      const { state, asked, request } = setup();
      state.code = checkoutThread({ executionPolicy: "plan" });
      state.posture = "plan";
      const { reply, operations } = await asked(mode);
      expect(operations).toBeDefined();
      expect(reply).toMatchObject({ isError: true });
      expect(request).not.toHaveBeenCalled();
    },
  );

  it.each(["code", "work"] as const)(
    "offers nothing where nobody could answer the card (%s)",
    (mode) => {
      expect(setup().offer[mode](true)).toBeUndefined();
      expect(setup({ windowCurrent: () => false }).offer[mode]()).toBeUndefined();
      const gone = setup();
      gone.state.code = undefined;
      gone.state.work = undefined;
      expect(gone.offer[mode]()).toBeUndefined();
    },
  );

  it("offers nothing to a profile that does not allow the tool", () => {
    const { state, offer } = setup();
    state.code = checkoutThread({ toolConstraints: ["octant_canvas"] });
    expect(offer.code()).toBeUndefined();
    state.code = checkoutThread({ toolConstraints: ["octant_credential"] });
    expect(offer.code()).toBeDefined();
    state.code = checkoutThread({ toolConstraints: ["octant_request_secret"] });
    expect(offer.code()).toBeDefined();
  });

  it.each([
    ["is archived", { lifecycle: "archived" }],
    ["moves to another provider", { providerInstanceId: "92000000-0000-4000-8000-000000000009" }],
    ["changes its model", { modelId: "model-b" }],
    ["is bound to another folder", { bindingRevisionId: "92000000-0000-4000-8000-000000000009" }],
  ])("has no authority once its thread %s", async (_name, over) => {
    const { state, asked } = setup();
    const code = (await asked("code")).caller;
    const work = (await asked("work")).caller;
    expect(code?.authority()).toMatchObject({ mode: "code" });
    expect(work?.authority()).toMatchObject({ mode: "work" });
    state.code = checkoutThread(over);
    state.work = folderThread(over);
    expect(code?.authority()).toBeUndefined();
    expect(work?.authority()).toBeUndefined();
  });

  it.each(["code", "work"] as const)("has no authority after its turn ends (%s)", async (mode) => {
    const { caller, operations } = await setup().asked(mode);
    operations?.close();
    expect(caller?.authority()).toBeUndefined();
    expect(caller?.signal.aborted).toBe(true);
  });

  it.each(["code", "work"] as const)(
    "names no file where the thread's commands are confined (%s)",
    async (mode) => {
      const confined = async (
        over: Parameters<typeof setup>[0],
        posture: ProviderExecutionPolicy = "approval-gated",
      ) => {
        const host = setup(over);
        host.state.code = checkoutThread({ executionPolicy: posture });
        host.state.posture = posture;
        return (await host.asked(mode)).caller?.authority()?.commandsConfined;
      };
      expect(await confined({})).toBe(false);
      expect(await confined({ resolveStrict: () => true })).toBe(true);
      expect(await confined({ keepsSandbox: () => true })).toBe(true);
      const harness = { isHarnessProvider: () => true };
      expect(await confined(harness)).toBe(true);
      expect(await confined(harness, "full-access")).toBe(false);
      // The Harness runs a Windows command in no sandbox of its own.
      expect(await confined({ ...harness, platform: "win32" })).toBe(false);
      // A policy whose folder changed identity cannot be read: still confined.
      configureSandboxRestrictionsAuthority({
        active: () => {
          throw new Error("changed");
        },
      } as unknown as SandboxRestrictionsAuthority);
      expect(await confined({})).toBe(true);
    },
  );

  it.each(["code", "work"] as const)(
    "forwards Full access posture and outside-content taint version to thread secret authority (%s)",
    async (mode) => {
      const taint = { externalContentIngested: true, version: 3 };
      const host = setup({ readThreadTaint: () => taint });
      host.state.code = checkoutThread({ executionPolicy: "approval-gated" });
      host.state.posture = "approval-gated";
      const belowFull = (await host.asked(mode)).caller?.authority();
      expect(belowFull).toMatchObject({
        fullAccess: false,
        externalContentIngested: true,
        externalContentVersion: 3,
      });

      host.state.code = checkoutThread({ executionPolicy: "full-access" });
      host.state.posture = "full-access";
      const atFull = (await host.asked(mode)).caller?.authority();
      expect(atFull).toMatchObject({
        fullAccess: true,
        externalContentIngested: true,
        externalContentVersion: 3,
      });
    },
  );
});

describe("what a checkout thread may ask a handle for", () => {
  const consumers = new Set<string | undefined>([
    "webhook-signing-secret",
    "browser-type-secret",
    "computer-type-secret",
  ]);
  const service = {
    hasConsumer: (purpose?: string) => consumers.has(purpose),
  };
  const uses = (
    toolConstraints: ReadonlyArray<string>,
    spendsWebhookHandle = true,
    desktopBound = false,
  ) =>
    checkoutThreadUsesHandle({
      service,
      toolConstraints: () => toolConstraints,
      desktopBound,
      spendsWebhookHandle,
    });

  it("asks for each handle purpose only where that consumer tool is allowed", () => {
    const onlyWebhook = uses(["octant_request_secret", "octant_propose_routine"]);
    expect(onlyWebhook("webhook-signing-secret")).toBe(true);
    expect(onlyWebhook("browser-type-secret")).toBe(false);
    expect(onlyWebhook("computer-type-secret")).toBe(false);
    // A handle for no purpose has nothing to go to there.
    expect(onlyWebhook(undefined)).toBe(false);
    expect(uses(["octant_request_secret"])("webhook-signing-secret")).toBe(false);
    expect(
      uses(["octant_request_secret", "octant_propose_routine"], false)("webhook-signing-secret"),
    ).toBe(false);

    const browserOnly = uses(["octant_request_secret", "octant_browser"]);
    expect(browserOnly("browser-type-secret")).toBe(true);
    expect(browserOnly("computer-type-secret")).toBe(false);

    const computerOnHost = uses(["octant_request_secret", "octant_computer"], true, false);
    expect(computerOnHost("computer-type-secret")).toBe(true);
    const computerOnDesktop = uses(["octant_request_secret", "octant_computer"], true, true);
    expect(computerOnDesktop("computer-type-secret")).toBe(false);
  });
});

describe("where a secret's card may be answered", () => {
  const window = decodeWindowId("92000000-0000-4000-8000-00000000000a");
  const otherWindow = decodeWindowId("92000000-0000-4000-8000-00000000000b");
  const phone = decodeWindowId("92000000-0000-4000-8000-00000000000c");
  const narrowed = decodeWindowId("92000000-0000-4000-8000-00000000000f");
  const restricted = decodeWindowId("92000000-0000-4000-8000-00000000000d");
  const unknown = decodeWindowId("92000000-0000-4000-8000-00000000000e");
  const reach = (canAccessWindow = true) =>
    threadSecretReach({
      isLocalWindow: (id) => id === window || id === otherWindow,
      isPairedDeviceScope: (id) => id === phone || id === narrowed || id === restricted,
      isRestrictedDeviceScope: (id) => id === restricted,
      deviceAccessLevel: (id) => (id === narrowed ? "approve-and-steer" : "full"),
      browserAuthority: { canAccessWindow: () => canAccessWindow } as never,
    });
  const raised = (by: typeof window) => ({
    windowId: String(by),
    threadId: base.id,
    mode: "code" as const,
  });
  const at = (scope: typeof window, paired: boolean) => ({ scopeId: String(scope), paired });

  it("offers the tool to a window here and to a device the person paired at Full, and to no other", () => {
    const { scopeCurrent } = reach();
    expect([window, phone, narrowed, restricted, unknown].map(scopeCurrent)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("lets a device the person paired below Full answer no card", () => {
    const { mayAnswer } = reach();
    expect(mayAnswer(at(narrowed, true), raised(window))).toBe(false);
    expect(mayAnswer(at(narrowed, true), raised(phone))).toBe(false);
  });

  it("lets the person's phone answer any of the host's cards, and a restricted or unknown device none", () => {
    const { mayAnswer } = reach();
    expect(mayAnswer(at(phone, true), raised(window))).toBe(true);
    expect(mayAnswer(at(restricted, true), raised(window))).toBe(false);
    expect(mayAnswer(at(unknown, true), raised(window))).toBe(false);
    expect(mayAnswer(at(phone, false), raised(window))).toBe(false);
  });

  it("lets a window answer a phone's card for a thread it can drive, and never another window's", () => {
    expect(reach().mayAnswer(at(window, false), raised(phone))).toBe(true);
    expect(reach(false).mayAnswer(at(window, false), raised(phone))).toBe(false);
    expect(reach().mayAnswer(at(window, false), raised(otherWindow))).toBe(false);
  });

  it("lets a local window and a paired Full device answer a coordinator host turn's card", () => {
    expect(reach().mayAnswer(at(window, false), raised(ROUTINE_HOST_SCOPE_ID))).toBe(true);
    expect(reach(false).mayAnswer(at(window, false), raised(ROUTINE_HOST_SCOPE_ID))).toBe(false);
    expect(reach().mayAnswer(at(phone, true), raised(ROUTINE_HOST_SCOPE_ID))).toBe(true);
    expect(reach().mayAnswer(at(narrowed, true), raised(ROUTINE_HOST_SCOPE_ID))).toBe(false);
    expect(reach().mayAnswer(at(restricted, true), raised(ROUTINE_HOST_SCOPE_ID))).toBe(false);
  });
});

describe("coordinator workers and attended children", () => {
  it("admits a coordinator worker on the host scope while refusing routine runs and plain host turns", () => {
    const coordinatorId = "92000000-0000-4000-8000-000000000099";
    const service = new ThreadSecretService({
      uuid: () => crypto.randomUUID(),
      now: () => 0,
      journal: { record: () => undefined, history: () => ({ open: [], lastLifetimes: new Map() }) },
      hold: holdSecretValue,
    });
    services.push(service);
    const facts: ThreadSecretTurnFacts = {
      service,
      composition: undefined,
      resolveStrict: () => false,
      keepsSandbox: () => false,
      isHarnessProvider: () => false,
      windowCurrent: (id) => id === windowId,
      platform: "darwin",
    };
    const worker = checkoutThread({ coordinatorThreadId: coordinatorId });
    const workerOps = checkoutThreadSecrets(facts, {
      windowId: ROUTINE_HOST_SCOPE_ID,
      thread: worker,
      readThread: () => worker,
      folders: ["/project"],
      routineRun: false,
      coordinatorHostTurn: true,
    });
    expect(workerOps).toBeDefined();
    workerOps?.close();

    // A non-admitted host-scope turn (e.g. a peer-member thread action) on a
    // coordinator worker stays refused.
    expect(
      checkoutThreadSecrets(facts, {
        windowId: ROUTINE_HOST_SCOPE_ID,
        thread: worker,
        readThread: () => worker,
        folders: ["/project"],
        routineRun: false,
      }),
    ).toBeUndefined();

    // A routine run on a coordinator worker is still refused even if flagged.
    expect(
      checkoutThreadSecrets(facts, {
        windowId: ROUTINE_HOST_SCOPE_ID,
        thread: worker,
        readThread: () => worker,
        folders: ["/project"],
        routineRun: true,
        coordinatorHostTurn: true,
      }),
    ).toBeUndefined();

    // A non-coordinator thread on ROUTINE_HOST_SCOPE_ID is still refused.
    const ordinary = checkoutThread();
    expect(
      checkoutThreadSecrets(facts, {
        windowId: ROUTINE_HOST_SCOPE_ID,
        thread: ordinary,
        readThread: () => ordinary,
        folders: ["/project"],
        routineRun: false,
        coordinatorHostTurn: true,
      }),
    ).toBeUndefined();
  });

  it("wires attended child thread secrets to the child run id with cards on the parent thread and withdraws on close", async () => {
    const service = new ThreadSecretService({
      uuid: () => crypto.randomUUID(),
      now: () => 0,
      journal: { record: () => undefined, history: () => ({ open: [], lastLifetimes: new Map() }) },
      hold: holdSecretValue,
    });
    services.push(service);
    const withdrawSpy = vi.spyOn(service, "withdrawThread");
    const requestSpy = vi
      .spyOn(service, "request")
      .mockResolvedValue({ status: "refused", failure: "unavailable", note: "" });
    const facts: ThreadSecretTurnFacts = {
      service,
      composition: undefined,
      resolveStrict: () => false,
      keepsSandbox: () => false,
      isHarnessProvider: () => false,
      windowCurrent: () => true,
      platform: "darwin",
    };
    expect(childThreadSecrets(facts, { host: childHost({ mode: "chat" }) })).toBeUndefined();
    expect(childThreadSecrets(facts, { host: childHost({ attended: false }) })).toBeUndefined();
    expect(childThreadSecrets(facts, { host: childHost({ policy: "plan" }) })).toBeUndefined();

    const host = childHost({ mode: "code", policy: "approval-gated" });
    const ops = childThreadSecrets(facts, { host });
    expect(ops).toBeDefined();
    await ops?.requestSecret({
      operation: "request-secret",
      name: "API_KEY",
      label: "API key",
      kind: "token",
      reason: "Verify staging",
      delivery: "file",
    });
    const caller = requestSpy.mock.calls.at(-1)?.[0];
    expect(caller).toMatchObject({
      threadId: host.runId,
      cardThreadId: host.parentThreadId,
    });
    expect(caller?.authority()).toMatchObject({ mode: "code", strict: false });

    ops?.close();
    expect(withdrawSpy).toHaveBeenCalledWith(host.runId, "turn-ended");
  });
});

describe("a message sent now on a thread", () => {
  const projectId = base.projectId;
  const scope = (mode: ThreadRoute) =>
    ({ mode, threadId: base.id }) as Parameters<
      ReturnType<typeof closeSecretCardsOnMessage>
    >[0]["scope"];
  const listener = (decision: "allowed" | "refused" | "no-hub" = "allowed") => {
    const closedByMessage = vi.fn();
    const decide = vi.fn((_projectId: string) =>
      decision === "allowed"
        ? ({ status: "allowed" } as const)
        : ({ status: "refused", kind: "project-not-named" } as const),
    );
    const sent = closeSecretCardsOnMessage({
      service: { closedByMessage },
      threadProjectId: (threadId) => (threadId === base.id ? projectId : undefined),
      hubActScope: () => (decision === "no-hub" ? undefined : { decide }),
    });
    return { sent, closedByMessage, decide };
  };

  it.each(["code", "work"] as const)("closes a card for a %s thread's message", (mode) => {
    const { sent, closedByMessage } = listener();
    sent({ scope: scope(mode), windowId, hubIntroduced: false });
    expect(closedByMessage).toHaveBeenCalledWith(base.id);
  });

  it("closes no card for a text thread's message", () => {
    const { sent, closedByMessage } = listener();
    sent({ scope: scope("chat"), windowId, hubIntroduced: false });
    expect(closedByMessage).not.toHaveBeenCalled();
  });

  it.each(["code", "work"] as const)(
    "closes a card when the agent took a %s thread's message as its decline reason",
    (mode) => {
      // The message went with the denial and never reached the queue, whose
      // send is what closes a card otherwise.
      const closedByMessage = vi.fn();
      const recorded = vi.fn();
      const record = recordDeclineReasonAsMessageSent({
        record: recorded,
        service: { closedByMessage },
      });
      record({ mode, threadId: base.id, body: "Use the staging bucket." });
      expect(recorded).toHaveBeenCalledWith({
        mode,
        threadId: base.id,
        body: "Use the staging bucket.",
      });
      expect(closedByMessage).toHaveBeenCalledWith(base.id);
      // The agent has the words even when the journal refuses them.
      const refusing = recordDeclineReasonAsMessageSent({
        record: () => {
          throw new Error("journal refused the row");
        },
        service: { closedByMessage },
      });
      expect(() =>
        refusing({ mode, threadId: base.id, body: "Use the staging bucket." }),
      ).toThrow();
      expect(closedByMessage).toHaveBeenCalledTimes(2);
    },
  );

  it("closes no card for a hub-introduced device outside its Act item", () => {
    const refused = listener("refused");
    refused.sent({ scope: scope("work"), windowId, hubIntroduced: true });
    expect(refused.decide).toHaveBeenCalledWith(projectId);
    expect(refused.closedByMessage).not.toHaveBeenCalled();
    const allowed = listener("allowed");
    allowed.sent({ scope: scope("work"), windowId, hubIntroduced: true });
    expect(allowed.closedByMessage).toHaveBeenCalledWith(base.id);
    // A device the person paired is never held to the hub's Act item.
    refused.sent({ scope: scope("code"), windowId, hubIntroduced: false });
    expect(refused.closedByMessage).toHaveBeenCalledWith(base.id);
  });
});
