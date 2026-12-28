import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  WORKTREE_BRANCH_SUGGESTION_REQUEST_SHAPE,
  WORKTREE_BRANCH_SUGGESTION_USAGE_AGGREGATE_TYPE,
  decodeSpendCeilingReservationId,
  type Project,
  type ProjectId,
  type ProviderInstance,
  type ProviderModel,
  type TurnUsage,
} from "@octant/contracts";
import { threadTitleEndpointSource } from "@octant/domain/automatic-model-policy";
import type { CodeWorktreeBranchSuggestionPort } from "../checkout/checkoutThreadService";
import { suggestWorktreeBranchWords } from "../checkout/worktreeBranchSuggestion";
import type { PersistenceService } from "../persistence/persistenceService";
import type { ProviderRuntimeRegistry } from "../providers/providerRuntimeRegistry";
import { recordUnplannedUsage } from "../shield/shieldUsageLedger";
import type { SpendCeilingService } from "../spendCeilingService";
import { makeConfiguredProviderDriver, type ConfiguredProviderDriverOptions } from "./providers";

/**
 * What one suggestion may spend: a short draft in and a handful of words out.
 * The bound is a reservation against token ceilings, not a limit on the model.
 */
const SUGGESTION_TOKEN_BOUND = 4_000;

/**
 * The host's one branch-name suggester. It runs on the model the checkout composer
 * has selected, on the same Project rules and spend ceilings a turn there
 * would meet, and only when a person asks for it.
 */
export function createHostWorktreeBranchSuggester(deps: {
  readonly persistence: PersistenceService;
  readonly providerRuntimeRegistry: Pick<ProviderRuntimeRegistry, "observedState">;
  readonly isProjectPolicyTargetAllowed: (
    project: Exclude<Project, { readonly type: typeof THREAD_ROUTE.text }>,
    providerInstanceId: ProviderInstance["id"],
    modelId: ProviderModel["id"],
  ) => boolean;
  readonly configuredDriverOptions: () => ConfiguredProviderDriverOptions;
  readonly providerDataDirectory: string;
  readonly spendCeiling?: Pick<SpendCeilingService, "admit" | "settle" | "abandon">;
}): CodeWorktreeBranchSuggestionPort {
  const { persistence } = deps;
  const ports = {
    scratchRoot: join(deps.providerDataDirectory, "harness", "work"),
    uuid: randomUUID,
    open: (input: {
      readonly projectId: ProjectId;
      readonly providerInstanceId: ProviderInstance["id"];
      readonly modelId: ProviderModel["id"];
    }) => {
      const instance = persistence.readProviderInstance(input.providerInstanceId);
      const model = persistence
        .readProviderCatalog?.(input.providerInstanceId)
        ?.models.find((candidate) => String(candidate.id) === String(input.modelId));
      if (
        instance === undefined ||
        !instance.enabled ||
        model === undefined ||
        deps.providerRuntimeRegistry.observedState(input.providerInstanceId)?.readiness !== "ready"
      ) {
        return { status: "refused" as const, reason: "provider-unavailable" as const };
      }
      const project = persistence.readProject(input.projectId);
      if (
        project?.type !== THREAD_ROUTE.checkout ||
        project.lifecycle !== "active" ||
        !deps.isProjectPolicyTargetAllowed(project, instance.id, model.id)
      ) {
        return { status: "refused" as const, reason: "not-allowed" as const };
      }
      try {
        return {
          status: "ready" as const,
          driver: makeConfiguredProviderDriver(instance, deps.configuredDriverOptions()),
        };
      } catch {
        return { status: "refused" as const, reason: "provider-unavailable" as const };
      }
    },
    admit: (input: {
      readonly projectId: ProjectId;
      readonly providerInstanceId: ProviderInstance["id"];
      readonly modelId: ProviderModel["id"];
    }) => {
      const reservationId = decodeSpendCeilingReservationId(randomUUID());
      const admission = deps.spendCeiling?.admit({
        reservationId,
        // A draft has no thread yet, so only the Project's ceilings can apply.
        threadId: reservationId,
        threadType: "thread.checkout",
        projectId: String(input.projectId),
        turnUpperBoundTokens: SUGGESTION_TOKEN_BOUND,
        // The selected gateway can set its own prices for any model ID.
        estimatedCostUsdMicros: "unknown",
        countsAsTurn: false,
        skipTurnAndRunTimeCeiling: true,
      });
      if (admission?.status === "refused") return { status: "refused" as const };
      return {
        status: "admitted" as const,
        // Recorded under the Project before the reservation goes: no thread
        // exists for a ceiling to find the spend by.
        settle: (usage: TurnUsage | undefined) => {
          try {
            recordUnplannedUsage(
              {
                connection: persistence.connection,
                journal: persistence.journal,
                clock: () => new Date().toISOString(),
                uuid: randomUUID,
              },
              {
                aggregateType: WORKTREE_BRANCH_SUGGESTION_USAGE_AGGREGATE_TYPE,
                aggregateId: String(input.projectId),
                requestShape: WORKTREE_BRANCH_SUGGESTION_REQUEST_SHAPE,
                providerInstanceId: input.providerInstanceId,
                modelId: input.modelId,
                usage,
              },
            );
          } catch {
            // A ledger that refuses the record still releases the reservation.
          }
          deps.spendCeiling?.settle({
            reservationId,
            ...(usage === undefined
              ? {}
              : { observedTokens: usage.inputTokens + usage.outputTokens }),
          });
        },
        abandon: () => deps.spendCeiling?.abandon({ reservationId }),
      };
    },
  };
  const resolveSemanticTarget = (input: {
    readonly projectId: ProjectId;
    readonly providerInstanceId: ProviderInstance["id"];
    readonly modelId: ProviderModel["id"];
  }): Readonly<{
    providerInstanceId: ProviderInstance["id"];
    modelId: ProviderModel["id"];
  }> => {
    // Prefer the person's configured lightweight automatic model (threadTitles)
    // for semantic branch naming when it is ready and allowed by this Project's
    // provider policy, avoiding multi-second stalls on heavy reasoning models.
    const titleSetting = persistence.readShellSettings?.()?.settings.threadTitles;
    if (titleSetting !== undefined && titleSetting.source !== "first-message") {
      const choice =
        titleSetting.source === "api" ? titleSetting.apiModel : titleSetting.subscriptionModel;
      if (choice !== undefined) {
        const instance = persistence.readProviderInstance(choice.providerInstanceId);
        const model = persistence
          .readProviderCatalog?.(choice.providerInstanceId)
          ?.models.find((candidate) => String(candidate.id) === String(choice.modelId));
        const project = persistence.readProject(input.projectId);
        if (
          instance !== undefined &&
          instance.enabled &&
          model !== undefined &&
          threadTitleEndpointSource(instance) === titleSetting.source &&
          deps.providerRuntimeRegistry.observedState(choice.providerInstanceId)?.readiness ===
            "ready" &&
          project?.type === THREAD_ROUTE.checkout &&
          project.lifecycle === "active" &&
          deps.isProjectPolicyTargetAllowed(project, instance.id, model.id)
        ) {
          return { providerInstanceId: instance.id, modelId: model.id };
        }
      }
    }
    return { providerInstanceId: input.providerInstanceId, modelId: input.modelId };
  };

  return {
    suggest: (input) => {
      const target =
        input.semantic === true
          ? resolveSemanticTarget(input)
          : { providerInstanceId: input.providerInstanceId, modelId: input.modelId };
      return suggestWorktreeBranchWords(ports, {
        projectId: input.projectId,
        providerInstanceId: target.providerInstanceId,
        modelId: target.modelId,
        draft: input.draft,
        ...(input.semantic === undefined ? {} : { semantic: input.semantic }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
    },
  };
}
