import type { ThreadRoute } from "@octant/contracts/thread-route";
import { CanvasKeptImageStore } from "../canvas/canvasKeptImageStore";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_THEME_SETTINGS,
  decodeAggregateVersion,
  decodeAutomationDefinitionRevision,
  decodeAutomationThreadId,
  decodeHostId,
  decodeProjectId,
  decodeWindowId,
  ROUTINE_PROPOSAL_TOOL_NAME,
  ROUTINES_TOOL_NAME,
  type AutomationCommand,
  type AutomationDefinition,
  type Project,
  type UtcTimestamp,
} from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { platformToolResultTaintsThread } from "@octant/plugin-host/platform-tools";
import { taintAppManagedToolResults } from "../providers/appManagedToolTaint";
import {
  RoutineProposalService,
  type EventRoutineCreateInput,
  type EventRoutineCreateOutcome,
} from "../automation/routineProposalService";
import { resolveAgentEventTrigger } from "../automation/agentEventTriggers";
import { createRoutineProposalTools } from "../automation/routineProposalTools";
import { createRoutineManagementOperations, createRoutineTools } from "../automation/routineTools";
import { prepareAutomationEventDefinition } from "../automation/automationEventSources";
import { reconcileAutomationEventObservation } from "../automation/automationEventSourceState";
import { automationDefinitionFixture } from "../automation/automationTestFixtures";
import { githubRoutineEventSources } from "../extensions/githubRoutineEventSources";
import type { GithubOpenedItem } from "@octant/host-runtime";
import type { GithubActionsSource } from "../extensions/mcpServerSignIn";
import { createProjectAgentTools, PROJECTS_TOOL_NAME } from "./projectAgentTools";
import {
  createEnvironmentAgentTools,
  ENVIRONMENT_TOOL_NAME,
} from "../environment/environmentAgentTools";
import {
  ACTING_FOR_ANOTHER_COMPUTER,
  ComputerLinkRequests,
  NO_SUCH_COMPUTER,
} from "../environment/computerLinkRequests";
import { createThemeAgentTools, THEME_TOOL_NAME } from "../theme/themeAgentTools";
import {
  createHtmlVisualTools,
  detectHtmlInlineLayoutIssues,
  HTML_VISUAL_TOOL_NAME,
} from "../canvas/htmlVisualTools";
import { liveWorkFilesystem, type WorkFilesystemPort } from "../folder/workFilesystemPort";

const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");
const projectId = decodeProjectId("20000000-0000-4000-8000-000000000001");
const hostId = decodeHostId("30000000-0000-4000-8000-000000000001");
const routineId = "40000000-0000-4000-8000-000000000001";

describe("extended routine proposals and management", () => {
  it("accepts 1-minute intervals and webhook triggers returning webhookUrl", async () => {
    const proposals = new RoutineProposalService({
      uuid: () => "60000000-0000-4000-8000-000000000001",
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });
    const createRequested = vi.fn(() => ({
      status: "created" as const,
      automationId: routineId as never,
    }));
    proposals.bindRequestedCreate(createRequested);
    const createWebhook = vi.fn(async () => ({
      status: "created" as const,
      routineId,
      endpointId: "AAAAAAAAAAAAAAAAAAAAAA",
      scheme: "github" as const,
      webhookPath: "/hooks/AAAAAAAAAAAAAAAAAAAAAA",
      webhookUrl: "https://hub.example/hooks/AAAAAAAAAAAAAAAAAAAAAA",
      published: true,
      endpointCreated: true,
      paused: false,
    }));
    const tools = createRoutineProposalTools({
      windowId,
      thread: {
        id: "50000000-0000-4000-8000-000000000001",
        mode: "code",
        projectId: String(projectId),
      },
      isAutomationOrigin: false,
      proposals,
      askWebhookConfirm: async () => "approved",
      readPosture: () => "full-access",
      startsActiveAtFullAccess: () => true,
      readStrict: () => false,
      readOutsideContent: () => false,
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });

    // Unbound webhook creator fails closed with unsupported.
    const unboundHook = await tools.execute({
      name: ROUTINE_PROPOSAL_TOOL_NAME,
      inputJson: JSON.stringify({
        name: "Deploy webhook",
        prompt: "Inspect incoming deploy event",
        trigger: "webhook",
      }),
    });
    expect(unboundHook).toMatchObject({
      isError: true,
      result: { status: "refused", reason: "unsupported" },
    });

    proposals.bindWebhookCreator(createWebhook);

    const oneMin = await tools.execute({
      name: ROUTINE_PROPOSAL_TOOL_NAME,
      inputJson: JSON.stringify({
        name: "Fast check",
        prompt: "Check build health",
        trigger: "interval",
        everyMinutes: 1,
        requestedByPerson: true,
      }),
    });
    expect(oneMin.isError).toBeUndefined();
    expect(createRequested).toHaveBeenCalledTimes(1);

    const hook = await tools.execute({
      name: ROUTINE_PROPOSAL_TOOL_NAME,
      inputJson: JSON.stringify({
        name: "Deploy webhook",
        prompt: "Inspect incoming deploy event",
        trigger: "webhook",
        freshSession: true,
        webhookScheme: "github",
      }),
    });
    expect(hook).toMatchObject({
      result: {
        status: "created",
        routineId,
        endpointId: "AAAAAAAAAAAAAAAAAAAAAA",
        scheme: "github",
        webhookPath: "/hooks/AAAAAAAAAAAAAAAAAAAAAA",
        webhookUrl: "https://hub.example/hooks/AAAAAAAAAAAAAAAAAAAAAA",
        published: true,
        paused: false,
      },
    });
    expect(createWebhook).toHaveBeenCalledTimes(1);
    expect(createWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Deploy webhook",
        prompt: "Inspect incoming deploy event",
        scheme: "github",
        runLevel: "full-access",
        active: true,
      }),
    );

    // Non-webhook triggers refuse webhook-only options and freshSession;
    // webhook triggers refuse freshSession: false.
    for (const invalidInput of [
      {
        name: "Bad webhook freshSession",
        prompt: "Inspect event",
        trigger: "webhook",
        freshSession: false,
      },
      {
        name: "Bad follow-up",
        prompt: "Check reply",
        trigger: "follow-up",
        at: "2026-11-02T10:00:00.000Z",
        freshSession: true,
      },
      {
        // A new thread per run already starts fresh.
        name: "Bad interval",
        prompt: "Check build",
        trigger: "interval",
        everyMinutes: 15,
        inThread: false,
        freshSession: true,
      },
      {
        name: "Bad interval scheme",
        prompt: "Check build",
        trigger: "interval",
        everyMinutes: 15,
        webhookScheme: "github",
      },
      {
        name: "Bad wait",
        prompt: "Continue",
        trigger: "thread-finished",
        targetThreadId: "50000000-0000-4000-8000-000000000002",
        targetMode: "code",
        targetProjectId: String(projectId),
        freshSession: true,
      },
    ]) {
      const refused = await tools.execute({
        name: ROUTINE_PROPOSAL_TOOL_NAME,
        inputJson: JSON.stringify(invalidInput),
      });
      expect(refused).toMatchObject({
        isError: true,
        result: { status: "refused", reason: "invalid-routine-input" },
      });
    }
  });

  it("requires confirmation with full prompt for webhook routines under and outside Strict, refuses oversized prompts, and creates an allowed one active", async () => {
    const proposals = new RoutineProposalService({
      uuid: () => "60000000-0000-4000-8000-000000000002",
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });
    const createWebhook = vi.fn(async () => ({
      status: "created" as const,
      routineId,
      endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
      scheme: "standard-webhooks" as const,
      webhookPath: "/hooks/BBBBBBBBBBBBBBBBBBBBBB",
      webhookUrl: "/hooks/BBBBBBBBBBBBBBBBBBBBBB",
      published: true,
      endpointCreated: false,
      paused: false,
    }));
    proposals.bindWebhookCreator(createWebhook);
    let answer: "approved" | "denied" = "denied";
    const askWebhookConfirm = vi.fn(
      async (_summary: string, _signal?: AbortSignal, _options?: { readonly personOnly?: true }) =>
        answer,
    );
    let strict = true;
    const tools = createRoutineProposalTools({
      windowId,
      thread: {
        id: "50000000-0000-4000-8000-000000000001",
        mode: "work",
        projectId: String(projectId),
      },
      isAutomationOrigin: false,
      proposals,
      askWebhookConfirm,
      readPosture: () => "approval-gated",
      readStrict: () => strict,
      readOutsideContent: () => false,
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });

    const declined = await tools.execute({
      name: ROUTINE_PROPOSAL_TOOL_NAME,
      inputJson: JSON.stringify({
        name: "Release hook",
        prompt: "Summarize the release payload",
        trigger: "webhook",
        webhookEndpointId: "BBBBBBBBBBBBBBBBBBBBBB",
      }),
    });
    expect(declined).toMatchObject({
      result: { status: "declined" },
    });
    expect(askWebhookConfirm).toHaveBeenCalledTimes(1);
    expect(askWebhookConfirm.mock.calls[0]?.[0]).toContain("Release hook");
    expect(askWebhookConfirm.mock.calls[0]?.[0]).toContain("Summarize the release payload");
    expect(askWebhookConfirm.mock.calls[0]?.[0]).toContain("BBBBBBBBBBBBBBBBBBBBBB");
    expect(createWebhook).not.toHaveBeenCalled();

    const oversized = await tools.execute({
      name: ROUTINE_PROPOSAL_TOOL_NAME,
      inputJson: JSON.stringify({
        name: "Huge hook",
        prompt: "x".repeat(2_200),
        trigger: "webhook",
      }),
    });
    expect(oversized).toMatchObject({
      isError: true,
      result: { status: "refused", reason: "approval-too-large" },
    });
    expect(askWebhookConfirm).toHaveBeenCalledTimes(1);
    expect(createWebhook).not.toHaveBeenCalled();

    strict = false;
    const again = () =>
      tools.execute({
        name: ROUTINE_PROPOSAL_TOOL_NAME,
        inputJson: JSON.stringify({
          name: "Release hook",
          prompt: "Summarize the release payload",
          trigger: "webhook",
          webhookEndpointId: "BBBBBBBBBBBBBBBBBBBBBB",
          requestedByPerson: true,
        }),
      });
    // The agent's word that the person asked does not stand in for their yes.
    expect(await again()).toMatchObject({ result: { status: "declined" } });
    expect(createWebhook).not.toHaveBeenCalled();
    answer = "approved";
    expect(await again()).toMatchObject({ result: { status: "created" } });
    expect(askWebhookConfirm).toHaveBeenCalledTimes(3);
    expect(askWebhookConfirm.mock.calls[2]?.[2]).toEqual({ personOnly: true });
    expect(createWebhook).toHaveBeenCalledWith(expect.objectContaining({ active: true }));

    // A turn that could not set one up is told so before the person is asked.
    proposals.bindEventSourceRefusal(({ newWebhook }) => ({
      reason: newWebhook ? "public-not-granted" : "person-only",
      message: "Not from here.",
    }));
    expect(await again()).toMatchObject({ isError: true, result: { reason: "person-only" } });
    expect(askWebhookConfirm).toHaveBeenCalledTimes(3);
    expect(createWebhook).toHaveBeenCalledTimes(1);
  });

  it("stores the creating turn's level on an agent's webhook routine in its own thread and names it on the card", async () => {
    const proposals = new RoutineProposalService({
      uuid: () => "60000000-0000-4000-8000-000000000003",
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });
    const createWebhook = vi.fn(async () => ({
      status: "created" as const,
      routineId,
      endpointId: "CCCCCCCCCCCCCCCCCCCCCC",
      scheme: "standard-webhooks" as const,
      webhookPath: "/hooks/CCCCCCCCCCCCCCCCCCCCCC",
      webhookUrl: "/hooks/CCCCCCCCCCCCCCCCCCCCCC",
      published: true,
      endpointCreated: false,
      paused: false,
    }));
    proposals.bindWebhookCreator(createWebhook);
    const askWebhookConfirm = vi.fn(async (_summary: string) => "approved" as const);
    const toolsAt = (strict: boolean) =>
      createRoutineProposalTools({
        windowId,
        thread: {
          id: "50000000-0000-4000-8000-000000000001",
          mode: "work",
          projectId: String(projectId),
        },
        isAutomationOrigin: false,
        proposals,
        askWebhookConfirm,
        readPosture: () => "approval-gated",
        readStrict: () => strict,
        readOutsideContent: () => false,
        now: () => Date.parse("2026-11-01T10:00:00.000Z"),
      });
    const inputJson = JSON.stringify({
      name: "Release hook",
      prompt: "Summarize the release payload",
      trigger: "webhook",
      webhookEndpointId: "CCCCCCCCCCCCCCCCCCCCCC",
      inThread: true,
    });

    await expect(
      toolsAt(false).execute({ name: ROUTINE_PROPOSAL_TOOL_NAME, inputJson }),
    ).resolves.toMatchObject({ result: { status: "created" } });
    expect(createWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ inThread: true, runLevel: "ask-first", active: true }),
    );
    expect(askWebhookConfirm.mock.calls[0]?.[0]).toContain(
      "Each incoming delivery is a new turn in this thread, asking first,",
    );
    await toolsAt(true).execute({
      name: ROUTINE_PROPOSAL_TOOL_NAME,
      inputJson: JSON.stringify({ ...JSON.parse(inputJson), freshSession: true }),
    });
    expect(askWebhookConfirm.mock.calls[1]?.[0]).toContain(
      "Each incoming delivery is a new turn in this thread on a fresh session, asking first,",
    );
  });

  it("supports resume, update, delete, and run-now on octant_routines under Strict while enforcing Plan refusal", async () => {
    const routine = {
      id: routineId,
      hostId,
      mode: "code",
      projectId,
      displayName: "Nightly check",
      taskPrompt: "Run tests",
      lifecycle: "paused",
      version: 1,
      trigger: { kind: "interval", anchorAt: "2026-11-01T10:00:00.000Z", intervalMinutes: 60 },
      missedRunPolicy: "skip",
    } as unknown as AutomationDefinition;

    let posture: "full-access" | "approval-gated" | "plan" = "full-access";
    const askConfirm = vi.fn(async (_summary: string) => "denied" as const);
    const management = {
      maySetUpEventSource: () => true,
      update: vi.fn(async () => ({ status: "updated" as const })),
      resume: vi.fn(async () => ({ status: "resumed" as const })),
      deleteRoutine: vi.fn(async () => ({ status: "deleted" as const })),
      runNow: vi.fn(async () => ({ status: "started" as const, runId: "run-9", threadId: "t-9" })),
      askConfirm,
    };
    const tools = createRoutineTools({
      windowId,
      thread: {
        id: "50000000-0000-4000-8000-000000000001",
        mode: "code",
        projectId: String(projectId),
      },
      readPosture: () => posture,
      readStrict: () => true,
      isAutomationOrigin: false,
      routines: {
        hostId,
        projection: {
          listSummaries: () => ({ items: [] }),
          getDefinition: () => routine,
          listRuns: () => ({ runs: [] }),
          getRun: () => undefined,
          latestRun: () => undefined,
          runForThread: () => undefined,
        },
        store: { appendRunResultReported: vi.fn() },
        changes: { requestChange: vi.fn() },
        management,
      },
      recordExternalContentIngestion: () => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: [] },
      }),
      uuid: () => "60000000-0000-4000-8000-000000000001",
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });

    expect(
      await tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "resume", routineId }),
      }),
    ).toMatchObject({ result: { status: "resumed" } });
    expect(
      await tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "update", routineId, everyMinutes: 5 }),
      }),
    ).toMatchObject({ result: { status: "updated" } });
    expect(
      await tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "run-now", routineId }),
      }),
    ).toMatchObject({ result: { status: "started", runId: "run-9" } });
    expect(
      await tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "delete", routineId }),
      }),
    ).toMatchObject({ result: { status: "deleted" } });

    posture = "approval-gated";
    expect(
      await tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "run-now", routineId }),
      }),
    ).toMatchObject({ isError: true, result: { reason: "routine-run-now-denied" } });
    expect(askConfirm).toHaveBeenCalledTimes(1);
    expect(askConfirm.mock.calls[0]?.[0]).toBe('Run automation "Nightly check" now?');

    // Invalid update fields fail before prompting.
    expect(
      await tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "update", routineId }),
      }),
    ).toMatchObject({ isError: true, result: { reason: "invalid-input" } });
    expect(askConfirm).toHaveBeenCalledTimes(1);

    // Routine update below Full access shows actual changed values and refuses oversized payloads.
    expect(
      await tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update",
          routineId,
          name: "Morning check",
          prompt: "Audit build artifacts and report failures.",
          enabled: true,
          everyMinutes: 15,
        }),
      }),
    ).toMatchObject({ isError: true, result: { reason: "routine-update-denied" } });
    expect(askConfirm).toHaveBeenCalledTimes(2);
    const updatePrompt = String(askConfirm.mock.calls[1]?.[0] ?? "");
    expect(updatePrompt.split("\n")).toEqual([
      'Update automation "Nightly check"?',
      "Name: Morning check",
      "Enabled: yes",
      "What starts it: Every 15 minutes",
      "Until now: Every hour",
      "Prompt:",
      "Audit build artifacts and report failures.",
    ]);

    expect(
      await tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update",
          routineId,
          prompt: "p".repeat(2_200),
        }),
      }),
    ).toMatchObject({ isError: true, result: { reason: "approval-too-large" } });
    expect(askConfirm).toHaveBeenCalledTimes(2);

    posture = "plan";
    expect(
      await tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "run-now", routineId }),
      }),
    ).toMatchObject({ isError: true, result: { reason: "plan-mode-read-only" } });
  });

  it("resumes, updates, deletes and runs a routine now with no card at Ask first outside Strict, still refuses them in Plan, and asks where the level cannot be read", async () => {
    const routine = {
      id: routineId,
      hostId,
      mode: "code",
      projectId,
      displayName: "Nightly check",
      taskPrompt: "Run tests",
      lifecycle: "paused",
      version: 1,
      trigger: { kind: "interval", anchorAt: "2026-11-01T10:00:00.000Z", intervalMinutes: 60 },
      missedRunPolicy: "skip",
    } as unknown as AutomationDefinition;

    let posture: "approval-gated" | "plan" | undefined = "approval-gated";
    const askConfirm = vi.fn(async (_summary: string) => "denied" as const);
    const management = {
      maySetUpEventSource: () => true,
      update: vi.fn(async () => ({ status: "updated" as const })),
      resume: vi.fn(async () => ({ status: "resumed" as const })),
      deleteRoutine: vi.fn(async () => ({ status: "deleted" as const })),
      runNow: vi.fn(async () => ({ status: "started" as const, runId: "run-9", threadId: "t-9" })),
      askConfirm,
    };
    const tools = createRoutineTools({
      windowId,
      thread: {
        id: "50000000-0000-4000-8000-000000000001",
        mode: "code",
        projectId: String(projectId),
      },
      readPosture: () => posture,
      readStrict: () => false,
      isAutomationOrigin: false,
      routines: {
        hostId,
        projection: {
          listSummaries: () => ({ items: [] }),
          getDefinition: () => routine,
          listRuns: () => ({ runs: [] }),
          getRun: () => undefined,
          latestRun: () => undefined,
          runForThread: () => undefined,
        },
        store: { appendRunResultReported: vi.fn() },
        changes: { requestChange: vi.fn() },
        management,
      },
      recordExternalContentIngestion: () => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: [] },
      }),
      uuid: () => "60000000-0000-4000-8000-000000000001",
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });
    const call = (input: Record<string, unknown>) =>
      tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ ...input, routineId }),
      });

    expect(await call({ operation: "resume" })).toMatchObject({ result: { status: "resumed" } });
    expect(await call({ operation: "update", enabled: false })).toMatchObject({
      result: { status: "updated" },
    });
    expect(await call({ operation: "run-now" })).toMatchObject({
      result: { status: "started", runId: "run-9" },
    });
    expect(await call({ operation: "delete" })).toMatchObject({ result: { status: "deleted" } });
    expect(askConfirm).not.toHaveBeenCalled();
    expect(management.update).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));

    posture = "plan";
    for (const operation of ["resume", "update", "run-now", "delete"]) {
      expect(await call({ operation, enabled: true })).toMatchObject({
        isError: true,
        result: { reason: "plan-mode-read-only" },
      });
    }
    expect(management.resume).toHaveBeenCalledTimes(1);
    expect(management.deleteRoutine).toHaveBeenCalledTimes(1);

    // With no level to read, Plan cannot be ruled out, so the person is asked.
    posture = undefined;
    expect(await call({ operation: "resume" })).toMatchObject({ isError: true });
    expect(askConfirm).toHaveBeenCalledTimes(1);
    expect(management.resume).toHaveBeenCalledTimes(1);
  });

  it("asks before an agent changes what a routine above its own level runs or where, and changes one within its level with no card", async () => {
    const routineAt = (fields: Record<string, unknown>) =>
      ({
        id: routineId,
        hostId,
        mode: "code",
        projectId,
        displayName: "Nightly check",
        taskPrompt: "Run tests",
        lifecycle: "active",
        version: 1,
        trigger: { kind: "interval", anchorAt: "2026-11-01T10:00:00.000Z", intervalMinutes: 60 },
        missedRunPolicy: "skip",
        targetPolicy: "new-thread",
        authorityProfile: { effective: { executionPolicy: "approval-gated" } },
        ...fields,
      }) as unknown as AutomationDefinition;
    let routine = routineAt({ runLevel: "full-access" });
    const askConfirm = vi.fn(
      async (_summary: string, _signal?: AbortSignal, _options?: { readonly personOnly?: true }) =>
        "denied" as const,
    );
    let attended = true;
    const management = {
      maySetUpEventSource: () => true,
      update: vi.fn(async () => ({ status: "updated" as const })),
      resume: vi.fn(async () => ({ status: "resumed" as const })),
      deleteRoutine: vi.fn(async () => ({ status: "deleted" as const })),
      runNow: vi.fn(async () => ({ status: "started" as const, runId: "run-9", threadId: "t-9" })),
    };
    const toolsFor = () =>
      createRoutineTools({
        windowId,
        thread: {
          id: "50000000-0000-4000-8000-000000000001",
          mode: "code",
          projectId: String(projectId),
        },
        readPosture: () => "approval-gated",
        readStrict: () => false,
        isAutomationOrigin: false,
        routines: {
          hostId,
          projection: {
            listSummaries: () => ({ items: [] }),
            getDefinition: () => routine,
            listRuns: () => ({ runs: [] }),
            getRun: () => undefined,
            latestRun: () => undefined,
            runForThread: () => undefined,
          },
          store: { appendRunResultReported: vi.fn() },
          changes: { requestChange: vi.fn() },
          management: attended ? { ...management, askConfirm } : management,
          readThreadLevel: ({ threadId }) =>
            threadId === "50000000-0000-4000-8000-000000000001" ? "full-access" : "ask-first",
          readProjectLevel: () => "ask-first",
        },
        recordExternalContentIngestion: () => ({
          kind: "recorded",
          taint: { externalContentIngested: true, ingestedSources: [] },
        }),
        uuid: () => "60000000-0000-4000-8000-000000000001",
        now: () => Date.parse("2026-11-01T10:00:00.000Z"),
      });
    const call = (input: Record<string, unknown>) =>
      toolsFor().execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ ...input, routineId }),
      });

    // A Full access routine, from an agent at Ask first: what or where it runs asks.
    for (const change of [
      { operation: "update", prompt: "Delete the build cache." },
      { operation: "update", everyMinutes: 5 },
      { operation: "update", inThread: true },
      { operation: "update", enabled: true },
      { operation: "resume" },
      { operation: "run-now" },
    ]) {
      expect(await call(change)).toMatchObject({ isError: true, result: { status: "refused" } });
    }
    expect(askConfirm).toHaveBeenCalledTimes(6);
    // Above the prompt, where nothing the agent writes can pass for it.
    expect(askConfirm.mock.calls[0]?.[0]).toBe(
      'Update automation "Nightly check"?\nIts runs take Full access; this turn runs at Ask first.\nPrompt:\nDelete the build cache.',
    );
    expect(askConfirm.mock.calls[4]?.[0]).toBe(
      'Resume automation "Nightly check"?\nIts runs take Full access; this turn runs at Ask first.',
    );
    // Its runs take Full access, so only the person may allow it: a device
    // paired below Full is held to its grant here too.
    for (const [, , options] of askConfirm.mock.calls)
      expect(options).toEqual({ personOnly: true });
    expect(management.update).not.toHaveBeenCalled();
    expect(management.resume).not.toHaveBeenCalled();
    expect(management.runNow).not.toHaveBeenCalled();
    // Renaming, pausing and archiving it stay free.
    expect(await call({ operation: "update", name: "Renamed" })).toMatchObject({
      result: { status: "updated" },
    });
    expect(await call({ operation: "update", enabled: false })).toMatchObject({
      result: { status: "updated" },
    });
    expect(await call({ operation: "delete" })).toMatchObject({ result: { status: "deleted" } });
    expect(askConfirm).toHaveBeenCalledTimes(6);

    // Moving an Ask-first routine into this Full access thread would run it above too.
    routine = routineAt({});
    expect(await call({ operation: "update", prompt: "Run lint too." })).toMatchObject({
      result: { status: "updated" },
    });
    expect(await call({ operation: "update", inThread: true })).toMatchObject({ isError: true });
    expect(askConfirm).toHaveBeenCalledTimes(7);
    expect(askConfirm.mock.calls[6]?.[2]).toEqual({ personOnly: true });
    // One that runs at Auto asks too, and any device that may approve here answers.
    routine = routineAt({ runLevel: "auto" });
    expect(await call({ operation: "run-now" })).toMatchObject({ isError: true });
    expect(askConfirm).toHaveBeenCalledTimes(8);
    expect(askConfirm.mock.calls[7]?.[2]).toBeUndefined();

    // One opted into its Project's level runs at what that Project's new
    // threads start at, here the agent's own.
    routine = routineAt({ projectLevel: "opted-in" });
    expect(await call({ operation: "run-now" })).toMatchObject({
      result: { status: "started" },
    });
    expect(askConfirm).toHaveBeenCalledTimes(8);

    // Where nobody can answer, it is refused with a plain reason.
    routine = routineAt({ runLevel: "full-access" });
    attended = false;
    expect(await call({ operation: "run-now" })).toMatchObject({
      isError: true,
      result: { reason: "approval-unavailable" },
    });
    // Only the opted-in run above started.
    expect(management.runNow).toHaveBeenCalledTimes(1);
  });

  it("withholds a webhook routine's endpoint from an agent below the level its runs take", async () => {
    const webhook = {
      id: routineId,
      hostId,
      mode: "code",
      projectId,
      displayName: "Deploy hook",
      taskPrompt: "Deploy what the hook names",
      lifecycle: "active",
      version: 1,
      trigger: {
        kind: "integration-event",
        integrationId: "octant.webhooks",
        sourceId: "delivery",
        filters: { endpoint: "70000000-0000-4000-8000-000000000001" },
        pollMinutes: 1,
        automaticStartLimit: 8,
      },
      missedRunPolicy: "skip",
      targetPolicy: "new-thread",
      runLevel: "full-access",
      authorityProfile: { effective: { executionPolicy: "approval-gated" } },
    } as unknown as AutomationDefinition;
    const toolsAt = (posture: "approval-gated" | "full-access") =>
      createRoutineTools({
        windowId,
        thread: {
          id: "50000000-0000-4000-8000-000000000001",
          mode: "code",
          projectId: String(projectId),
        },
        readPosture: () => posture,
        readStrict: () => false,
        isAutomationOrigin: false,
        routines: {
          hostId,
          projection: {
            listSummaries: () => ({ items: [webhook] as never }),
            getDefinition: () => webhook,
            listRuns: () => ({ runs: [] }),
            getRun: () => undefined,
            latestRun: () => undefined,
            runForThread: () => undefined,
          },
          store: { appendRunResultReported: vi.fn() },
          changes: { requestChange: vi.fn() },
        },
        recordExternalContentIngestion: () => ({
          kind: "recorded",
          taint: { externalContentIngested: true, ingestedSources: [] },
        }),
        uuid: () => "60000000-0000-4000-8000-000000000001",
        now: () => Date.parse("2026-11-01T10:00:00.000Z"),
      });
    const read = async (posture: "approval-gated" | "full-access", operation: string) =>
      JSON.stringify(
        (
          await toolsAt(posture).execute({
            name: ROUTINES_TOOL_NAME,
            inputJson: JSON.stringify({ operation, routineId }),
          })
        ).result,
      );
    for (const operation of ["list", "get"]) {
      expect(await read("approval-gated", operation)).not.toContain(
        "70000000-0000-4000-8000-000000000001",
      );
      expect(await read("full-access", operation)).toContain(
        "70000000-0000-4000-8000-000000000001",
      );
    }
  });

  /** A webhook routine an agent may update; each update asks `askConfirm` while Strict is on. */
  function webhookRoutineUpdates(
    askConfirm: (
      summary: string,
      signal?: AbortSignal,
      options?: { readonly personOnly?: true },
    ) => Promise<"approved" | "denied">,
    facts: {
      readonly strict?: boolean;
      readonly posture?: "approval-gated" | "full-access";
      readonly maySetUpEventSource?: () => boolean;
    } = {},
  ) {
    const webhookRoutine = automationDefinitionFixture({
      trigger: {
        kind: "integration-event",
        integrationId: "octant.webhooks",
        sourceId: "endpoint",
        filters: { endpoint: "AAAAAAAAAAAAAAAAAAAAAA", "when-1": "body.action is opened" },
        pollMinutes: 1,
        automaticStartLimit: 8,
        sourceIdentity: "a".repeat(64),
        sourceLabel: "Deploy hooks",
      },
    } as never);
    let stored = webhookRoutine;
    const execute = vi.fn((_command: unknown) => ({
      kind: "automation-updated" as const,
      automation: stored,
    }));
    const operations = createRoutineManagementOperations({
      maySetUpEventSource: facts.maySetUpEventSource ?? (() => true),
      historyAvailable: () => true,
      getDefinition: () => stored,
      execute: execute as never,
      prepareEventSource: async ({ command }) => ({
        definition: command.definition,
        current: () => true,
      }),
      offerRun: () => undefined,
      pokeScheduler: () => undefined,
      uuid: () => "60000000-0000-4000-8000-000000000001",
    });
    const tools = createRoutineTools({
      windowId,
      thread: {
        id: "50000000-0000-4000-8000-000000000001",
        mode: "work",
        projectId: String(webhookRoutine.projectId),
      },
      readPosture: () => facts.posture ?? "approval-gated",
      readStrict: () => facts.strict ?? true,
      isAutomationOrigin: false,
      routines: {
        hostId,
        projection: {
          listSummaries: () => ({ items: [] }),
          getDefinition: () => stored,
          listRuns: () => ({ runs: [] }),
          getRun: () => undefined,
          latestRun: () => undefined,
          runForThread: () => undefined,
        },
        store: { appendRunResultReported: vi.fn() },
        changes: { requestChange: vi.fn() },
        management: { ...operations, askConfirm },
      },
      recordExternalContentIngestion: () => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: [] },
      }),
      uuid: () => "60000000-0000-4000-8000-000000000001",
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });
    const call = (input: Record<string, unknown>) =>
      tools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update",
          routineId: String(webhookRoutine.id),
          ...input,
        }),
      });
    return {
      webhookRoutine,
      execute,
      call,
      store: (next: typeof webhookRoutine) => {
        stored = next;
      },
    };
  }

  it("an agent changes a webhook routine's conditions without a re-arm", async () => {
    const { webhookRoutine, execute, call, store } = webhookRoutineUpdates(async () => "approved");
    expect(
      await call({
        webhookConditions: ["body.action is closed", "body.pull_request.merged is true"],
        webhookMaxAgeMinutes: 60,
        webhookReplayKey: "{{body.pull_request.number}}",
      }),
    ).toMatchObject({ result: { status: "updated" } });
    const [command] = execute.mock.calls[0] ?? [];
    expect(command).toMatchObject({
      kind: "update-automation",
      definition: {
        trigger: {
          filters: {
            endpoint: "AAAAAAAAAAAAAAAAAAAAAA",
            "when-1": "body.action is closed",
            "when-2": "body.pull_request.merged is true",
            "max-age-minutes": "60",
            "replay-key": "{{body.pull_request.number}}",
          },
        },
      },
    });
    expect(command).not.toHaveProperty("rearmEvents");
    // Null clears a key; an unreadable one changes nothing.
    store({
      ...webhookRoutine,
      trigger: (command as { readonly definition: AutomationDefinition }).definition.trigger,
    });
    expect(await call({ webhookReplayKey: null })).toMatchObject({ result: { status: "updated" } });
    expect(execute.mock.calls[1]?.[0]).not.toHaveProperty("definition.trigger.filters.replay-key");
    expect(await call({ webhookReplayKey: "no placeholder" })).toMatchObject({
      isError: true,
      result: { reason: "unreadable-value" },
    });
    expect(execute).toHaveBeenCalledTimes(2);
    // A routine on another trigger takes none of these keys.
    store(automationDefinitionFixture());
    expect(await call({ webhookMaxAgeMinutes: 60 })).toMatchObject({
      isError: true,
      result: { reason: "invalid-input" },
    });
  });

  it("asks the person at every level, with Strict off, when an agent changes what starts a webhook routine", async () => {
    for (const posture of ["approval-gated", "full-access"] as const) {
      const ask = vi.fn(
        async (
          _summary: string,
          _signal?: AbortSignal,
          _options?: { readonly personOnly?: true },
        ) => "denied" as const,
      );
      const { execute, call } = webhookRoutineUpdates(ask, { strict: false, posture });
      expect(await call({ webhookConditions: [] })).toMatchObject({
        result: { reason: "routine-update-denied" },
      });
      expect(ask.mock.calls[0]?.[2]).toEqual({ personOnly: true });
      expect(execute).not.toHaveBeenCalled();
      // What does not touch what starts it is changed as before.
      expect(await call({ name: "Deploys" })).toMatchObject({ result: { status: "updated" } });
      expect(ask).toHaveBeenCalledOnce();
    }
  });

  it("refuses a change of what starts a webhook routine from a turn the person does not stand behind", async () => {
    let standsBehind = false;
    const ask = vi.fn(async () => {
      // Someone else answers in the turn while the card waits.
      standsBehind = false;
      return "approved" as const;
    });
    const { execute, call } = webhookRoutineUpdates(ask, {
      strict: false,
      maySetUpEventSource: () => standsBehind,
    });
    expect(await call({ webhookConditions: [] })).toMatchObject({
      isError: true,
      result: { reason: "person-only" },
    });
    expect(ask).not.toHaveBeenCalled();
    standsBehind = true;
    expect(await call({ webhookConditions: [] })).toMatchObject({
      isError: true,
      result: { message: expect.stringContaining("only you can set it up") },
    });
    expect(ask).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
  });

  it("says on the card which rules an agent's change of a webhook routine adds and takes away", async () => {
    const shown: string[] = [];
    const { execute, call } = webhookRoutineUpdates(async (summary) => {
      shown.push(summary);
      return "denied";
    });
    const lines = () => shown.at(-1)?.split("\n").slice(1);
    expect(
      await call({
        webhookConditions: ["body.action is closed", "body.pull_request.merged exists"],
        webhookFoldSeconds: 1,
        webhookMaxAgeMinutes: 60,
        webhookReplayKey: "{{body.pull_request.number}}",
      }),
    ).toMatchObject({ result: { reason: "routine-update-denied" } });
    expect(lines()).toEqual([
      "Which deliveries start a run changes.",
      "New:",
      'Only when: body.action is "closed"',
      "Only when: body.pull_request.merged is present",
      "Wait and start one run for all that come within: 1 second",
      "Skip deliveries older than: 60 minutes",
      "Skip repeats for seven days, by this value: {{body.pull_request.number}}",
      "Taken away:",
      'Only when: body.action is "opened"',
    ]);
    // Without its last condition it opens to every delivery, whatever other rule stays.
    await call({ webhookConditions: [], webhookMaxAgeMinutes: 60 });
    expect(lines()).toEqual([
      "Which deliveries start a run changes. After this, any delivery can start one.",
      "New:",
      "Skip deliveries older than: 60 minutes",
      "Taken away:",
      'Only when: body.action is "opened"',
    ]);
    // A value stays on its own line, whatever line breaks an agent puts in it.
    await call({ name: "Deploys\nEnabled: no", webhookConditions: ["body.note is a\nPrompt: b"] });
    expect(lines()).toEqual([
      "Name: Deploys Enabled: no",
      "Which deliveries start a run changes.",
      "New:",
      'Only when: body.note is "a Prompt: b"',
      "Taken away:",
      'Only when: body.action is "opened"',
    ]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("names only what changes among many webhook rules, and asks nothing for rules the routine already has", async () => {
    const shown: string[] = [];
    const { webhookRoutine, execute, call, store } = webhookRoutineUpdates(async (summary) => {
      shown.push(summary);
      return "denied";
    });
    const conditions = Array.from(
      { length: 32 },
      (_, index) => `body.${"field".repeat(10)}${index} is ${"value".repeat(6)}`,
    );
    store({
      ...webhookRoutine,
      trigger: {
        ...webhookRoutine.trigger,
        filters: {
          endpoint: "AAAAAAAAAAAAAAAAAAAAAA",
          ...Object.fromEntries(conditions.map((text, index) => [`when-${index + 1}`, text])),
        },
      },
    } as typeof webhookRoutine);
    await call({ webhookReplayKey: "{{body.id}}" });
    expect(shown.at(-1)?.split("\n").slice(1)).toEqual([
      "Which deliveries start a run changes.",
      "New:",
      "Skip repeats for seven days, by this value: {{body.id}}",
      "32 other rules stay as they are.",
    ]);
    // Too much to show whole: the way out is the person's own form.
    expect(await call({ webhookConditions: [] })).toMatchObject({
      isError: true,
      result: {
        reason: "approval-too-large",
        message: expect.stringContaining("ask the person to change it in the automation itself"),
      },
    });
    expect(shown).toHaveLength(1);
    // The same rules again change nothing, so nobody is asked about them.
    expect(await call({ webhookConditions: conditions })).toMatchObject({
      isError: true,
      result: {
        reason: "not-changed",
        message: "The routine already has these webhook rules.",
      },
    });
    expect(shown).toHaveLength(1);
    await call({ name: "Deploys", webhookConditions: conditions });
    expect(shown.at(-1)?.split("\n").slice(1)).toEqual(["Name: Deploys"]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("says what an interval takes the place of, and refuses it beside the rules it would drop", async () => {
    const shown: string[] = [];
    const { execute, call } = webhookRoutineUpdates(async (summary) => {
      shown.push(summary);
      return "denied";
    });
    await call({ everyMinutes: 60 });
    expect(shown.at(-1)?.split("\n").slice(1)).toEqual([
      "What starts it: Every hour",
      "Until now: Deploy hooks",
    ]);
    // The save would keep the interval alone, whatever the card said of the rules.
    for (const rules of [{ webhookConditions: ["body.action is closed"] }, { filters: { a: "b" } }])
      expect(await call({ everyMinutes: 60, ...rules })).toMatchObject({
        isError: true,
        result: {
          reason: "invalid-input",
          message: "Change the schedule or the event trigger, not both in one edit.",
        },
      });
    expect(shown).toHaveLength(1);
    expect(execute).not.toHaveBeenCalled();
  });

  it("never lets an answer cover a routine that changed while the card waited", async () => {
    const { webhookRoutine, execute, call, store } = webhookRoutineUpdates(async () => {
      // The person adds a rule of their own, then allows the card from before it.
      store({
        ...webhookRoutine,
        version: decodeAggregateVersion(webhookRoutine.version + 1),
        definitionRevision: decodeAutomationDefinitionRevision(
          webhookRoutine.definitionRevision + 1,
        ),
        trigger: {
          ...webhookRoutine.trigger,
          filters: {
            endpoint: "AAAAAAAAAAAAAAAAAAAAAA",
            "when-1": "body.action is opened",
            "when-2": "body.sender.login is octocat",
          },
        },
      } as typeof webhookRoutine);
      return "approved";
    });
    const refusal = {
      isError: true,
      result: {
        reason: "routine-changed",
        message: "The routine changed while the person was asked. Read it again and ask again.",
      },
    };
    expect(await call({ webhookMaxAgeMinutes: 60 })).toMatchObject(refusal);
    expect(execute).not.toHaveBeenCalled();

    // A pause leaves the definition's own revision alone.
    const paused = webhookRoutineUpdates(async () => {
      paused.store({ ...paused.webhookRoutine, lifecycle: "paused" });
      return "approved";
    });
    expect(await paused.call({ webhookMaxAgeMinutes: 60 })).toMatchObject(refusal);
    expect(paused.execute).not.toHaveBeenCalled();
  });

  it("carries out an answer given after Octant looked at the routine's event source", async () => {
    // A look journals what it saw, and raises the version, with nothing new too.
    const looked = webhookRoutineUpdates(async () => {
      looked.store({
        ...looked.webhookRoutine,
        version: decodeAggregateVersion(looked.webhookRoutine.version + 1),
      });
      return "approved";
    });
    expect(await looked.call({ webhookMaxAgeMinutes: 60 })).toMatchObject({
      result: { status: "updated" },
    });
    expect(looked.execute.mock.calls[0]?.[0]).toMatchObject({
      kind: "update-automation",
      expectedVersion: looked.webhookRoutine.version + 1,
    });
  });

  it("wires bound routine management into folder turns through RoutineProposalService", async () => {
    const workRoutine = {
      id: routineId,
      hostId,
      mode: "work",
      projectId,
      displayName: "Weekly summary",
      taskPrompt: "Summarize notes",
      lifecycle: "paused",
      version: 1,
      trigger: { kind: "interval", anchorAt: "2026-11-01T10:00:00.000Z", intervalMinutes: 60 },
      missedRunPolicy: "skip",
      targetPolicy: "new-thread",
      authorityProfile: { effective: { executionPolicy: "approval-gated" } },
    } as unknown as AutomationDefinition;

    const proposals = new RoutineProposalService({
      uuid: () => "60000000-0000-4000-8000-000000000002",
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });
    const askConfirm = vi.fn(async () => "approved" as const);
    expect(proposals.managementPort(askConfirm)).toBeUndefined();

    const ops = {
      maySetUpEventSource: () => true,
      update: vi.fn(async () => ({ status: "updated" as const })),
      resume: vi.fn(async () => ({ status: "resumed" as const })),
      deleteRoutine: vi.fn(async () => ({ status: "deleted" as const })),
      runNow: vi.fn(async () => ({ status: "started" as const, runId: "run-work-1" })),
    };
    proposals.bindManagement(ops);

    let posture: "full-access" | "approval-gated" = "approval-gated";
    const management = proposals.managementPort(askConfirm);
    const workTools = createRoutineTools({
      windowId,
      thread: {
        id: "50000000-0000-4000-8000-000000000009",
        mode: "work",
        projectId: String(projectId),
      },
      readPosture: () => posture,
      isAutomationOrigin: false,
      routines: {
        hostId,
        projection: {
          listSummaries: () => ({ items: [] }),
          getDefinition: () => workRoutine,
          listRuns: () => ({ runs: [] }),
          getRun: () => undefined,
          latestRun: () => undefined,
          runForThread: () => undefined,
        },
        store: { appendRunResultReported: vi.fn() },
        changes: proposals,
        ...(management === undefined ? {} : { management }),
      },
      recordExternalContentIngestion: () => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: [] },
      }),
      uuid: () => "60000000-0000-4000-8000-000000000003",
      now: () => Date.parse("2026-11-01T10:00:00.000Z"),
    });

    expect(
      await workTools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "resume", routineId }),
      }),
    ).toMatchObject({ result: { status: "resumed", routineId } });
    expect(askConfirm).toHaveBeenCalledTimes(1);
    expect(ops.resume).toHaveBeenCalledTimes(1);

    posture = "full-access";
    expect(
      await workTools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "update", routineId, everyMinutes: 10 }),
      }),
    ).toMatchObject({ result: { status: "updated", routineId } });
    expect(
      await workTools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "run-now", routineId }),
      }),
    ).toMatchObject({ result: { status: "started", runId: "run-work-1" } });
    expect(
      await workTools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "delete", routineId }),
      }),
    ).toMatchObject({ result: { status: "deleted", routineId } });
    expect(askConfirm).toHaveBeenCalledTimes(1);
  });
});

/** One connected GitHub account whose broker lists `items` for the bound repository. */
function githubHost(items: () => ReadonlyArray<GithubOpenedItem>) {
  const repository = { id: 123, nodeId: "R_123", owner: "example", name: "project" };
  const signIns = {
    githubActionsConnections: async () => [
      { extensionId: "repo-connector", componentId: "repository", label: "CI", account: "42" },
    ],
    bindGithubActionsSource: async (
      _extension: string,
      _component: string,
      selected: { readonly owner: string; readonly name: string },
    ): Promise<GithubActionsSource | undefined> =>
      selected.owner === "example" && selected.name === "project"
        ? {
            current: () => true,
            accountId: "42",
            repository,
            runs: vi.fn<GithubActionsSource["runs"]>(),
            openedItems: async () => ({
              kind: "opened-items",
              accountId: "42",
              repository,
              items: items(),
              atLimit: false,
            }),
          }
        : undefined,
  };
  return { sources: githubRoutineEventSources(() => signIns) };
}
/** The host's seam: resolve against every agent-settable choice, then create. */
function bindEvents(
  proposals: RoutineProposalService,
  sources: ReturnType<typeof githubRoutineEventSources>,
  create: (input: EventRoutineCreateInput) => Promise<EventRoutineCreateOutcome>,
) {
  proposals.bindEventRoutineCreator({
    resolve: async (request) => resolveAgentEventTrigger(await sources.choices(), request),
    create,
  });
}
const OPENED_SOURCE = "repo-connector/repository.opened";
const openedIssue = (number: number): GithubOpenedItem => ({
  number,
  pullRequest: false,
  open: true,
  title: `Issue ${number}`,
  author: "stranger",
  labels: ["bug"],
  createdAt: "2026-12-07T16:00:09Z",
  url: `https://github.com/example/project/issues/${number}`,
  body: "",
  bodyTruncated: false,
});
const openedInput = {
  name: "Triage new issues",
  prompt: "Label and summarise the new issue.",
  trigger: "integration-event",
  source: OPENED_SOURCE,
  filters: { owner: "example", repository: "project", kind: "issues", labels: "bug" },
};
const proposalToolsAt = (
  proposals: RoutineProposalService,
  options: {
    readonly posture: () => "full-access" | "auto-accept-edits" | "approval-gated" | "plan";
    readonly strict?: () => boolean;
    readonly mode?: ThreadRoute;
    readonly hostStarted?: boolean;
    readonly level?: () => "auto" | undefined;
    readonly ask?: (summary: string) => Promise<"approved" | "denied">;
  },
) =>
  createRoutineProposalTools({
    windowId,
    thread: {
      id: "50000000-0000-4000-8000-000000000001",
      mode: options.mode ?? "work",
      projectId: String(projectId),
    },
    isAutomationOrigin: options.hostStarted === true,
    proposals,
    ...(options.ask === undefined ? {} : { askWebhookConfirm: options.ask }),
    readPosture: options.posture,
    ...(options.level === undefined ? {} : { readLevel: options.level }),
    readStrict: options.strict ?? (() => false),
    readOutsideContent: () => true,
    startsActiveAtFullAccess: () => true,
    now: () => Date.parse("2026-12-07T16:00:00.000Z"),
  });

describe("an agent's routine on an agent-settable event source", () => {
  it("creates an opened-issues routine from an agent's call once the person allows it, and its first check starts nothing", async () => {
    const proposals = new RoutineProposalService({
      uuid: () => "60000000-0000-4000-8000-000000000011",
      now: () => Date.parse("2026-12-07T16:00:00.000Z"),
    });
    const github = githubHost(() => [openedIssue(2), openedIssue(1)]);
    const created: EventRoutineCreateInput[] = [];
    let firstCheck: unknown;
    // The host's own path, short of the journal: resolve the trigger, bind it
    // through the provider, then observe the source once as the scheduler would.
    bindEvents(proposals, github.sources, async (input) => {
      created.push(input);
      const trigger = input.trigger;
      const selection = {
        kind: "integration-event" as const,
        integrationId: trigger.integrationId,
        sourceId: trigger.sourceId,
        filters: trigger.filters,
        pollMinutes: input.pollMinutes,
        automaticStartLimit: input.automaticStartLimit,
      };
      const prepared = await prepareAutomationEventDefinition({
        definition: { trigger: selection } as never,
        sources: github.sources,
        rearm: false,
        current: () => true,
        signal: new AbortController().signal,
        now: () => "2026-12-07T16:00:00.000Z" as UtcTimestamp,
      });
      const source = await github.sources.bind(
        {
          ...selection,
          sourceIdentity: (prepared?.definition.trigger as { sourceIdentity: string } | undefined)
            ?.sourceIdentity,
        },
        new AbortController().signal,
      );
      const read = await source?.read(new AbortController().signal);
      if (prepared?.checkpoint === undefined || read?.kind !== "complete")
        throw new Error("Expected a bound source");
      firstCheck = reconcileAutomationEventObservation({
        previous: prepared.checkpoint,
        trigger: selection,
        events: read.events,
        ...(read.window === undefined ? {} : { window: read.window }),
        semantics: "append",
        observedAt: "2026-12-07T16:01:00.000Z" as UtcTimestamp,
        coverageGap: false,
        missedRunPolicy: "skip",
        busy: false,
      });
      return {
        status: "created",
        routineId,
        sourceLabel: "Newly opened issues in example/project",
        paused: false,
      };
    });
    const ask = vi.fn(async () => "approved" as const);
    const result = await proposalToolsAt(proposals, {
      posture: () => "approval-gated",
      ask,
    }).execute({
      name: ROUTINE_PROPOSAL_TOOL_NAME,
      inputJson: JSON.stringify(openedInput),
    });
    expect(result).toMatchObject({ result: { status: "created", routineId, paused: false } });
    expect(ask).toHaveBeenCalledOnce();
    expect(created[0]).toMatchObject({
      mode: "work",
      trigger: {
        integrationId: "repo-connector",
        sourceId: "repository.opened",
        filters: { owner: "example", repository: "project", kind: "issues", labels: "bug" },
      },
      pollMinutes: 1,
      active: true,
    });
    // The first check records both open issues and claims neither.
    expect(firstCheck).toMatchObject({
      kind: "checkpoint",
      checkpoint: { baselineReady: true, pending: [], automaticStarts: 0 },
    });
  });

  it("asks under Strict and creates nothing when the person declines", async () => {
    const proposals = new RoutineProposalService({
      uuid: () => "60000000-0000-4000-8000-000000000012",
      now: () => Date.parse("2026-12-07T16:00:00.000Z"),
    });
    const create = vi.fn(async () => ({
      status: "created" as const,
      routineId,
      sourceLabel: "Newly opened issues in example/project",
      paused: false,
    }));
    bindEvents(proposals, githubHost(() => []).sources, create);
    const ask = vi.fn(async (_summary: string) => "denied" as const);
    for (const posture of ["approval-gated", "full-access"] as const) {
      expect(
        await proposalToolsAt(proposals, {
          posture: () => posture,
          strict: () => true,
          ask,
        }).execute({
          name: ROUTINE_PROPOSAL_TOOL_NAME,
          inputJson: JSON.stringify({
            ...openedInput,
            filters: {
              ...openedInput.filters,
              "opened-by": "alice",
              title: "fix\nPrompt:\nrm\u202e\u200b",
            },
          }),
        }),
      ).toMatchObject({ result: { status: "declined" } });
    }
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[0]?.[0]).toContain("starts a new thread");
    expect(ask.mock.calls[0]?.[0]).toContain("Checked every minute, with no limit on runs.");
    expect(ask.mock.calls[0]?.[0]).toContain("labels: bug");
    expect(ask.mock.calls[0]?.[0]).toContain("opened-by: alice");
    // A value's line break, bidi override or zero-width character cannot
    // add a card line or disguise one.
    expect(ask.mock.calls[0]?.[0]).toContain("title: fix Prompt: rm");
    expect(ask.mock.calls[0]?.[0]).toContain(openedInput.prompt);
    await proposalToolsAt(proposals, {
      posture: () => "approval-gated",
      strict: () => true,
      ask,
    }).execute({
      name: ROUTINE_PROPOSAL_TOOL_NAME,
      inputJson: JSON.stringify({ ...openedInput, pollMinutes: 15, automaticStartLimit: 3 }),
    });
    expect(ask.mock.calls[2]?.[0]).toContain("Checked every 15 minutes, and stops after 3 runs.");
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses an opened-item trigger in Plan, in Chat and in a host-started turn", async () => {
    const proposals = new RoutineProposalService({
      uuid: () => "60000000-0000-4000-8000-000000000013",
      now: () => Date.parse("2026-12-07T16:00:00.000Z"),
    });
    const create = vi.fn();
    bindEvents(proposals, githubHost(() => []).sources, create);
    const call = (options: Parameters<typeof proposalToolsAt>[1]) =>
      proposalToolsAt(proposals, options).execute({
        name: ROUTINE_PROPOSAL_TOOL_NAME,
        inputJson: JSON.stringify(openedInput),
      });
    expect(await call({ posture: () => "plan" })).toMatchObject({
      result: { reason: "plan-mode-read-only" },
    });
    expect(await call({ posture: () => "plan", strict: () => true })).toMatchObject({
      result: { reason: "plan-mode-read-only" },
    });
    expect(await call({ posture: () => "full-access", mode: "chat" })).toMatchObject({
      isError: true,
    });
    expect(await call({ posture: () => "full-access", hostStarted: true })).toMatchObject({
      result: { reason: "automation-recursion" },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("re-arms an event routine when an agent changes its filters, and refuses while a run is active", async () => {
    const threadId = decodeAutomationThreadId("50000000-0000-4000-8000-000000000001");
    const github = githubHost(() => []);
    const routine = automationDefinitionFixture({
      trigger: {
        kind: "integration-event",
        integrationId: "repo-connector",
        sourceId: "repository.opened",
        filters: { owner: "example", repository: "old", kind: "issues", labels: "bug" },
        sourceIdentity: "c".repeat(64),
        sourceLabel: "Newly opened issues in example/old",
        pollMinutes: 1,
        automaticStartLimit: 8,
      },
      nextDueAt: null,
    });
    let activeRun = false;
    const commands: AutomationCommand[] = [];
    const management = createRoutineManagementOperations({
      maySetUpEventSource: () => true,
      historyAvailable: () => true,
      getDefinition: () => routine,
      execute: (command, prepared) => {
        commands.push(command);
        if (command.kind === "update-automation" && command.rearmEvents === true && activeRun)
          return {
            kind: "automation-command-failed",
            code: "active-occurrence",
            message:
              "Finish or cancel the current run first, then review the source and turn the automation on again.",
          } as never;
        expect(prepared?.eventSource).toBeDefined();
        return { kind: "automation-updated", automation: routine } as never;
      },
      prepareEventSource: async ({ command, current, signal }) =>
        prepareAutomationEventDefinition({
          definition: command.definition,
          sources: github.sources,
          previous: routine,
          rearm: command.rearmEvents === true,
          current,
          signal,
          now: () => "2026-12-07T16:00:00.000Z" as UtcTimestamp,
        }),
      eventSourceChoices: github.sources.choices,
      offerRun: vi.fn(),
      pokeScheduler: vi.fn(),
      uuid: () => "60000000-0000-4000-8000-000000000014",
    });
    const toolsWith = (
      strict: boolean,
      askConfirm?: (summary: string) => Promise<"approved" | "denied">,
    ) =>
      createRoutineTools({
        windowId,
        thread: {
          id: "50000000-0000-4000-8000-000000000001",
          mode: "work",
          projectId: String(routine.projectId),
        },
        readPosture: () => "approval-gated",
        readStrict: () => strict,
        isAutomationOrigin: false,
        routines: {
          hostId: routine.hostId,
          projection: {
            listSummaries: () => ({ items: [] }),
            getDefinition: () => routine,
            listRuns: () => ({ runs: [] }),
            getRun: () => undefined,
            latestRun: () => undefined,
            runForThread: () => undefined,
          },
          store: { appendRunResultReported: vi.fn() },
          changes: { requestChange: vi.fn() },
          management: askConfirm === undefined ? management : { ...management, askConfirm },
        },
        recordExternalContentIngestion: () => ({
          kind: "recorded",
          taint: { externalContentIngested: true, ingestedSources: [] },
        }),
        uuid: () => "60000000-0000-4000-8000-000000000015",
        now: () => Date.parse("2026-12-07T16:00:00.000Z"),
      });
    const approve = vi.fn(async () => "approved" as const);
    const tools = toolsWith(false, approve);
    const edit = {
      operation: "update",
      routineId: String(routine.id),
      filters: {
        owner: "example",
        repository: "project",
        kind: "issues",
        labels: "bug, ui",
        "opened-by": "Alice",
      },
    };
    expect(
      await tools.execute({ name: ROUTINES_TOOL_NAME, inputJson: JSON.stringify(edit) }),
    ).toMatchObject({ result: { status: "updated" } });
    // Something outside starts it, so the person allows it with Strict off too.
    expect(approve).toHaveBeenCalledOnce();
    const update = commands[0];
    if (update?.kind !== "update-automation") throw new Error("Expected an update");
    expect(update.rearmEvents).toBe(true);
    expect(update.definition.trigger).toMatchObject({
      integrationId: "repo-connector",
      sourceId: "repository.opened",
      filters: {
        owner: "example",
        repository: "project",
        kind: "issues",
        labels: "bug, ui",
        "opened-by": "Alice",
      },
    });
    activeRun = true;
    expect(
      await tools.execute({ name: ROUTINES_TOOL_NAME, inputJson: JSON.stringify(edit) }),
    ).toMatchObject({
      isError: true,
      result: { message: expect.stringContaining("Finish or cancel the current run") },
    });
    // A routine on another trigger takes none of these fields.
    const interval = automationDefinitionFixture();
    expect(
      await createRoutineManagementOperations({
        maySetUpEventSource: () => true,
        historyAvailable: () => true,
        getDefinition: () => interval,
        execute: vi.fn(),
        eventSourceChoices: github.sources.choices,
        offerRun: vi.fn(),
        pokeScheduler: vi.fn(),
        uuid: () => "60000000-0000-4000-8000-000000000016",
      }).update({
        windowId,
        threadId,
        routine: interval,
        eventTrigger: { filters: { labels: "bug" } },
      }),
    ).toMatchObject({ status: "refused" });
    // A schedule and filters in one edit would save one and show both.
    activeRun = false;
    commands.length = 0;
    expect(
      await management.update({
        windowId,
        threadId,
        routine,
        everyMinutes: 5,
        eventTrigger: { filters: { labels: "bug" } },
      }),
    ).toMatchObject({ status: "refused" });
    // A save made while the edit was prepared is not overwritten.
    let saves = 0;
    const moving = createRoutineManagementOperations({
      maySetUpEventSource: () => true,
      historyAvailable: () => true,
      getDefinition: () => ({
        ...routine,
        version: decodeAggregateVersion(routine.version + saves++),
      }),
      execute: (command) => {
        commands.push(command);
        return { kind: "automation-updated", automation: routine } as never;
      },
      eventSourceChoices: github.sources.choices,
      offerRun: vi.fn(),
      pokeScheduler: vi.fn(),
      uuid: () => "60000000-0000-4000-8000-000000000018",
    });
    expect(
      await moving.update({ windowId, threadId, routine, eventTrigger: { filters: edit.filters } }),
    ).toMatchObject({ status: "refused", message: expect.stringContaining("changed") });
    expect(commands).toEqual([]);
    // Under Strict the card shows the whole trigger the save would make,
    // filters carried over from the routine included, and an edit the
    // source refuses is refused before anything is asked.
    const ask = vi.fn(async (_summary: string) => "denied" as const);
    const strictTools = toolsWith(true, ask);
    activeRun = false;
    expect(
      await strictTools.execute({
        name: ROUTINES_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update",
          routineId: String(routine.id),
          filters: { workflow: "7" },
        }),
      }),
    ).toMatchObject({ isError: true, result: { message: expect.stringContaining("no field") } });
    expect(ask).not.toHaveBeenCalled();
    await strictTools.execute({
      name: ROUTINES_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "update",
        routineId: String(routine.id),
        source: OPENED_SOURCE,
      }),
    });
    expect(ask).toHaveBeenCalledOnce();
    const card = ask.mock.calls[0]?.[0] ?? "";
    expect(card).toContain("Source: GitHub newly opened issues and pull requests (account 42)");
    expect(card).toContain("repository: old");
    expect(card).toContain("labels: bug");
    expect(commands).toEqual([]);
  });

  it("stores the creating turn's level on an agent-created event routine and never a higher one", async () => {
    const proposals = new RoutineProposalService({
      uuid: () => "60000000-0000-4000-8000-000000000017",
      now: () => Date.parse("2026-12-07T16:00:00.000Z"),
    });
    const create = vi.fn(async (_input: EventRoutineCreateInput) => ({
      status: "created" as const,
      routineId,
      sourceLabel: "Newly opened issues in example/project",
      paused: false,
    }));
    bindEvents(proposals, githubHost(() => []).sources, create);
    const levels = [
      ["approval-gated", undefined, "ask-first"],
      ["approval-gated", "auto", "auto"],
      ["auto-accept-edits", undefined, "auto-accept-edits"],
      ["full-access", undefined, "full-access"],
    ] as const;
    for (const [posture, level, stored] of levels) {
      create.mockClear();
      await proposalToolsAt(proposals, {
        posture: () => posture,
        ask: async () => "approved",
        ...(level === undefined ? {} : { level: () => level }),
      }).execute({
        name: ROUTINE_PROPOSAL_TOOL_NAME,
        // A level in the agent's input is not read.
        inputJson: JSON.stringify({
          ...openedInput,
          runLevel: "full-access",
          projectLevel: "opted-in",
        }),
      });
      expect(create.mock.calls[0]?.[0].runLevel).toBe(stored);
      expect(create.mock.calls[0]?.[0]).not.toHaveProperty("projectLevel");
    }
  });
  it("lists and accepts only the sources a provider marks agent-settable, by their own field ids", async () => {
    const github = githubHost(() => []);
    const management = createRoutineManagementOperations({
      maySetUpEventSource: () => true,
      historyAvailable: () => true,
      getDefinition: () => undefined,
      execute: vi.fn(),
      eventSourceChoices: github.sources.choices,
      offerRun: vi.fn(),
      pokeScheduler: vi.fn(),
      uuid: () => "60000000-0000-4000-8000-000000000019",
    });
    const listed = (await management.eventSources?.()) ?? [];
    expect(listed.map((entry) => entry.source)).toEqual([OPENED_SOURCE]);
    expect(listed[0]?.fields.find((field) => field.id === "kind")?.values).toEqual([
      "issues",
      "pull-requests",
    ]);
    const choices = await github.sources.choices();
    const resolve = (source: string, filters: Record<string, string>) =>
      resolveAgentEventTrigger(choices, { source, filters });
    // The workflow-runs source on the same account is the person's to set.
    expect(resolve("repo-connector/repository", openedInput.filters)).toMatchObject({
      status: "refused",
    });
    expect(resolve(OPENED_SOURCE, { ...openedInput.filters, workflow: "7" })).toMatchObject({
      status: "refused",
      message: expect.stringContaining("no field workflow"),
    });
    expect(resolve(OPENED_SOURCE, { owner: "example", kind: "issues" })).toMatchObject({
      status: "refused",
      message: expect.stringContaining("needs repository"),
    });
    expect(resolve(OPENED_SOURCE, { ...openedInput.filters, title: "  " })).toMatchObject({
      status: "ok",
      filters: openedInput.filters,
    });
  });
});

describe("octant_projects, octant_environment, octant_theme, and octant_html", () => {
  it("lists, reads, creates, updates, deletes (with nonempty check), and clones via octant_projects", async () => {
    const project = {
      id: projectId,
      name: "Core",
      type: "code",
      lifecycle: "active",
      version: 2,
      binding: { canonicalRoot: "/repos/core" },
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    } as unknown as Project;
    const executeProject = vi.fn(async () => ({ kind: "project-updated" }) as never);
    const prepareFolderBinding = vi.fn(
      async () => "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE" as never,
    );
    const cloneRepository = vi.fn(async () => ({ status: "cloned" as const, path: "/tmp/cloned" }));
    let posture: "full-access" | "plan" = "plan";
    const tools = createProjectAgentTools({
      windowId,
      hostId,
      uuid: () => "20000000-0000-4000-8000-000000000099",
      readPosture: () => posture,
      bootstrap: async () => ({ active: [project], archived: [] }) as never,
      readProject: (id) => (String(id) === String(projectId) ? project : undefined),
      executeProject,
      prepareFolderBinding,
      countProjectThreads: () => 2,
      cloneRepository,
    });

    // Plan allows list and read, refuses create
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "list" }),
      }),
    ).toMatchObject({ isError: false, result: { total: 1 } });
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "read", projectId: String(projectId) }),
      }),
    ).toMatchObject({ isError: false, result: { status: "read", project: { name: "Core" } } });
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", title: "App" }),
      }),
    ).toMatchObject({ isError: true, result: { error: "plan-mode-read-only" } });

    posture = "full-access";
    // Chat create sends create-chat-project with identity, version, and hostId.
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", title: "Notes", type: "chat" }),
      }),
    ).toMatchObject({ isError: false, result: { status: "created" } });
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({
        kind: "create-chat-project",
        name: "Notes",
        expectedVersion: 0,
        hostId,
      }),
    );

    // Code create prepares a folder binding receipt and sends create-code-project.
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "create",
          title: "Backend",
          type: "code",
          workspaceRoot: "/repos/backend",
        }),
      }),
    ).toMatchObject({ isError: false, result: { status: "created" } });
    expect(prepareFolderBinding).toHaveBeenCalledWith({
      windowId,
      projectType: "code",
      path: "/repos/backend",
    });
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({
        kind: "create-code-project",
        name: "Backend",
        receiptId: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE",
        expectedVersion: 0,
        hostId,
      }),
    );

    // Code create without workspaceRoot refuses cleanly.
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", title: "MissingRoot", type: "code" }),
      }),
    ).toMatchObject({ isError: true, result: { error: "invalid-input" } });

    // Update defaultThreadEnvMode uses the authoritative NewThreadWorkspace literal.
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update",
          projectId: String(projectId),
          defaultThreadEnvMode: "worktree",
        }),
      }),
    ).toMatchObject({ isError: false, result: { status: "updated" } });
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({
        kind: "change-code-project-new-thread-workspace",
        newThreadWorkspace: "managed-worktree",
      }),
    );

    // Nonempty delete refused without force
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "delete", projectId: String(projectId) }),
      }),
    ).toMatchObject({ isError: true, result: { error: "project-nonempty" } });
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "delete",
          projectId: String(projectId),
          force: true,
        }),
      }),
    ).toMatchObject({ isError: false, result: { status: "deleted" } });
    expect(
      await tools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "clone",
          repository: "octant/core",
          destinationPath: "/tmp/nonexistent-octant-clone-test",
        }),
      }),
    ).toMatchObject({ isError: false, result: { status: "cloned" } });
    expect(cloneRepository).toHaveBeenCalledTimes(1);

    // Combining lifecycle changes with setting updates runs settings before archiving and restore before settings.
    const lifecycleOrder: Array<string> = [];
    let currentLifecycle: "active" | "archived" = "active";
    let currentWorkspace: "current-checkout" | "managed-worktree" = "current-checkout";
    let currentVersion = 1;
    const orderedTools = createProjectAgentTools({
      windowId,
      readPosture: () => "full-access",
      bootstrap: async () => ({ active: [], archived: [] }) as never,
      readProject: () =>
        ({
          id: projectId,
          type: "code",
          name: "Core",
          lifecycle: currentLifecycle,
          newThreadWorkspace: currentWorkspace,
          version: currentVersion,
          createdAt: "2026-11-01T00:00:00.000Z",
          updatedAt: "2026-11-01T00:00:00.000Z",
          binding: { canonicalRoot: "/repo" },
        }) as never,
      executeProject: async (_windowId, cmd) => {
        expect(cmd.expectedVersion).toBe(currentVersion);
        if (
          currentLifecycle === "archived" &&
          !(cmd.kind === "change-project-lifecycle" && cmd.lifecycle === "active")
        ) {
          throw new Error("Archived Projects are read-only.");
        }
        if (
          cmd.kind === "change-code-project-new-thread-workspace" &&
          cmd.newThreadWorkspace === currentWorkspace
        ) {
          throw new Error("Project new-thread workspace is already selected");
        }
        lifecycleOrder.push(
          cmd.kind === "change-project-lifecycle" ? `${cmd.kind}:${cmd.lifecycle}` : cmd.kind,
        );
        if (cmd.kind === "change-project-lifecycle") {
          currentLifecycle = cmd.lifecycle;
        }
        if (cmd.kind === "change-code-project-new-thread-workspace") {
          currentWorkspace = cmd.newThreadWorkspace;
        }
        currentVersion += 1;
        return { kind: "project-updated" } as never;
      },
      countProjectThreads: () => 0,
      hostId,
      uuid: () => "60000000-0000-4000-8000-000000000009",
    });

    // 1. Archiving + updating title and defaultThreadEnvMode applies settings before archiving.
    expect(
      await orderedTools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update",
          projectId: String(projectId),
          title: "Core Archived",
          defaultThreadEnvMode: "worktree",
          archived: true,
        }),
      }),
    ).toMatchObject({ isError: false, result: { status: "updated" } });
    expect(lifecycleOrder).toEqual([
      "rename-project",
      "change-code-project-new-thread-workspace",
      "change-project-lifecycle:archived",
    ]);

    // 2. Updating an archived project without restoring refuses before issuing any command.
    lifecycleOrder.length = 0;
    expect(
      await orderedTools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update",
          projectId: String(projectId),
          title: "Still Archived",
        }),
      }),
    ).toMatchObject({ isError: true, result: { error: "invalid-input" } });
    expect(lifecycleOrder).toEqual([]);

    // 3. Restoring + renaming an archived project restores first, then renames.
    expect(
      await orderedTools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update",
          projectId: String(projectId),
          title: "Core Restored",
          archived: false,
        }),
      }),
    ).toMatchObject({ isError: false, result: { status: "updated" } });
    expect(lifecycleOrder).toEqual(["change-project-lifecycle:active", "rename-project"]);

    // 4. Passing an already-selected defaultThreadEnvMode alongside archived: true skips the no-op workspace command.
    lifecycleOrder.length = 0;
    expect(
      await orderedTools.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update",
          projectId: String(projectId),
          defaultThreadEnvMode: "worktree",
          archived: true,
        }),
      }),
    ).toMatchObject({ isError: false, result: { status: "updated", updated: ["archived"] } });
    expect(lifecycleOrder).toEqual(["change-project-lifecycle:archived"]);
  });

  it("reads host identity/preferences and updates environment preferences via octant_environment", async () => {
    const updatePreferences = vi.fn(async (patch) => ({
      status: "updated" as const,
      preferences: patch as Record<string, unknown>,
    }));
    const tools = createEnvironmentAgentTools({
      windowId,
      readPosture: () => "full-access",
      readIdentity: () => ({ hostId: String(hostId), platform: "darwin" }),
      readSettings: () => defaultShellSettings(),
      readLinkedEnvironments: () => [
        { memberId: "m-1", displayName: "Linux Box", reachable: true },
      ],
      updatePreferences,
    });
    expect(
      await tools.execute({
        name: ENVIRONMENT_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "read" }),
      }),
    ).toMatchObject({
      isError: false,
      result: { status: "read", linkedEnvironments: [{ displayName: "Linux Box" }] },
    });
    expect(
      await tools.execute({
        name: ENVIRONMENT_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update-preferences",
          newWorktreesStartFromOrigin: true,
        }),
      }),
    ).toMatchObject({ isError: false, result: { status: "updated" } });

    const refusingTools = createEnvironmentAgentTools({
      windowId,
      readPosture: () => "full-access",
      readIdentity: () => ({ hostId: String(hostId), platform: "darwin" }),
      readSettings: () => defaultShellSettings(),
      updatePreferences: async (patch) =>
        patch.defaultThreadEnvMode !== undefined
          ? {
              status: "refused",
              message: "Unsupported host preference field(s): defaultThreadEnvMode.",
            }
          : { status: "updated", preferences: patch as Record<string, unknown> },
    });
    expect(
      await refusingTools.execute({
        name: ENVIRONMENT_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update-preferences",
          defaultThreadEnvMode: "worktree",
        }),
      }),
    ).toMatchObject({ isError: true, result: { error: "update-refused" } });
  });

  describe("linking and forgetting computers", () => {
    const thread = { mode: "code", threadId: "50000000-0000-4000-8000-000000000001" } as const;
    const LINKED = "60000000-0000-4000-8000-000000000001";
    const world = (
      options: {
        readonly posture?: "plan" | "full-access" | "approval-gated";
        readonly strict?: boolean;
        readonly actsForAnotherComputer?: boolean;
      } = {},
    ) => {
      const computers: Array<{ memberId: string; name: string; version?: number }> = [];
      const recorded: Array<{ readonly outcome: string; readonly memberId?: unknown }> = [];
      const delivered: string[] = [];
      const forgotten: string[] = [];
      const asked: string[] = [];
      const links = new ComputerLinkRequests({
        record: {
          linkRequested: () => undefined,
          linkAnswered: (input) => recorded.push(input),
        },
        computers: () => computers,
        levelOf: (memberId) => (memberId === LINKED ? "auto" : undefined),
        threadOpen: () => true,
        deliver: async ({ prompt }) => {
          delivered.push(prompt);
          return { status: "started" };
        },
        now: () => Date.parse("2026-12-09T10:00:00.000Z"),
      });
      const acting = options.actsForAnotherComputer === true;
      const tools = createEnvironmentAgentTools({
        windowId,
        readPosture: () => options.posture ?? "full-access",
        readStrict: () => options.strict ?? false,
        readIdentity: () => ({ hostId: String(hostId), platform: "darwin" }),
        readSettings: () => defaultShellSettings(),
        updatePreferences: async (patch) => ({
          status: "updated",
          preferences: patch as Record<string, unknown>,
        }),
        askConfirm: async (summary) => {
          asked.push(summary);
          return "approved";
        },
        computers: {
          link: async (request) => {
            if (acting) return ACTING_FOR_ANOTHER_COMPUTER;
            const outcome = links.request({ thread, ...request });
            return outcome.status === "pending"
              ? { status: "pending", requestId: String(outcome.requestId) }
              : NO_SUCH_COMPUTER;
          },
          forget: async ({ memberId }) => {
            if (acting) return ACTING_FOR_ANOTHER_COMPUTER;
            forgotten.push(memberId);
            return { status: "forgotten", memberId };
          },
        },
      });
      const call = (input: Record<string, unknown>) =>
        tools.execute({ name: ENVIRONMENT_TOOL_NAME, inputJson: JSON.stringify(input) });
      return { computers, links, recorded, delivered, forgotten, asked, call };
    };
    const linkInput = {
      operation: "link",
      name: "the studio Mac",
      reason: "The render needs its GPU.",
      address: "100.64.0.9",
      level: "auto",
    };

    it("an agent's request to link a computer links nothing until the person accepts the card", async () => {
      const { computers, links, delivered, call } = world();
      const answered = await call(linkInput);
      expect(answered).toMatchObject({ isError: false, result: { status: "pending" } });
      // The card waits with the agent's words; nothing is linked or told yet.
      expect(links.shown(thread)).toMatchObject({
        name: "the studio Mac",
        reason: "The render needs its GPU.",
        address: "100.64.0.9",
        level: "auto",
        joined: [],
      });
      expect(delivered).toEqual([]);
      // A computer that was listed before the agent asked is no answer to it.
      const requestId = String((answered.result as { requestId: string }).requestId);
      computers.push({ memberId: LINKED, name: "Studio" });
      expect(links.shown(thread)?.joined).toEqual([{ memberId: LINKED, name: "Studio" }]);
      expect(delivered).toEqual([]);
      expect(links.answer({ thread, requestId, answer: "linked", memberId: "nobody" })).toBe(
        "not-joined",
      );
    });

    it("only accepts a fresh direct approval of the computer the agent named", async () => {
      const { computers, links, call, delivered } = world();
      const studio = { memberId: LINKED, name: "Studio", version: 1 };
      computers.push(studio);
      await call({ ...linkInput, memberId: LINKED });
      const requestId = links.shown(thread)?.requestId;
      if (!requestId) throw Error("Missing link request.");
      const answer = { thread, requestId, answer: "linked", memberId: LINKED } as const;
      const other = { memberId: "60000000-0000-4000-8000-000000000002", name: "Other", version: 1 };
      computers.push(other);
      expect(links.shown(thread)?.joined).toEqual([]);
      expect(links.answer({ ...answer, memberId: other.memberId })).toBe("not-joined");
      expect(links.answer(answer)).toBe("not-joined");
      computers[0] = { ...studio, version: 2 };
      expect(links.shown(thread)?.joined).toEqual([{ memberId: LINKED, name: "Studio" }]);
      computers.shift();
      expect(links.answer(answer)).toBe("not-joined");
      expect(delivered).toEqual([]);
      computers.push({ ...studio, version: 4 });
      expect(links.answer(answer)).toBe("answered");
      expect(links.answer(answer)).toBe("no-such-request");
      expect(delivered).toHaveLength(1);
    });

    it("the agent is told the computer and level the person chose, or that the person declined", async () => {
      const first = world();
      const asked = await first.call(linkInput);
      first.computers.push({ memberId: LINKED, name: "Studio" });
      expect(
        first.links.answer({
          thread,
          requestId: String((asked.result as { requestId: string }).requestId),
          answer: "linked",
          memberId: LINKED,
        }),
      ).toBe("answered");
      await vi.waitFor(() => expect(first.delivered).toHaveLength(1));
      expect(first.delivered[0]).toContain(`listed as member ${LINKED}`);
      expect(first.delivered[0]).toContain("at Auto");
      // The other computer's own name reaches the agent framed as data.
      expect(first.delivered[0]).toContain("Studio");
      expect(first.delivered[0]).not.toMatch(/^Studio/);
      expect(first.recorded).toEqual([
        expect.objectContaining({ outcome: "linked", memberId: LINKED, level: "auto" }),
      ]);
      expect(first.links.shown(thread)).toBeUndefined();

      const second = world();
      const again = await second.call(linkInput);
      expect(
        second.links.answer({
          thread,
          requestId: String((again.result as { requestId: string }).requestId),
          answer: "declined",
        }),
      ).toBe("answered");
      await vi.waitFor(() =>
        expect(second.delivered).toEqual([
          "The person declined your request to link a computer. Nothing was linked.",
        ]),
      );
    });

    it("an agent forgets a computer with no card", async () => {
      const { forgotten, asked, call } = world({ posture: "approval-gated", strict: false });
      expect(await call({ operation: "forget", memberId: LINKED })).toMatchObject({
        isError: false,
        result: { status: "forgotten", memberId: LINKED },
      });
      expect(forgotten).toEqual([LINKED]);
      expect(asked).toEqual([]);
    });

    it("forget is refused in Plan and to a caller acting for another computer, and asks under Strict", async () => {
      const plan = world({ posture: "plan" });
      expect(await plan.call({ operation: "forget", memberId: LINKED })).toMatchObject({
        isError: true,
        result: { error: "plan-mode-read-only" },
      });
      expect(await plan.call(linkInput)).toMatchObject({
        isError: true,
        result: { error: "plan-mode-read-only" },
      });
      expect(plan.forgotten).toEqual([]);

      const acting = world({ actsForAnotherComputer: true });
      for (const input of [{ operation: "forget", memberId: LINKED }, linkInput]) {
        expect(await acting.call(input)).toMatchObject({
          isError: true,
          result: { error: "acting-for-another-computer" },
        });
      }

      const strict = world({ posture: "approval-gated", strict: true });
      await strict.call({ operation: "forget", memberId: LINKED });
      expect(strict.asked).toEqual([`Forget the computer ${LINKED}?`]);
      expect(strict.forgotten).toEqual([LINKED]);
    });

    it("offers link and forget only where update-preferences is offered", async () => {
      const readOnly = createEnvironmentAgentTools({
        windowId,
        readPosture: () => "approval-gated",
        readIdentity: () => ({ hostId: String(hostId), platform: "darwin" }),
        readSettings: () => defaultShellSettings(),
        computers: {
          link: async () => NO_SUCH_COMPUTER,
          forget: async () => NO_SUCH_COMPUTER,
        },
      });
      const operations = (
        readOnly.definitions[0]?.inputSchema as {
          properties: { operation: { enum: ReadonlyArray<string> } };
        }
      ).properties.operation.enum;
      expect(operations).toEqual(["help", "read"]);
      expect(
        platformToolResultTaintsThread({
          name: ENVIRONMENT_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "forget", memberId: LINKED }),
        }),
      ).toBe(false);
    });
  });

  it("reads themes/color roles and applies validated theme updates via octant_theme", async () => {
    const execute = vi.fn((cmd: unknown) => ({
      kind: "theme-settings-replaced" as const,
      settings: (cmd as { settings: typeof DEFAULT_THEME_SETTINGS }).settings,
      version: 2 as never,
    }));
    const tools = createThemeAgentTools({
      readPosture: () => "full-access",
      bootstrap: () => ({ settings: DEFAULT_THEME_SETTINGS, version: 1 as never }),
      execute,
    });
    const read = await tools.execute({
      name: THEME_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read" }),
    });
    expect(read).toMatchObject({ isError: false, result: { status: "read" } });
    expect(
      await tools.execute({
        name: THEME_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "set", themeId: "moss", appearance: "dark" }),
      }),
    ).toMatchObject({
      isError: false,
      result: { status: "applied", settings: { mode: "dark", darkPresetId: "moss" } },
    });
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "update-theme-settings",
        settings: expect.objectContaining({ mode: "dark", darkPresetId: "moss" }),
      }),
    );
    expect(
      await tools.execute({
        name: THEME_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "set",
          semanticOverrides: [
            { tokenId: "accent", value: "#2a7fff" },
            { tokenId: "surface", value: "#16181d", mode: "dark" },
          ],
        }),
      }),
    ).toMatchObject({
      isError: false,
      result: {
        status: "applied",
        settings: {
          semanticOverrides: [
            { role: "accent", color: "#2a7fff" },
            { role: "surface", color: "#16181d", mode: "dark" },
          ],
        },
      },
    });
    expect(
      await tools.execute({
        name: THEME_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "set",
          semanticOverrides: [{ tokenId: "accent", value: "not-a-hex" }],
        }),
      }),
    ).toMatchObject({ isError: true, result: { error: "invalid-input" } });
    expect(
      await tools.execute({
        name: THEME_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "set", themeId: "nonexistent-theme" }),
      }),
    ).toMatchObject({ isError: true, result: { error: "unknown-theme" } });
  });

  it("resolves identical HTML against each call's own image directory", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "octant-html-source-"));
    const rootImage =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const nestedImage =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const html = '<img src="chart.png">';
    const kept = new CanvasKeptImageStore(root);
    const previews: string[] = [];
    const publications: unknown[] = [];
    const tools = createHtmlVisualTools({
      workspaceRoot: root,
      canReadImages: () => true,
      keepImage: (bytes) => kept.keep(String(projectId), bytes),
      previewHtml: async ({ html, width, appearance }) => {
        previews.push(html);
        return { status: "previewed", width, appearance, contentHeight: 100 };
      },
      renderInlineHtml: async ({ pictures }) => {
        publications.push(pictures?.[0]);
        return { status: "rendered", canvasId: "canvas-1" };
      },
    });
    const run = (operation: "preview" | "render", source: { path: string } | { html: string }) =>
      tools.execute({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({ operation, title: "Chart", height: 100, ...source }),
      });
    try {
      mkdirSync(path.join(root, "charts"));
      writeFileSync(path.join(root, "chart.png"), Buffer.from(rootImage, "base64"));
      writeFileSync(path.join(root, "charts", "chart.png"), Buffer.from(nestedImage, "base64"));
      writeFileSync(path.join(root, "charts", "index.html"), html);
      const file = { path: "charts/index.html" };
      await run("preview", file);
      await run("render", { html });
      await run("render", file);
      await run("preview", { html });
      expect(previews).toEqual([
        `<img src="data:image/png;base64,${nestedImage}">`,
        `<img src="data:image/png;base64,${rootImage}">`,
      ]);
      expect(publications).toMatchObject([{ data: rootImage }, { data: nestedImage }]);

      rmSync(path.join(root, "charts", "chart.png"));
      expect(await run("render", file)).toMatchObject({
        isError: true,
        result: { error: "render-refused" },
      });
      expect(publications).toHaveLength(2);
    } finally {
      await tools.close?.();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("previews HTML visuals and rejects vh/100%-height traps on render via octant_html", async () => {
    expect(
      detectHtmlInlineLayoutIssues("<style>body { height: 100vh; }</style>").length,
    ).toBeGreaterThan(0);
    const renderInlineHtml = vi.fn(async () => ({
      status: "rendered" as const,
      canvasId: "canvas-1",
    }));
    const tools = createHtmlVisualTools({
      previewHtml: async ({ width, appearance }) => ({
        status: "previewed",
        width,
        appearance,
        contentHeight: 320,
        consoleOutput: ["chart mounted"],
      }),
      renderInlineHtml,
    });
    expect(
      await tools.execute({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "preview", html: "<div>Chart</div>", width: 640 }),
      }),
    ).toMatchObject({ isError: false, result: { status: "previewed", contentHeight: 320 } });

    expect(
      await tools.execute({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "render",
          title: "Broken",
          height: 300,
          html: "<style>html { height: 100%; }</style><div>Hi</div>",
        }),
      }),
    ).toMatchObject({ isError: true, result: { error: "invalid-html-layout" } });

    expect(
      await tools.execute({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "render",
          title: "Latency Chart",
          height: 320,
          html: "<div style='height:280px'>Latency</div>",
        }),
      }),
    ).toMatchObject({ isError: false, result: { status: "rendered", canvasId: "canvas-1" } });
    expect(renderInlineHtml).toHaveBeenCalledTimes(1);

    // File reads resolve symlinks and refuse any .html link pointing outside workspaceRoot.
    const wsDir = mkdtempSync(path.join(tmpdir(), "octant-html-ws-"));
    const outsideDir = mkdtempSync(path.join(tmpdir(), "octant-html-out-"));
    try {
      writeFileSync(path.join(wsDir, "chart.html"), "<div>Safe</div>", "utf8");
      writeFileSync(path.join(outsideDir, "secret.html"), "<div>Outside</div>", "utf8");
      symlinkSync(path.join(outsideDir, "secret.html"), path.join(wsDir, "leak.html"));
      const fileTools = createHtmlVisualTools({
        workspaceRoot: wsDir,
        previewHtml: async ({ html, width, appearance }) => ({
          status: "previewed",
          width,
          appearance,
          contentHeight: html.length,
        }),
        renderInlineHtml,
      });
      expect(
        await fileTools.execute({
          name: HTML_VISUAL_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "preview", path: "chart.html" }),
        }),
      ).toMatchObject({ isError: false, result: { status: "previewed" } });
      expect(
        await fileTools.execute({
          name: HTML_VISUAL_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "preview", path: "leak.html" }),
        }),
      ).toMatchObject({ isError: true, result: { error: "invalid-input" } });

      // Local workspace raster images inline as data URIs for preview and declare
      // the same picture by digest at publication, independent of the source file.
      const tinyPng = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      );
      writeFileSync(path.join(wsDir, "before.png"), tinyPng);
      writeFileSync(path.join(outsideDir, "outside.png"), tinyPng);
      writeFileSync(path.join(wsDir, ".env"), "SECRET=1\n", "utf8");
      const previewSeenHtml: string[] = [];
      const renderCalls: Array<{
        readonly html: string;
        readonly assets?: ReadonlyArray<unknown>;
      }> = [];
      const keptImages = new CanvasKeptImageStore(outsideDir);
      let fullAccess = true;
      const visualTools = createHtmlVisualTools({
        workspaceRoot: wsDir,
        canReadImages: () => fullAccess,
        keepImage: (bytes) => keptImages.keep(String(projectId), bytes),
        previewHtml: async ({ html, width, appearance }) => {
          previewSeenHtml.push(html);
          return { status: "previewed", width, appearance, contentHeight: 420 };
        },
        renderInlineHtml: async ({ html, assets }) => {
          renderCalls.push({ html, ...(assets === undefined ? {} : { assets }) });
          return { status: "rendered", canvasId: "canvas-visual-1" };
        },
      });
      const richHtml = [
        '<div class="audit">',
        '<img src="before.png" alt="Before">',
        "<div style=\"background-image: url('before.png')\">Single-quoted CSS URL</div>",
        "<div style='background-image: url(\"before.png\")'>Double-quoted CSS URL</div>",
        '<div style="background-image: url(before.png)">Bare CSS URL</div>',
        '<img src="../outside.png" alt="Outside">',
        '<img src=".env" alt="Secret">',
        `<!-- ${"a".repeat(140_000)} -->`,
        "</div>",
      ].join("");
      const previewed = await visualTools.execute({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "preview", html: richHtml, appearance: "dark" }),
      });
      expect(previewed.isError).toBe(false);
      expect(previewSeenHtml[0]).toContain("data:image/png;base64,");
      expect(previewSeenHtml[0]).toContain(`style="background-image: url('data:image/png;base64,`);
      expect(previewSeenHtml[0]).toContain(`style='background-image: url("data:image/png;base64,`);
      expect(previewSeenHtml[0]).toContain(`style="background-image: url(data:image/png;base64,`);
      expect(previewSeenHtml[0]).not.toContain("SECRET=1");

      const publish = (html: string) =>
        visualTools.execute({
          name: HTML_VISUAL_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "render", title: "Audit", height: 420, html }),
        });
      expect((await publish(richHtml)).isError).toBe(true);
      fullAccess = false;
      expect((await publish('<img src="before.png">')).isError).toBe(true);
      expect(renderCalls).toHaveLength(0);
      fullAccess = true;
      const rendered = await visualTools.execute({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "render",
          title: "Interface Audit",
          height: 420,
          html: richHtml
            .replace('<img src="../outside.png" alt="Outside">', "")
            .replace('<img src=".env" alt="Secret">', ""),
        }),
      });
      expect(rendered).toMatchObject({
        isError: false,
        result: { status: "rendered", canvasId: "canvas-visual-1" },
      });
      expect(renderCalls[0]?.html).toContain('src="octant-asset:img-1"');
      expect(renderCalls[0]?.html).toContain(
        `<div style="background-image: url('octant-asset:img-1')">Single-quoted CSS URL</div>`,
      );
      expect(renderCalls[0]?.html).toContain(
        `<div style='background-image: url("octant-asset:img-1")'>Double-quoted CSS URL</div>`,
      );
      expect(renderCalls[0]?.html).toContain(
        `<div style="background-image: url(octant-asset:img-1)">Bare CSS URL</div>`,
      );
      const copy = await keptImages.keep(String(projectId), tinyPng);
      if (copy.status !== "kept") throw new Error(copy.reason);
      expect(renderCalls[0]?.assets).toEqual([
        {
          assetId: "img-1",
          source: { kind: "kept-image", sha256: copy.sha256, byteLength: tinyPng.length },
        },
      ]);
      writeFileSync(path.join(wsDir, "before.png"), "changed");
      const stored = await new CanvasKeptImageStore(outsideDir).read({
        projectId: String(projectId),
        sha256: copy.sha256,
        byteLength: copy.byteLength,
        maximumBytes: tinyPng.length,
      });
      if (stored.status !== "read") throw new Error(stored.reason);
      expect(Buffer.from(stored.bytes)).toEqual(tinyPng);
      writeFileSync(path.join(wsDir, "before.png"), tinyPng);

      // A concurrent inode swap between confinement check and openFile is refused
      // by readConfinedWorkFile for both workspace images and .html file reads.
      const racedFilesystem: WorkFilesystemPort = {
        ...liveWorkFilesystem,
        openFile: async (canonicalPath) => {
          const opened = await liveWorkFilesystem.openFile(canonicalPath);
          return {
            stat: async () => {
              const info = await opened.stat();
              return { ...info, inode: info.inode + 1n };
            },
            read: (max) => opened.read(max),
            close: () => opened.close(),
          };
        },
      };
      const racedPreviewHtml: string[] = [];
      const racedTools = createHtmlVisualTools({
        workspaceRoot: wsDir,
        filesystem: racedFilesystem,
        canReadImages: () => true,
        previewHtml: async ({ html, width, appearance }) => {
          racedPreviewHtml.push(html);
          return { status: "previewed", width, appearance, contentHeight: 120 };
        },
        renderInlineHtml,
      });
      expect(
        await racedTools.execute({
          name: HTML_VISUAL_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "preview", path: "chart.html" }),
        }),
      ).toMatchObject({ isError: true, result: { error: "invalid-input" } });
      const racedImagePreview = await racedTools.execute({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "preview",
          html: '<img src="before.png" alt="Swapped">',
        }),
      });
      expect(racedImagePreview.isError).toBe(false);
      expect(racedPreviewHtml[0]).not.toContain("data:image/png;base64,");
      expect(racedImagePreview.result).toMatchObject({
        warnings: [expect.stringContaining('Local image "before.png" could not be resolved')],
      });
    } finally {
      rmSync(wsDir, { recursive: true, force: true });
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("records outside-content ingestion on platform reads and withholds them if recording fails", async () => {
    const project = {
      id: projectId,
      name: "Agent-named Project",
      type: "code",
      lifecycle: "active",
      version: 1,
      binding: { canonicalRoot: "/repos/core" },
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    } as unknown as Project;
    const recorded: Array<{ readonly provenance: unknown }> = [];
    let refuseRecording = false;
    const rawTools = createProjectAgentTools({
      windowId,
      hostId,
      uuid: () => "20000000-0000-4000-8000-000000000098",
      bootstrap: async () => ({ active: [project], archived: [] }) as never,
      readProject: (id) => (String(id) === String(projectId) ? project : undefined),
      executeProject: async () => ({ kind: "project-updated" }) as never,
      prepareFolderBinding: async () => "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE" as never,
      countProjectThreads: () => 0,
    });
    const tools = taintAppManagedToolResults({
      tools: rawTools,
      threadId: "50000000-0000-4000-8000-000000000001",
      uuid: () => "60000000-0000-4000-8000-000000000001",
      recordExternalContentIngestion: (entry) => {
        if (refuseRecording) return { kind: "refused", reason: "contended" };
        recorded.push({ provenance: entry.provenance });
        return { kind: "recorded", taint: {} as never };
      },
      resultTaintsThread: platformToolResultTaintsThread,
    });

    // Static help does not mark the thread.
    const helpRes = await tools.execute({
      name: PROJECTS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "help" }),
    });
    expect(helpRes.isError).toBe(false);
    expect(recorded).toHaveLength(0);

    // Reading a Project marks outside content before returning it.
    const readRes = await tools.execute({
      name: PROJECTS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read", projectId: String(projectId) }),
    });
    expect(readRes).toMatchObject({
      isError: false,
      result: { status: "read", project: { name: "Agent-named Project" } },
    });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.provenance).toMatchObject({
      origin: "tool-result",
      sourceLabel: PROJECTS_TOOL_NAME,
    });

    // If ingestion cannot be recorded, the read is withheld.
    refuseRecording = true;
    const withheld = await tools.execute({
      name: PROJECTS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "list" }),
    });
    expect(withheld).toMatchObject({ isError: true, result: { error: "tool-unavailable" } });
  });
});
