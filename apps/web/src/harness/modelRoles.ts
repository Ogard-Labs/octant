import {
  MAX_NATIVE_HARNESS_SLOT_CANDIDATES,
  nativeHarnessSlotCandidateKey,
  type NativeHarnessJob,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessSlot,
  type NativeHarnessSlotCandidate,
  type NativeHarnessSlotId,
} from "@octant/contracts";
import type { PickerGroup, RoleSuggestion } from "@octant/domain";
import { agentModelGroups } from "./modelRoleOptions";

export interface ModelRolePresentation {
  readonly id: string;
  readonly label: string;
  readonly meaning: string;
}

/** Every job a live server caller resolves through the routing table. */
export const SERVER_RESOLVED_JOBS: ReadonlyArray<NativeHarnessJob> = [
  "lead",
  "researcher",
  "implementer",
  "reviewer",
  "image-understanding",
  "summary",
  "advisor",
  "custom",
];

const SERVER_RESOLVED_JOB_SET: ReadonlySet<NativeHarnessJob> = new Set(SERVER_RESOLVED_JOBS);

/**
 * Built-in slots kept in the wire schema for saved settings, hidden from
 * Settings when no server-resolved job explicitly binds to them.
 */
export const UNRESOLVED_BUILT_IN_SLOT_IDS: ReadonlySet<string> = new Set(["plan", "smol"]);

const HIDDEN_ROLE_PRESENTATIONS: ReadonlyArray<ModelRolePresentation> = [
  {
    id: "plan",
    label: "Planner",
    meaning: "Plans the work, splits it up and reads what comes back.",
  },
  {
    id: "smol",
    label: "Small jobs",
    meaning: "Turns feedback into a short repository rule for review.",
  },
];

/**
 * Slot ids targeted by any server-resolved job in the given routing
 * configurations (host routing and optional Project override).
 */
export function activeBoundSlotIds(
  ...configurations: ReadonlyArray<NativeHarnessRoutingConfiguration | undefined>
): ReadonlySet<string> {
  const bound = new Set<string>();
  for (const configuration of configurations) {
    if (configuration === undefined) continue;
    for (const binding of configuration.jobSlots) {
      if (SERVER_RESOLVED_JOB_SET.has(binding.job)) {
        bound.add(String(binding.slotId));
      }
    }
  }
  return bound;
}

/**
 * The primary roles to show for the given routing configurations: always the
 * server-resolved built-in roles, plus any otherwise-hidden built-in slot
 * (`plan`, `smol`) that a live server-resolved job currently binds to.
 */
export function visibleModelRoles(
  ...configurations: ReadonlyArray<NativeHarnessRoutingConfiguration | undefined>
): ReadonlyArray<ModelRolePresentation> {
  const bound = activeBoundSlotIds(...configurations);
  const extra = HIDDEN_ROLE_PRESENTATIONS.filter((role) => bound.has(role.id));
  return extra.length === 0 ? MODEL_ROLES : [...MODEL_ROLES, ...extra];
}

/**
 * The server-resolved roles a person sees, in the order the work gets harder.
 * Each is a slot in the routing table; the CLI and the guide still call them slots.
 */
export const MODEL_ROLES: ReadonlyArray<ModelRolePresentation> = [
  {
    id: "task",
    label: "Scout",
    meaning: "Quick reads: searching, looking things up, reading logs and CI output.",
  },
  {
    id: "quick",
    label: "Quick edit",
    meaning: "Lint and format fixes, renames, one-line fixes, copy and docs edits.",
  },
  {
    id: "default",
    label: "Builder",
    meaning:
      "Ordinary features, bug fixes and tests. Every empty role uses it, and it takes over when a thread's own model stops answering.",
  },
  {
    id: "deep",
    label: "Hard problems",
    meaning: "Hard debugging, architecture, security-sensitive work and anything a Builder failed.",
  },
  { id: "slow", label: "Reviewer", meaning: "Checks a finished change." },
  {
    id: "vision",
    label: "Sees images",
    meaning:
      "Describes an attached image for a model that cannot read images. Empty, such images are refused.",
  },
];

export const ADVISOR_ROLE: ModelRolePresentation = {
  id: "advisor",
  label: "Advisor",
  meaning:
    "A second model reviews each turn and can pause the run for you. It costs one extra request per turn.",
};

function builtInRolePresentation(id: string): ModelRolePresentation | undefined {
  return (
    MODEL_ROLES.find((role) => role.id === id) ??
    (id === ADVISOR_ROLE.id ? ADVISOR_ROLE : undefined) ??
    HIDDEN_ROLE_PRESENTATIONS.find((role) => role.id === id)
  );
}

export function rolePresentation(id: string): ModelRolePresentation {
  return builtInRolePresentation(id) ?? { id, label: id, meaning: "A custom role." };
}

/**
 * A role as this host's person sees it: a role of their own shows the name
 * they gave it, and its id where it has none.
 */
export function rolePresentationIn(
  configuration: Pick<NativeHarnessRoutingConfiguration, "slots">,
  id: string,
): ModelRolePresentation {
  const builtIn = builtInRolePresentation(id);
  if (builtIn !== undefined) return builtIn;
  const label = configuration.slots.find((slot) => String(slot.id) === id)?.label;
  return { id, label: label ?? id, meaning: "A custom role." };
}

/** Whether the role is one of the person's own: removing its last model removes the role. */
export function isOwnModelRole(id: string): boolean {
  return builtInRolePresentation(id) === undefined;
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

/** What an empty role does, in the words its chooser shows. */
export function emptyRoleLabel(id: string): string {
  if (id === "default") return "Choose model";
  // The advisor and Sees images are off until chosen: the advisor costs a
  // request every turn, and the Builder may not read images at all. Every
  // other role borrows the Builder.
  if (id === "advisor" || id === "vision") return "Off";
  return "Same as Builder";
}

/** A role with no models is not configured; its flags go with it. */
export function slotWithCandidates(
  id: string,
  saved: NativeHarnessSlot | undefined,
  candidates: ReadonlyArray<NativeHarnessSlotCandidate>,
): NativeHarnessSlot | undefined {
  if (candidates.length === 0) return undefined;
  const nextCandidates = candidates.slice(0, MAX_NATIVE_HARNESS_SLOT_CANDIDATES);
  const base: NativeHarnessSlot = saved ?? {
    id: id as NativeHarnessSlotId,
    candidates: nextCandidates,
  };
  if (
    base.overflowPromotion !== undefined &&
    hasCandidate(nextCandidates, base.overflowPromotion)
  ) {
    const { overflowPromotion: _dropped, ...withoutPromotion } = base;
    return { ...withoutPromotion, candidates: nextCandidates };
  }
  return { ...base, candidates: nextCandidates };
}

export type RoleFlag = "askBeforeUsing" | "continueOnFallback";

/**
 * Stores a flag only when it differs from its default (Ask before using is off,
 * Continue on the fallback is on), so a role a person never touched stays as it
 * was saved.
 */
export function slotWithFlag(slot: NativeHarnessSlot, flag: RoleFlag, value: boolean) {
  const { askBeforeUsing, continueOnFallback, ...rest } = slot;
  const next = {
    askBeforeUsing: flag === "askBeforeUsing" ? value : askBeforeUsing,
    continueOnFallback: flag === "continueOnFallback" ? value : continueOnFallback,
  };
  return {
    ...rest,
    ...(next.askBeforeUsing === true ? { askBeforeUsing: true } : {}),
    ...(next.continueOnFallback === false ? { continueOnFallback: false } : {}),
  } satisfies NativeHarnessSlot;
}

export function slotWithReasoning(
  slot: NativeHarnessSlot,
  index: number,
  reasoning: string | undefined,
): NativeHarnessSlot {
  return {
    ...slot,
    candidates: slot.candidates.map((candidate, at) => {
      if (at !== index) return candidate;
      const { reasoning: _previous, ...rest } = candidate;
      return reasoning === undefined ? rest : { ...rest, reasoning };
    }),
  };
}

export function hasCandidate(
  candidates: ReadonlyArray<NativeHarnessSlotCandidate>,
  candidate: NativeHarnessSlotCandidate,
): boolean {
  const key = nativeHarnessSlotCandidateKey(candidate);
  return candidates.some((entry) => nativeHarnessSlotCandidateKey(entry) === key);
}

/**
 * The role as a suggestion would leave it. The person's flags stay (the saved
 * role is the base). A reasoning level the person set on a model stays with
 * that model; the suggestion's own hint goes in only when the row was empty.
 * A suggestion with no model changes nothing.
 */
export function slotFromSuggestion(
  id: string,
  saved: NativeHarnessSlot | undefined,
  suggestion: RoleSuggestion,
  hostId: string,
): NativeHarnessSlot | undefined {
  if (suggestion.picks.length === 0) return saved;
  const wasEmpty = (saved?.candidates.length ?? 0) === 0;
  const candidates = suggestion.picks.map((pick): NativeHarnessSlotCandidate => {
    const candidate = {
      hostId: hostId as never,
      providerInstanceId: pick.providerInstanceId as never,
      modelId: pick.modelId as never,
    };
    const kept = saved?.candidates.find(
      (entry) => nativeHarnessSlotCandidateKey(entry) === nativeHarnessSlotCandidateKey(candidate),
    )?.reasoning;
    const reasoning = wasEmpty ? pick.reasoning : kept;
    return reasoning === undefined ? candidate : { ...candidate, reasoning };
  });
  return slotWithCandidates(id, saved, candidates);
}
