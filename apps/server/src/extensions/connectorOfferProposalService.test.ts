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
import { Schema } from "effect";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { ConnectorOfferProposalService } from "./connectorOfferProposalService";
import { createConnectorsAgentTools } from "./connectorsAgentTools";
import { ExtensionProjectPinStore } from "./extensionProjectPinStore";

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
    offSet: new Set<string>(),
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
    isScopeCurrent: (id) => state.scopeCurrent && String(id) === String(windowId),
    extensionInstallInfo: (id) =>
      id === extA ? { installGeneration: state.installGenA } : { installGeneration: 1 },
    readSignInStatus: async (id) =>
      id === extA ? state.signInA : ({ kind: "not-applicable" } as const),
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
});
