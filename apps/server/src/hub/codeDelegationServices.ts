// The Code delegation host's ports over this host's own Code machinery: the
// managed-thread command a routine uses, the turn start a restart continuation
// uses, and the conversation page a window reads. Everything runs in the
// host's own scope, which no window or device can claim.

import {
  decodeCodeCheckoutId,
  decodeCodeCommand,
  decodeCodeConversationWindowRequest,
  decodeCodeOperationId,
  decodeCodeThreadId,
  decodeProviderSessionId,
  personalSignInRefusals,
  type DelegationModelChoice,
  type EventActor,
  type Project,
  type ProjectId,
  type ProviderCatalogSnapshot,
  type ProviderDefaults,
  type ProviderInstance,
  type WindowId,
} from "@octant/contracts";
import {
  isProviderAllowedByProjectPolicy,
  orderProviderInstances,
  orderProviderModels,
  parseGithubRemote,
} from "@octant/domain";
import type { CodeRouteService } from "../codeRoutes";
import type { ChildReading } from "./peerDelegationService";
import type { CodeDelegationServices } from "./codeDelegationHost";
import type { ChosenProvider } from "./workDelegationHost";

/** The option ids a model names its reasoning level under, as a thread's picker reads them. */
const REASONING_OPTION_IDS: ReadonlySet<string> = new Set([
  "reasoning",
  "effort",
  "reasoning_effort",
  "reasoning-effort",
  "thought_level",
]);

/**
 * This host's provider for a model another member's agent named: the first
 * enabled provider of that kind in the person's order whose catalog holds the
 * model (or, with none named, any model) the Project's whole provider policy
 * allows, with the reasoning level as a model option when one was named.
 * Undefined when none here may run it; nothing outside the policy is chosen.
 */
export function providerForDelegatedModel(input: {
  readonly project: Project;
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly providerOrder: ProviderDefaults["providerOrder"];
  readonly catalogs: ReadonlyArray<ProviderCatalogSnapshot>;
  readonly choice: DelegationModelChoice;
  /** Only this provider instance; absent, the first of the kind in the person's order. */
  readonly instanceId?: string;
}): ChosenProvider | undefined {
  const { project, choice } = input;
  if (project.type === "chat") return undefined;
  for (const instance of orderProviderInstances(input.instances, input.providerOrder ?? [])) {
    if (!instance.enabled || instance.driverKind !== choice.providerKind) continue;
    if (input.instanceId !== undefined && String(instance.id) !== input.instanceId) continue;
    const catalog = input.catalogs.find((each) => String(each.instanceId) === String(instance.id));
    if (catalog === undefined) continue;
    const allowed = orderProviderModels(catalog.models, catalog.manualModelOrder).filter(
      (candidate) => isProviderAllowedByProjectPolicy(project, instance, candidate),
    );
    const model =
      choice.modelId === undefined
        ? allowed[0]
        : allowed.find((candidate) => String(candidate.id) === choice.modelId);
    if (model === undefined) continue;
    const base = { providerInstanceId: String(instance.id), modelId: String(model.id) };
    const reasoning = choice.reasoning;
    if (reasoning === undefined) return base;
    const option = model.options.find(
      (each) =>
        each.kind === "selection" &&
        REASONING_OPTION_IDS.has(each.id) &&
        each.values.includes(reasoning),
    );
    if (option !== undefined) return { ...base, modelOptionValues: { [option.id]: reasoning } };
  }
  return undefined;
}

export function createCodeDelegationServices(input: {
  readonly scope: WindowId;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly readProviderInstances: () => ReadonlyArray<ProviderInstance>;
  readonly readProviderDefaults: () => ProviderDefaults;
  readonly readProviderCatalogs: () => ReadonlyArray<ProviderCatalogSnapshot>;
  /** The fetch URL of a remote in a checkout, or undefined when it has none. */
  readonly remoteUrl: (canonicalRoot: string, remoteName: string) => Promise<string | undefined>;
  /** Enterprise hosts the person's `gh` is signed in to. */
  readonly admittedGithubHosts?: () => ReadonlySet<string>;
  /** The remote and its default branch a checkout's new branches start from, if it names them. */
  readonly defaultRemoteBranch?: (
    canonicalRoot: string,
  ) => Promise<{ readonly remoteName: string; readonly baseBranch: string } | undefined>;
  /** Whether Strict is on for the Project. */
  readonly strict?: (projectId: ProjectId) => boolean;
  readonly code: Pick<
    CodeRouteService,
    "execute" | "read" | "stageEvidence" | "executeOperation" | "conversationWindow"
  >;
  /** Steers the sender's follow-up into the delegated thread's running turn. */
  readonly steer?: (
    threadId: string,
    /** The delegated turn; a turn a person started since takes nothing. */
    turnId: string,
    message: string,
    sender: EventActor,
  ) => Promise<"steered" | "not-steered">;
}): CodeDelegationServices {
  const { scope, code } = input;
  return {
    readProject: (projectId) => input.readProject(projectId),
    helperRunRefusal: (providerInstanceId) =>
      personalSignInRefusals(
        input
          .readProviderInstances()
          .find((instance) => String(instance.id) === providerInstanceId),
      )?.refusesHelperRuns,
    defaultProvider: (projectId) => {
      const project = input.readProject(projectId);
      if (project === undefined || project.type === "chat") return undefined;
      const catalogs = input.readProviderCatalogs();
      // The provider the person ranks first that is turned on, at the first
      // model in its catalog's order the Project's whole provider policy
      // allows (whitelist and EU/ZDR tags), as the composer preselects for a
      // new thread. Thread creation and driver startup refuse a disabled
      // provider or a disallowed model, so a later qualifying pair is used
      // rather than failing the delegation on the first one.
      for (const instance of orderProviderInstances(
        input.readProviderInstances(),
        input.readProviderDefaults().providerOrder ?? [],
      )) {
        if (!instance.enabled) continue;
        const catalog = catalogs.find((each) => String(each.instanceId) === String(instance.id));
        if (catalog === undefined) continue;
        const model = orderProviderModels(catalog.models, catalog.manualModelOrder).find(
          (candidate) => isProviderAllowedByProjectPolicy(project, instance, candidate),
        );
        if (model !== undefined) {
          return { providerInstanceId: String(instance.id), modelId: String(model.id) };
        }
      }
      return undefined;
    },
    chooseProvider: (projectId, choice, instanceId) => {
      const project = input.readProject(projectId);
      return project === undefined
        ? undefined
        : providerForDelegatedModel({
            project,
            instances: input.readProviderInstances(),
            providerOrder: input.readProviderDefaults().providerOrder ?? [],
            catalogs: input.readProviderCatalogs(),
            choice,
            ...(instanceId === undefined ? {} : { instanceId }),
          });
    },
    ...(input.strict === undefined ? {} : { strict: input.strict }),
    defaultDelivery: async (projectId) => {
      const project = input.readProject(projectId);
      if (project?.type !== "code" || input.defaultRemoteBranch === undefined) return undefined;
      return input.defaultRemoteBranch(project.binding.canonicalRoot);
    },
    deliveryRepository: async (projectId, remoteName) => {
      const project = input.readProject(projectId);
      if (project?.type !== "code") return undefined;
      const url = await input.remoteUrl(project.binding.canonicalRoot, remoteName);
      if (url === undefined) return undefined;
      const parsed = parseGithubRemote(url, input.admittedGithubHosts?.());
      return parsed.status === "resolved"
        ? `${parsed.identity.owner}/${parsed.identity.name}`
        : undefined;
    },
    createThread: async (command, mark) => {
      const result = await code.execute(scope, decodeCodeCommand(command), undefined, {
        inheritedMark: mark,
      });
      return result.kind === "managed-thread-created"
        ? {
            kind: result.kind,
            thread: { id: String(result.thread.id), checkoutId: String(result.thread.checkoutId) },
          }
        : { kind: result.kind };
    },
    startTurn: async (turn) => {
      if (code.stageEvidence === undefined || code.executeOperation === undefined) return "refused";
      const threadId = decodeCodeThreadId(turn.threadId);
      const prompt = await code.stageEvidence(scope, threadId, turn.prompt);
      // Staging awaits; the sender's grant or the Project's mark may have
      // ended meanwhile, and nothing later checks before the provider starts.
      if (!turn.admissionCurrent()) return "refused";
      const result = await code.executeOperation(
        scope,
        {
          kind: "start-provider-turn",
          operationId: decodeCodeOperationId(turn.operationId),
          threadId,
          checkoutId: decodeCodeCheckoutId(turn.checkoutId),
          sessionId: decodeProviderSessionId(turn.sessionId),
          prompt,
        },
        // The operation service checks again right before it journals the
        // start, after any checkpoint it awaits, so a pause then still holds.
        { admissionCurrent: turn.admissionCurrent },
      );
      return result.kind === "provider-turn-state" &&
        (result.state === "running" || result.state === "waiting" || result.state === "completed")
        ? "accepted"
        : "refused";
    },
    readTurn: async (threadId, operationId): Promise<ChildReading | undefined> => {
      if (code.conversationWindow === undefined) return undefined;
      try {
        const answer = await code.conversationWindow(scope, decodeCodeThreadId(threadId), {
          ...decodeCodeConversationWindowRequest({ limit: 1, through: operationId }),
        });
        if (answer.status !== "ok") return undefined;
        const turn = answer.window.turns.find(
          (candidate) => String(candidate.operationId) === operationId,
        );
        if (turn === undefined) return undefined;
        const state = childStateOf(turn.status);
        return {
          state,
          // A Code turn's answer stays in its thread on this computer; the
          // delegating member is told where the work is, not handed the text.
          ...(state === "completed"
            ? {
                summary:
                  "The delegated Code thread finished. Its changes are on its own branch here.",
              }
            : {}),
          artifacts: [],
        };
      } catch {
        return undefined;
      }
    },
    readThread: async (threadId) => {
      try {
        const id = decodeCodeThreadId(threadId);
        const view = await code.read(scope, id);
        const window =
          code.conversationWindow === undefined
            ? undefined
            : await code.conversationWindow(
                scope,
                id,
                decodeCodeConversationWindowRequest({ limit: 1 }),
              );
        // A conversation that cannot be read could hide a running turn.
        if (window?.status !== "ok") return undefined;
        const latest = window.window.turns.at(-1);
        return {
          checkoutId: String(view.thread.checkoutId),
          level:
            view.thread.executionPolicy === "approval-gated" && view.thread.autoApprove === true
              ? "auto"
              : view.thread.executionPolicy,
          latestOperationId: latest === undefined ? undefined : String(latest.operationId),
          latestActive: latest?.status === "incomplete" || latest?.status === "waiting",
          providerInstanceId: latest === undefined ? undefined : String(latest.providerInstanceId),
          closed:
            view.thread.lifecycle !== "active" ||
            view.thread.markedDoneAt !== undefined ||
            view.thread.completedAt !== undefined,
        };
      } catch {
        return undefined;
      }
    },
    ...(input.steer === undefined ? {} : { steer: input.steer }),
    cancelTurn: async (threadId, operationId) => {
      if (code.executeOperation === undefined) return "unavailable";
      try {
        const view = await code.read(scope, decodeCodeThreadId(threadId));
        const result = await code.executeOperation(scope, {
          kind: "cancel-provider-turn",
          operationId: decodeCodeOperationId(crypto.randomUUID()),
          threadId: view.thread.id,
          checkoutId: view.thread.checkoutId,
          turnOperationId: decodeCodeOperationId(operationId),
        });
        return result.kind === "provider-turn-state" && result.state === "interrupted"
          ? "interrupted"
          : "already-finished";
      } catch {
        return "unavailable";
      }
    },
  };
}

function childStateOf(
  status: "waiting" | "completed" | "interrupted" | "failed" | "incomplete",
): ChildReading["state"] {
  switch (status) {
    case "incomplete":
      return "running";
    case "waiting":
      return "waiting-for-approval";
    case "completed":
      return "completed";
    case "interrupted":
      return "cancelled";
    case "failed":
      return "failed";
  }
}
