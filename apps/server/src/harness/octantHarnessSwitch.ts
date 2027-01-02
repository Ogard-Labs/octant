import type {
  OctantHarnessSettings,
  ProviderInstance,
  ProviderInstanceId,
  ShellSettings,
} from "@octant/contracts";
import {
  OCTANT_HARNESS_OFF_MESSAGE,
  octantHarnessSettings,
  octantHarnessWithholds,
  providerRunsThreads,
} from "@octant/domain/octant-harness-policy";
import { isNativeHarnessDriverKind } from "@octant/domain/provider-policy";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect } from "effect";

/** Where the host keeps Octant Harness's switch. A store without settings has no switch. */
export interface OctantHarnessSwitchStore {
  readonly readShellSettings?:
    | (() => { readonly settings: Pick<ShellSettings, "octantHarness"> } | undefined)
    | undefined;
}

/** Octant Harness as it is set at this moment: turning it on or off needs no restart. */
export function readOctantHarness(store: OctantHarnessSwitchStore): OctantHarnessSettings {
  return octantHarnessSettings(store.readShellSettings?.()?.settings);
}

/**
 * Whether an account may run threads and agents on this host now. Every path
 * that offers, starts or continues one asks this rather than the account's own
 * switch. A feature that only borrows an endpoint (speech, pictures, a title,
 * a summary) reads `enabled`, and keeps working while the harness is off.
 */
export function accountRunsThreads(
  store: OctantHarnessSwitchStore,
  instance: Pick<ProviderInstance, "driverKind" | "enabled">,
): boolean {
  return providerRunsThreads(instance, readOctantHarness(store));
}

/**
 * Whether Octant Harness runs the threads of an account. Read at each turn, so
 * a thread moved to another provider gains or loses what is the harness's own
 * with its next turn.
 */
export function runsOnOctantHarness(
  store: {
    readonly readProviderInstance: (
      id: ProviderInstanceId,
    ) => Pick<ProviderInstance, "driverKind"> | undefined;
  },
  providerInstanceId: ProviderInstanceId,
): boolean {
  const instance = store.readProviderInstance(providerInstanceId);
  return instance !== undefined && isNativeHarnessDriverKind(instance.driverKind);
}

/**
 * Why an account that is set up runs no threads now, in words for the person:
 * Octant Harness runs it, and the harness is off. Undefined for an account the
 * harness does not keep back; whether that account is on is its own question.
 */
export function harnessOffRefusal(
  store: OctantHarnessSwitchStore,
  instance: Pick<ProviderInstance, "driverKind"> | undefined,
): string | undefined {
  return instance !== undefined && octantHarnessWithholds(instance, readOctantHarness(store))
    ? OCTANT_HARNESS_OFF_MESSAGE
    : undefined;
}

/**
 * The harness's switch on the driver itself, so a path that forgot to ask
 * still starts nothing: while it is off a session refuses to start or resume.
 * A session the host opens for one request and never resumes borrows the
 * endpoint without the harness's loop or tools, and is let through. `refusal`
 * answers for the session that opens: one of a turn the host has taken on
 * has none, since turning the switch off ends no such turn.
 */
export function withOctantHarnessSwitch(
  driver: ProviderDriver,
  refusal: (sessionId: string) => string | undefined,
): ProviderDriver {
  const whileOn = (sessionId: string) =>
    Effect.suspend(() => {
      const message = refusal(sessionId);
      return message === undefined
        ? Effect.void
        : Effect.fail({ category: "unavailable" as const, message });
    });
  return {
    ...driver,
    acquire: (input) =>
      driver.acquire(input).pipe(
        Effect.map((connection) => ({
          ...connection,
          start: (start) =>
            start.singleUse === true
              ? connection.start(start)
              : Effect.flatMap(whileOn(start.sessionId), () => connection.start(start)),
          resume: (resume) =>
            Effect.flatMap(whileOn(resume.sessionId), () => connection.resume(resume)),
        })),
      ),
  };
}
