// Versioned host replies double as identifiers for older clients. A different
// spelling can leave a deleted draft behind, retry a successful creation, or
// attach to the wrong terminal. Translate only at the point of display.
export const THREAD_RESPONSE_MESSAGES = {
  missing: "Chat thread was not found.",
  deleting: "Chat thread is being deleted.",
  alreadyExists: "Code thread already exists.",
  terminalElsewhere: "Terminal belongs to another code thread.",
} as const;
