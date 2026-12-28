import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  THREAD_SECRET_ENVIRONMENT_PREFIX,
  type ThreadSecretDelivery,
  type ThreadSecretKind,
  type ThreadSecretLifetime,
  type ThreadSecretRequestedDelivery,
} from "@octant/contracts/thread-secrets";

export interface ThreadSecretSetting {
  readonly mode: ThreadRoute;
  readonly strict: boolean;
  readonly kind: ThreadSecretKind;
}

export type ThreadSecretOffer =
  | { readonly status: "unsupported-mode" }
  | {
      readonly status: "offered";
      readonly lifetimes: ReadonlyArray<ThreadSecretLifetime>;
      readonly defaultLifetime: ThreadSecretLifetime;
    };

export type ThreadSecretLifetimeDecision =
  | { readonly status: "allowed"; readonly lifetime: ThreadSecretLifetime }
  | {
      readonly status: "refused";
      readonly failure: "unsupported-mode" | "refused-by-strict" | "lifetime-not-offered";
    };

export interface ThreadSecretDeliveryName {
  readonly field: string;
  readonly secretName: string;
  readonly environmentName: string;
}

const LIFETIMES: ReadonlyArray<ThreadSecretLifetime> = [
  "this-command",
  "this-turn",
  "1-hour",
  "24-hours",
  "until-archived",
  "remember",
];
const NOT_UNDER_STRICT: ReadonlySet<ThreadSecretLifetime> = new Set(["24-hours", "remember"]);
const ACCOUNT_PASSWORD_LIFETIMES: ReadonlySet<ThreadSecretLifetime> = new Set([
  "this-command",
  "this-turn",
  "1-hour",
]);

/** An account password unlocks the whole computer, so Octant keeps it at most one hour. */
function kindKeeps(kind: ThreadSecretKind, lifetime: ThreadSecretLifetime): boolean {
  return kind !== "account-password" || ACCOUNT_PASSWORD_LIFETIMES.has(lifetime);
}

/** Chat runs no commands, so a secret there has nothing to reach. */
function runsCommands(mode: ThreadSecretSetting["mode"]): boolean {
  return mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout;
}

/** The lifetimes a card shows, and the one it starts on. */
export function resolveThreadSecretOffer(
  input: ThreadSecretSetting & {
    /** How the secret will be delivered. A handle defaults to this turn. */
    readonly delivery?: ThreadSecretRequestedDelivery | undefined;
    /** What the person chose the last time this name was asked for. */
    readonly lastLifetime?: ThreadSecretLifetime | undefined;
  },
): ThreadSecretOffer {
  if (!runsCommands(input.mode)) return { status: "unsupported-mode" };
  const lifetimes = LIFETIMES.filter(
    (lifetime) =>
      kindKeeps(input.kind, lifetime) && !(input.strict && NOT_UNDER_STRICT.has(lifetime)),
  );
  const last = input.lastLifetime;
  const first =
    input.strict || input.delivery === "handle" || input.kind === "account-password"
      ? "this-turn"
      : "24-hours";
  return {
    status: "offered",
    lifetimes,
    defaultLifetime: last !== undefined && lifetimes.includes(last) ? last : first,
  };
}

/**
 * Whether an answer's lifetime still stands when it arrives. Strict and the
 * mode are read again then, so a card drawn before Strict was turned on grants
 * nothing Strict refuses.
 */
export function decideThreadSecretLifetime(
  setting: ThreadSecretSetting,
  lifetime: ThreadSecretLifetime,
): ThreadSecretLifetimeDecision {
  if (!runsCommands(setting.mode)) return { status: "refused", failure: "unsupported-mode" };
  if (!kindKeeps(setting.kind, lifetime))
    return { status: "refused", failure: "lifetime-not-offered" };
  if (setting.strict && NOT_UNDER_STRICT.has(lifetime))
    return { status: "refused", failure: "refused-by-strict" };
  return { status: "allowed", lifetime };
}

/**
 * How a saved secret reaches its use. A handle never reaches the agent's shell,
 * so nothing has to be kept out of it. A file is written only where the
 * thread's own commands run outside a sandbox: a sandboxed command is denied
 * every secret's folder, and reads the variable from a command Octant runs.
 * Octant cannot see which of a provider's own commands read a file, so a secret
 * for one command has none.
 */
export function resolveThreadSecretDelivery(input: {
  readonly requested: ThreadSecretRequestedDelivery;
  readonly lifetime: ThreadSecretLifetime;
  readonly strict: boolean;
  /** The thread's own commands run inside a sandbox Octant holds. */
  readonly commandsConfined: boolean;
  readonly freshEachUse: boolean;
  /** Account passwords stay out of plaintext files whenever `run-with-secret` is available. */
  readonly kind?: ThreadSecretKind | undefined;
  readonly hasRunWithSecret?: boolean | undefined;
}): ThreadSecretDelivery {
  if (input.requested === "handle") return "handle";
  if (input.freshEachUse) return "each-use";
  if (input.requested === "environment") return "environment";
  if (input.kind === "account-password" && input.hasRunWithSecret !== false) return "environment";
  return input.strict || input.commandsConfined || input.lifetime === "this-command"
    ? "environment"
    : "file-and-environment";
}

/** The file and variable names a request's fields become, in the order it named them. */
export function threadSecretDeliveries(
  name: string,
  fields: ReadonlyArray<string> | undefined,
): ReadonlyArray<ThreadSecretDeliveryName> {
  const delivery = (field: string, secretName: string): ThreadSecretDeliveryName => ({
    field,
    secretName,
    environmentName: `${THREAD_SECRET_ENVIRONMENT_PREFIX}${secretName}`,
  });
  return fields === undefined
    ? [delivery(name, name)]
    : fields.map((field) => delivery(field, `${name}_${field}`));
}
