import { THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import {
  decodeAgentProfile,
  type AgentProfile,
  type AgentProfileId,
} from "@octant/contracts/agent-profile";

/**
 * The profile every host has for automations. A definition names a profile, and
 * no page makes one, so without this a host with no saved profile could hold no
 * automation. It asks first and names no model, skill or tool: the model and
 * the access level are the person's own choices, kept on the definition, and
 * this widens neither. It is fixed and never journaled, so nobody can edit or
 * remove it. A change to what it allows needs a new version, which makes
 * every automation saved under the old one stop and ask for a new save.
 */
export const HOST_AUTOMATION_PROFILE: AgentProfile = decodeAgentProfile({
  id: "0c7a0000-a070-4a70-8a70-000000000001",
  displayName: "Automations",
  approvedSkillIds: [],
  toolConstraints: [],
  modelConstraints: [],
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
  compatibleModes: [...THREAD_ROUTES],
  version: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

export function isHostAutomationProfile(profileId: string): boolean {
  return profileId === String(HOST_AUTOMATION_PROFILE.id);
}

/** The saved profiles, which still come first, and then the host's own. */
export function withHostAutomationProfile(
  saved: ReadonlyArray<AgentProfile>,
): ReadonlyArray<AgentProfile> {
  return [
    ...saved.filter((profile) => !isHostAutomationProfile(String(profile.id))),
    HOST_AUTOMATION_PROFILE,
  ];
}

/** The profile an automation names, the host's own included. */
export function readAutomationProfile(
  readSaved: (profileId: AgentProfileId) => AgentProfile | undefined,
  profileId: AgentProfileId,
): AgentProfile | undefined {
  return isHostAutomationProfile(String(profileId))
    ? HOST_AUTOMATION_PROFILE
    : readSaved(profileId);
}
