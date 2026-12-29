import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { THREAD_STREAM_BY_ROUTE, type ThreadStream } from "@octant/contracts/thread-route";
/**
 * The mode commands the usage-limit defaults run: each mode's ordinary
 * schedule-resume and snooze-at-reset commands, sent as the host (the routine
 * host scope, journaled as the `system` actor) with the resume record marked
 * `origin: "default"`. Kept apart from the wiring so the same code the host
 * runs is what the mode services' tests drive.
 */
import {
  decodeAggregateVersion,
  decodeCodeOperationId,
  decodeThreadId,
  decodeEventActor,
  type WindowId,
} from "@octant/contracts";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { FolderlessThreadServiceExecutionContext } from "../folderless/folderlessThreadService";
import type { CheckoutThreadServiceExecutionContext } from "../checkout/checkoutThreadService";
import type { FolderThreadExecutionContext } from "../folder/folderThreadService";
import type { UsageLimitStop } from "./usageLimitDefaults";

export interface UsageLimitDefaultCommandPorts {
  /** The routine host scope the commands run under; no window lends them identity. */
  readonly hostScope: WindowId;
  /** The thread aggregate's current version, read when the command is built. */
  readonly readVersion: (aggregateType: ThreadStream, threadId: string) => number;
  readonly [THREAD_ROUTE.text]: {
    readonly execute: (
      input: unknown,
      context?: FolderlessThreadServiceExecutionContext,
    ) => Promise<unknown>;
  };
  readonly [THREAD_ROUTE.folder]: {
    readonly execute: (
      windowId: WindowId,
      input: unknown,
      context?: FolderThreadExecutionContext,
    ) => Promise<unknown>;
  };
  readonly [THREAD_ROUTE.checkout]: {
    readonly execute: (
      windowId: WindowId,
      input: never,
      signal?: AbortSignal,
      context?: CheckoutThreadServiceExecutionContext,
    ) => unknown;
  };
}

export function usageLimitDefaultCommands(ports: UsageLimitDefaultCommandPorts): {
  readonly scheduleResume: (stop: UsageLimitStop) => Promise<void>;
  readonly snoozeAtReset: (stop: UsageLimitStop) => Promise<void>;
} {
  const hostActor = decodeEventActor({ kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID });
  const version = (stop: UsageLimitStop) =>
    decodeAggregateVersion(ports.readVersion(THREAD_STREAM_BY_ROUTE[stop.mode], stop.threadId));
  return {
    scheduleResume: async (stop) => {
      const expectedVersion = version(stop);
      const context = { usageResumeOrigin: "default" as const, actor: hostActor };
      if (stop.mode === THREAD_ROUTE.text) {
        await ports[THREAD_ROUTE.text].execute(
          {
            kind: THREAD_COMMAND.text.scheduleUsageResume,
            threadId: stop.threadId,
            expectedVersion,
            turnId: stop.turnId,
            attemptId: stop.attemptId,
          },
          context,
        );
      } else if (stop.mode === THREAD_ROUTE.folder) {
        await ports[THREAD_ROUTE.folder].execute(
          ports.hostScope,
          {
            kind: THREAD_COMMAND.folder.scheduleUsageResume,
            threadId: stop.threadId,
            expectedVersion,
            turnId: stop.turnId,
          },
          context,
        );
      } else {
        await ports[THREAD_ROUTE.checkout].execute(
          ports.hostScope,
          {
            kind: THREAD_COMMAND.checkout.scheduleUsageResume,
            threadId: decodeThreadId(stop.threadId),
            expectedVersion,
            operationId: decodeCodeOperationId(stop.turnId),
          } as never,
          undefined,
          context,
        );
      }
    },
    snoozeAtReset: async (stop) => {
      const expectedVersion = version(stop);
      const context = { actor: hostActor };
      if (stop.mode === THREAD_ROUTE.text) {
        await ports[THREAD_ROUTE.text].execute(
          {
            kind: THREAD_COMMAND.text.snoozeAtUsageReset,
            threadId: stop.threadId,
            expectedVersion,
          },
          context,
        );
      } else if (stop.mode === THREAD_ROUTE.folder) {
        await ports[THREAD_ROUTE.folder].execute(
          ports.hostScope,
          {
            kind: THREAD_COMMAND.folder.snoozeAtUsageReset,
            threadId: stop.threadId,
            expectedVersion,
          },
          context,
        );
      } else {
        await ports[THREAD_ROUTE.checkout].execute(
          ports.hostScope,
          {
            kind: THREAD_COMMAND.checkout.snoozeAtUsageReset,
            threadId: decodeThreadId(stop.threadId),
            expectedVersion,
          } as never,
          undefined,
          context,
        );
      }
    },
  };
}
