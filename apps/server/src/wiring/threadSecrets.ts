import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import {
  decodeBrowserThreadId,
  decodeThreadId,
  decodeWindowId,
  type ThreadWithCheckout,
  type WindowId,
  type ThreadWithFolderGrant,
  type ProviderInstanceId,
  type Thread,
} from "@octant/contracts";
import type { CredentialRequestReference } from "@octant/contracts/credential-request";
import type { ThreadSecretPurpose } from "@octant/contracts/thread-secrets";
import type { CredentialRequestResolution } from "@octant/contracts/credential-request";
import {
  OCTANT_CREDENTIAL_TOOL,
  OCTANT_REQUEST_SECRET_TOOL,
} from "@octant/contracts/credential-request";
import type {
  SecretStoreBrowseResult,
  SecretStoreBrowseStep,
} from "@octant/contracts/secret-stores";
import { isToolAllowedByAllowlist } from "@octant/domain";
import type { ProviderExecutionPolicy } from "@octant/contracts";
import type { DeviceAccessLevel } from "@octant/contracts/remote-access";
import type { NativeHarnessComposition } from "../harness/nativeHarnessComposition";
import type { AgentRunChildToolHost } from "../agentRun/agentRunChildTools";
import { hubActRefusal, type HubActScopePort } from "../hub/hubActScope";
import { isRoutineHostScope } from "../routineHostScope";
import type { ThreadMessageSentNow } from "../messageQueue/threadMessageQueueRoutes";
import type { DeclineReasonRecorder } from "./workRequestState";
import { readDeviceAccessLevel } from "../persistence/remoteAccessProjection";
import { readThreadExternalContentTaintVersion } from "../context/externalContentTaintProjection";
import { turnHoldsSandboxPolicy } from "../process/sandboxRuntimePolicy";
import { holdSecretValue } from "../process/secretRedaction";
import { makeThreadSecretCredentialBrokerClient } from "../providers/credentialBrokerClient";
import {
  RememberedThreadSecrets,
  threadSecretMemoryJournal,
} from "../threadSecrets/rememberedThreadSecrets";
import { createThreadSecretFiles } from "../threadSecrets/threadSecretFiles";
import {
  createPairedThreadSecretRoutes,
  createThreadSecretRoutes,
} from "../threadSecrets/threadSecretRoutes";
import {
  ThreadSecretService,
  type ThreadSecretAuthority,
  type ThreadSecretCaller,
  type ThreadSecretServiceOptions,
} from "../threadSecrets/threadSecretService";
import {
  WEBHOOK_SECRET_CONSUMER,
  type WebhookSecretCard,
} from "../automation/routineProposalTools";
import { threadSecretsJournal } from "../threadSecrets/threadSecretsJournal";
import {
  threadSecretOperations,
  type ThreadSecretOperations,
} from "../threadSecrets/threadSecretTools";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { ServerStart } from "./serverShape";

export type ThreadSecretsDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<
    AuthorityWiring,
    | "isPairedDeviceScope"
    | "isPairedDeviceSessionCurrent"
    | "isRestrictedDeviceScope"
    | "machineChangeFeed"
    | "onThreadArchived"
    | "onWaitingAsk"
    | "onWindowRevoked"
    | "processAuthorityTime"
    | "windowAuthorityStore"
  > &
  Pick<FoundationsWiring, "browserAuthority" | "folderThreadProjection"> & {
    readonly readReference?:
      | ((
          reference: CredentialRequestReference,
          signal: AbortSignal,
        ) => Promise<CredentialRequestResolution>)
      | undefined;
    readonly browse?:
      | ((step: SecretStoreBrowseStep, signal: AbortSignal) => Promise<SecretStoreBrowseResult>)
      | undefined;
    /** Marks a thread's running turn as answered from outside a local window. */
    readonly answeredElsewhere: (threadId: string) => void;
  };

/** The secrets people give threads: one service for the host, and its private routes. */
export function wireThreadSecrets(deps: ThreadSecretsDependencies) {
  const { options, persistence } = deps;
  const reach = threadSecretReach({
    ...deps,
    deviceAccessLevel: (id) => readDeviceAccessLevel(persistence.connection, String(id)),
    isLocalWindow: (id) =>
      deps.windowAuthorityStore.listWindowIds().some((window) => String(window) === String(id)),
  });
  const now = () => new Date().toISOString();
  const journal = {
    journal: persistence.journal,
    connection: persistence.connection,
    uuid: randomUUID,
    now,
  };
  const remembered =
    options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
      ? undefined
      : new RememberedThreadSecrets({
          journal: threadSecretMemoryJournal(journal),
          store: makeThreadSecretCredentialBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          }),
          uuid: randomUUID,
        });
  const threadSecrets = new ThreadSecretService({
    uuid: randomUUID,
    now: deps.processAuthorityTime,
    journal: threadSecretsJournal(journal),
    ...(options.threadSecretsDirectory === undefined
      ? {}
      : { files: createThreadSecretFiles({ root: options.threadSecretsDirectory }) }),
    hold: holdSecretValue,
    ...(remembered === undefined ? {} : { remembered }),
    ...(deps.readReference === undefined ? {} : { readReference: deps.readReference }),
    ...(deps.browse === undefined ? {} : { browse: deps.browse }),
    threadTitle: (threadId) =>
      persistence.readThreadWithCheckout(decodeThreadId(threadId))?.title ??
      deps.folderThreadProjection.read(decodeThreadId(threadId))?.title,
    mayAnswer: reach.mayAnswer,
    onAsked: deps.onWaitingAsk,
    onChanged: () => deps.machineChangeFeed.publish(["tool-approvals"]),
    readThreadTaint: (threadId) =>
      readThreadExternalContentTaintVersion(persistence.connection, threadId),
  });
  deps.onThreadArchived((threadId) => threadSecrets.withdrawThread(threadId));
  deps.onWindowRevoked((window) => threadSecrets.revokeWindow(String(window)));
  return {
    threadSecrets,
    rememberedThreadSecrets: remembered,
    threadSecretRoutes: createThreadSecretRoutes(threadSecrets, deps.windowAuthorityStore),
    pairedThreadSecretRoutes: createPairedThreadSecretRoutes(threadSecrets, {
      sessionCurrent: deps.isPairedDeviceSessionCurrent,
      answeredElsewhere: deps.answeredElsewhere,
    }),
    threadSecretScopeCurrent: reach.scopeCurrent,
  };
}

/** Where the person can be when a card waits: at a window here, or at a device they paired at Full. */
export function threadSecretReach(
  deps: Pick<AuthorityWiring, "isPairedDeviceScope" | "isRestrictedDeviceScope"> &
    Pick<FoundationsWiring, "browserAuthority"> & {
      readonly isLocalWindow: (windowId: WindowId) => boolean;
      readonly deviceAccessLevel: (scopeId: WindowId) => DeviceAccessLevel;
    },
): {
  readonly mayAnswer: NonNullable<ThreadSecretServiceOptions["mayAnswer"]>;
  readonly scopeCurrent: (scopeId: WindowId) => boolean;
} {
  const scopeCurrent = (scopeId: WindowId): boolean =>
    deps.isLocalWindow(scopeId) ||
    (deps.isPairedDeviceScope(scopeId) &&
      !deps.isRestrictedDeviceScope(scopeId) &&
      // A device the person holds below Full is theirs, and still not them.
      deps.deviceAccessLevel(scopeId) === "full");
  return {
    scopeCurrent,
    mayAnswer: (reader, raised) => {
      const scopeId = decodeWindowId(reader.scopeId);
      if (!scopeCurrent(scopeId)) return false;
      if (reader.paired) return !deps.isLocalWindow(scopeId);
      // A window answers a paired device's card or a host-started coordinator/worker
      // turn's card, never another window's, and only for a thread it could drive itself.
      const raisedWindow = decodeWindowId(raised.windowId);
      return (
        deps.isLocalWindow(scopeId) &&
        (deps.isPairedDeviceScope(raisedWindow) || isRoutineHostScope(raisedWindow)) &&
        deps.browserAuthority.canAccessWindow(
          scopeId,
          decodeBrowserThreadId(raised.threadId),
          raised.mode,
        )
      );
    },
  };
}

/**
 * A message sent now on a checkout or folder thread closes that thread's waiting
 * secret cards, when its sender may answer an approval card there. The queue
 * route passes no agent's grant, and a Read only device cannot send; a device
 * only the hub introduced must also be inside its Act item for the thread's
 * Project, which the queue does not check for a Work message.
 */
export function closeSecretCardsOnMessage(sources: {
  readonly service: Pick<ThreadSecretService, "closedByMessage">;
  readonly threadProjectId: (threadId: string) => string | undefined;
  readonly hubActScope: () => HubActScopePort | undefined;
}): (sent: ThreadMessageSentNow) => void {
  return ({ scope, hubIntroduced }) => {
    if (scope.mode !== THREAD_ROUTE.checkout && scope.mode !== THREAD_ROUTE.folder) return;
    const threadId = String(scope.threadId);
    if (
      hubIntroduced &&
      hubActRefusal(sources.hubActScope(), sources.threadProjectId(threadId), "answer") !==
        undefined
    )
      return;
    sources.service.closedByMessage(threadId);
  };
}

/**
 * A decline reason the agent's runtime took, sent now or typed on the card,
 * went with the denial and never reached the queue, whose send closes a card
 * otherwise. Recording it on the asking turn closes the thread's waiting
 * secret cards too: its sender answered an approval there, so the answer
 * route has already held them to what may answer a card. The agent has the
 * words even when the journal refuses them, so the cards close either way.
 */
export function recordDeclineReasonAsMessageSent(sources: {
  readonly record: DeclineReasonRecorder;
  readonly service: Pick<ThreadSecretService, "closedByMessage">;
}): DeclineReasonRecorder {
  return (input) => {
    try {
      sources.record(input);
    } finally {
      sources.service.closedByMessage(input.threadId);
    }
  };
}

export interface ThreadSecretTurnFacts {
  readonly service: ThreadSecretService;
  readonly composition: NativeHarnessComposition | undefined;
  readonly resolveStrict: (threadId: string) => boolean;
  readonly keepsSandbox: (threadId: string) => boolean;
  readonly isHarnessProvider: (providerInstanceId: ProviderInstanceId) => boolean;
  readonly windowCurrent: (windowId: WindowId) => boolean;
  readonly browserOrigin?:
    | ((windowId: WindowId, threadId: string) => string | undefined)
    | undefined;
  readonly readThreadTaint?:
    | ((threadId: string) => {
        readonly externalContentIngested: boolean;
        readonly version: number;
      })
    | undefined;
  readonly platform?: NodeJS.Platform;
}

/**
 * Whether a thread's own commands run in a sandbox Octant holds, which cannot
 * read a secret's file. Outside Strict a provider's own sandbox, if it has one,
 * can; the Octant Harness's commands run in Octant's below Full access.
 */
function commandsConfined(
  facts: ThreadSecretTurnFacts,
  thread: Pick<Thread, "providerInstanceId"> & { readonly id: unknown },
  posture: ProviderExecutionPolicy,
): boolean {
  const threadId = String(thread.id);
  return (
    facts.resolveStrict(threadId) ||
    facts.keepsSandbox(threadId) ||
    turnHoldsSandboxPolicy(threadId) ||
    (facts.isHarnessProvider(thread.providerInstanceId) &&
      posture !== "full-access" &&
      (facts.platform ?? process.platform) !== "win32")
  );
}

/**
 * The operations for one checkout turn, or undefined where nobody could answer its
 * card. Plan is refused at each call instead, so moving a thread into Plan and
 * back leaves the tool as the provider's session first saw it.
 */
/**
 * What a checkout thread's turn could hand a handle to, by the handle's purpose.
 * One for no purpose goes to Octant Browser or, off a disposable desktop,
 * Computer use; a webhook signing secret goes to a routine proposal, only in
 * a turn whose routine tool may spend a card's handle (the same test the
 * routine tool applies). Read at each request, so an allowlist changed since
 * the turn started counts.
 */
export function checkoutThreadUsesHandle(input: {
  readonly service: { readonly hasConsumer: (purpose?: ThreadSecretPurpose) => boolean };
  readonly toolConstraints: () => ReadonlyArray<string>;
  readonly desktopBound: boolean;
  /** A person's turn on this host, outside a routine's run and its host scope. */
  readonly spendsWebhookHandle: boolean;
}): (purpose: ThreadSecretPurpose | undefined) => boolean {
  return (purpose) => {
    if (purpose === undefined || !input.service.hasConsumer(purpose)) return false;
    const allows = (tool: string) => isToolAllowedByAllowlist(input.toolConstraints(), tool);
    if (purpose === "webhook-signing-secret")
      return input.spendsWebhookHandle && allows("octant_propose_routine");
    if (purpose === "browser-type-secret") return allows("octant_browser");
    return !input.desktopBound && allows("octant_computer");
  };
}

/**
 * A coordinator thread or its worker running a host-started interactive turn
 * (never a routine). Its cards appear in the worker thread, Needs you, and the
 * coordinator's Worker requests stack, where any local window for that Project
 * or a person-paired Full device can answer them.
 */
export function isCoordinatorHostTurn(
  windowId: WindowId,
  thread: Pick<ThreadWithCheckout, "coordinator" | "coordinatorThreadId">,
): boolean {
  return (
    isRoutineHostScope(windowId) &&
    (thread.coordinator === true || thread.coordinatorThreadId !== undefined)
  );
}

export function checkoutThreadSecrets(
  facts: ThreadSecretTurnFacts,
  input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
    readonly readThread: () => ThreadWithCheckout | undefined;
    readonly folders: ReadonlyArray<string>;
    readonly operationId?: string | undefined;
    /** A routine's turn has nobody at a window to answer a card. */
    readonly routineRun: boolean;
    /**
     * True only for local host-owned coordinator/worker starts, wakes, and
     * continuations (never routines, peer-member thread actions or PR review
     * wakes).
     */
    readonly coordinatorHostTurn?: boolean | undefined;
    readonly hasHandleConsumer?:
      | ((purpose: ThreadSecretPurpose | undefined) => boolean)
      | undefined;
  },
): ThreadSecretOperations | undefined {
  const { thread, windowId, folders } = input;
  const [cwd, ...extraRoots] = folders;
  const threadId = String(thread.id);
  const lifetime = new AbortController();
  const current = (): ThreadWithCheckout | undefined => {
    const now = input.readThread();
    return now !== undefined &&
      !lifetime.signal.aborted &&
      (facts.windowCurrent(windowId) ||
        (input.coordinatorHostTurn === true && isCoordinatorHostTurn(windowId, now))) &&
      now.lifecycle === "active" &&
      String(now.projectId) === String(thread.projectId) &&
      String(now.checkoutId) === String(thread.checkoutId) &&
      String(now.bindingRevisionId) === String(thread.bindingRevisionId) &&
      String(now.providerInstanceId) === String(thread.providerInstanceId) &&
      now.modelId === thread.modelId &&
      (isToolAllowedByAllowlist(now.toolConstraints ?? [], OCTANT_REQUEST_SECRET_TOOL.name) ||
        isToolAllowedByAllowlist(now.toolConstraints ?? [], OCTANT_CREDENTIAL_TOOL.name))
      ? now
      : undefined;
  };
  if (input.routineRun || current() === undefined) return undefined;
  const { composition } = facts;
  const shell =
    composition === undefined || cwd === undefined
      ? undefined
      : composition.shellForCode({
          windowId: String(windowId),
          threadId,
          projectId: String(thread.projectId),
        });
  return withLifetime(
    lifetime,
    threadSecretOperations({
      service: facts.service,
      caller: {
        windowId: String(windowId),
        threadId,
        turnId: input.operationId ?? randomUUID(),
        authority: (): ThreadSecretAuthority | undefined => {
          const now = current();
          if (now === undefined || now.executionPolicy === "plan") return undefined;
          const taint = facts.readThreadTaint?.(threadId);
          return {
            mode: THREAD_ROUTE.checkout,
            strict: facts.resolveStrict(threadId),
            commandsConfined: commandsConfined(facts, now, now.executionPolicy),
            fullAccess: now.executionPolicy === "full-access",
            ...(taint === undefined
              ? {}
              : {
                  externalContentIngested: taint.externalContentIngested,
                  externalContentVersion: taint.version,
                }),
          };
        },
        ...(facts.browserOrigin === undefined
          ? {}
          : { browserOrigin: () => facts.browserOrigin?.(windowId, threadId) }),
        hasRunWithSecret: shell !== undefined,
        signal: lifetime.signal,
      },
      ...(composition === undefined || cwd === undefined
        ? {}
        : {
            commands: {
              prepare: ({ command, hostNote, signal }) =>
                composition.prepareCheckoutCommand({
                  thread: current() ?? thread,
                  checkoutRoot: cwd,
                  extraFolders: extraRoots,
                  windowId: String(windowId),
                  command,
                  hostNote,
                  signal,
                }),
              shell,
              cwd,
              extraRoots,
            },
          }),
      planning: () => input.readThread()?.executionPolicy === "plan",
      // A server Project's turn is never offered this host's tools.
      onServer: false,
      ...(input.hasHandleConsumer === undefined
        ? {}
        : { hasHandleConsumer: input.hasHandleConsumer }),
    }),
  );
}

/** The operations for one folder turn, on the same terms. */
export function folderThreadSecrets(
  facts: ThreadSecretTurnFacts,
  input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithFolderGrant;
    readonly readThread: () => ThreadWithFolderGrant | undefined;
    readonly projectRoot: string;
    readonly extraFolders?: ReadonlyArray<string> | undefined;
    readonly turnId: string;
    readonly routineRun: boolean;
    /** The running turn's level. */
    readonly posture: () => ProviderExecutionPolicy;
    readonly hasHandleConsumer?:
      | ((purpose: ThreadSecretPurpose | undefined) => boolean)
      | undefined;
  },
): ThreadSecretOperations | undefined {
  const { thread, windowId } = input;
  const threadId = String(thread.id);
  const lifetime = new AbortController();
  const current = (): ThreadWithFolderGrant | undefined => {
    const now = input.readThread();
    return now !== undefined &&
      !lifetime.signal.aborted &&
      facts.windowCurrent(windowId) &&
      now.lifecycle === "active" &&
      String(now.projectId) === String(thread.projectId) &&
      String(now.bindingRevisionId) === String(thread.bindingRevisionId) &&
      String(now.providerInstanceId) === String(thread.providerInstanceId) &&
      now.modelId === thread.modelId
      ? now
      : undefined;
  };
  if (input.routineRun || current() === undefined) return undefined;
  const { composition } = facts;
  const cwd = input.projectRoot.length > 0 ? input.projectRoot : undefined;
  const extraRoots = input.extraFolders ?? [];
  const shell =
    composition === undefined || cwd === undefined
      ? undefined
      : composition.shellForWork({ threadId, projectId: String(thread.projectId) });
  return withLifetime(
    lifetime,
    threadSecretOperations({
      service: facts.service,
      caller: {
        windowId: String(windowId),
        threadId,
        turnId: input.turnId,
        authority: (): ThreadSecretAuthority | undefined => {
          const now = current();
          const posture = input.posture();
          if (now === undefined || posture === "plan") return undefined;
          const taint = facts.readThreadTaint?.(threadId);
          return {
            mode: THREAD_ROUTE.folder,
            strict: facts.resolveStrict(threadId),
            commandsConfined: commandsConfined(facts, now, posture),
            fullAccess: posture === "full-access",
            ...(taint === undefined
              ? {}
              : {
                  externalContentIngested: taint.externalContentIngested,
                  externalContentVersion: taint.version,
                }),
          };
        },
        ...(facts.browserOrigin === undefined
          ? {}
          : { browserOrigin: () => facts.browserOrigin?.(windowId, threadId) }),
        hasRunWithSecret: shell !== undefined,
        signal: lifetime.signal,
      },
      ...(composition === undefined || cwd === undefined
        ? {}
        : {
            commands: {
              prepare: ({ command, hostNote, signal }) =>
                composition.prepareFolderCommand({
                  thread: current() ?? thread,
                  projectRoot: cwd,
                  extraFolders: extraRoots,
                  command,
                  hostNote,
                  signal,
                }),
              shell,
              cwd,
              extraRoots,
            },
          }),
      planning: () => input.posture() === "plan",
      onServer: false,
      ...(input.hasHandleConsumer === undefined
        ? {}
        : { hasHandleConsumer: input.hasHandleConsumer }),
    }),
  );
}

/**
 * Thread secrets for an attended Code or Work child run outside Plan.
 *
 * Every granted secret, file, handle, and `run-with-secret` loan is keyed to
 * `host.runId`, so the parent thread and sibling children never share or read
 * it, and closing the child immediately revokes everything it held. Waiting
 * cards appear on `host.parentThreadId` (and Needs you), where the person is.
 */
export function childThreadSecrets(
  facts: ThreadSecretTurnFacts,
  input: {
    readonly host: AgentRunChildToolHost;
    readonly hasHandleConsumer?:
      | ((purpose: ThreadSecretPurpose | undefined) => boolean)
      | undefined;
  },
): ThreadSecretOperations | undefined {
  const { host } = input;
  const windowId = host.window();
  if (
    host.mode === THREAD_ROUTE.text ||
    !host.attended() ||
    windowId === undefined ||
    !facts.windowCurrent(windowId) ||
    host.folder === undefined
  ) {
    return undefined;
  }
  const mode = host.mode;
  const cwd = host.folder;
  const lifetime = new AbortController();
  const { composition } = facts;
  const shell =
    mode === THREAD_ROUTE.checkout && host.authority.shell
      ? composition?.shellForChild?.({ run: host.run, authority: host.authority })
      : undefined;
  const prepareChild = composition?.prepareChildCommand;
  const commands =
    mode === THREAD_ROUTE.checkout && shell !== undefined && prepareChild !== undefined
      ? {
          prepare: ({
            command,
            hostNote,
            signal,
          }: {
            readonly command: string;
            readonly hostNote: string;
            readonly signal: AbortSignal;
          }) =>
            prepareChild({
              run: host.run,
              authority: host.authority,
              command,
              hostNote,
              signal,
            }),
          shell,
          cwd,
        }
      : undefined;
  const operations = threadSecretOperations({
    service: facts.service,
    caller: {
      windowId: String(windowId),
      threadId: host.runId,
      cardThreadId: host.parentThreadId,
      cardReasonPrefix: `Subagent (${host.run.role})`,
      turnId: host.runId,
      authority: (): ThreadSecretAuthority | undefined => {
        const owner = host.window();
        if (
          lifetime.signal.aborted ||
          !host.current() ||
          !host.attended() ||
          host.executionPolicy === "plan" ||
          owner === undefined ||
          String(owner) !== String(windowId) ||
          !facts.windowCurrent(owner)
        ) {
          return undefined;
        }
        const strict = facts.resolveStrict(host.parentThreadId);
        const confined =
          strict ||
          facts.keepsSandbox(host.parentThreadId) ||
          turnHoldsSandboxPolicy(host.runId) ||
          (facts.isHarnessProvider(host.target.providerInstanceId) &&
            host.executionPolicy !== "full-access" &&
            (facts.platform ?? process.platform) !== "win32");
        // Omit externalContentVersion so ThreadSecretService reads both the
        // child run's taint baseline and the parent thread's (`cardThreadId`)
        // taint baseline independently across every caller and handle consumer.
        return {
          mode,
          strict,
          commandsConfined: confined,
          fullAccess: host.executionPolicy === "full-access",
        };
      },
      hasRunWithSecret: commands !== undefined,
      signal: lifetime.signal,
    },
    ...(commands === undefined ? {} : { commands }),
    planning: () => host.executionPolicy === "plan",
    onServer: false,
    ...(input.hasHandleConsumer === undefined
      ? {}
      : { hasHandleConsumer: input.hasHandleConsumer }),
  });
  return {
    ...operations,
    close: () => {
      // Every child secret, file, handle, and pending card ends with the run.
      facts.service.withdrawThread(host.runId, "turn-ended");
      lifetime.abort();
    },
  };
}

/** The turn's tools closing is the turn ending: its waits stop and its secrets go. */
function withLifetime(
  lifetime: AbortController,
  operations: ThreadSecretOperations,
): ThreadSecretOperations {
  return {
    ...operations,
    close: () => {
      operations.close();
      lifetime.abort();
    },
  };
}

/**
 * A turn's secret-card handles as the routine tool may spend them on a
 * webhook endpoint's pasted secret: checked first, redeemed once.
 */
export function webhookSecretCard(
  service: Pick<ThreadSecretService, "inspectHandle" | "redeem">,
  caller: ThreadSecretCaller,
): WebhookSecretCard {
  return {
    inspect: (handle, signal) => {
      const checked = service.inspectHandle({
        consumerId: WEBHOOK_SECRET_CONSUMER.id,
        caller,
        handle,
        signal,
      });
      return checked.status === "available" ? "available" : checked.failure;
    },
    redeem: async (handle, signal) => {
      const redeemed = await service.redeem({
        consumerId: WEBHOOK_SECRET_CONSUMER.id,
        caller,
        handle,
        signal,
      });
      return redeemed.status === "redeemed"
        ? { status: "redeemed", value: redeemed.value, done: redeemed.done }
        : redeemed;
    },
  };
}
