import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  buildModelPickerGroups,
  isMediaProfileDriverKind,
  type PickerGroup,
  type RoleSuggestionModel,
} from "@octant/domain";
import type { ProviderReadiness } from "@octant/contracts";
import { isComposerReasoningOption } from "../providers/composerReasoningOption";
import type { ProviderController } from "../providers/useProviderController";
import { ADVISOR_ROLE } from "./modelRoles";
import type { NativeHarnessProviderOption } from "./NativeHarnessRoutingPanel";

/** Every enabled provider a role may name, with the models each reports. */
export function modelRoleProviderOptions(
  controller: ProviderController | undefined,
): ReadonlyArray<NativeHarnessProviderOption> {
  if (controller === undefined) return [];
  return controller.instances
    .filter((instance) => instance.enabled && !isMediaProfileDriverKind(instance.driverKind))
    .map((instance) => {
      const observed = controller.observedByInstance.get(instance.id);
      return {
        instanceId: String(instance.id),
        label: instance.displayName,
        modelCount: observed?.models.length ?? 0,
        ...(observed === undefined ? {} : { readiness: observed.readiness }),
      };
    });
}

/**
 * Every enabled provider's models as the compact chooser lists them, grouped by
 * provider. A role holds any connected provider's model, because coordinator
 * workers run as ordinary checkout threads; the harness itself steps past the ones
 * it cannot run. Chat's grouping lists every model, Chat-only ones included,
 * because a role may answer without tools and the panel says so beside the choice.
 * An endpoint Octant Harness keeps from running agents is listed too, and marked:
 * a saved choice keeps its name, and `roleModelGroups` decides who may pick it.
 */
export function modelRolePickerGroups(
  controller: ProviderController | undefined,
): ReadonlyArray<PickerGroup> {
  if (controller === undefined) return [];
  return buildModelPickerGroups({
    instances: controller.instances,
    observedByInstance: controller.observedByInstance,
    providerOrder: controller.defaults.providerOrder,
    hiddenModels: controller.defaults.hiddenModels,
    mode: THREAD_ROUTE.text,
    withThreadsOff: true,
  });
}

/** The providers an agent can run on now: an endpoint runs none while Octant Harness is off. */
export function agentModelGroups(groups: ReadonlyArray<PickerGroup>): ReadonlyArray<PickerGroup> {
  return groups.filter((group) => group.threadsOff === undefined);
}

/**
 * Whether a role's model runs agents, and so waits with its endpoint while
 * Octant Harness is off. Sees images asks its model one question at a time,
 * which an endpoint answers either way, and the Advisor is the harness's own:
 * it is set up on the harness's page, on or off.
 */
export function roleRunsAgents(roleId: string): boolean {
  return roleId !== "vision" && roleId !== ADVISOR_ROLE.id;
}

/** The models one role may be given: for a role that runs agents, those an agent can run on now. */
export function roleModelGroups(
  roleId: string,
  groups: ReadonlyArray<PickerGroup>,
): ReadonlyArray<PickerGroup> {
  return roleRunsAgents(roleId) ? agentModelGroups(groups) : groups;
}

/**
 * The facts a suggestion may use, one per listed model. A group is present
 * only when the provider is signed in and ready, and runs agents now, so a role
 * never starts from a model that cannot answer. `atUsageLimit` comes from the
 * usage the window has.
 */
export function roleSuggestionModels(
  groups: ReadonlyArray<PickerGroup>,
  atUsageLimit: (providerInstanceId: string) => boolean,
): ReadonlyArray<RoleSuggestionModel> {
  return agentModelGroups(groups).flatMap((group) =>
    group.sections.flatMap((section) =>
      section.models.map((picker) => {
        const levels = picker.model.options.flatMap((option) =>
          option.kind === "selection" && isComposerReasoningOption(option) ? option.values : [],
        );
        return {
          providerInstanceId: String(group.instance.id),
          providerKind: group.instance.driverKind,
          providerLabel: group.instance.displayName,
          modelId: String(picker.model.id),
          displayName: picker.model.displayName,
          readsImages: picker.model.inputModalities.includes("image"),
          toolsReady: picker.toolCapable,
          ready: group.readiness === "ready",
          atUsageLimit: atUsageLimit(String(group.instance.id)),
          ...(levels.length === 0 ? {} : { reasoningLevels: levels }),
        };
      }),
    ),
  );
}

/** What each endpoint last reported, by instance id, for the tags on a role's models. */
export function nativeHarnessReadinessById(
  providers: ReadonlyArray<NativeHarnessProviderOption>,
): ReadonlyMap<string, ProviderReadiness> {
  return new Map(
    providers.flatMap((option) =>
      option.readiness === undefined ? [] : ([[option.instanceId, option.readiness]] as const),
    ),
  );
}
