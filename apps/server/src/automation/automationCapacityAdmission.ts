import {
  decodeCapacityReservationId,
  decodeContextSubjectRef,
  decodeProviderInstanceId,
  decodeProviderModelId,
  type CapacityReservationId,
} from "@octant/contracts";
import {
  ProviderCapacitySchedulerRejected,
  type ProviderCapacityScheduler,
} from "../context/providerCapacityScheduler";
import type { AutomationCapacityAdmissionPort } from "./automationModeDispatchPorts";

/**
 * Admits a routine run's launch against the host's provider capacity.
 *
 * A run that finds its provider full does not queue inside the scheduler: it
 * withdraws its request and holds nothing while it waits, and the routine
 * scheduler offers it again. Each attempt is a reservation of its own. Reusing
 * one id for every attempt left the first attempt's request queued, so every
 * later attempt was refused as a duplicate and the run waited until the host
 * restarted, while the orphaned request took the next free slot and held it.
 * A waiting run keeps no place in the queue, so a person's own turns go first;
 * when a slot frees on a provider a run waits for, `wake` asks for a pass so
 * the run need not wait for the next scheduled one.
 *
 * `reservationId` from the dispatcher names the run, not a reservation: a run
 * holds at most one admission at a time, so a second attempt that overlaps
 * the first waits instead of taking a second slot. An admission held longer
 * than the launch claim's lease belongs to a launch that never settled: its
 * claim has expired and the run may be launched again, so the next admission
 * any run asks for gives it up (its slot frees and its usage stays counted at
 * the estimate, as for work whose end nobody saw).
 */
export function createAutomationCapacityAdmission(options: {
  readonly scheduler: Pick<
    ProviderCapacityScheduler,
    "submit" | "markRunning" | "recordTerminal" | "releaseUnstarted" | "onCapacityFreed"
  >;
  readonly newReservationId: () => string;
  readonly now: () => number;
  /** The launch claim's lease; an admission outliving it is given up. */
  readonly launchLeaseMs: number;
  /** Asks the routine scheduler for a pass soon. */
  readonly wake: () => void;
}): AutomationCapacityAdmissionPort {
  const { scheduler } = options;
  const holding = new Map<
    string,
    { readonly reservationId: CapacityReservationId; readonly admittedAtMs: number }
  >();
  /** Run → the provider it last found full. */
  const waiting = new Map<string, string>();
  scheduler.onCapacityFreed((providerInstanceId) => {
    let wake = false;
    for (const [run, provider] of waiting) {
      if (provider !== String(providerInstanceId)) continue;
      // The pass offers the run again and it asks again, so the entry is
      // dropped here and comes back only while the run still waits.
      waiting.delete(run);
      wake = true;
    }
    if (wake) options.wake();
  });

  const giveUp = (reservationId: CapacityReservationId): void => {
    try {
      scheduler.recordTerminal({ reservationId, outcome: "interrupted" });
    } catch {
      // Already ended: nothing is held.
    }
  };

  return {
    admit: (input) => {
      const run = input.reservationId;
      // Given up here rather than only when their own run asks again, so a
      // never-settling launch whose run was cancelled meanwhile frees its slot.
      const nowMs = options.now();
      for (const [heldRun, held] of holding) {
        if (nowMs - held.admittedAtMs < options.launchLeaseMs) continue;
        holding.delete(heldRun);
        giveUp(held.reservationId);
      }
      if (holding.has(run)) {
        return {
          kind: "waiting",
          message: "This automation run already holds provider capacity for its launch.",
        };
      }
      let reservationId: CapacityReservationId;
      try {
        reservationId = decodeCapacityReservationId(options.newReservationId());
        const submission = scheduler.submit({
          reservationId,
          subject: decodeContextSubjectRef({
            aggregateType: "thread.checkout",
            aggregateId: input.subjectThreadId,
          }),
          providerInstanceId: decodeProviderInstanceId(input.providerInstanceId),
          modelId: decodeProviderModelId(input.modelId),
          estimatedTokens: 0,
          requests: 1,
          origin: "thread",
        });
        if (submission.status === "queued") {
          // A never-dispatched request ends released and leaves the queue.
          scheduler.recordTerminal({ reservationId, outcome: "cancelled" });
          waiting.set(run, input.providerInstanceId);
          return {
            kind: "waiting",
            message: "Provider capacity is unavailable for Automation dispatch.",
          };
        }
      } catch (error) {
        // No provider capacity facts yet: do not invent a limit, but do not
        // block Automation behind an unconfigured scheduler.
        if (
          error instanceof ProviderCapacitySchedulerRejected &&
          error.code === "invalid-configuration"
        ) {
          return { kind: "admitted", release: () => undefined };
        }
        return {
          kind: "waiting",
          message: "Provider capacity admission failed for Automation dispatch.",
        };
      }
      waiting.delete(run);
      const admission = { reservationId, admittedAtMs: options.now() };
      holding.set(run, admission);
      return {
        kind: "admitted",
        release: (launch) => {
          // Given up after its lease, or released already.
          if (holding.get(run) !== admission) return;
          holding.delete(run);
          try {
            if (launch.reachedProvider) {
              scheduler.markRunning(reservationId);
              scheduler.recordTerminal({ reservationId, outcome: "completed" });
            } else {
              // Nothing was sent, so nothing counts against the provider's
              // request window.
              scheduler.releaseUnstarted(reservationId);
            }
          } catch {
            // Capacity release is best-effort; the claim lease bounds retry.
          }
        },
      };
    },
  };
}
