import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type ProviderModelId,
} from "@octant/contracts";
import { runProviderConformance } from "@octant/provider-sdk/conformance";
import { runProviderThreadConformance } from "@octant/provider-sdk/thread-conformance";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { makeAcpDriver, type AcpClientPort } from "./acpDriver";
import type { AcpConnection, AcpProcessPort } from "./acpProcess";
import { acpProviderProfiles, type AcpProviderProfile } from "./acpProfiles";
import {
  recordProviderThreadConformanceEvidence,
  recordProviderConformanceEvidence,
} from "./folderlessProviderMatrixEvidence.test-support";
import {
  createProviderRuntimeLifecyclePort,
  ProviderRuntimeRegistry,
} from "./providerRuntimeRegistry";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000331");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000332");
const modelId = "agent-k2" as ProviderModelId;
const projectRoot = "/tmp/octant-acp-conformance";
const managedHome = "/tmp/octant-acp-conformance-home";

it("keeps browser authentication reserved for non-CLI profiles", () => {
  expect(
    Object.values(acpProviderProfiles).every(
      (profile) => profile.authentication.kind === "provider-owned",
    ),
  ).toBe(true);
});

it("passes conformance at Full access for an agent whose shell runs without asking", async () => {
  // Such an agent is refused below Full access before any process starts, so
  // its conformance runs where it can run: Full access, no prompts.
  const profile: AcpProviderProfile = { ...acpProviderProfiles.kilo, shellWithoutRequest: true };
  const fixture = createFixture(profile);
  const evidence = await runProviderConformance({
    driver: fixture.driver,
    probeInput: { instanceId },
    acquireInput: { instanceId, projectRoot, mode: "work" },
    sessionStart: { sessionId, modelId, executionPolicy: "full-access" },
    turn: { sessionId, prompt: "hello", attachments: [], tools: [] },
    resume: {
      sessionId,
      resumeCursor: { driverKind: profile.kind, value: "agent-session-2" },
      executionPolicy: "full-access",
    },
    staleResume: {
      sessionId,
      resumeCursor: { driverKind: profile.kind, value: "stale" },
      executionPolicy: "full-access",
    },
    unknownApproval: { sessionId, requestId: "unknown", approved: false },
    unknownUserInput: { sessionId, requestId: "unknown", answer: "none" },
    expectedEventKinds: [
      "text-delta",
      "reasoning-delta",
      "tool-start",
      "tool-success",
      "task-progress",
      "task-list",
      "approval-request",
      ...(profile.userQuestions === "supported" ? (["user-input-request"] as const) : []),
      "usage",
      "interrupted",
    ],
    expectedFailureCategories: {
      staleResume: "stale-resume",
      unknownApproval: "protocol",
      unknownUserInput: unknownQuestionCategory(profile),
    },
    isReleased: () => fixture.active() === 0 && fixture.released() >= 3,
  });
  expect(evidence).toMatchObject({ capabilityHonest: true, resumed: true, released: true });
});

describe.each(Object.values(acpProviderProfiles))(
  "ACP provider conformance ($displayName)",
  (profile) => {
    it("passes negotiated lifecycle, authority, resume, and cleanup conformance", async () => {
      const fixture = createFixture(profile);
      const evidence = await runProviderConformance({
        driver: fixture.driver,
        probeInput: { instanceId },
        acquireInput: { instanceId, projectRoot, mode: "code" },
        sessionStart: { sessionId, modelId, executionPolicy: "approval-gated" },
        turn: { sessionId, prompt: "hello", attachments: [], tools: [] },
        resume: {
          sessionId,
          resumeCursor: { driverKind: profile.kind, value: "agent-session-2" },
          executionPolicy: "approval-gated",
        },
        staleResume: {
          sessionId,
          resumeCursor: { driverKind: profile.kind, value: "stale" },
          executionPolicy: "approval-gated",
        },
        unknownApproval: { sessionId, requestId: "unknown", approved: false },
        unknownUserInput: { sessionId, requestId: "unknown", answer: "none" },
        expectedEventKinds: [
          "text-delta",
          "reasoning-delta",
          "tool-start",
          "tool-success",
          "task-progress",
          "task-list",
          "approval-request",
          // This fixture's release is newer than every one a profile's
          // features were reviewed on, so a form-asking agent asks by form.
          ...(profile.userQuestions === "supported" || profile.elicitationVersions !== undefined
            ? (["user-input-request"] as const)
            : []),
          // Every agent reports usage: by ACP's standard usage in the reply,
          // or by the `usage_update` a reviewed usage reading takes.
          "usage",
          "interrupted",
        ],
        expectedFailureCategories: {
          staleResume: "stale-resume",
          unknownApproval: "protocol",
          unknownUserInput: unknownQuestionCategory(profile),
        },
        isReleased: () => fixture.active() === 0 && fixture.released() >= 3,
      });
      recordProviderConformanceEvidence(profile.kind, evidence);

      expect(evidence).toEqual({
        probed: true,
        capabilityHonest: true,
        usageCapabilityHonest: true,
        researchCapabilityHonest: true,
        citationsCapabilityHonest: true,
        streamedInOrder: true,
        interrupted: true,
        resumed: true,
        staleResumeRejected: true,
        unknownApprovalRejected: true,
        unknownUserInputRejected: true,
        failureClassified: true,
        released: true,
      });
    });

    it("passes chat conformance with explicit unsupported native attachments", async () => {
      const fixture = createFixture(profile);
      const evidence = await runProviderThreadConformance({
        driver: fixture.driver,
        probeInput: { instanceId },
        acquireInput: { instanceId, projectRoot, mode: "code" },
        sessionStart: { sessionId, modelId, executionPolicy: "approval-gated" },
        turn: {
          sessionId,
          prompt: "hello",
          attachments: [
            {
              attachmentId: "attachment-1",
              displayName: "diagram.png",
              mediaType: "image/png",
              bytes: new Uint8Array([1, 2, 3]),
            },
          ],
          tools: [],
        },
        isReleased: () => fixture.active() === 0 && fixture.released() >= 1,
      });
      recordProviderThreadConformanceEvidence(profile.kind, evidence);
      expect(evidence).toMatchObject({ nativeAttachmentHonest: true, released: true });
    });
  },
);

/**
 * How an unknown answer is refused: an agent that asks questions, by
 * permission or by form, refuses it as a protocol failure.
 */
function unknownQuestionCategory(profile: AcpProviderProfile) {
  if (profile.elicitationVersions !== undefined) return "protocol" as const;
  return profile.userQuestions === "supported" ? ("protocol" as const) : ("unsupported" as const);
}

function createFixture(
  profile: AcpProviderProfile,
  client: AcpClientPort = new ConformanceClient(profile),
) {
  let active = 0;
  let released = 0;
  const initialized: AcpConnection["initialized"] = {
    protocolVersion: 1,
    agentCapabilities: {
      loadSession: true,
      // No image or embedded-context blocks, so native attachments stay unsupported.
      promptCapabilities: { image: false, audio: false, embeddedContext: false },
      sessionCapabilities: { list: {}, resume: {} },
    },
    authMethods: [{ id: "provider-auth" }],
    agentInfo: { name: profile.process.agentName, version: "0.0.0-dev" },
    _meta: { grokShell: true },
  };
  const processPort: AcpProcessPort = {
    start: (input) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          active += 1;
          return {
            version: "7.4.11",
            pid: 331,
            root: input.root,
            initialized,
            acp: {} as AcpConnection["acp"],
            exited: new Promise<void>(() => undefined),
          };
        }),
        () =>
          Effect.sync(() => {
            active -= 1;
            released += 1;
          }),
      ),
  };
  const registry = new ProviderRuntimeRegistry();
  return {
    driver: makeAcpDriver({
      profile,
      instanceId,
      binaryPath: "/Users/example/.local/bin/agent",
      managedHome,
      process: processPort,
      runtimeRegistry: registry,
      runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
      ...(profile.authentication.kind === "delegated-browser"
        ? { authentication: "subscription" as const }
        : {}),
      clientFactory: () => client,
      clock: () => "2026-07-17T10:00:00.000Z",
      correlationId: () => "80000000-0000-4000-8000-000000000333",
      requestId: (() => {
        let id = 0;
        return () => `request-${++id}`;
      })(),
    }),
    active: () => active,
    released: () => released,
  };
}

class ConformanceClient implements AcpClientPort {
  readonly #notifications = new Set<Parameters<AcpClientPort["onNotification"]>[0]>();
  readonly #requests = new Set<Parameters<AcpClientPort["onRequest"]>[0]>();
  #session = 0;
  #cancel: (() => void) | undefined;
  readonly configOptions;

  constructor(readonly profile: AcpProviderProfile) {
    this.configOptions = [
      {
        type: "select" as const,
        id: "model",
        name: "Model",
        currentValue: "agent-k2",
        options: [{ value: "agent-k2", name: "Agent K2" }],
      },
      {
        type: "select" as const,
        id: profile.reasoningOptionId,
        name: "Reasoning",
        currentValue: "on",
        options: [{ value: "on", name: "On" }],
      },
      {
        type: "select" as const,
        id: "mode",
        name: "Mode",
        currentValue: "default",
        // Offer the mode the conformance turns select, as a real agent does.
        options: [...new Set(["default", profile.sessionMode("code", "approval-gated")])].map(
          (value) => ({ value, name: value }),
        ),
      },
    ];
  }

  authenticate = async () => undefined;
  authenticateWith = async () => ({});
  startBrowserAuthentication = async () => ({
    attemptId: "attempt",
    signInUrl: "https://auth.example/attempt",
    expiresAt: "2026-07-17T11:00:00.000Z",
  });
  completeBrowserAuthentication = async () => undefined;
  closeSession = async () => undefined;
  newSession = async () => {
    const sessionId = `agent-session-${++this.#session}`;
    if (this.profile.listedCommandsOnly === true) {
      this.#notifications.forEach((listener) =>
        listener({
          kind: "notification",
          method: "session/update",
          params: {
            sessionId,
            update: {
              sessionUpdate: "available_commands_update",
              availableCommands: ["compact", "help"].map((name) => ({
                name,
                description: name,
              })),
            },
          },
        }),
      );
    }
    this.announceSessionTotals(sessionId);
    return { sessionId, configOptions: this.configOptions };
  };
  loadSession = async (source: string) => {
    if (source === "stale") throw new Error("stale");
    this.announceSessionTotals(source);
    return { sessionId: source, configOptions: this.configOptions };
  };
  /**
   * A reviewed usage reading takes session totals: these are the opened
   * session's, and the turn's update and reply below add to them.
   */
  announceSessionTotals(sessionId: string): void {
    if (this.profile.usageVersions === undefined) return;
    this.announce(sessionId, {
      sessionUpdate: "usage_update",
      used: 1,
      size: 200_000,
      _meta: { promptTokens: 0, completionTokens: 0, cachedTokens: 0 },
    });
  }
  resumeSession = this.loadSession;
  setConfigOption = async () => ({ configOptions: this.configOptions });
  call = async <T = unknown>() => ({}) as T;
  respondPermission = async () => undefined;
  respond = async () => undefined;
  reject = async () => undefined;
  onNotification(listener: Parameters<AcpClientPort["onNotification"]>[0]) {
    this.#notifications.add(listener);
    return () => this.#notifications.delete(listener);
  }
  onRequest(listener: Parameters<AcpClientPort["onRequest"]>[0]) {
    this.#requests.add(listener);
    return () => this.#requests.delete(listener);
  }
  protected announce(sourceSessionId: string, update: Record<string, unknown>): void {
    this.#notifications.forEach((listener) =>
      listener({
        kind: "notification",
        method: "session/update",
        params: { sessionId: sourceSessionId, update },
      }),
    );
  }
  prompt = async (sourceSessionId: string): Promise<{ stopReason: string; usage?: unknown }> => {
    const notify = (update: Record<string, unknown>) => this.announce(sourceSessionId, update);
    notify({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hello" } });
    notify({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "think" } });
    notify({
      sessionUpdate: "tool_call",
      toolCallId: "provider-tool",
      title: "Read",
      status: "in_progress",
    });
    notify({ sessionUpdate: "tool_call_update", toolCallId: "provider-tool", status: "completed" });
    notify({ sessionUpdate: "plan", entries: [{ content: "Inspect", status: "in_progress" }] });
    if (this.profile.usageVersions !== undefined) {
      notify({
        sessionUpdate: "usage_update",
        used: 19,
        size: 200_000,
        _meta: { promptTokens: 12, completionTokens: 3, cachedTokens: 4 },
      });
    }
    const request = (id: string, title: string, options: ReadonlyArray<Record<string, string>>) =>
      this.#requests.forEach((listener) =>
        listener({
          kind: "request",
          id,
          method: "session/request_permission",
          params: {
            sessionId: sourceSessionId,
            toolCall: { toolCallId: id, title, kind: "edit" },
            options: options as Array<{ optionId: string; name: string; kind: string }>,
          },
        }),
      );
    request("approval", "Write", [
      { optionId: "allow_once", name: "Allow", kind: "allow_once" },
      { optionId: "reject_once", name: "Reject", kind: "reject_once" },
    ]);
    if (this.profile.userQuestions === "supported") {
      request("question", "Choose", [
        { optionId: "q0_opt_0", name: "A", kind: "allow_once" },
        { optionId: "q0_skip", name: "Skip", kind: "reject_once" },
      ]);
    }
    if (this.profile.elicitationVersions !== undefined) {
      this.#requests.forEach((listener) =>
        listener({
          kind: "request",
          id: "form",
          method: "elicitation/create",
          params: {
            sessionId: sourceSessionId,
            mode: "form",
            message: "Choose",
            requestedSchema: {
              type: "object",
              required: ["q0"],
              properties: {
                q0: {
                  type: "array",
                  description: "Formats?",
                  items: { anyOf: [{ const: "PDF" }, { const: "Text" }] },
                },
              },
            },
          },
        }),
      );
    }
    return new Promise<{ stopReason: string; usage?: unknown }>((resolve) => {
      // The reply carries ACP's standard usage; a profile with a reviewed
      // rule for a reply without a total gets that shape instead, and one
      // with a reviewed session-total reading gets the input and output sum
      // that reading checks.
      this.#cancel = () =>
        resolve({
          stopReason: "cancelled",
          usage: {
            inputTokens: 12,
            outputTokens: 3,
            cachedReadTokens: 4,
            ...(this.profile.usageVersions !== undefined
              ? { totalTokens: 15 }
              : this.profile.turnUsageWithoutTotal === undefined
                ? { totalTokens: 19 }
                : {}),
          },
        });
    });
  };
  notify = async () => {
    this.#cancel?.();
    this.#cancel = undefined;
  };
}
