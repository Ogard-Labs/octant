import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeProjectId,
  decodeWindowId,
  EventActor,
  type ExtensionSnapshot,
  type McpServerSignInView,
} from "@octant/contracts";
import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import type { HostOAuthDescriptor } from "@octant/contracts/host-oauth";
import { Schema } from "effect";
import { createExtensionRouteHandler } from "../extensionRoutes";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import type { HostOAuthService } from "../providers/oauth/hostOAuthService";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { threadsMarkedDoneBy } from "../threadArchiveWatch";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { isThreadActiveForConnectorProposal } from "../wiring/providers";
import { ConnectorOfferProposalService } from "./connectorOfferProposalService";
import { createConnectorsAgentTools } from "./connectorsAgentTools";
import { ExtensionProjectPinStore } from "./extensionProjectPinStore";
import { McpServerSignIn } from "./mcpServerSignIn";

const decodeActor = Schema.decodeUnknownSync(EventActor);
const localActor = decodeActor({
  kind: "local-user",
  actorId: "70000000-0000-4000-8000-000000000002",
});
const deviceActor = decodeActor({
  kind: "remote-device",
  actorId: "70000000-0000-4000-8000-000000000009",
  deviceId: "70000000-0000-4000-8000-000000000009",
});
const windowId = decodeWindowId("80000000-0000-4000-8000-000000000001");
const otherWindowId = decodeWindowId("80000000-0000-4000-8000-000000000002");
const projectId = decodeProjectId("80000000-0000-4000-8000-00000000000a");
const threadId = "80000000-0000-4000-8000-00000000000b";
const extA = "80000000-0000-4000-8000-000000000011";
const extB = "80000000-0000-4000-8000-000000000012";
const extC = "80000000-0000-4000-8000-000000000013";
const extDisabled = "80000000-0000-4000-8000-000000000014";
const digestA = `sha256:${"a".repeat(64)}`;
const digestB = `sha256:${"b".repeat(64)}`;

const directories: string[] = [];
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makePackage(
  extensionId: string,
  displayName: string,
  digest: string,
  overrides: {
    readonly version?: string;
    readonly trusted?: boolean;
    readonly pluginDesired?: boolean;
    readonly installed?: boolean;
  } = {},
) {
  const activation = {
    installed: overrides.installed ?? true,
    trusted: overrides.trusted ?? true,
    pluginDesired: overrides.pluginDesired ?? true,
    componentDesired: true,
    compatible: true,
    policyAllowed: true,
    quarantined: false,
    draining: false,
    broken: false,
    unavailable: false,
    interrupted: false,
    waiting: false,
  };
  return {
    extensionId,
    packageId: extensionId,
    slug: displayName.toLowerCase(),
    displayName,
    stateVersion: 1,
    version: overrides.version ?? "1.0.0",
    digest,
    source: { kind: "user-added", sourceRef: `user-added:${displayName.toLowerCase()}` },
    compatibility: { platforms: ["macos"], modes: ["chat", "work", "code"], providerFamilies: [] },
    activation,
    components: [
      {
        component: {
          id: "mcp",
          kind: "mcp-server",
          displayName,
          declaredCapabilities: ["mcp"],
        },
        activation,
        effectiveState: { kind: "effective" },
      },
    ],
    diagnostics: [],
  };
}

function harness() {
  const dir = mkdtempSync(join(tmpdir(), "octant-connector-proposals-"));
  directories.push(dir);
  const connection = openSqlite(join(dir, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => "2026-12-29T10:00:00.000Z");
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock: () => "2026-12-29T10:00:00.000Z",
  });
  let seq = 0;
  const projectPins = new ExtensionProjectPinStore({
    journal,
    connection,
    uuid: () => `81000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
    clock: () => "2026-12-29T10:00:00.000Z",
    actor: localActor,
  });

  const state = {
    nowMs: Date.parse("2026-12-29T10:00:00.000Z"),
    scopeCurrent: true,
    projectLifecycle: "active" as "active" | "archived",
    threadActive: true,
    installGenA: 1,
    versionA: "1.0.0",
    digestA,
    signInA: {
      kind: "signed-in",
      issuer: "auth.example",
      account: { workspaceId: "ws1", userId: "u1" },
    } as McpServerSignInView,
    signInB: {
      kind: "signed-in",
      issuer: "auth-b.example",
      account: { workspaceId: "wsB1", userId: "uB1" },
    } as McpServerSignInView,
    standingIdentityA: "standing-digest-1" as string | undefined,
    standingIdentityB: "standing-digest-b-1" as string | undefined,
    authRevision: 0,
    inheritedIds: new Set<string>([extA]),
    offSet: new Set<string>(),
    signInHook: undefined as
      | ((extensionId: string, componentId: string) => Promise<McpServerSignInView>)
      | undefined,
    standingIdentityHook: undefined as
      | ((extensionId: string, componentId: string) => Promise<string | undefined>)
      | undefined,
  };

  const readSnapshot = (): ExtensionSnapshot =>
    ({
      sequence: 1,
      snapshotAt: "2026-12-29T10:00:00.000Z",
      skills: [],
      collisions: [],
      packages: [
        makePackage(extA, "Linear", state.digestA, { version: state.versionA }),
        makePackage(extB, "Jira", digestB),
        makePackage(extC, "Slack", digestB),
        makePackage(extDisabled, "Hidden", digestB, { trusted: false, pluginDesired: false }),
      ],
    }) as unknown as ExtensionSnapshot;

  const service = new ConnectorOfferProposalService({
    projectPins,
    readSnapshot,
    readProject: (id) =>
      id === String(projectId)
        ? { id: projectId, name: "Studio", type: "code", lifecycle: state.projectLifecycle }
        : undefined,
    threadActiveInProject: (_mode, id, pId) =>
      state.threadActive && id === threadId && pId === String(projectId),
    isInheritedInThread: (_mode, id, extensionId) =>
      id === threadId && state.inheritedIds.has(extensionId),
    isScopeCurrent: (id) => state.scopeCurrent && String(id) === String(windowId),
    extensionInstallInfo: (id) =>
      id === extA ? { installGeneration: state.installGenA } : { installGeneration: 1 },
    readSignInStatus: async (id, compId) =>
      state.signInHook !== undefined
        ? await state.signInHook(id, compId)
        : id === extA
          ? state.signInA
          : id === extB
            ? state.signInB
            : ({ kind: "not-applicable" } as const),
    readStandingAccessIdentity: async (id, compId) =>
      state.standingIdentityHook !== undefined
        ? await state.standingIdentityHook(id, compId)
        : id === extA
          ? state.standingIdentityA
          : id === extB
            ? state.standingIdentityB
            : undefined,
    readAccountAuthRevision: () => state.authRevision,
    connectorOff: async ({ extensionId }) => state.offSet.has(extensionId),
    uuid: () => `82000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
    now: () => state.nowMs,
    ttlMs: 60_000,
  });

  const journalCount = () =>
    (connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number }).n;

  return { connection, projectPins, service, state, journalCount };
}

describe("octant_connectors tool and ConnectorOfferProposalService", () => {
  it("omits octant_connectors on host-owned/routine turns and restricted devices, and makes Chat read-only", async () => {
    const h = harness();
    expect(
      createConnectorsAgentTools({
        mode: "code",
        threadId,
        projectId: String(projectId),
        windowId: ROUTINE_HOST_SCOPE_ID,
        isRestrictedDevice: false,
        allowed: () => true,
        inPlan: () => false,
        fullAccess: () => false,
        inspectThread: async () => undefined,
        proposals: h.service,
      }),
    ).toBeUndefined();

    expect(
      createConnectorsAgentTools({
        mode: "code",
        threadId,
        projectId: String(projectId),
        windowId,
        isRestrictedDevice: true,
        allowed: () => true,
        inPlan: () => false,
        fullAccess: () => false,
        inspectThread: async () => undefined,
        proposals: h.service,
      }),
    ).toBeUndefined();

    const chatTool = createConnectorsAgentTools({
      mode: "chat",
      threadId,
      projectId: null,
      windowId,
      isRestrictedDevice: false,
      allowed: () => true,
      inPlan: () => false,
      fullAccess: () => false,
      inspectThread: async () => undefined,
      proposals: h.service,
    });
    expect(chatTool).toBeDefined();
    expect(chatTool?.definitions[0]?.name).toBe("octant_connectors");
    const suggestInChat = await chatTool!.execute({
      name: "octant_connectors",
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [{ extensionId: extA, mode: "pin" }],
        reason: "Need Linear",
      }),
    });
    expect(suggestInChat.isError).toBe(true);
    expect(h.journalCount()).toBe(0);
  });

  it("allows Plan-safe 1-change and strict 1-for-1 swaps, rejects two unrelated pins and undisclosed servers, and writes zero journal events on suggest", async () => {
    const h = harness();
    const tool = createConnectorsAgentTools({
      mode: "code",
      threadId,
      projectId: String(projectId),
      windowId,
      isRestrictedDevice: false,
      allowed: () => true,
      inPlan: () => true,
      fullAccess: () => false,
      inspectThread: async () => undefined,
      proposals: h.service,
    })!;

    // Reject two unrelated pins!
    const twoPins = await tool.execute({
      name: "octant_connectors",
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [
          { extensionId: extA, mode: "pin" },
          { extensionId: extB, mode: "pin" },
        ],
        reason: "Add both",
      }),
    });
    expect(twoPins.isError).toBe(true);

    // Reject disabled/untrusted and Agent-access-Off servers with uniform generic message (no oracle).
    h.state.offSet.add(extC);
    const hiddenDisabled = await tool.execute({
      name: "octant_connectors",
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [{ extensionId: extDisabled, mode: "pin" }],
        reason: "Probe disabled",
      }),
    });
    const hiddenOff = await tool.execute({
      name: "octant_connectors",
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [{ extensionId: extC, mode: "pin" }],
        reason: "Probe off",
      }),
    });
    const missing = await tool.execute({
      name: "octant_connectors",
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [{ extensionId: "80000000-0000-4000-8000-000000000099", mode: "pin" }],
        reason: "Probe missing",
      }),
    });
    expect(hiddenDisabled).toEqual(hiddenOff);
    expect(hiddenOff).toEqual(missing);

    // Strict 1-for-1 substitution works even in Plan mode and appends ZERO journal events!
    const swap = await tool.execute({
      name: "octant_connectors",
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [
          { extensionId: extA, mode: "suppress" },
          { extensionId: extB, mode: "pin" },
        ],
        reason: "Use Jira instead of Linear in Studio",
      }),
    });
    expect(swap.isError).toBeUndefined();
    expect(h.journalCount()).toBe(0);
    const pending = h.service.list(windowId, { actsAsHostPerson: true, threadId });
    expect(pending).toHaveLength(1);
    expect(pending[0]?.summary).toBe("Use Jira instead of Linear in Studio?");

    // Confirming applies both atomically with confirming person's actor.
    const confirmed = await h.service.decide(
      { scopeId: windowId, actsAsHostPerson: true, actor: deviceActor },
      { proposalId: pending[0]!.proposalId, decision: "confirm" },
    );
    expect(confirmed).toEqual({ kind: "applied", proposalId: pending[0]!.proposalId });
    expect(h.projectPins.modeFor(String(projectId), extA)).toBe("suppress");
    expect(h.projectPins.modeFor(String(projectId), extB)).toBe("pin");
  });

  it("checks authorization and revocation BEFORE consuming a proposal", async () => {
    const h = harness();
    const created = await h.service.propose({
      scopeId: windowId,
      mode: "work",
      threadId,
      projectId: String(projectId),
      changes: [{ extensionId: extA, mode: "suppress" }],
      reason: "Suppress Linear",
    });
    expect(created.status).toBe("proposed");
    const proposalId = created.status === "proposed" ? created.proposal.proposalId : "";

    // Unauthorized/different window MUST NOT consume the proposal.
    expect(
      await h.service.decide(
        { scopeId: otherWindowId, actsAsHostPerson: true, actor: localActor },
        { proposalId, decision: "confirm" },
      ),
    ).toMatchObject({ kind: "unauthorized" });
    expect(
      await h.service.decide(
        { scopeId: windowId, actsAsHostPerson: false, actor: deviceActor },
        { proposalId, decision: "confirm" },
      ),
    ).toMatchObject({ kind: "unauthorized" });

    // Proposal is still waiting for the authorized window!
    expect(h.service.list(windowId, { actsAsHostPerson: true })).toHaveLength(1);

    // Revoking the window makes confirmation fail unauthorized with zero writes.
    h.state.scopeCurrent = false;
    expect(
      await h.service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId, decision: "confirm" },
      ),
    ).toMatchObject({ kind: "unauthorized" });
    expect(h.journalCount()).toBe(0);
  });

  it("rejects stale confirmations when installGeneration, account binding, aggregate revision, expiry, or decline occur", async () => {
    // 1. Declined applies nothing.
    {
      const h = harness();
      const created = await h.service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [{ extensionId: extA, mode: "pin" }],
        reason: "Pin Linear",
      });
      if (created.status !== "proposed") throw new Error("expected proposed");
      const declined = await h.service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: created.proposal.proposalId, decision: "decline" },
      );
      expect(declined).toEqual({ kind: "declined", proposalId: created.proposal.proposalId });
      expect(h.journalCount()).toBe(0);
    }

    // 2. Reinstall generation bump (same version + digest) rejects as stale.
    {
      const h = harness();
      const created = await h.service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [{ extensionId: extA, mode: "pin" }],
        reason: "Pin Linear",
      });
      if (created.status !== "proposed") throw new Error("expected proposed");
      h.state.installGenA = 2;
      const result = await h.service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: created.proposal.proposalId, decision: "confirm" },
      );
      expect(result.kind).toBe("stale");
      expect(h.journalCount()).toBe(0);
    }

    // 3. Signed-in account binding change rejects as stale.
    {
      const h = harness();
      const created = await h.service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [{ extensionId: extA, mode: "pin" }],
        reason: "Pin Linear",
      });
      if (created.status !== "proposed") throw new Error("expected proposed");
      h.state.signInA = {
        kind: "signed-in",
        issuer: "auth.example",
        account: { workspaceId: "ws2", userId: "u2" },
      };
      const result = await h.service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: created.proposal.proposalId, decision: "confirm" },
      );
      expect(result.kind).toBe("stale");
      expect(h.journalCount()).toBe(0);
    }

    // 4. Intervening change-away-and-back advances aggregateVersion and rejects as stale.
    {
      const h = harness();
      const created = await h.service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [{ extensionId: extA, mode: "pin" }],
        reason: "Pin Linear",
      });
      if (created.status !== "proposed") throw new Error("expected proposed");
      h.projectPins.setMode(String(projectId), extB, "pin");
      h.projectPins.setMode(String(projectId), extB, "inherit");
      const before = h.journalCount();
      const result = await h.service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: created.proposal.proposalId, decision: "confirm" },
      );
      expect(result.kind).toBe("stale");
      expect(h.journalCount()).toBe(before);
    }

    // 5. Expiry rejects as stale; Project archive clears waiting proposals.
    {
      const h = harness();
      const created = await h.service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [{ extensionId: extA, mode: "pin" }],
        reason: "Pin Linear",
      });
      if (created.status !== "proposed") throw new Error("expected proposed");
      h.state.nowMs += 60_001;
      const expired = await h.service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: created.proposal.proposalId, decision: "confirm" },
      );
      expect(expired.kind).toBe("stale");

      h.state.nowMs -= 60_001;
      await h.service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [{ extensionId: extA, mode: "pin" }],
        reason: "Pin Linear",
      });
      h.service.forgetProject(String(projectId));
      expect(h.service.list(windowId, { actsAsHostPerson: true })).toEqual([]);
    }
  });

  it("closes TOCTOU races during decide() async account reads across decline, expiry, Project archive, thread archive, and reinstall", async () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly mutateDuringAwait: (
        h: ReturnType<typeof harness>,
        proposalId: string,
      ) => Promise<void> | void;
      readonly expectedKind: "not-found" | "stale";
    }> = [
      {
        label: "concurrent decline immediately wins",
        mutateDuringAwait: async (h, proposalId) => {
          const declined = await h.service.decide(
            { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
            { proposalId, decision: "decline" },
          );
          expect(declined).toEqual({ kind: "declined", proposalId });
        },
        expectedKind: "not-found",
      },
      {
        label: "expiry during async account read",
        mutateDuringAwait: (h) => {
          h.state.nowMs += 60_001;
        },
        expectedKind: "stale",
      },
      {
        label: "Project archived during async account read",
        mutateDuringAwait: (h) => {
          h.state.projectLifecycle = "archived";
        },
        expectedKind: "stale",
      },
      {
        label: "thread archived during async account read",
        mutateDuringAwait: (h) => {
          h.state.threadActive = false;
        },
        expectedKind: "stale",
      },
      {
        label: "install generation bumped during async account read",
        mutateDuringAwait: (h) => {
          h.state.installGenA = 2;
        },
        expectedKind: "stale",
      },
    ];

    for (const testCase of cases) {
      const h = harness();
      const created = await h.service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [{ extensionId: extA, mode: "pin" }],
        reason: `Test ${testCase.label}`,
      });
      if (created.status !== "proposed") throw new Error("expected proposed");
      const proposalId = created.proposal.proposalId;

      let enteredRead!: () => void;
      const readStarted = new Promise<void>((resolve) => {
        enteredRead = resolve;
      });
      let resumeRead!: () => void;
      const releaseRead = new Promise<void>((resolve) => {
        resumeRead = resolve;
      });

      h.state.signInHook = async () => {
        enteredRead();
        await releaseRead;
        return h.state.signInA;
      };

      const inFlightConfirm = h.service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId, decision: "confirm" },
      );
      await readStarted;
      await testCase.mutateDuringAwait(h, proposalId);
      resumeRead();

      const outcome = await inFlightConfirm;
      expect(outcome.kind, testCase.label).toBe(testCase.expectedKind);
      expect(h.journalCount(), testCase.label).toBe(0);
    }

    // Concurrent double confirm serializes cleanly: only 1 append, second gets not-found.
    const h = harness();
    const created = await h.service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [{ extensionId: extA, mode: "pin" }],
      reason: "Double confirm race",
    });
    if (created.status !== "proposed") throw new Error("expected proposed");
    let resumeRead!: () => void;
    const releaseRead = new Promise<void>((resolve) => {
      resumeRead = resolve;
    });
    let reads = 0;
    h.state.signInHook = async () => {
      reads += 1;
      if (reads === 1) await releaseRead;
      return h.state.signInA;
    };
    const first = h.service.decide(
      { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
      { proposalId: created.proposal.proposalId, decision: "confirm" },
    );
    const second = h.service.decide(
      { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
      { proposalId: created.proposal.proposalId, decision: "confirm" },
    );
    resumeRead();
    const [r1, r2] = await Promise.all([first, second]);
    expect(r1.kind).toBe("applied");
    expect(r2.kind).toBe("not-found");
    expect(h.journalCount()).toBe(1);
  });

  it("refuses proposals when the originating thread is archived or marked Done using production predicates and route handler", async () => {
    const h = harness();
    let codeThreadState: {
      readonly projectId: typeof projectId;
      lifecycle: "active" | "archived";
      markedDoneAt?: string;
    } = { projectId, lifecycle: "active" };
    let workThreadState: {
      readonly projectId: typeof projectId;
      lifecycle: "active" | "archived";
      completionConfirmed?: boolean;
      markedDoneAt?: string;
    } = { projectId, lifecycle: "active" };
    let projectState = {
      type: "code" as "code" | "work",
      lifecycle: "active" as "active" | "archived",
    };

    const activeCheck = (mode: "work" | "code", tId: string, pId: string) =>
      isThreadActiveForConnectorProposal({
        mode,
        threadId: tId,
        projectId: pId,
        readProject: (id) => (String(id) === String(projectId) ? projectState : undefined),
        readCheckoutThread: (id) => (String(id) === threadId ? codeThreadState : undefined),
        readFolderThread: (id) => (String(id) === threadId ? workThreadState : undefined),
      });

    const service = new ConnectorOfferProposalService({
      projectPins: h.projectPins,
      readSnapshot: () =>
        ({
          sequence: 1,
          snapshotAt: "2026-12-29T10:00:00.000Z",
          skills: [],
          collisions: [],
          packages: [makePackage(extA, "Linear", digestA)],
        }) as unknown as ExtensionSnapshot,
      readProject: (id) =>
        id === String(projectId)
          ? {
              id: projectId,
              name: "Studio",
              type: projectState.type,
              lifecycle: projectState.lifecycle,
            }
          : undefined,
      threadActiveInProject: activeCheck,
      isScopeCurrent: (id) => String(id) === String(windowId),
      extensionInstallInfo: () => ({ installGeneration: 1 }),
      readSignInStatus: async () => ({ kind: "not-applicable" }),
      uuid: () => "83000000-0000-4000-8000-000000000001",
      now: () => h.state.nowMs,
    });

    const capability = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0";
    const windowStore = new WindowAuthorityStore();
    windowStore.register({ windowId, capability, now: h.state.nowMs });
    const routes = createExtensionRouteHandler({
      service: { snapshot: vi.fn(), execute: vi.fn() } as never,
      windowAuthorityStore: windowStore,
      now: () => h.state.nowMs,
      connectorOfferProposals: {
        list: ({ principalContext, threadId: filterThreadId }) =>
          service.list(principalContext.scopeId, {
            actsAsHostPerson: true,
            ...(filterThreadId === undefined ? {} : { threadId: filterThreadId }),
          }),
        decide: ({ principalContext, proposalId, decision, actor }) =>
          service.decide(
            { scopeId: principalContext.scopeId, actsAsHostPerson: true, actor },
            { proposalId, decision },
          ),
      },
    });

    // 1. Propose on active Code thread, then mark it Done before confirming through route -> stale & 0 events.
    const proposed1 = await service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [{ extensionId: extA, mode: "pin" }],
      reason: "Pin Linear",
    });
    if (proposed1.status !== "proposed") throw new Error("expected proposed");
    codeThreadState = { ...codeThreadState, markedDoneAt: "2026-12-29T10:01:00.000Z" };
    expect(activeCheck("code", threadId, String(projectId))).toBe(false);
    const confirmDoneResp = await routes(
      new Request("http://127.0.0.1/api/extensions/project-offer-proposals", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          kind: "decide",
          proposalId: proposed1.proposal.proposalId,
          decision: "confirm",
        }),
      }),
    );
    expect(confirmDoneResp?.status).toBe(200);
    expect(await confirmDoneResp?.json()).toMatchObject({ kind: "stale" });
    expect(h.journalCount()).toBe(0);

    // 2. Archiving a Code thread also refuses propose and confirm.
    codeThreadState = { projectId, lifecycle: "active" };
    const proposed2 = await service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [{ extensionId: extA, mode: "pin" }],
      reason: "Pin Linear",
    });
    if (proposed2.status !== "proposed") throw new Error("expected proposed");
    codeThreadState = { projectId, lifecycle: "archived" };
    expect(
      await service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: proposed2.proposal.proposalId, decision: "confirm" },
      ),
    ).toMatchObject({ kind: "stale" });
    expect(h.journalCount()).toBe(0);

    // 3. Work thread marked Done via completionConfirmed refuses confirmation too.
    projectState = { type: "work", lifecycle: "active" };
    const proposed3 = await service.propose({
      scopeId: windowId,
      mode: "work",
      threadId,
      projectId: String(projectId),
      changes: [{ extensionId: extA, mode: "pin" }],
      reason: "Pin Linear in Work",
    });
    if (proposed3.status !== "proposed") throw new Error("expected proposed");
    workThreadState = { projectId, lifecycle: "active", completionConfirmed: true };
    expect(activeCheck("work", threadId, String(projectId))).toBe(false);
    expect(
      await service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: proposed3.proposal.proposalId, decision: "confirm" },
      ),
    ).toMatchObject({ kind: "stale" });
    expect(h.journalCount()).toBe(0);

    // 4. threadsMarkedDoneBy detects both Work completion-confirmed and Code markedDoneAt events,
    //    and forgetThread clears waiting proposals immediately.
    expect(
      threadsMarkedDoneBy({
        events: [
          {
            eventName: "thread.completion-confirmed@1",
            aggregateId: threadId,
            payload: { thread: { id: threadId } },
          },
          {
            eventName: "thread.updated@1",
            aggregateId: "80000000-0000-4000-8000-0000000000cc",
            payload: {
              thread: {
                id: "80000000-0000-4000-8000-0000000000cc",
                markedDoneAt: "2026-12-29T10:02:00.000Z",
              },
            },
          },
        ],
      } as never),
    ).toEqual([threadId, "80000000-0000-4000-8000-0000000000cc"]);

    workThreadState = { projectId, lifecycle: "active" };
    const proposed4 = await service.propose({
      scopeId: windowId,
      mode: "work",
      threadId,
      projectId: String(projectId),
      changes: [{ extensionId: extA, mode: "pin" }],
      reason: "Test forgetThread",
    });
    expect(proposed4.status).toBe("proposed");
    service.forgetThread(threadId);
    expect(service.list(windowId, { actsAsHostPerson: true })).toEqual([]);
  });

  it("uses standingAccessIdentity when optional display account fields are absent and fails closed on account-read errors", async () => {
    // 1. Same issuer with NO display account identity: sign-out/sign-in changes standingAccessIdentity -> stale.
    const h = harness();
    h.state.signInA = { kind: "signed-in", issuer: "auth.example" };
    h.state.standingIdentityA = "grant-digest-first-login";
    const created = await h.service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [{ extensionId: extA, mode: "pin" }],
      reason: "Pin Linear",
    });
    if (created.status !== "proposed") throw new Error("expected proposed");

    h.state.standingIdentityA = "grant-digest-second-login";
    const staleResult = await h.service.decide(
      { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
      { proposalId: created.proposal.proposalId, decision: "confirm" },
    );
    expect(staleResult.kind).toBe("stale");
    expect(h.journalCount()).toBe(0);

    // 2. Account-read error fails closed on decide AND propose with zero journal writes.
    const created2 = await h.service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [{ extensionId: extA, mode: "pin" }],
      reason: "Pin Linear again",
    });
    if (created2.status !== "proposed") throw new Error("expected proposed");
    h.state.signInHook = async () => {
      throw new Error("credential broker unavailable");
    };
    const errorDecide = await h.service.decide(
      { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
      { proposalId: created2.proposal.proposalId, decision: "confirm" },
    );
    expect(errorDecide.kind).toBe("stale");
    expect(h.journalCount()).toBe(0);

    const errorPropose = await h.service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [{ extensionId: extA, mode: "pin" }],
      reason: "Propose during broker error",
    });
    expect(errorPropose.status).toBe("refused");
    expect(h.journalCount()).toBe(0);
  });

  it("enforces strict 1-for-1 substitution direction against live (currentMode, inheritedInThread)", async () => {
    const h = harness();
    // extA is inherited on this thread and currently suppressed -> suppress -> inherit turns extA ON!
    h.state.inheritedIds = new Set([extA]);
    h.projectPins.setMode(String(projectId), extA, "suppress");
    const journalBefore = h.journalCount();

    // Reject two effective additions: suppressed-inherited (suppress -> inherit) + (inherit -> pin).
    const twoAdditions = await h.service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [
        { extensionId: extA, mode: "inherit" },
        { extensionId: extB, mode: "pin" },
      ],
      reason: "Sneak two additions",
    });
    expect(twoAdditions.status).toBe("refused");

    // Reject non-inherited suppress (neutral) + pin (addition): 0 removals + 1 addition.
    h.state.inheritedIds = new Set();
    const neutralAndAdd = await h.service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [
        { extensionId: extC, mode: "suppress" },
        { extensionId: extB, mode: "pin" },
      ],
      reason: "Not a real swap",
    });
    expect(neutralAndAdd.status).toBe("refused");

    // Accept true 1-for-1 swap: pinned extB (pin -> suppress) + suppressed-inherited extA (suppress -> inherit).
    h.state.inheritedIds = new Set([extA]);
    h.projectPins.setMode(String(projectId), extB, "pin");
    const trueSwap = await h.service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [
        { extensionId: extB, mode: "suppress" },
        { extensionId: extA, mode: "inherit" },
      ],
      reason: "Use Linear instead of Jira",
    });
    expect(trueSwap.status).toBe("proposed");
    if (trueSwap.status === "proposed") {
      expect(trueSwap.proposal.summary).toBe("Use Linear instead of Jira in Studio?");
    }

    // Reject two effective removals: pinned extB (pin -> inherit) + inherited extC (inherit -> suppress).
    h.state.inheritedIds = new Set([extA, extC]);
    const twoRemovals = await h.service.propose({
      scopeId: windowId,
      mode: "code",
      threadId,
      projectId: String(projectId),
      changes: [
        { extensionId: extB, mode: "inherit" },
        { extensionId: extC, mode: "suppress" },
      ],
      reason: "Remove two at once",
    });
    expect(twoRemovals.status).toBe("refused");
    expect(h.journalCount()).toBe(journalBefore + 1); // only the setup pin for extB
  });

  it("classifies every single combination of the 144 2-connector swap transitions strictly by (1 effective removal && 1 effective addition)", async () => {
    const modes: ReadonlyArray<ExtensionProjectOfferMode> = ["inherit", "pin", "suppress"];
    const effectivelyOffered = (mode: ExtensionProjectOfferMode, inherited: boolean): boolean =>
      mode === "pin" ? true : mode === "suppress" ? false : inherited;
    const expectedDirection = (
      from: ExtensionProjectOfferMode,
      to: ExtensionProjectOfferMode,
      inherited: boolean,
    ): "add" | "remove" | "neutral" => {
      const before = effectivelyOffered(from, inherited);
      const after = effectivelyOffered(to, inherited);
      if (!before && after) return "add";
      if (before && !after) return "remove";
      return "neutral";
    };

    const singleTransitions: Array<{
      readonly from: ExtensionProjectOfferMode;
      readonly to: ExtensionProjectOfferMode;
      readonly inherited: boolean;
      readonly direction: "add" | "remove" | "neutral";
    }> = [];
    for (const from of modes) {
      for (const to of modes) {
        if (from === to) continue;
        for (const inherited of [false, true]) {
          singleTransitions.push({
            from,
            to,
            inherited,
            direction: expectedDirection(from, to, inherited),
          });
        }
      }
    }
    expect(singleTransitions).toHaveLength(12);

    const h = harness();
    const productionTool = createConnectorsAgentTools({
      mode: "code",
      threadId,
      projectId: String(projectId),
      windowId,
      isRestrictedDevice: false,
      allowed: () => true,
      inPlan: () => false,
      fullAccess: () => false,
      inspectThread: async () => undefined,
      proposals: h.service,
    });
    if (productionTool === undefined) throw new Error("expected octant_connectors tool");

    let totalChecked = 0;
    let totalAccepted = 0;
    let totalRefused = 0;
    let totalToolAccepted = 0;
    let totalToolRefused = 0;

    for (const a of singleTransitions) {
      for (const b of singleTransitions) {
        totalChecked += 1;
        // Set up exact live modes and thread inheritance for (A, B).
        expect(h.projectPins.setMode(String(projectId), extA, a.from)).toBe("recorded");
        expect(h.projectPins.setMode(String(projectId), extB, b.from)).toBe("recorded");
        h.state.inheritedIds = new Set<string>([
          ...(a.inherited ? [extA] : []),
          ...(b.inherited ? [extB] : []),
        ]);

        const journalBeforePropose = h.journalCount();
        const reason = `Test swap A(${a.from}->${a.to}, inh=${String(a.inherited)}) B(${b.from}->${b.to}, inh=${String(b.inherited)})`;
        const result = await h.service.propose({
          scopeId: windowId,
          mode: "code",
          threadId,
          projectId: String(projectId),
          changes: [
            { extensionId: extA, mode: a.to },
            { extensionId: extB, mode: b.to },
          ],
          reason,
        });

        expect(h.journalCount()).toBe(journalBeforePropose);

        const expectedValid =
          (a.direction === "add" && b.direction === "remove") ||
          (a.direction === "remove" && b.direction === "add");
        const label = `A(${a.from}->${a.to}, inh=${String(a.inherited)}, ${a.direction}) + B(${b.from}->${b.to}, inh=${String(b.inherited)}, ${b.direction})`;

        if (expectedValid) {
          expect(result.status, label).toBe("proposed");
          totalAccepted += 1;
          if (result.status === "proposed") {
            const addedLabel = a.direction === "add" ? "Linear" : "Jira";
            const removedLabel = a.direction === "remove" ? "Linear" : "Jira";
            expect(result.proposal.summary, label).toBe(
              `Use ${addedLabel} instead of ${removedLabel} in Studio?`,
            );
            // Clean up pending proposal so the per-window cap never interferes.
            h.service.forgetThread(threadId);
          }
        } else {
          expect(result.status, label).toBe("refused");
          totalRefused += 1;
        }

        // Exercise the exact same combination through the production octant_connectors tool.
        const toolOutcome = await productionTool.execute({
          name: "octant_connectors",
          inputJson: JSON.stringify({
            operation: "suggest",
            changes: [
              { extensionId: extA, mode: a.to },
              { extensionId: extB, mode: b.to },
            ],
            reason,
          }),
        });
        expect(h.journalCount()).toBe(journalBeforePropose);

        if (expectedValid) {
          expect(toolOutcome.isError, `tool ${label}`).toBeUndefined();
          expect(toolOutcome.result, `tool ${label}`).toMatchObject({ status: "proposed" });
          totalToolAccepted += 1;
          h.service.forgetThread(threadId);
        } else {
          expect(toolOutcome.isError, `tool ${label}`).toBe(true);
          totalToolRefused += 1;
        }
      }
    }

    expect(totalChecked).toBe(144);
    expect(totalAccepted).toBe(32);
    expect(totalRefused).toBe(112);
    expect(totalToolAccepted).toBe(32);
    expect(totalToolRefused).toBe(112);
  });

  it("closes 2-connector swap account-binding races in both directions via synchronous auth revision check", async () => {
    // Direction 1: pause connector #2's async account read while connector #1's standing identity changes.
    {
      const h = harness();
      h.state.inheritedIds = new Set([extA]);
      const created = await h.service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [
          { extensionId: extA, mode: "suppress" },
          { extensionId: extB, mode: "pin" },
        ],
        reason: "Swap Linear for Jira",
      });
      if (created.status !== "proposed") throw new Error("expected proposed");

      let enteredSecondRead!: () => void;
      const secondReadStarted = new Promise<void>((resolve) => {
        enteredSecondRead = resolve;
      });
      let releaseSecondRead!: () => void;
      const secondReadGate = new Promise<void>((resolve) => {
        releaseSecondRead = resolve;
      });

      h.state.standingIdentityHook = async (id) => {
        if (id === extB) {
          enteredSecondRead();
          await secondReadGate;
          return h.state.standingIdentityB;
        }
        return h.state.standingIdentityA;
      };

      const confirming = h.service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: created.proposal.proposalId, decision: "confirm" },
      );

      await secondReadStarted;
      // Connector #1's standing identity mutates AFTER connector #1's read already succeeded!
      h.state.standingIdentityA = "standing-digest-2";
      h.state.signInA = {
        kind: "signed-in",
        issuer: "auth.example",
        account: { workspaceId: "ws2", userId: "u2" },
      };
      h.state.authRevision += 1;
      releaseSecondRead();

      const outcome = await confirming;
      expect(outcome.kind).toBe("stale");
      expect(h.journalCount()).toBe(0);
    }

    // Direction 2: pause connector #1's async account read while connector #2's standing identity changes
    // (including change-away-and-back where the digest matches again, still caught by authRevision).
    {
      const h = harness();
      h.state.inheritedIds = new Set([extA]);
      const created = await h.service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [
          { extensionId: extA, mode: "suppress" },
          { extensionId: extB, mode: "pin" },
        ],
        reason: "Swap Linear for Jira",
      });
      if (created.status !== "proposed") throw new Error("expected proposed");

      let enteredFirstRead!: () => void;
      const firstReadStarted = new Promise<void>((resolve) => {
        enteredFirstRead = resolve;
      });
      let releaseFirstRead!: () => void;
      const firstReadGate = new Promise<void>((resolve) => {
        releaseFirstRead = resolve;
      });

      h.state.standingIdentityHook = async (id) => {
        if (id === extA) {
          enteredFirstRead();
          await firstReadGate;
          return h.state.standingIdentityA;
        }
        return h.state.standingIdentityB;
      };

      const confirming = h.service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: created.proposal.proposalId, decision: "confirm" },
      );

      await firstReadStarted;
      // Mutate connector #2's standing identity while connector #1's read is paused.
      h.state.standingIdentityB = "standing-digest-b-2";
      h.state.signInB = {
        kind: "signed-in",
        issuer: "auth-b.example",
        account: { workspaceId: "wsB2", userId: "uB2" },
      };
      h.state.authRevision += 1;
      releaseFirstRead();

      const outcome = await confirming;
      expect(outcome.kind).toBe("stale");
      expect(h.journalCount()).toBe(0);
    }

    // Real McpServerSignIn integration: verifies McpServerSignIn.authRevision() bumps
    // synchronously on sign-in / sign-out and closes the 2-connector swap race in both directions.
    for (const pausedTarget of [extB, extA] as const) {
      const dir = mkdtempSync(join(tmpdir(), "octant-swap-signin-race-"));
      directories.push(dir);
      const connection = openSqlite(join(dir, "octant.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => "2026-12-29T10:00:00.000Z");
      const registries = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock: () => "2026-12-29T10:00:00.000Z",
      });
      let seq = 0;
      const projectPins = new ExtensionProjectPinStore({
        journal,
        connection,
        uuid: () => `84000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
        clock: () => "2026-12-29T10:00:00.000Z",
        actor: localActor,
      });

      const serverUrlByExt: Readonly<Record<string, string>> = {
        [extA]: "https://mcp-a.example/mcp",
        [extB]: "https://mcp-b.example/mcp",
      };
      const issuer = "https://auth.example";
      let attemptSeq = 0;
      let credSeq = 0;
      const fetchImpl = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url === serverUrlByExt[extA] || url === serverUrlByExt[extB]) {
          const origin = new URL(url).origin;
          return new Response(null, {
            status: 401,
            headers: {
              "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
            },
          });
        }
        if (url.endsWith("/.well-known/oauth-protected-resource/mcp")) {
          const origin = new URL(url).origin;
          return new Response(
            JSON.stringify({ resource: `${origin}/mcp`, authorization_servers: [issuer] }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === `${issuer}/.well-known/oauth-authorization-server`) {
          return new Response(
            JSON.stringify({
              issuer,
              authorization_endpoint: `${issuer}/authorize`,
              token_endpoint: `${issuer}/token`,
              registration_endpoint: `${issuer}/register`,
              code_challenge_methods_supported: ["S256"],
              token_endpoint_auth_methods_supported: ["none"],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === `${issuer}/register`) {
          return new Response(
            JSON.stringify({ client_id: "octant-client", client_secret_expires_at: 0 }),
            { status: 201, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      const oauth = {
        acknowledgeTerms: () => ({ kind: "recorded" }) as never,
        cancel: async () => ({ kind: "cancelled" }) as const,
        begin: async (input: { readonly descriptor: HostOAuthDescriptor }) => ({
          kind: "awaiting-consent",
          attemptId: `85000000-0000-4000-8000-${String(++attemptSeq).padStart(12, "0")}`,
          descriptorId: input.descriptor.descriptorId,
          flow: "authorization-code-pkce",
          authorizationUrl: `${issuer}/authorize`,
          expiresAt: "2026-12-29T10:15:00.000Z",
        }),
        status: async (input: { readonly attemptId: string }) => ({
          kind: "signed-in",
          attemptId: input.attemptId,
          descriptorId: "x",
          credentialRef: `86000000-0000-4000-8000-${String(++credSeq).padStart(12, "0")}`,
        }),
        signOut: async () => ({ kind: "signed-out" }) as const,
      } as unknown as HostOAuthService;

      const signIn = new McpServerSignIn({
        statePath: join(dir, "mcp-server-sign-ins.json"),
        oauth,
        access: async () => ({ kind: "granted", accessToken: "tok" }),
        serverUrl: async (extensionId) => serverUrlByExt[extensionId],
        fetch: fetchImpl,
        actorId: "70000000-0000-4000-8000-000000000002",
        pickPort: async () => 43210,
      });

      const rev0 = signIn.authRevision();
      const beginA = await signIn.begin(extA, "mcp", "local-window");
      if (beginA.kind !== "awaiting-consent") throw new Error("expected awaiting-consent A");
      expect((await signIn.poll(extA, "mcp", beginA.attemptId, "local-window")).kind).toBe(
        "signed-in",
      );
      const beginB = await signIn.begin(extB, "mcp", "local-window");
      if (beginB.kind !== "awaiting-consent") throw new Error("expected awaiting-consent B");
      expect((await signIn.poll(extB, "mcp", beginB.attemptId, "local-window")).kind).toBe(
        "signed-in",
      );
      const revAfterSignIns = signIn.authRevision();
      expect(revAfterSignIns).toBeGreaterThan(rev0);

      let pauseActive = false;
      let enteredPausedRead!: () => void;
      const pausedReadStarted = new Promise<void>((resolve) => {
        enteredPausedRead = resolve;
      });
      let releasePausedRead!: () => void;
      const pausedReadGate = new Promise<void>((resolve) => {
        releasePausedRead = resolve;
      });

      const service = new ConnectorOfferProposalService({
        projectPins,
        readSnapshot: () =>
          ({
            sequence: 1,
            snapshotAt: "2026-12-29T10:00:00.000Z",
            skills: [],
            collisions: [],
            packages: [makePackage(extA, "Linear", digestA), makePackage(extB, "Jira", digestB)],
          }) as unknown as ExtensionSnapshot,
        readProject: (id) =>
          id === String(projectId)
            ? { id: projectId, name: "Studio", type: "code", lifecycle: "active" }
            : undefined,
        threadActiveInProject: () => true,
        isInheritedInThread: (_mode, _tId, extensionId) => extensionId === extA,
        isScopeCurrent: (id) => String(id) === String(windowId),
        extensionInstallInfo: () => ({ installGeneration: 1 }),
        readSignInStatus: async (extensionId, componentId) => {
          if (pauseActive && extensionId === pausedTarget) {
            enteredPausedRead();
            await pausedReadGate;
          }
          return await signIn.status(extensionId, componentId, "remote-device");
        },
        readStandingAccessIdentity: (extensionId, componentId) =>
          signIn.standingAccessIdentity(extensionId, componentId),
        readAccountAuthRevision: () => signIn.authRevision(),
        uuid: () => `87000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
        now: () => Date.parse("2026-12-29T10:00:00.000Z"),
      });

      const created = await service.propose({
        scopeId: windowId,
        mode: "code",
        threadId,
        projectId: String(projectId),
        changes: [
          { extensionId: extA, mode: "suppress" },
          { extensionId: extB, mode: "pin" },
        ],
        reason: "Swap Linear for Jira",
      });
      if (created.status !== "proposed") throw new Error("expected proposed");

      pauseActive = true;
      const confirming = service.decide(
        { scopeId: windowId, actsAsHostPerson: true, actor: localActor },
        { proposalId: created.proposal.proposalId, decision: "confirm" },
      );
      await pausedReadStarted;

      // Sign out the OTHER connector while the paused connector's read is in flight.
      const mutatedTarget = pausedTarget === extB ? extA : extB;
      const signedOut = await signIn.signOut(mutatedTarget, "mcp", "local-window");
      expect(signedOut.kind).toBe("signed-out");
      expect(signIn.authRevision()).toBeGreaterThan(revAfterSignIns);
      releasePausedRead();

      const outcome = await confirming;
      expect(outcome.kind, `paused=${pausedTarget} mutated=${mutatedTarget}`).toBe("stale");
      const count = (
        connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number }
      ).n;
      expect(count).toBe(0);
    }
  });
});
