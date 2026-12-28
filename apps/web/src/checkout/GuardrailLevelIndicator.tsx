import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { PermissionMode } from "@octant/contracts/providers";
import type { ProjectAccessLimit, ProjectSummary } from "@octant/contracts/projects";
import type { FolderThreadAccess } from "@octant/contracts";
import { createContext, useContext } from "react";
import {
  clampToProjectLimit,
  defaultPermissionModeFor,
  defaultWorkPermissionModeFor,
  guardrailScopeOf,
  type GuardrailLevelScope,
} from "@octant/domain/guardrail-policy";
import { accessLevelName } from "@octant/domain/access-level-names";
import { TaskAccessDetails, useTaskAccessFacts } from "./TaskAccessDetails";

/**
 * The defaults a thread's level can come from, so a thread can say whether
 * its level is the global default, its Project's, or its own. Absent outside
 * the app shell (a paired device's page), where the indicator names the level
 * alone.
 */
export interface GuardrailDefaults {
  readonly [THREAD_ROUTE.checkout]: PermissionMode;
  readonly [THREAD_ROUTE.folder]: PermissionMode | undefined;
  readonly projectModes: ReadonlyMap<string, PermissionMode | undefined>;
  /** The highest level a Project allows, for the Projects that set one. */
  readonly projectLimits?: ReadonlyMap<string, ProjectAccessLimit>;
}

/** The defaults a thread's level can come from, read from Settings and the Projects. */
export function guardrailDefaultsOf(input: {
  readonly checkoutSettings: Parameters<typeof defaultPermissionModeFor>[0]["settings"];
  readonly folderSettings: { readonly defaultAccess: FolderThreadAccess } | undefined;
  readonly projects: ReadonlyArray<ProjectSummary>;
}): GuardrailDefaults {
  const code = defaultPermissionModeFor({ settings: input.checkoutSettings });
  const work =
    input.folderSettings === undefined
      ? undefined
      : defaultWorkPermissionModeFor({ settings: input.folderSettings });
  const overrides: Array<[string, PermissionMode | undefined]> = [];
  const limits: Array<[string, ProjectAccessLimit]> = [];
  for (const project of input.projects) {
    if (project.type === THREAD_ROUTE.text) continue;
    if (project.accessLimit !== undefined) limits.push([String(project.id), project.accessLimit]);
    // A checkout Project that remembered Full access before Project modes existed
    // starts threads in Full access, as it always did.
    const own =
      project.defaultPermissionMode ??
      (project.type === THREAD_ROUTE.checkout && project.codeAccessPersistence === "project-default"
        ? "full-access"
        : undefined);
    // Where the person's default is above the Project's highest level, the
    // Project is what gives its threads their level.
    const start = own ?? (project.type === THREAD_ROUTE.checkout ? code : work);
    const held = start === undefined ? undefined : clampToProjectLimit(start, project.accessLimit);
    overrides.push([String(project.id), held === start ? own : held]);
  }
  return {
    code,
    work,
    projectModes: new Map(overrides),
    projectLimits: new Map(limits),
  };
}

export const GuardrailDefaultsContext = createContext<GuardrailDefaults | undefined>(undefined);

/**
 * The highest level a Project allows, so no picker offers one above it.
 * Undefined without a limit, and where the Projects have not been read: the
 * host refuses a level above the limit either way.
 */
export function useProjectAccessLimit(
  projectId: string | undefined,
): ProjectAccessLimit | undefined {
  const defaults = useContext(GuardrailDefaultsContext);
  return projectId === undefined ? undefined : defaults?.projectLimits?.get(projectId);
}

const SCOPE_WORDS: Readonly<Record<GuardrailLevelScope, string>> = {
  global: "your default",
  project: "this Project",
  thread: "this thread",
};

/** Where a thread's level in force comes from, or undefined when the defaults are unknown. */
export function useGuardrailScope(input: {
  readonly surface: FolderBoundRoute;
  readonly projectId: string;
  readonly mode: PermissionMode;
}): GuardrailLevelScope | undefined {
  const defaults = useContext(GuardrailDefaultsContext);
  const globalDefault = input.surface === THREAD_ROUTE.checkout ? defaults?.code : defaults?.work;
  if (defaults === undefined || globalDefault === undefined) return undefined;
  return guardrailScopeOf({
    mode: input.mode,
    projectDefault: defaults.projectModes.get(input.projectId),
    globalDefault,
  });
}

/** The first row of a thread's info panel: its level and where the level came from. */
export function ThreadGuardrailLevel(props: {
  readonly surface: FolderBoundRoute;
  readonly projectId: string;
  readonly mode: PermissionMode;
  /**
   * Whether a reviewer can run for this thread. A thread stored at Auto with
   * none asks first, as the Access menu already says, so the header names
   * Ask first rather than claim a reviewer is in force.
   */
  readonly autoSupported: boolean;
  readonly factsVersion?: number;
  readonly factsActivity?: string;
}) {
  const scope = useGuardrailScope(props);
  const read = useTaskAccessFacts(props.mode, props.factsVersion, props.factsActivity);
  const selectedOnly = read.context !== undefined && read.facts?.effectiveMode === undefined;
  const inForce =
    read.facts?.effectiveMode ??
    (selectedOnly
      ? props.mode
      : props.mode === "auto" && !props.autoSupported
        ? "ask-first"
        : props.mode);
  const currentDefault = read.facts?.default;
  const scopeText =
    currentDefault?.status === "known"
      ? currentDefault.matchesSelected
        ? currentDefault.scope === "project"
          ? "Matches this Project’s default"
          : "Matches your default"
        : "Differs from the default"
      : read.facts === undefined
        ? selectedOnly
          ? "Effective level not reported"
          : undefined
        : "Default not reported";
  return (
    <>
      <GuardrailLevelIndicator
        mode={inForce}
        scope={scope}
        scopeText={scopeText}
        selectedOnly={selectedOnly}
      />
      <TaskAccessDetails read={read} />
    </>
  );
}

/** The level in force on a thread and the scope it came from. */
export function GuardrailLevelIndicator(props: {
  readonly mode: PermissionMode;
  readonly scope?: GuardrailLevelScope | undefined;
  readonly scopeText?: string | undefined;
  readonly selectedOnly?: boolean;
}) {
  const label = accessLevelName(props.mode);
  return (
    <p className="guardrail-level" data-mode={props.mode}>
      <span className="guardrail-level__mode">
        {props.selectedOnly ? `Selected ${label}` : label}
      </span>
      {props.scopeText !== undefined ? (
        <span className="guardrail-level__scope">{props.scopeText}</span>
      ) : props.scope === undefined ? null : (
        <span className="guardrail-level__scope">Set by {SCOPE_WORDS[props.scope]}</span>
      )}
    </p>
  );
}
