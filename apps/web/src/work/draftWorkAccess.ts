import type { PermissionMode, ProjectId } from "@octant/contracts";
import type { GuardrailDefaults } from "../code/GuardrailLevelIndicator";

/**
 * The level a new Work thread starts at, as its composer shows it and its
 * creation command carries it: the person's pick, else that of the Project the
 * draft names, else the default for Work. Undefined until the settings and the
 * Project have been read, so a composer never names a level the thread will not
 * have. A Project on a server has no level of its own.
 */
export function draftWorkMode(input: {
  readonly picked: PermissionMode | undefined;
  readonly defaults: GuardrailDefaults | undefined;
  readonly projectId: ProjectId | undefined;
  readonly onServer: boolean;
}): PermissionMode | undefined {
  const { defaults, picked } = input;
  if (picked !== undefined || defaults === undefined) return picked;
  if (input.projectId === undefined || input.onServer) return defaults.work;
  const project = String(input.projectId);
  return defaults.projectModes.has(project)
    ? (defaults.projectModes.get(project) ?? defaults.work)
    : undefined;
}
