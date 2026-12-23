const STATUS_WORDS: Readonly<Record<string, string>> = {
  queued: "Queued",
  starting: "Starting",
  running: "Working",
  waiting: "Waiting",
  completed: "Finished",
  failed: "Failed",
  interrupted: "Interrupted",
  cancelled: "Cancelled",
};

/** The host's lifecycle status in the words the interface uses for it. */
export function subagentStatusWord(lifecycleStatus: string): string {
  return STATUS_WORDS[lifecycleStatus] ?? lifecycleStatus;
}

const ROLE_WORDS: Readonly<Record<string, string>> = {
  research: "Research",
  implementation: "Implement",
  review: "Review",
  custom: "Custom",
};

export function subagentRoleWord(role: string): string {
  return ROLE_WORDS[role] ?? role;
}
