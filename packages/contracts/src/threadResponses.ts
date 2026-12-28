// Versioned host replies double as identifiers for older clients. A different
// spelling can leave a deleted draft behind, retry a successful creation, or
// attach to the wrong terminal. Translate only at the point of display.
export const THREAD_RESPONSE_MESSAGES = {
  missing: "Chat thread was not found.",
  deleting: "Chat thread is being deleted.",
  alreadyExists: "Code thread already exists.",
  terminalElsewhere: "Terminal belongs to another code thread.",
} as const;

// Saved interruptions use these exact prefixes to distinguish a person’s Stop
// from an interruption by a provider, an agent or another computer.
export const THREAD_STOP_MESSAGES = {
  cancelled: "Code turn was cancelled.",
  beforeLaunch: "Code turn was cancelled before provider launch.",
  duringAcquisition: "Code turn was cancelled during provider acquisition.",
  beforeSend: "Code turn was cancelled before provider send.",
  forced: "The provider attempt was stopped by force.",
} as const;
