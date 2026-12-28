import type { PermissionMode, ProjectId } from "@octant/contracts";
import { clampToProjectLimit } from "@octant/domain/guardrail-policy";
import type { GuardrailDefaults } from "../checkout/GuardrailLevelIndicator";

/**
 * The level a new folder thread starts at, as its composer shows it and its
 * creation command carries it: the person's pick, else that of the Project the
 * draft names, else the default for Work. Undefined until the settings and the
 * Project have been read, so a composer never names a level the thread will not
 * have. A Project on a server has no level of its own.
 */
export function draftFolderMode(input: {
  readonly picked: PermissionMode | undefined;
  readonly defaults: GuardrailDefaults | undefined;
  readonly projectId: ProjectId | undefined;
  readonly onServer: boolean;
}): PermissionMode | undefined {
  const { defaults, picked } = input;
  if (defaults === undefined) return picked;
  if (input.projectId === undefined || input.onServer) return picked ?? defaults.work;
  const project = String(input.projectId);
  const mode =
    picked ??
    (defaults.projectModes.has(project)
      ? (defaults.projectModes.get(project) ?? defaults.work)
      : undefined);
  // A pick made for another Project, or before the limit was set, never
  // stands above what this Project allows.
  return mode === undefined
    ? undefined
    : clampToProjectLimit(mode, defaults.projectLimits?.get(project));
}
