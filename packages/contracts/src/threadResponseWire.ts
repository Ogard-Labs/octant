// These exact replies identify outcomes to installed clients. Preserve them
// on the corresponding endpoint, even when the host uses newer wording.
export const WIRE_THREAD_RESPONSES = {
  missing: "Chat thread was not found.",
  deleting: "Chat thread is being deleted.",
  alreadyExists: "Code thread already exists.",
  terminalElsewhere: "Terminal belongs to another code thread.",
} as const;

// Older providers and saved operation records lack a separate Stop actor.
export const PREVIOUS_STOP_PREFIXES = [
  "Code turn was cancelled.",
  "Code turn was cancelled before provider launch.",
  "Code turn was cancelled during provider acquisition.",
  "Code turn was cancelled before provider send.",
] as const;
