import type {
  PermissionMode,
  ProviderExecutionPolicy,
  FolderThreadAccess,
} from "@octant/contracts";

/**
 * What each access level is called: the names in the composer's Access menu.
 * Every client, card, summary and refusal reads them here, so a level never
 * has a second name.
 */
const ACCESS_LEVEL_NAMES: Readonly<Record<PermissionMode, string>> = {
  auto: "Auto",
  "ask-first": "Ask first",
  "accept-edits": "Accept edits",
  plan: "Plan",
  "full-access": "Full access",
};

/**
 * A level's name from any of the forms it is stored in: a picker's mode, a
 * folder thread's access or a Code posture. The approval-gated posture is Ask
 * first, and Auto where a reviewer answers its prompts (`reviewed`).
 */
export function accessLevelName(
  level: PermissionMode | FolderThreadAccess | ProviderExecutionPolicy,
  reviewed = false,
): string {
  if (level === "approval-gated") return ACCESS_LEVEL_NAMES[reviewed ? "auto" : "ask-first"];
  return ACCESS_LEVEL_NAMES[level === "auto-accept-edits" ? "accept-edits" : level];
}

/** The name on a receipt of what a run was granted, where Plan also says what it allows. */
export function accessLevelReceiptName(policy: ProviderExecutionPolicy, reviewed = false): string {
  return policy === "plan" ? "Plan · read-only" : accessLevelName(policy, reviewed);
}

/** The level as part of a sentence: "Each run starts a new thread, asking first". */
export function accessLevelPhrase(level: FolderThreadAccess): string {
  if (level === "ask-first") return "asking first";
  return level === "auto-accept-edits" ? "accepting edits" : `at ${accessLevelName(level)}`;
}
