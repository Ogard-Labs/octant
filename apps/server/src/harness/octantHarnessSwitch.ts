import type {
  MultiModelRouteDecisionReceipt,
  OctantHarnessSettings,
  ProviderInstance,
  ProviderInstanceId,
  ProviderObservedState,
  ShellSettings,
  ThreadWithoutFolder,
} from "@octant/contracts";
import {
  folderlessPoolWaitsForOctantHarness,
  routeWaitsForOctantHarness,
} from "@octant/domain/folderless-stand-in-policy";
import {
  OCTANT_HARNESS_OFF_MESSAGE,
  OCTANT_HARNESS_OFF_POOL_MESSAGE,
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

/** The same, and the accounts it may keep back. */
interface OctantHarnessAccountStore extends OctantHarnessSwitchStore {
  readonly readProviderInstance: (id: ProviderInstanceId) => ProviderInstance | undefined;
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
 * Why the pool of a conversation has no model for a message, where turning
 * Octant Harness on would give it one. The pool decides who answers whichever
 * account the conversation shows, so that account has no say in this.
 */
export function harnessOffRouteRefusal(
  store: OctantHarnessAccountStore,
  route: MultiModelRouteDecisionReceipt,
): string | undefined {
  return routeWaitsForOctantHarness(route, (id) => keptBackByHarness(store, id))
    ? OCTANT_HARNESS_OFF_POOL_MESSAGE
    : undefined;
}

/**
 * Why a conversation takes no turn of a routine or a follow-up now, where that
 * is Octant Harness being off: its pool waits for it, or without a pool its
 * account does. It checks no account. It goes by the reports it is given, and
 * counts on each account without one that the harness does not keep back.
 */
export function harnessOffConversationRefusal(
  store: OctantHarnessAccountStore,
  thread: Pick<ThreadWithoutFolder, "providerInstanceId" | "modelId" | "multiModelPool">,
  observedStates: ReadonlyArray<ProviderObservedState>,
): string | undefined {
  if (thread.multiModelPool === undefined)
    return harnessOffRefusal(store, store.readProviderInstance(thread.providerInstanceId));
  const ids = [
    ...new Set(thread.multiModelPool.candidates.map((entry) => entry.providerInstanceId)),
  ];
  const accounts = {
    instances: ids.flatMap((id) => store.readProviderInstance(id) ?? []),
    observedStates,
    threadsOffInstanceIds: ids.filter((id) => keptBackByHarness(store, id)),
  };
  return folderlessPoolWaitsForOctantHarness(accounts, thread)
    ? OCTANT_HARNESS_OFF_POOL_MESSAGE
    : undefined;
}

/** How long a turn that waits goes by what an account last reported. */
const RECENT_REPORT_MS = 15 * 60_000;

/**
 * The reports that still say how an account is. Nothing renews one until the
 * account is used or checked, so an old one could keep a turn waiting for an
 * account that has been signed in to again since.
 */
export function recentAccountReports(
  reports: ReadonlyArray<ProviderObservedState>,
  now: number,
): ReadonlyArray<ProviderObservedState> {
  return reports.filter(({ observedAt }) => now - Date.parse(observedAt) < RECENT_REPORT_MS);
}

/** Whether an account that is on would run threads again with Octant Harness on. */
function keptBackByHarness(store: OctantHarnessAccountStore, id: ProviderInstanceId): boolean {
  const instance = store.readProviderInstance(id);
  return instance?.enabled === true && octantHarnessWithholds(instance, readOctantHarness(store));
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
