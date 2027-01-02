import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { readToolEnabledThreadWithoutFolder } from "../folderless/folderlessToolAuthority";
import { randomUUID } from "node:crypto";
import { decodeThreadId } from "@octant/contracts";
import { approvalPostureOf, workApprovalPostureOf } from "@octant/domain";
import { createAgentRunInteractions } from "../agentRun/agentRunInteractions";
import {
  readApprovalOutsideContent,
  readShieldWatcherLabels,
  readThreadExternalContentTaint,
} from "../context/externalContentTaintProjection";
import type { ShieldReviewPort } from "../shield/octantShield";
import { awaitsLeadQuestion } from "../harness/leadApprovalAttention";
import { NativeHarnessApprovalStore } from "../harness/nativeHarnessApprovals";
import {
  NativeHarnessQuestionStore,
  type NativeHarnessQuestionStoreOptions,
} from "../harness/nativeHarnessQuestions";
import { NativeHarnessSessionStore } from "../harness/nativeHarnessSessionStore";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { ShieldServer } from "@octant/contracts/shield-servers";
import { ServerAttachmentCleanup } from "../serverProjects/serverAttachmentCleanup";
import { ServerConnection, type ServerAddress } from "../serverProjects/serverConnection";
import { ServerProjectStore } from "../serverProjects/serverProjectStore";
import { serverProjectOf } from "../serverProjects/serverProjectThreads";
import { serverWorkProjectOf } from "../serverProjects/serverFolderThreads";
import { keptKeyServerConnection } from "../shield/keptKeyServerConnection";
import { resolvePersonSshAgent } from "../shield/sshHostDiscovery";
import { makeServerSshKeysBrokerClient } from "../shield/sshKeyBrokerClient";
import type { ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";

export type HarnessStateDependencies = Pick<ServerStart, "options" | "persistence"> & {
  readonly resolveThreadStrict: (threadId: string) => boolean;
} & Pick<
    AuthorityWiring,
    "agentRunParentAuthority" | "agentRunPersistence" | "agentRunRequestOwner" | "onThreadArchived"
  > &
  Pick<FoundationsWiring, "folderThreadProjection" | "threadModelRuleSlot">;

/**
 * The native harness's session, question, and approval stores, and the
 * interactions an agent run asks through. Agent runs, providers, and every
 * mode read them, so they are built ahead of all three. Code shows a question
 * inline, so its runtime subscribes to the question stores below rather than
 * the stores holding it.
 */
export function wireHarnessState(deps: HarnessStateDependencies) {
  const {
    agentRunParentAuthority,
    agentRunPersistence,
    agentRunRequestOwner,
    onThreadArchived,
    options,
    persistence,
    resolveThreadStrict,
    folderThreadProjection,
  } = deps;

  const questionAskedListeners: Array<NonNullable<NativeHarnessQuestionStoreOptions["onAsked"]>> =
    [];
  const questionSettledListeners: Array<
    NonNullable<NativeHarnessQuestionStoreOptions["onSettled"]>
  > = [];
  const onHarnessQuestionAsked = (
    listener: NonNullable<NativeHarnessQuestionStoreOptions["onAsked"]>,
  ): void => {
    questionAskedListeners.push(listener);
  };
  const onHarnessQuestionSettled = (
    listener: NonNullable<NativeHarnessQuestionStoreOptions["onSettled"]>,
  ): void => {
    questionSettledListeners.push(listener);
  };

  const nativeHarnessSessions = new NativeHarnessSessionStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
    // Read once, while the store replays at start-up: restart reconciliation
    // has already marked the thread's remote turn interrupted.
    runsInRemoteFolder: (threadId) => {
      const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
      return (
        thread !== undefined &&
        persistence.readCodeCheckout(thread.checkoutId)?.kind === "remote-root"
      );
    },
  });
  const nativeHarnessQuestions = new NativeHarnessQuestionStore({
    sessions: nativeHarnessSessions,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    strict: resolveThreadStrict,
    onAsked: (input) => {
      for (const listener of questionAskedListeners) listener(input);
    },
    onSettled: (input) => {
      for (const listener of questionSettledListeners) listener(input);
    },
  });
  const nativeHarnessApprovals = new NativeHarnessApprovalStore({
    sessions: nativeHarnessSessions,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    outsideContent: (threadId) => readApprovalOutsideContent(persistence.connection, threadId),
    strict: resolveThreadStrict,
    posture: (threadId, mode) => {
      try {
        if (mode === THREAD_ROUTE.checkout) {
          const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
          return thread === undefined ? undefined : approvalPostureOf(thread);
        }
        if (mode === THREAD_ROUTE.folder) {
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          return thread === undefined ? undefined : workApprovalPostureOf(thread);
        }
        // A text thread holds no posture a person can change.
        return readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(threadId)) ===
          undefined
          ? undefined
          : THREAD_ROUTE.text;
      } catch {
        return undefined;
      }
    },
  });
  onThreadArchived((threadId) => {
    nativeHarnessApprovals.withdrawThread(threadId);
    nativeHarnessQuestions.withdrawThread(threadId);
  });
  // Octant Shield is built with the harness, after these stores; a child
  // asks through it once it exists.
  const shieldHolder: { port?: ShieldReviewPort } = {};
  const agentRunInteractions = createAgentRunInteractions({
    getById: (id) => agentRunPersistence.getById(id),
    shield: () => shieldHolder.port,
    childTainted: (run) =>
      readThreadExternalContentTaint(persistence.connection, String(run.id))
        .externalContentIngested,
    childWatcherLabels: (run) => readShieldWatcherLabels(persistence.connection, String(run.id)),
    approvals: nativeHarnessApprovals,
    questions: nativeHarnessQuestions,
    providerName: (id) => persistence.readProviderInstance(id)?.displayName,
    // Never under Strict, and outside it as How long approvals last says.
    keepsAnswers: (run) =>
      !resolveThreadStrict(String(run.parentThreadId)) &&
      persistence.readProviderDefaults().permissionPersistence === "current-session",
    parentAuthority: agentRunParentAuthority,
    requestOwner: agentRunRequestOwner,
    parentLead: (run) => {
      const id = String(run.parentThreadId);
      const parent =
        run.routingReceipt.mode === THREAD_ROUTE.text
          ? readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(id))
          : run.routingReceipt.mode === THREAD_ROUTE.folder
            ? folderThreadProjection.read(decodeThreadId(id))
            : persistence.readThreadWithCheckout(decodeThreadId(id));
      const expectedProject =
        run.workspaceReceipt.kind === THREAD_WORKSPACE.text
          ? run.routingReceipt.projectId
          : run.workspaceReceipt.projectId;
      return parent?.lifecycle === "active" &&
        String(parent.projectId ?? "") === String(expectedProject ?? "")
        ? {
            hostId: run.routingReceipt.hostId,
            providerInstanceId: parent.providerInstanceId,
            modelId: parent.modelId,
          }
        : undefined;
    },
  });

  // The lead's own question parks a folder thread on the person as a pending
  // Work question does. Code shows it through its inline question path, and a
  // Chat lead's question is journaled on the folderless attempt, not here.
  const threadAwaitsHarnessQuestion = (threadId: string): boolean =>
    awaitsLeadQuestion(
      { questions: nativeHarnessQuestions, sessions: nativeHarnessSessions },
      threadId,
    );

  // Checkout Projects on a registered server. Windows, Code, and the harness all
  // read them, so they are built here; the registry they name is Octant
  // Shield's, which the harness wiring hands over once it is built.
  const serverRegistry: {
    servers?: () => ReadonlyArray<ShieldServer>;
    /** A Project's servers: its own list, else the account list. */
    serversFor?: (projectId: string | undefined) => ReadonlyArray<ShieldServer>;
  } = {};
  // Machines Octant created in the person's cloud account pin their host
  // keys and refuse calls while suspended; the cloud machine lifecycle that
  // knows both is built with the harness and fills these in.
  const cloudMachineServers: {
    pinnedHostKeys?: (server: ServerAddress) => ReadonlyArray<string> | undefined;
    suspendedRefusal?: (server: ServerAddress) => string | undefined;
  } = {};
  // The keys Octant keeps for servers that sign in with one, in the broker.
  const serverSshKeys =
    options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
      ? undefined
      : makeServerSshKeysBrokerClient({
          url: options.credentialBrokerUrl,
          token: options.credentialBrokerToken,
        });
  const rawServerConnection = new ServerConnection({
    agentSocket: () => resolvePersonSshAgent().socket,
    pinnedHostKeys: (server) => cloudMachineServers.pinnedHostKeys?.(server),
    refuses: (server) => cloudMachineServers.suspendedRefusal?.(server),
  });
  // Servers registered with `octant-key` (including cloud machines with minted
  // per-machine keys) authenticate through a short-lived scoped `IdentityAgent`
  // socket backed by the credential broker rather than the person's SSH agent.
  const serverConnection = keptKeyServerConnection({
    connection: rawServerConnection,
    servers: () => serverRegistry.servers?.() ?? [],
    keys: serverSshKeys,
  });
  const serverProjectStore = new ServerProjectStore({
    journal: persistence.journal,
    personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    servers: () => serverRegistry.servers?.() ?? [],
    connection: serverConnection,
    supportsKeptKey: serverSshKeys !== undefined,
  });
  serverProjectStore.load();
  deps.threadModelRuleSlot.isServerProject = (projectId) =>
    serverProjectStore.codeProject(projectId) !== undefined ||
    serverProjectStore.workProject(projectId) !== undefined;
  // No forward outlives the run that opened it.
  serverProjectStore.closeForwardsLeftOpen();
  const serverAttachmentCleanup = new ServerAttachmentCleanup({
    journal: persistence.journal,
    personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    connection: serverConnection,
    store: serverProjectStore,
    serverProjectForThread: (mode, threadId) => {
      try {
        if (mode === THREAD_ROUTE.checkout) {
          const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
          return thread === undefined ? undefined : serverProjectOf(serverProjectStore, thread);
        }
        if (mode === THREAD_ROUTE.folder) {
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          return thread === undefined ? undefined : serverWorkProjectOf(serverProjectStore, thread);
        }
      } catch {
        return undefined;
      }
      return undefined;
    },
    listThreadsForProject: (projectId) => [
      ...persistence
        .readThreadsWithCheckout()
        .filter((thread) => String(thread.projectId) === projectId)
        .map((thread) => String(thread.id)),
      ...folderThreadProjection
        .list()
        .filter((thread) => String(thread.projectId) === projectId)
        .map((thread) => String(thread.id)),
    ],
  });
  serverAttachmentCleanup.load();

  return {
    agentRunInteractions,
    cloudMachineServers,
    serverAttachmentCleanup,
    serverConnection,
    serverProjectStore,
    serverRegistry,
    serverSshKeys,
    shieldHolder,
    nativeHarnessApprovals,
    nativeHarnessQuestions,
    nativeHarnessSessions,
    onHarnessQuestionAsked,
    onHarnessQuestionSettled,
    threadAwaitsHarnessQuestion,
  };
}

export type HarnessStateWiring = ReturnType<typeof wireHarnessState>;
