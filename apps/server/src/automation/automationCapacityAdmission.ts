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
 *
 * `reservationId` from the dispatcher names the run, not a reservation: a run
 * holds at most one grant at a time, so a second attempt that overlaps the
 * first waits instead of taking a second slot.
 */
export function createAutomationCapacityAdmission(options: {
  readonly scheduler: Pick<ProviderCapacityScheduler, "submit" | "markRunning" | "recordTerminal">;
  readonly newReservationId: () => string;
}): AutomationCapacityAdmissionPort {
  const { scheduler } = options;
  const holding = new Set<string>();
  return {
    admit: (input) => {
      const run = input.reservationId;
      if (holding.has(run)) {
        return {
          kind: "waiting",
          message: "This routine run already holds provider capacity for its launch.",
        };
      }
      let reservationId: CapacityReservationId;
      try {
        reservationId = decodeCapacityReservationId(options.newReservationId());
        const submission = scheduler.submit({
          reservationId,
          subject: decodeContextSubjectRef({
            aggregateType: "code-thread",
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
          return {
            kind: "waiting",
            message: "Provider capacity is unavailable for Automation dispatch.",
          };
        }
        scheduler.markRunning(reservationId);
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
      holding.add(run);
      let released = false;
      return {
        kind: "admitted",
        release: () => {
          if (released) return;
          released = true;
          holding.delete(run);
          try {
            scheduler.recordTerminal({ reservationId, outcome: "completed" });
          } catch {
            // Capacity release is best-effort; the claim lease bounds retry.
          }
        },
      };
    },
  };
}
