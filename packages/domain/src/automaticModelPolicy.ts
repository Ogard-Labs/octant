import type { ProviderInstance, ProviderReadiness } from "@octant/contracts";

/** The first-message title used when starting a thread from a paired to-do. */
export function pairedTodoThreadTitle(prompt: string): string {
  return prompt.slice(0, 60);
}

/** Titles use standalone inference on a direct API endpoint or the ChatGPT plan endpoint. */
export function threadTitleEndpointSource(
  instance: ProviderInstance,
): "api" | "subscription" | undefined {
  if (instance.driverKind !== "openai-compatible" && instance.driverKind !== "anthropic-compatible")
    return undefined;
  const configuration = instance.configuration;
  if (configuration.authentication === "directory-oauth") return undefined;
  if (configuration.oauthDescriptorId === undefined) return "api";
  if (
    instance.driverKind === "openai-compatible" &&
    configuration.authentication === "bearer" &&
    configuration.oauthDescriptorId === "chatgpt-plan"
  )
    return "subscription";
  return undefined;
}

/**
 * The jobs Octant runs on a model without the person typing: Octant Shield's
 * Judge and person memory's distilling. Each job is told apart in Settings,
 * the journal and Usage by this name.
 */
export type AutomaticModelJob = "shield-judge" | "person-memory" | "decision-review";

export const AUTOMATIC_MODEL_JOB_LABELS: Readonly<Record<AutomaticModelJob, string>> = {
  "shield-judge": "Octant Shield's reviewer",
  "person-memory": "Writing memories",
  "decision-review": "Second opinion on decisions",
};

/** What a job does for the person, as the start of its row's one sentence. */
export const AUTOMATIC_MODEL_PURPOSE: Readonly<Record<AutomaticModelJob, string>> = {
  "shield-judge": "Answers approvals for you in threads on Auto",
  "person-memory": "Notes what to remember from your finished threads",
  "decision-review": "Says what another model would choose when an agent asks you to decide",
};

/**
 * What the person is told about where an automatic call goes. It names the
 * content that leaves and the provider that receives it, and says the choice
 * is the person's alone.
 */
export const AUTOMATIC_MODEL_DISCLOSURE: Readonly<Record<AutomaticModelJob, string>> = {
  "shield-judge":
    "What the reviewer checks goes to this provider: your recent messages, the pending action and the project's root. It never sees files, tool output or web pages.",
  "person-memory":
    "What memory reads goes to this provider: the title of a finished thread, the messages you wrote in it and the memories already kept (so it does not repeat them), with secrets removed. It never sees answers, tool output or files.",
  "decision-review":
    "What the second opinion reads goes to this provider: the decision's question, why and options, and the end of the agent's reply before it (at most 3,000 characters), with secrets removed. It never sees files, tool output or web pages. Each decision costs one request.",
};

/**
 * A second opinion has no default account. The thread's own model would only
 * agree with itself, and sending a decision's text to a provider is a choice
 * the person makes, so the job stays off until one is picked.
 */
export const DECISION_REVIEW_OFF_LABEL = "Off";

/** Settings' note for every job: one choice, no automatic switching. */
export const AUTOMATIC_MODEL_NO_SWITCH_NOTE =
  "Octant never moves a job to another account by itself. If the account you chose is off or at its limit, the reviewer asks you, memory waits and a second opinion is skipped.";

/**
 * What stands between an account the person chose and a call on it, as one
 * plain sentence, or undefined when the call may go ahead. There is no
 * alternative to offer: the caller asks the person (the Judge) or waits
 * (distilling), and never picks another account.
 */
export function automaticModelUnavailableReason(input: {
  /** Absent when the account was removed. */
  readonly instance: { readonly enabled: boolean; readonly displayName?: string } | undefined;
  readonly readiness: ProviderReadiness | undefined;
  /** A usage window the provider reported as spent, not yet reset. */
  readonly atLimit: boolean;
}): string | undefined {
  if (input.instance === undefined) return "The account you chose was removed.";
  const name = input.instance.displayName ?? "The account you chose";
  if (!input.instance.enabled) return `${name} is turned off.`;
  if (input.atLimit) return `${name} is at its usage limit.`;
  if (
    input.readiness === "unavailable" ||
    input.readiness === "unauthenticated" ||
    input.readiness === "incompatible"
  ) {
    return `${name} is not ready.`;
  }
  return undefined;
}
