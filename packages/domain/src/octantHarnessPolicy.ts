import type { ProviderInstance, ProviderObservedState } from "@octant/contracts/providers";
import {
  DEFAULT_HARNESS_COMMAND_OUTPUT_KILOBYTES,
  DEFAULT_HARNESS_COMMAND_SECONDS,
  DEFAULT_HARNESS_MODEL_SILENCE_SECONDS,
  DEFAULT_HARNESS_REQUEST_TRIES,
  type OctantHarnessSettings,
  type ShellSettings,
} from "@octant/contracts/shell";
import { isNativeHarnessDriverKind } from "./providerPolicy";

/**
 * What a person is told wherever Octant Harness would have run a thread while
 * it is off. It names the page with the switch and the other way on, because an
 * account that is on and ready would otherwise read as broken.
 */
export const OCTANT_HARNESS_OFF_MESSAGE =
  "Octant Harness is off. Turn it on in Settings › Octant Harness, or choose another model.";

/**
 * The same where a conversation uses multiple models and waits for one of
 * those. They answer whichever model it shows, so choosing another is no way on.
 */
export const OCTANT_HARNESS_OFF_POOL_MESSAGE =
  "Octant Harness is off. Turn it on in Settings › Octant Harness, or turn off Use multiple models.";

/** Whether a message was refused with one of these, so that its thread never took it. */
export function isOctantHarnessOffRefusal(message: string): boolean {
  return message === OCTANT_HARNESS_OFF_MESSAGE || message === OCTANT_HARNESS_OFF_POOL_MESSAGE;
}

/** What a conversation with a fixed model says instead: it has no other model to choose. */
export const OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE =
  "Octant Harness is off. Turn it on in Settings › Octant Harness to continue here.";

/** Octant Harness with every limit at its default, on or off as asked. */
export function defaultOctantHarnessSettings(enabled: boolean): OctantHarnessSettings {
  return {
    enabled,
    modelSilenceSeconds: DEFAULT_HARNESS_MODEL_SILENCE_SECONDS,
    requestTries: DEFAULT_HARNESS_REQUEST_TRIES,
    commandSeconds: DEFAULT_HARNESS_COMMAND_SECONDS,
    commandOutputKilobytes: DEFAULT_HARNESS_COMMAND_OUTPUT_KILOBYTES,
  };
}

/**
 * Octant Harness as it is set now. Settings that name no choice come from a
 * host older than the switch, where the harness always ran; a host that knows
 * the switch settles it before anything can start.
 */
export function octantHarnessSettings(
  settings: Pick<ShellSettings, "octantHarness"> | undefined,
): OctantHarnessSettings {
  return settings?.octantHarness ?? defaultOctantHarnessSettings(true);
}

/**
 * Whether Settings lists Octant Harness's page: while the harness is on, and
 * while the computer keeps an endpoint, which Voice, images and thread titles
 * go on using with the harness off.
 */
export function octantHarnessPageListed(
  settings: Pick<ShellSettings, "octantHarness">,
  instances: ReadonlyArray<Pick<ProviderInstance, "driverKind">>,
): boolean {
  return (
    octantHarnessSettings(settings).enabled ||
    instances.some((instance) => isNativeHarnessDriverKind(instance.driverKind))
  );
}

/**
 * Whether Octant Harness, and nothing else, keeps this account from running a
 * thread: the harness runs it and the harness is off. An account another
 * runtime drives never depends on it.
 */
export function octantHarnessWithholds(
  instance: Pick<ProviderInstance, "driverKind">,
  harness: Pick<OctantHarnessSettings, "enabled">,
): boolean {
  return !harness.enabled && isNativeHarnessDriverKind(instance.driverKind);
}

/**
 * Whether an account may run threads and agents on this host now: it is on,
 * and where Octant Harness runs it, so is the harness. A feature that only
 * borrows the account's endpoint asks for the account's own switch instead.
 */
export function providerRunsThreads(
  instance: Pick<ProviderInstance, "driverKind" | "enabled">,
  harness: Pick<OctantHarnessSettings, "enabled">,
): boolean {
  return instance.enabled && !octantHarnessWithholds(instance, harness);
}

/** The same question for a client, which reads the host's answer from the runtime it reported. */
export function reportedProviderRunsThreads(
  instance: Pick<ProviderInstance, "enabled">,
  observed: Pick<ProviderObservedState, "threadsOff"> | undefined,
): boolean {
  return instance.enabled && observed?.threadsOff === undefined;
}
