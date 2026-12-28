import {
  PROJECT_CREATION,
  THREAD_PROTOCOL,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import type { ScriptedWorkflowPullRequestPort } from "../checkout/workflowPullRequestObservation";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import {
  decodeBindingReceiptId,
  decodeEventActor,
  decodeProjectCommandResult,
  decodeProjectId,
  decodeProviderInstanceId,
  LOCAL_HOST_ID,
  type FolderTurnState,
} from "@octant/contracts";
import { personalSignInRefusals } from "@octant/contracts/acp-agent-profiles";
import {
  permissionModeOf,
  folderThreadAccessOfPermissionMode,
} from "@octant/domain/guardrail-policy";
import {
  SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  type ScriptedWorkflowLevel,
  type ScriptedWorkflowPrincipal,
} from "@octant/contracts/scripted-workflows";
import { Effect } from "effect";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { deterministicUuid } from "../deterministicUuid";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import type { PersistenceService } from "../persistence/persistenceService";
import { OCTANT_CAPABILITY_ECHO_TOOL_NAME } from "../providers/openAiToolEncoding";
import { isDeviceRegistrationCurrent } from "../extensions/pairedDeviceApprovalAuthority";
import {
  readDeviceAccessLevel,
  readDeviceApprovedByPerson,
  readDeviceRegistration,
} from "../persistence/remoteAccessProjection";
import { startOctantServer, type ServeOptions } from "../server";
import {
  createScriptedWorkflowLaunchPort,
  agentRequest,
  createScriptedWorkflowWorkLaunchPort,
  scriptedWorkflowWorkPredecessorHolds,
  stoppedClaim,
} from "./scriptedWorkflowAgentLaunchPort";
import {
  createScriptedWorkflowCodeLaunchPort,
  scriptedWorkflowCodePredecessorHolds,
} from "./scriptedWorkflowCodeLaunchPort";
import {
  createScriptedWorkflowOutsideContent,
  scriptedWorkflowReceiptRecorded,
  scriptedWorkflowReceiptRecorder,
  type ScriptedWorkflowIngestionRecord,
} from "./scriptedWorkflowOutsideContent";
import {
  createScriptedWorkflowLiveFacts,
  readScriptedWorkflowAuthorityFacts,
  scriptedWorkflowFactsDigest,
  type ScriptedWorkflowAuthorityFactSources,
} from "./scriptedWorkflowAuthorityFacts";
import { ScriptedWorkflowEventStore } from "./scriptedWorkflowEventStore";
import {
  wakeScriptedWorkflowRunsOnCodeOperations,
  wakeScriptedWorkflowRunsOnFolderTurns,
  type ScriptedWorkflowCodeReceiver,
  type ScriptedWorkflowHost,
} from "./scriptedWorkflowHost";
import {
  ScriptedWorkflowOwnership,
  type ScriptedWorkflowClaimRef,
  type ScriptedWorkflowErasureScope,
  type ScriptedWorkflowPolicy,
} from "./scriptedWorkflowOwnership";
import { createScriptedWorkflowPolicy } from "./scriptedWorkflowPolicy";
import type { ScriptedWorkflowCommandPort } from "./scriptedWorkflowCommandTypes";
import { ScriptedWorkflowRunDriver } from "./scriptedWorkflowRunDriver";
import {
  describeScriptedWorkflow,
  type ScriptedWorkflowActivations,
} from "./scriptedWorkflowActivations";
import type { TestWorkers } from "./scriptedWorkflowWorker.test-support";
import {
  ScriptedWorkflowService,
  createScriptedWorkflowApproval,
  createScriptedWorkflowChildApproval,
  type ScriptedWorkflowServiceOptions,
} from "./scriptedWorkflowService";
import {
  ScriptedWorkflowDefinitions,
  type ScriptedWorkflowEnableChoices,
  type ScriptedWorkflowEnableOutcome,
} from "./scriptedWorkflowDefinitions";
import { createRemoteDevicePrincipal, type ClientPrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import {
  FakeActivations,
  ScriptedTestPolicy,
  ScriptedTestScript,
  digestOfArgs,
} from "./scriptedTestScript.test-support";

/*
 * Test support for workflow agent steps through the real Work runtime: a
 * loopback provider that keeps its own log of every request in the test
 * process, outside the host, and a host that boots on one data directory
 * as many times as a test restarts it, with the workflow engine attached
 * at the host's own startup point. The engine's policy and activations are
 * the state machine's test stand-ins; Work, its journal, its tools and the
 * provider path are real.
 */

export const FIXTURE_MODEL = "workflow-fixture:latest";

/** One `/api/chat` request the provider received, as the provider saw it. */
export interface FixtureRequest {
  readonly ordinal: number;
  /** Every user message's text, in order. */
  readonly userMessages: ReadonlyArray<string>;
  /** The names of the tools the request offered. */
  readonly tools: ReadonlyArray<string>;
  /** The answers of the tools the turn called so far, oldest first; empty on a turn's first request. */
  readonly toolResults: ReadonlyArray<string>;
}

export type FixtureReply =
  | { readonly kind: "text"; readonly text: string }
  /** A reply written piece by piece, each sent when the test hands it over. */
  | { readonly kind: "stream"; readonly pieces: AsyncIterable<string> }
  | { readonly kind: "tool"; readonly name: string; readonly arguments: Record<string, unknown> }
  /** Holds the response until the test releases it, or the provider closes. */
  | { readonly kind: "hold"; readonly release: Promise<FixtureReply> };

export type FixtureResponder = (request: FixtureRequest) => FixtureReply | Promise<FixtureReply>;

export interface FixtureProvider {
  readonly baseUrl: string;
  readonly requests: ReadonlyArray<FixtureRequest>;
  readonly errors: ReadonlyArray<unknown>;
  respond: FixtureResponder;
  /** Requests whose user messages carry `marker`: the provider's count for one prompt. */
  readonly requestsMarked: (marker: string) => ReadonlyArray<FixtureRequest>;
  /**
   * A crash: every request still open never gets an answer, even one the test
   * releases later, so the stopped host's turns never end on a closed journal.
   */
  readonly abandonOpen: () => void;
  readonly close: () => Promise<void>;
}

/** The final text reply by default; a test replaces `respond` to script a turn. */
export async function startFixtureProvider(): Promise<FixtureProvider> {
  const requests: FixtureRequest[] = [];
  const errors: unknown[] = [];
  const open = new Set<ServerResponse>();
  const abandoned = new Set<ServerResponse>();
  const provider: FixtureProvider = {
    baseUrl: "",
    requests,
    errors,
    respond: () => ({ kind: "text", text: "Done." }),
    requestsMarked: (marker) =>
      requests.filter((request) => request.userMessages.some((text) => text.includes(marker))),
    abandonOpen: () => {
      for (const response of open) abandoned.add(response);
      open.clear();
    },
    close: async () => undefined,
  };
  const server = createServer(async (request, response) => {
    const json = (data: unknown) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(data));
    };
    try {
      if (request.method === "GET" && request.url === "/api/version") {
        return json({ version: "0.1.0" });
      }
      if (request.method === "GET" && request.url === "/api/tags") {
        return json({ models: [{ name: FIXTURE_MODEL, model: FIXTURE_MODEL }] });
      }
      if (request.method === "POST" && request.url === "/api/show") {
        request.resume();
        return json({
          capabilities: ["completion", "tools"],
          model_info: { "test.context_length": 65536 },
        });
      }
      if (request.method === "POST" && request.url === "/api/chat") {
        const body = JSON.parse(await text(request)) as {
          readonly messages: ReadonlyArray<{ readonly role: string; readonly content?: string }>;
          readonly tools?: ReadonlyArray<{ readonly function?: { readonly name?: string } }>;
        };
        const userMessages = body.messages
          .filter(({ role }) => role === "user")
          .map(({ content }) => content ?? "");
        let reply: FixtureReply;
        if (userMessages.some((content) => content.includes(OCTANT_CAPABILITY_ECHO_TOOL_NAME))) {
          reply = {
            kind: "tool",
            name: OCTANT_CAPABILITY_ECHO_TOOL_NAME,
            arguments: { echo: "ready" },
          };
        } else {
          const logged: FixtureRequest = {
            ordinal: requests.length + 1,
            userMessages,
            tools: (body.tools ?? []).flatMap((tool) =>
              tool.function?.name === undefined ? [] : [tool.function.name],
            ),
            toolResults: body.messages
              .filter(({ role }) => role === "tool")
              .map(({ content }) => content ?? ""),
          };
          requests.push(logged);
          open.add(response);
          reply = await provider.respond(logged);
          while (reply.kind === "hold") reply = await reply.release;
          if (abandoned.has(response)) return;
          open.delete(response);
        }
        if (reply.kind === "stream") {
          response.setHeader("content-type", "application/x-ndjson");
          const line = (content: string, done: boolean) =>
            `${JSON.stringify({
              model: FIXTURE_MODEL,
              message: { role: "assistant", content },
              done,
              ...(done ? { done_reason: "stop" } : {}),
            })}\n`;
          for await (const piece of reply.pieces) response.write(line(piece, false));
          response.end(line("", true));
          return;
        }
        const message =
          reply.kind === "text"
            ? { role: "assistant", content: reply.text }
            : {
                role: "assistant",
                content: "",
                tool_calls: [{ function: { name: reply.name, arguments: reply.arguments } }],
              };
        response.setHeader("content-type", "application/x-ndjson");
        response.end(
          `${JSON.stringify({ model: FIXTURE_MODEL, message, done: true, done_reason: "stop" })}\n`,
        );
        return;
      }
      response.writeHead(404).end();
    } catch (error) {
      errors.push(error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("The fixture provider did not bind to loopback.");
  }
  return Object.assign(provider, {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      for (const response of open) response.destroy();
      if (abandoned.size === 0) {
        const closed = once(server, "close");
        server.close();
        server.closeAllConnections();
        await closed;
        return;
      }
      // A stopped host still waits on these; ending them would end its turns
      // on a closed journal. They stay open, unreferenced, until the process ends.
      for (const response of abandoned) response.socket?.unref();
      server.close();
      server.closeIdleConnections();
      server.unref();
    },
  });
}

/** A reply that submits `value` through `octant_submit_output`. */
export function submitOutput(value: unknown): FixtureReply {
  return { kind: "tool", name: "octant_submit_output", arguments: { json: JSON.stringify(value) } };
}

/** A hold the test releases with the reply it chooses. */
export function heldReply(): {
  readonly reply: FixtureReply;
  readonly release: (reply: FixtureReply) => void;
} {
  let release: (reply: FixtureReply) => void = () => undefined;
  const promise = new Promise<FixtureReply>((resolve) => {
    release = resolve;
  });
  return { reply: { kind: "hold", release: promise }, release: (reply) => release(reply) };
}

// ---------------------------------------------------------------------------
// The host

const HOST_URL = "http://127.0.0.1:13773";
const DIGEST = `sha256:${"0".repeat(64)}`;

/** The engine one boot attached, over that boot's journal and Work. */
export interface RealWorkflowEngine {
  readonly host: ScriptedWorkflowHost;
  readonly store: ScriptedWorkflowEventStore;
  readonly ownership: ScriptedWorkflowOwnership;
  readonly driver: ScriptedWorkflowRunDriver;
  readonly activations: FakeActivations;
  /** Real worker processes, when the host was given them; `activations` is then unused. */
  readonly workers?: ScriptedWorkflowActivations;
  readonly policy: ScriptedWorkflowPolicy;
}

export interface RealWorkflowBoot {
  readonly engine: RealWorkflowEngine;
  readonly persistence: PersistenceService;
  /** Host start's workflow recovery, which runs after the restart continuation paths. */
  readonly recovered: Promise<void>;
  /** Host routes, as the desktop window this boot registered. */
  readonly json: (path: string, method: "GET" | "POST", body?: unknown) => Promise<unknown>;
  /** A host route with any method, body and headers, as the desktop window this boot registered. */
  readonly windowFetch: (
    path: string,
    init: {
      readonly method: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly body?: string;
    },
  ) => Promise<Response>;
  /** Stops the host through its scope, as a restart would; nothing in flight is drained. */
  readonly stop: () => Promise<void>;
}

/**
 * One folder Project, one fixture provider and one data directory, kept across
 * boots. `boot()` starts the host; a test stops it and boots again to restart.
 */
export class RealWorkflowHost {
  readonly policy = new ScriptedTestPolicy();
  readonly provider: FixtureProvider;
  readonly directory: string;
  readonly projectId = randomUUID();
  readonly providerInstanceId = randomUUID();
  readonly windowId = randomUUID();
  /** Called in order to log each step the host takes at startup, for the startup-order test. */
  readonly startupLog: string[] = [];
  /** How long a purge waits for runs to go quiet; the engine's own bound when unset. */
  quiesceTimeoutMs: number | undefined;
  /**
   * Opt in before `start()`: the engine runs the real policy and the real
   * live-fact reader over this host's own Project, provider and device records,
   * and every Enable records the facts as read from them. The test policy's
   * switch and limits still apply, as the person's settings would.
   */
  realPolicy = false;
  /** Folders of the Projects a test adds beside the first, by Project id, for the workflow service's file reads. */
  readonly otherProjectRoots = new Map<string, string>();
  /** Owner devices the host honors as its person, as the hub and a spoke's owner lists would. */
  readonly ownerDevices = new Set<string>();
  /**
   * Opt in before the first `start()`: the host also has a checkout Project over a
   * fresh Git repository with one commit, whose turns run on the same fixture
   * provider and model.
   */
  codeProject = false;
  readonly checkoutProjectId = randomUUID();
  /**
   * What each ingestion record a Work or Code adapter asked for answered, in
   * order. The host records them as the engine does: through its own store,
   * only while every other fence condition holds, and the fence reads the
   * same records.
   */
  readonly ingestionLog: Array<{
    readonly threadId: string;
    readonly answer: ScriptedWorkflowIngestionRecord;
  }> = [];
  /**
   * Wraps the Code receiver each boot hands the engine. A test that must land
   * a change at one of Code's barriers holds or observes it here; the host's
   * own Code is untouched.
   */
  wrapCode: ((code: ScriptedWorkflowCodeReceiver) => ScriptedWorkflowCodeReceiver) | undefined;
  /**
   * Test seams at Code's barriers. Each runs once, the next time Code reaches
   * it, inside the call Code makes there: a change it commits lands exactly
   * on that side of the barrier. None is production configuration.
   */
  readonly codeBarriers: CodeBarriers = {};
  /**
   * How far ahead of the wall clock the workflow's own clock runs. A test
   * moves it to reach a retry the driver times from a journaled record,
   * without waiting for it.
   */
  clockOffsetMs = 0;
  /** A controlled wall clock shared by a test's workflow engine and routine scheduler. */
  clock: (() => string) | undefined;
  /** Real command execution for fixtures that supply a process port. */
  commands: ScriptedWorkflowCommandPort | undefined;
  /**
   * Opt in before `start()`: runs execute their scripts in real worker
   * processes, and the service describes files through the same launcher.
   */
  workers: TestWorkers | undefined;
  pullRequests: ScriptedWorkflowPullRequestPort | undefined;
  #sources: ScriptedWorkflowAuthorityFactSources | undefined;
  #toolService: RealWorkflowService | undefined;
  /** Fires when the host closes, as a paired device's connection would. */
  readonly #deviceSessions = new AbortController();
  #dispatch: ((request: Request) => Promise<Response | undefined>) | undefined;
  #windowRequest:
    | ((
        path: string,
        init: {
          readonly method: "POST" | "PUT";
          readonly headers?: Record<string, string>;
          readonly body: string;
        },
      ) => Promise<unknown>)
    | undefined;
  #boot: RealWorkflowBoot | undefined;
  #setUp = false;
  #uuidCounter = 0;

  private constructor(directory: string, provider: FixtureProvider) {
    this.directory = directory;
    this.provider = provider;
  }

  static async create(): Promise<RealWorkflowHost> {
    const directory = await mkdtemp(join(tmpdir(), "octant-workflow-real-"));
    await mkdir(join(directory, "project"));
    return new RealWorkflowHost(directory, await startFixtureProvider());
  }

  get boot(): RealWorkflowBoot {
    if (this.#boot === undefined) throw new Error("The host is not running.");
    return this.#boot;
  }

  get engine(): RealWorkflowEngine {
    return this.boot.engine;
  }

  /** Starts the host on this directory; the first boot also creates the Project and provider. */
  async start(): Promise<RealWorkflowBoot> {
    if (this.#boot !== undefined) throw new Error("The host is already running.");
    const desktopSecret = randomBytes(32).toString("base64url");
    const capability = randomBytes(32).toString("base64url");
    const rendererIdentity = randomBytes(32).toString("base64url");
    let dispatch: ServeOptions["fetch"] | undefined;
    let engine: RealWorkflowEngine | undefined;
    let persistence: PersistenceService | undefined;
    let recoveredResolve: () => void = () => undefined;
    let recoveredReject: (error: unknown) => void = () => undefined;
    const recovered = new Promise<void>((resolve, reject) => {
      recoveredResolve = resolve;
      recoveredReject = reject;
    });
    // A test that crashes the host during recovery never awaits this one.
    recovered.catch(() => undefined);
    let stopSignal: () => void = () => undefined;
    const stopped = new Promise<void>((resolve) => {
      stopSignal = resolve;
    });
    let readyResolve: () => void = () => undefined;
    let readyReject: (error: unknown) => void = () => undefined;
    const ready = new Promise<void>((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    const base = this.policy;
    const uuid = () =>
      deterministicUuid(`real-workflow-uuid:${this.directory}:${(this.#uuidCounter += 1)}`);
    const attach = (host: ScriptedWorkflowHost) => {
      const store = new ScriptedWorkflowEventStore({
        journal: host.journal,
        projection: host.projection,
        clock: () => this.clock?.() ?? new Date(Date.now() + this.clockOffsetMs).toISOString(),
      });
      // The state machine's test policy, with the predecessor rule read from
      // Work's own turns or Code's operations, by the stopped claim's mode.
      const workPredecessorHolds = scriptedWorkflowWorkPredecessorHolds(host.work);
      const received = host.code === undefined ? undefined : this.#withBarriers(host.code);
      const code = received === undefined ? undefined : (this.wrapCode?.(received) ?? received);
      const codePredecessorHolds =
        code === undefined
          ? undefined
          : scriptedWorkflowCodePredecessorHolds(code, (run, seq) => {
              const snapshot = store.projection.approvedSnapshotOf(run);
              const model = agentRequest(run, seq)?.model;
              return (
                (model === undefined ? undefined : snapshot?.models[model]) ??
                snapshot?.defaultModel
              );
            });
      const predecessorHolds: NonNullable<ScriptedWorkflowPolicy["predecessorHolds"]> = (
        run,
        claim,
        phase,
      ) =>
        stoppedClaim(run, claim)?.identity.mode === "code"
          ? (codePredecessorHolds?.(run, claim, phase) ?? false)
          : workPredecessorHolds(run, claim, phase);
      if (persistence === undefined) throw new Error("The host has no persistence yet.");
      const ingestions = new ExternalContentIngestionStore({
        journal: host.journal,
        connection: persistence.connection,
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
        actor: decodeEventActor({ kind: "system", actorId: randomUUID() }),
      });
      const outsideContent = createScriptedWorkflowOutsideContent({
        connection: persistence.connection,
        journal: host.journal,
        record: (input) => ingestions.record(input),
      });
      const ingestionRecorded = scriptedWorkflowReceiptRecorded(store, outsideContent);
      const sources = this.realPolicy ? this.#factSources(host, persistence) : undefined;
      this.#sources = sources;
      const refusesUnattended = (providerInstanceId: string) =>
        personalSignInRefusals(
          persistence?.readProviderInstance(decodeProviderInstanceId(providerInstanceId)),
        )?.refusesUnattendedRuns !== undefined;
      const policy: ScriptedWorkflowPolicy =
        sources === undefined
          ? {
              ...base,
              predecessorHolds: (run, claim, phase) =>
                base.predecessor && predecessorHolds(run, claim, phase),
              ingestionRecorded,
            }
          : createScriptedWorkflowPolicy({
              settings: () => ({
                switchedOn: base.on,
                resumeAtResetByDefault: base.resumeAtReset,
                limits: {
                  activeRuns: base.activeRuns,
                  stepsPerRun: base.stepsPerRun,
                  stepsMaximum: base.stepsMaximum,
                  agentTurnsPerRun: base.agentTurnsPerRun,
                  agentTurnsMaximum: base.agentTurnsMaximum,
                  scriptSeconds: 30,
                },
              }),
              facts: createScriptedWorkflowLiveFacts({ ...sources, store }),
              store,
              platformSupported: () => true,
              providerRefusesUnattended: refusesUnattended,
              predecessorHolds: (run, claim, phase) =>
                base.predecessor && predecessorHolds(run, claim, phase),
              ingestionRecorded,
            });
      const ownership = new ScriptedWorkflowOwnership({ store, policy });
      const activations = new FakeActivations();
      const workers = this.workers?.workers(store);
      let driver: ScriptedWorkflowRunDriver | undefined;
      const admitOutput = (claim: ScriptedWorkflowClaimRef, value: unknown) =>
        driver === undefined ? "not-recorded" : driver.admitOutput(claim, value);
      const recorder = scriptedWorkflowReceiptRecorder(ownership, outsideContent);
      const recordIngestion = (
        threadId: string,
        claim: ScriptedWorkflowClaimRef,
        threadBusy?: () => boolean,
      ) => {
        const answer = recorder(threadId, claim, threadBusy);
        this.ingestionLog.push({ threadId, answer });
        return answer;
      };
      const launch = createScriptedWorkflowLaunchPort({
        work: createScriptedWorkflowWorkLaunchPort({
          store,
          ownership,
          outputs: host.structuredOutputs,
          work: host.work,
          admitOutput,
          recordIngestion,
        }),
        ...(code === undefined
          ? {}
          : {
              code: createScriptedWorkflowCodeLaunchPort({
                store,
                ownership,
                outputs: host.structuredOutputs,
                code,
                admitOutput,
                recordIngestion,
              }),
            }),
        modeOf: (projectId) => {
          const type = persistence?.readProject(decodeProjectId(projectId))?.type;
          return type === "work" || type === "code" ? type : undefined;
        },
      });
      driver = new ScriptedWorkflowRunDriver({
        store,
        ownership,
        policy,
        launch,
        ...(this.pullRequests === undefined ? {} : { pullRequests: this.pullRequests }),
        ...(this.commands === undefined ? {} : { commands: this.commands }),
        activations: workers ?? activations,
        uuid,
        outsideContent,
        approval:
          sources === undefined
            ? (run) => {
                const approved = this.#approvedFacts(run.started.runLevel, { kind: "local-user" });
                return {
                  status: "approved" as const,
                  snapshot: approved.snapshot,
                  factsDigest: approved.factsDigest,
                  approvalDigest: DIGEST,
                };
              }
            : createScriptedWorkflowApproval({
                sources,
                store,
                providerRefusesUnattended: refusesUnattended,
                platformSupported: () => true,
              }),
        childApproval:
          sources === undefined
            ? (request) => {
                const approved = this.#approvedFacts(request.level, { kind: "local-user" });
                return {
                  status: "approved" as const,
                  snapshot: approved.snapshot,
                  factsDigest: approved.factsDigest,
                  approvalDigest: DIGEST,
                };
              }
            : createScriptedWorkflowChildApproval({
                sources,
                store,
                providerRefusesUnattended: refusesUnattended,
                platformSupported: () => true,
              }),
        ...(this.quiesceTimeoutMs === undefined ? {} : { quiesceTimeoutMs: this.quiesceTimeoutMs }),
      });
      workers?.attach(driver);
      engine = {
        host,
        store,
        ownership,
        driver,
        activations,
        ...(workers === undefined ? {} : { workers }),
        policy,
      };
      const woken = driver;
      const unsubscribeWork = wakeScriptedWorkflowRunsOnFolderTurns({
        journal: host.journal,
        projection: host.projection,
        wake: (runId) => void woken.recover(runId).catch(() => undefined),
      });
      const unsubscribeCode = wakeScriptedWorkflowRunsOnCodeOperations({
        journal: host.journal,
        projection: host.projection,
        wake: (runId) => void woken.recover(runId).catch(() => undefined),
      });
      const unsubscribe = () => {
        unsubscribeWork();
        unsubscribeCode();
        if (this.commands !== undefined) woken.close();
        void workers?.stopAll();
      };
      this.startupLog.push("workflow-attached");
      const quiescing = driver;
      // The service needs the definitions service, which is built only once the
      // host is running, so the server's tool source reads it on its first call.
      // It also needs the real fact sources, so a host on the fake policy offers
      // no tool, as a host with the engine detached would.
      const toolService = () => this.toolService.service;
      return {
        ...(this.realPolicy
          ? {
              tools: {
                get service() {
                  return toolService();
                },
                switchedOn: () => base.on,
                platformSupported: () => true,
              },
            }
          : {}),
        stop: unsubscribe,
        quiesce: (scope: ScriptedWorkflowErasureScope) => quiescing.quiesce(scope),
        recover: async () => {
          this.startupLog.push("workflow-recovery");
          try {
            await driver?.recoverAll();
            await driver?.idle();
            recoveredResolve();
          } catch (error) {
            recoveredReject(error);
            throw error;
          }
        },
      };
    };
    const done = Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          persistence = yield* Persistence;
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: desktopSecret,
            serve: ({ fetch }) => {
              dispatch = fetch;
              return { url: new URL(HOST_URL), stop: () => undefined };
            },
            scriptedWorkflows: attach,
          });
          readyResolve();
          yield* Effect.promise(() => stopped);
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: this.directory }))),
    ).catch((error: unknown) => {
      readyReject(error);
      throw error;
    });
    await ready;
    const request = (
      path: string,
      method: "GET" | "POST" | "PUT",
      body?: unknown,
      raw?: { readonly headers?: Record<string, string>; readonly body: string },
    ) => {
      if (dispatch === undefined) throw new Error("The test host has not started.");
      return dispatch(
        new Request(`${HOST_URL}${path}`, {
          method,
          headers: {
            "content-type": "application/json",
            ...raw?.headers,
            ...(path.startsWith("/api/desktop/")
              ? { "x-octant-desktop-secret": desktopSecret }
              : {
                  "x-octant-window-capability": capability,
                  "x-octant-renderer-identity": rendererIdentity,
                }),
          },
          ...(raw !== undefined
            ? { body: raw.body }
            : body === undefined
              ? {}
              : { body: JSON.stringify(body) }),
        }),
      );
    };
    this.#dispatch = (request) => {
      if (dispatch === undefined) throw new Error("The test host has not started.");
      return Promise.resolve(dispatch(request));
    };
    this.#windowRequest = async (path, init) => {
      const response = await request(path, init.method, undefined, init);
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(result)}`);
      return result;
    };
    const json = async (path: string, method: "GET" | "POST", body?: unknown) => {
      const response = await request(path, method, body);
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(result)}`);
      return result;
    };
    const registration = await request("/api/desktop/window-authorities", "POST", {
      windowId: this.windowId,
      capability,
      rendererIdentity,
    });
    if (registration.status !== 204) throw new Error("The test window was not registered.");
    if (engine === undefined || persistence === undefined) {
      throw new Error("The host started without attaching the workflow engine.");
    }
    const windowFetch: RealWorkflowBoot["windowFetch"] = async (path, init) => {
      if (dispatch === undefined) throw new Error("The test host has not started.");
      return await dispatch(
        new Request(`${HOST_URL}${path}`, {
          method: init.method,
          headers: {
            ...init.headers,
            "x-octant-window-capability": capability,
            "x-octant-renderer-identity": rendererIdentity,
          },
          ...(init.body === undefined ? {} : { body: init.body }),
        }),
      );
    };
    const boot: RealWorkflowBoot = {
      engine,
      persistence,
      recovered,
      json,
      windowFetch,
      stop: async () => {
        stopSignal();
        await done;
        this.#boot = undefined;
        this.#toolService = undefined;
        this.#dispatch = undefined;
        this.#windowRequest = undefined;
      },
    };
    this.#boot = boot;
    if (!this.#setUp) {
      await this.#setUpProject(json);
      this.#setUp = true;
    }
    if (this.realPolicy) {
      // Discovery records the provider's catalog when the person, or a turn, first checks it.
      await json("/api/providers/commands", "POST", {
        kind: "probe-provider",
        instanceId: this.providerInstanceId,
      });
      await this.#awaitCatalog(persistence);
    }
    return boot;
  }

  /** Stops the running host and boots it again on the same directory. */
  async restart(): Promise<RealWorkflowBoot> {
    // As in a crash, nothing the stopped host was waiting on ever answers it.
    this.provider.abandonOpen();
    await this.boot.stop();
    return this.start();
  }

  async close(): Promise<void> {
    this.#deviceSessions.abort();
    try {
      if (this.#boot !== undefined) await this.#boot.stop();
    } finally {
      try {
        await this.provider.close();
      } finally {
        await rm(this.directory, { recursive: true, force: true });
      }
    }
  }

  async #setUpProject(
    json: (path: string, method: "GET" | "POST", body?: unknown) => Promise<unknown>,
  ): Promise<void> {
    const receipt = await json("/api/desktop/project-binding-receipts", "POST", {
      windowId: this.windowId,
      projectType: "work",
      path: join(this.directory, "project"),
    });
    if (typeof receipt !== "object" || receipt === null || !("receiptId" in receipt)) {
      throw new Error("The Project binding receipt is unavailable.");
    }
    const created = decodeProjectCommandResult(
      await json("/api/projects/commands", "POST", {
        kind: PROJECT_CREATION.createFolder,
        projectId: this.projectId,
        expectedVersion: 0,
        hostId: LOCAL_HOST_ID,
        name: "Workflow test",
        receiptId: decodeBindingReceiptId(receipt.receiptId),
      }),
    );
    if (created.kind !== PROJECT_CREATION.folderCreated)
      throw new Error("Folder Project creation failed.");
    if (this.codeProject) await this.#setUpCodeProject(json);
    await json("/api/providers/commands", "POST", {
      kind: "create-ollama-provider",
      instanceId: this.providerInstanceId,
      expectedVersion: 0,
      displayName: "Loopback fixture",
      configuration: { kind: "ollama-native-http", baseUrl: this.provider.baseUrl },
    });
  }

  #barrier<Name extends keyof CodeBarriers>(name: Name): CodeBarriers[Name] {
    const hook = this.codeBarriers[name];
    delete this.codeBarriers[name];
    return hook;
  }

  /** The host's own Code receiver with the test's barrier seams around Code's calls. */
  #withBarriers(code: ScriptedWorkflowCodeReceiver): ScriptedWorkflowCodeReceiver {
    return {
      ...code,
      createThread: (creation, options) =>
        code.createThread(creation, {
          ...options,
          onCreationBoundary: () => {
            this.#barrier("beforeCreationBoundary")?.();
            options.onCreationBoundary();
            this.#barrier("afterCreationBoundary")?.();
          },
        }),
      stageEvidence: async (threadId, prompt) => {
        await this.#barrier("beforeSend")?.();
        return code.stageEvidence(threadId, prompt);
      },
      startTurn: (command, options) => {
        const acceptanceCurrent = options.acceptanceCurrent;
        return code.startTurn(
          command,
          acceptanceCurrent === undefined
            ? options
            : {
                ...options,
                acceptanceCurrent: () => {
                  this.#barrier("beforeAcceptance")?.();
                  return acceptanceCurrent();
                },
              },
        );
      },
    };
  }

  /** Enables a workflow on the checkout Project and starts a run whose one agent step is `marker`'s brief. */
  async startCodeStep(
    marker: string,
    options: Readonly<Record<string, unknown>> = {},
    level: ScriptedWorkflowLevel = "auto",
  ): Promise<{ readonly definitionId: string; readonly runId: string }> {
    const definitionId = this.enable(
      "code-step",
      level,
      { kind: "local-user" },
      this.checkoutProjectId,
    );
    const runId = await this.startRun(definitionId);
    this.script(runId).agent("code-step", { brief: `${marker} Label the report.`, ...options });
    return { definitionId, runId };
  }

  /** The Code identity of a step attempt's claim, by its index. */
  codeClaim(
    runId: string,
    index = 0,
    seq = 1,
  ): { readonly operationId: string; readonly sessionId: string } {
    const claim = this.engine.store.readRun(runId)?.steps[seq - 1]?.attempts.at(-1)?.claims[index];
    if (claim?.identity.mode !== "code") throw new Error("the step has no Code claim");
    return { operationId: claim.identity.operationId, sessionId: claim.identity.sessionId };
  }

  /** The worktrees Git lists for the Code repository besides the repository's own folder. */
  async codeWorktrees(): Promise<ReadonlyArray<string>> {
    const listed = await git("-C", this.codeRoot, "worktree", "list", "--porcelain");
    return listed
      .split("\n\n")
      .slice(1)
      .filter((entry) => !entry.split("\n").some((line) => line.startsWith("prunable")))
      .flatMap((entry) => {
        const line = entry.split("\n").find((candidate) => candidate.startsWith("worktree "));
        return line === undefined ? [] : [line.slice("worktree ".length)];
      });
  }

  /** A Code operation's events, in journal order, read straight from the journal. */
  codeOperationEvents(operationId: string): ReadonlyArray<Readonly<Record<string, unknown>>> {
    return this.engine.host.journal
      .replayAggregate({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        aggregateId: operationId,
        afterVersion: 0,
        limit: 1_000,
      })
      .map((envelope) => {
        const payload = envelope.payload;
        const event =
          typeof payload === "object" && payload !== null && "event" in payload
            ? payload.event
            : undefined;
        return typeof event === "object" && event !== null
          ? Object.fromEntries(Object.entries(event))
          : { kind: envelope.eventName };
      });
  }

  /** The kinds of a Code operation's events, in journal order. */
  codeOperationRecords(operationId: string): ReadonlyArray<string> {
    return this.codeOperationEvents(operationId).map((event) => String(event["kind"]));
  }

  /** The checkout Project's repository: one commit on `main`, no remote. */
  get codeRoot(): string {
    return join(this.directory, "repository");
  }

  async #setUpCodeProject(
    json: (path: string, method: "GET" | "POST", body?: unknown) => Promise<unknown>,
  ): Promise<void> {
    await mkdir(this.codeRoot);
    await git("init", "-b", "main", this.codeRoot);
    await writeFile(join(this.codeRoot, "README.md"), "Workflow test repository\n");
    await git("-C", this.codeRoot, "add", "README.md");
    await git(
      "-C",
      this.codeRoot,
      "-c",
      "user.name=Workflow test",
      "-c",
      "user.email=workflow-test@octant.invalid",
      "commit",
      "-m",
      "Start",
    );
    const receipt = await json("/api/desktop/project-binding-receipts", "POST", {
      windowId: this.windowId,
      projectType: "code",
      path: this.codeRoot,
    });
    if (typeof receipt !== "object" || receipt === null || !("receiptId" in receipt)) {
      throw new Error("The checkout Project binding receipt is unavailable.");
    }
    const created = decodeProjectCommandResult(
      await json("/api/projects/commands", "POST", {
        kind: PROJECT_CREATION.createCheckout,
        projectId: this.checkoutProjectId,
        expectedVersion: 0,
        hostId: LOCAL_HOST_ID,
        name: "Workflow Code test",
        receiptId: decodeBindingReceiptId(receipt.receiptId),
      }),
    );
    if (created.kind !== PROJECT_CREATION.checkoutCreated)
      throw new Error("Checkout Project creation failed.");
  }

  /** Enables a workflow at `level` on the fixture model; returns its definition id. */
  enable(
    name = "triage",
    level: ScriptedWorkflowLevel = "auto",
    principal: ScriptedWorkflowPrincipal = { kind: "local-user" },
    projectId: string = this.projectId,
  ): string {
    const approved = this.#approvedFacts(level, principal, projectId);
    const store = this.engine.store;
    const definitionId =
      store.projection.definitionIdByName(projectId, name) ??
      deterministicUuid(`scripted-workflow-definition:${projectId}:${name}`);
    const prior = store.projection.definition(definitionId);
    store.append(SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE, definitionId, prior?.version ?? 0, [
      {
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.definitionEnabled,
        payload: {
          definitionId,
          projectId,
          name,
          revisionId: deterministicUuid(`revision:${name}:${prior?.version ?? 0}`),
          sourceDigest: DIGEST,
          source: "export default workflow({ run: async () => null })",
          declaration: { concurrency: 1 },
          declarationDigest: digestOfArgs({ concurrency: 1 }),
          snapshot: approved.snapshot,
          factsDigest: approved.factsDigest,
          approvalDigest: DIGEST,
          // The first Enable is epoch 1; a later one keeps the epoch Disable raised.
          authorizationEpoch: prior?.epoch ?? 1,
          principal,
        },
      },
    ]);
    return definitionId;
  }

  /**
   * The snapshot an approval records: the facts as the real reader reads them
   * from this host's records when the real policy is on, else the test policy's
   * stand-in.
   */
  #approvedFacts(
    level: ScriptedWorkflowLevel,
    principal: ScriptedWorkflowPrincipal,
    projectId: string = this.projectId,
  ) {
    const snapshot = snapshotFor(level, this.providerInstanceId);
    if (this.#sources === undefined) return { snapshot, factsDigest: DIGEST };
    const read = readScriptedWorkflowAuthorityFacts(this.#sources, {
      projectId,
      principal,
      level,
      snapshot,
    });
    if (read.status !== "read") throw new Error(`facts unreadable: ${read.source}`);
    const factsDigest = scriptedWorkflowFactsDigest(read.facts);
    if (factsDigest === undefined) throw new Error("facts are not JSON data");
    return { snapshot: { ...snapshot, facts: { ...read.facts } }, factsDigest };
  }

  /** The real reader needs the provider's catalog to list the fixture model, as discovery records it. */
  async #awaitCatalog(persistence: PersistenceService): Promise<void> {
    const instanceId = decodeProviderInstanceId(this.providerInstanceId);
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const models = persistence.readProviderCatalog?.(instanceId)?.models ?? [];
      if (models.some(({ id }) => String(id) === FIXTURE_MODEL)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("The fixture provider's catalog never listed the model.");
  }

  /** The sources the real reader reads, for a test that builds a reader of its own. */
  get factSources(): ScriptedWorkflowAuthorityFactSources {
    if (this.#sources === undefined) throw new Error("The real policy is not on.");
    return this.#sources;
  }

  #factSources(
    host: ScriptedWorkflowHost,
    persistence: PersistenceService | undefined,
  ): ScriptedWorkflowAuthorityFactSources {
    if (persistence === undefined) throw new Error("The host has no persistence yet.");
    const connection = persistence.connection;
    return {
      hostId: () => String(LOCAL_HOST_ID),
      readProject: (projectId) => persistence.readProject(decodeProjectId(projectId)),
      readProviderInstance: (providerInstanceId) =>
        persistence.readProviderInstance(decodeProviderInstanceId(providerInstanceId)),
      offeredModelIds: (providerInstanceId) =>
        persistence
          .readProviderCatalog?.(decodeProviderInstanceId(providerInstanceId))
          ?.models.map(({ id }) => String(id)),
      device: {
        registrationCurrent: (deviceId) =>
          isDeviceRegistrationCurrent(readDeviceRegistration(connection, deviceId), Date.now()),
        pairedByPerson: (deviceId) => readDeviceApprovedByPerson(connection, deviceId),
        accessLevel: (deviceId) => readDeviceAccessLevel(connection, deviceId),
        ownerDeviceActsAsPerson: (deviceId) => this.ownerDevices.has(deviceId),
      },
      readThread: (threadId) => host.work.readThread(threadId),
      ...(host.code === undefined
        ? {}
        : {
            readThreadWithCheckout: (threadId: string) => {
              const thread = host.code?.readThread(threadId);
              return thread === undefined
                ? undefined
                : {
                    access: folderThreadAccessOfPermissionMode(permissionModeOf(thread)),
                    providerInstanceId: String(thread.providerInstanceId),
                    modelId: String(thread.modelId),
                  };
            },
          }),
    };
  }

  /** Disable: a new epoch, so every run of the definition is Revoked. */
  disable(definitionId: string): void {
    const store = this.engine.store;
    const prior = store.projection.definition(definitionId);
    if (prior === undefined) throw new Error("not enabled");
    store.append(SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE, definitionId, prior.version, [
      {
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.definitionDisabled,
        payload: { definitionId, authorizationEpoch: prior.epoch + 1 },
      },
    ]);
  }

  /**
   * The workflow service over this boot's engine and the real device tables,
   * with a real `.octant/workflows` folder in the Project. Needs the real
   * policy: the service reads the same facts the fence does.
   */
  workflowService(options: Partial<ScriptedWorkflowServiceOptions> = {}): RealWorkflowService {
    return new RealWorkflowService(this, options);
  }

  /**
   * The service the host's own `octant_workflows` calls run on, and the one a
   * test enables definitions through so both see the same records. Built on
   * first use, over the running boot; a restart builds a new one.
   */
  get toolService(): RealWorkflowService {
    this.#toolService ??= new RealWorkflowService(this, {});
    return this.#toolService;
  }

  /** A request in the test window's own name, with its capability headers; answers the decoded body. */
  windowRequest(
    path: string,
    init: {
      readonly method: "POST" | "PUT";
      readonly headers?: Record<string, string>;
      readonly body: string;
    },
  ): Promise<unknown> {
    if (this.#windowRequest === undefined) throw new Error("The host is not running.");
    return this.#windowRequest(path, init);
  }

  /** Fires when the host closes, as a paired device's connection would. */
  get deviceSessionSignal(): AbortSignal {
    return this.#deviceSessions.signal;
  }

  /** Sends a request whose principal the caller bound, through the host's own dispatch. */
  async dispatchBound(request: Request): Promise<Response> {
    if (this.#dispatch === undefined) throw new Error("The host is not running.");
    const response = await this.#dispatch(request);
    if (response === undefined) throw new Error("The host did not answer the request.");
    return response;
  }

  /**
   * A folder thread the person creates in a window on the fixture provider, at
   * the access and Strict setting given; returns its id.
   */
  async createFolderThread(
    options: { readonly access?: "ask-first" | "auto-accept-edits" | "plan" | "full-access" } = {},
  ): Promise<string> {
    const bindingRevisionId = this.engine.host.work.bindingRevisionOf(this.projectId);
    if (bindingRevisionId === undefined) throw new Error("The Project has no binding revision.");
    const threadId = randomUUID();
    const created = await this.boot.json("/api/work/threads/commands", "POST", {
      kind: THREAD_COMMAND.folder.create,
      threadId,
      projectId: this.projectId,
      title: "Tool turn",
      providerInstanceId: this.providerInstanceId,
      modelId: FIXTURE_MODEL,
      hostId: LOCAL_HOST_ID,
      bindingRevisionId,
      workingDirectory: ".",
      access: options.access ?? "ask-first",
      strict: false,
    });
    if (
      typeof created !== "object" ||
      created === null ||
      !("kind" in created) ||
      created.kind !== "thread-created"
    ) {
      throw new Error(`The folder thread was not created: ${JSON.stringify(created)}`);
    }
    return threadId;
  }

  /**
   * Starts a folder turn on `threadId` under the scope given and returns its
   * request id. A window and a device go through the host's own routes, as a
   * person's composer and a paired phone do; the host's scope goes through the
   * Work service, which runs under the routine host scope.
   */
  async startFolderTurnAs(
    scope: "window" | "host" | { readonly device: string },
    threadId: string,
    prompt: string,
  ): Promise<string> {
    const work = this.engine.host.work;
    const thread = work.readThread(threadId);
    const bindingRevisionId = work.bindingRevisionOf(this.projectId);
    if (thread === undefined || bindingRevisionId === undefined)
      throw new Error("The thread is gone.");
    const requestId = randomUUID();
    const command = {
      kind: THREAD_COMMAND.folder.startTurn,
      requestId,
      threadId,
      turnId: randomUUID(),
      prompt,
      authority: {
        hostId: LOCAL_HOST_ID,
        projectId: this.projectId,
        bindingRevisionId,
        workingDirectory: ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: String(thread.providerInstanceId),
        modelId: String(thread.modelId),
      },
    };
    if (scope === "host") {
      const admission = await work.startTurn(command as never, {});
      if (admission.kind !== "accepted") throw new Error(`The host turn was ${admission.kind}.`);
      return requestId;
    }
    if (scope === "window") {
      const admission = await this.boot.json("/api/work/turns", "POST", command);
      if (
        typeof admission !== "object" ||
        admission === null ||
        !("kind" in admission) ||
        admission.kind !== "accepted"
      ) {
        throw new Error(`The window turn was refused: ${JSON.stringify(admission)}`);
      }
      return requestId;
    }
    const request = new Request(`${HOST_URL}/api/work/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(command),
    });
    bindPrincipalRouteContext(request, {
      principal: devicePrincipal(scope.device),
      scopeId: scope.device as never,
      // A device's turn stays admitted while its session's signal has not fired.
      abortSignal: this.#deviceSessions.signal,
    });
    const admission: unknown = await (await this.dispatchBound(request)).json();
    if (
      typeof admission !== "object" ||
      admission === null ||
      !("kind" in admission) ||
      admission.kind !== "accepted"
    ) {
      throw new Error(`The device turn was refused: ${JSON.stringify(admission)}`);
    }
    return requestId;
  }

  /** Starts and admits a run from the page; returns its id. */
  async startRun(definitionId: string, commandId = randomUUID()): Promise<string> {
    const started = this.engine.driver.startRun({
      definitionId,
      input: {},
      origin: "person",
      commandId,
      principal: { kind: "local-user" },
    });
    if (started.status !== "started") throw new Error(`start refused: ${started.reason}`);
    await this.engine.driver.idle();
    return started.runId;
  }

  /** A script for the run's current activation on this boot. */
  script(runId: string): ScriptedTestScript {
    const activationId = this.engine.activations.current(runId);
    if (activationId === undefined) throw new Error(`run ${runId} has no activation`);
    return new ScriptedTestScript(this.engine.driver, runId, activationId);
  }

  /** Recovers the run until it waits on something outside the driver. */
  async settle(runId: string): Promise<void> {
    await this.engine.driver.idle();
    await this.engine.driver.recover(runId);
    await this.engine.driver.idle();
  }

  /** The folder turn a claim's request id names, read from the host's Work projection. */
  turn(requestId: string): FolderTurnState | undefined {
    const read = this.engine.host.work.observeTurn(requestId);
    return read.status === "found" ? read.turn : undefined;
  }

  /** The run's event names in journal order. */
  names(runId: string): string[] {
    return this.engine.store.projection.runEvents(runId).map((event) => event.name);
  }
}

/** Hooks at Code's barriers; see `RealWorkflowHost.codeBarriers`. */
export interface CodeBarriers {
  /** Just before Code asks the claim's fence at its creation boundary. */
  beforeCreationBoundary?: () => void;
  /** Just after the fence answered current there, before the worktree is made. */
  afterCreationBoundary?: () => void;
  /** As the adapter stages the turn's prompt, before it hands the start to Code. */
  beforeSend?: () => Promise<void> | void;
  /** After Code's controller took the turn on, just before its final check at the result append. */
  beforeAcceptance?: () => void;
}

const execFileAsync = promisify(execFile);

/** Git with no system or global configuration, as the Code tests run it. */
export async function git(...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    },
  });
  return stdout.trim();
}

function snapshotFor(level: ScriptedWorkflowLevel, providerInstanceId: string) {
  return {
    level,
    defaultModel: { providerInstanceId, model: FIXTURE_MODEL },
    models: {},
    facts: { projectActive: true },
  };
}

/** A device's principal as a route would build it, admitted as the host's person unless said otherwise. */
export function devicePrincipal(
  deviceId: string,
  options: {
    readonly admittedBy?: "host-person" | "hub-roster";
    readonly accessLevel?: "approve-and-steer" | "read-only";
    readonly origin?: string;
  } = {},
): ClientPrincipal {
  return createRemoteDevicePrincipal({
    hostId: "local" as never,
    deviceId: deviceId as never,
    credentialGeneration: 1,
    origin: options.origin ?? "https://octant.invalid",
    protocolVersion: 1,
    capabilityDigest: "b".repeat(64),
    sessionId: randomUUID() as never,
    admittedBy: options.admittedBy ?? "host-person",
    ...(options.accessLevel === undefined ? {} : { accessLevel: options.accessLevel }),
  });
}

/** The service on a real host, with the file port, describe and Project hold the tests steer. */
export class RealWorkflowService {
  readonly service: ScriptedWorkflowService;
  readonly definitions: ScriptedWorkflowDefinitions;
  readonly describeCalls: string[] = [];
  /** Runs in the middle of a describe: a slow Enable in which the world can change. */
  duringDescribe: (() => void) | undefined;
  /** Projects the test window holds. */
  readonly held = new Set<string>();
  readonly choices: ScriptedWorkflowEnableChoices;
  readonly #host: RealWorkflowHost;
  #uuid = 0;

  constructor(host: RealWorkflowHost, options: Partial<ScriptedWorkflowServiceOptions>) {
    this.#host = host;
    this.held.add(host.projectId);
    this.choices = {
      level: "auto",
      defaultModel: { providerInstanceId: host.providerInstanceId, model: FIXTURE_MODEL },
      models: {},
    };
    const engine = host.engine;
    this.definitions = new ScriptedWorkflowDefinitions({
      store: engine.store,
      ownership: engine.ownership,
      projectRoot: (projectId) =>
        projectId === host.projectId
          ? join(host.directory, "project")
          : host.otherProjectRoots.get(projectId),
      describe: async (source, instanceId) => {
        this.describeCalls.push(source);
        this.duringDescribe?.();
        const launcher = host.workers?.launcher;
        return launcher === undefined
          ? { status: "described", declaration: { concurrency: 1 } }
          : describeScriptedWorkflow({ launcher, scriptSeconds: () => 30 }, source, instanceId);
      },
      switchedOn: () => host.policy.on,
      platformSupported: () => true,
      facts: host.factSources,
      providerRefusesUnattended: () => false,
      uuid: () => deterministicUuid(`real-service-uuid:${host.directory}:${(this.#uuid += 1)}`),
    });
    this.service = new ScriptedWorkflowService({
      store: engine.store,
      driver: engine.driver,
      definitions: this.definitions,
      facts: host.factSources,
      windowHoldsProject: (windowId, projectId) =>
        windowId === host.windowId && this.held.has(projectId),
      switchedOn: () => host.policy.on,
      ...options,
    });
  }

  get projectId(): string {
    return this.#host.projectId;
  }

  /** The person's window: it holds the Project unless `held` says otherwise. */
  get window(): ClientPrincipal {
    return { kind: "local-window", windowId: this.#host.windowId, capabilityGeneration: 0 };
  }

  async write(name: string, text: string, projectId: string = this.#host.projectId): Promise<void> {
    const root =
      projectId === this.#host.projectId
        ? join(this.#host.directory, "project")
        : this.#host.otherProjectRoots.get(projectId);
    if (root === undefined) throw new Error(`The host holds no folder for Project ${projectId}.`);
    const folder = join(root, ".octant", "workflows");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, `${name}.ts`), text);
  }

  /** Review then Enable, as the person's sheet does, by `principal`. */
  async enableAs(
    principal: ClientPrincipal,
    name = "triage",
    commandId: string = randomUUID(),
    projectId: string = this.#host.projectId,
  ): Promise<
    ScriptedWorkflowEnableOutcome | { readonly status: "refused"; readonly reason: string }
  > {
    const scripted =
      principal.kind === "local-window"
        ? ({ kind: "local-user" } as const)
        : ({ kind: "remote-device", deviceId: String(principal.deviceId) } as const);
    const review = await this.definitions.review(projectId, name, {
      principal: scripted,
      choices: this.choices,
    });
    if (
      review.status !== "reviewed" ||
      review.declaration.status !== "described" ||
      review.facts.status !== "read"
    ) {
      throw new Error("the sheet shows nothing to enable");
    }
    return this.service.enable(principal, {
      projectId,
      name,
      sourceDigest: review.file.digest,
      declarationDigest: review.declaration.digest,
      factsDigest: review.facts.factsDigest,
      choices: this.choices,
      commandId,
    });
  }
}

/** A device the host's person paired, current and at Full, as the device tables record it. */
export function pairDevice(host: RealWorkflowHost, deviceId: string): void {
  const connection = host.boot.persistence.connection;
  const now = new Date();
  connection
    .prepare(
      `INSERT INTO remote_device_projection (
        device_id, host_id, device_key_fingerprint, device_public_key, device_label,
        origin, protocol_floor, credential_generation, created_at, expires_at, last_seen_at, state
      ) VALUES (?, 'host', ?, 'key', 'Phone', 'https://phone.example', 1, 1, ?, ?, ?, 'active')`,
    )
    .run(
      deviceId,
      "b".repeat(64),
      now.toISOString(),
      new Date(now.getTime() + 86_400_000).toISOString(),
      now.toISOString(),
    );
  connection
    .prepare(
      `INSERT INTO remote_security_audit_projection (
        event_kind, host_id, device_id, protocol_version, credential_generation,
        source_class, result_category, reason_code, correlation_id, occurred_at
      ) VALUES ('device-approved', 'host', ?, 1, 1, 'loopback', 'accepted', 'user-approved', ?, ?)`,
    )
    .run(deviceId, randomUUID(), now.toISOString());
}

export function setDeviceLevel(host: RealWorkflowHost, deviceId: string, level: string): void {
  host.boot.persistence.connection
    .prepare(
      `INSERT INTO remote_device_access_level_projection (device_id, host_id, access_level, changed_at)
       VALUES (?, 'host', ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET access_level = excluded.access_level`,
    )
    .run(deviceId, level, new Date().toISOString());
}

export function revokeDevice(host: RealWorkflowHost, deviceId: string): void {
  host.boot.persistence.connection
    .prepare(
      "UPDATE remote_device_projection SET state = 'revoked', revoked_at = ?, revoked_reason = 'test' WHERE device_id = ?",
    )
    .run(new Date().toISOString(), deviceId);
}
