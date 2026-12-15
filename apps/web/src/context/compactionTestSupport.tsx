import type { ContextCompactionCause } from "@octant/contracts/context";
import type { ReactNode } from "react";
import { vi } from "vitest";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "./composerContextMeterScope";
import { compactionStateFixture, contextFixture } from "./contextFixtures";
import type { SessionCompactionController } from "./useSessionCompaction";

/**
 * Puts a composer in the active pane of a thread the host reports as being
 * compacted, the way the shell wraps a thread's surface.
 */
export function CompactingThread(props: {
  readonly children: ReactNode;
  /** The rule that started it; absent for one the person asked for. */
  readonly cause?: ContextCompactionCause;
}) {
  const subject = contextFixture().subject;
  const executor = {
    kind: "runtime",
    driverKind: "codex",
    providerInstanceId: contextFixture().modelLimits.providerInstanceId,
  } as const;
  const controller: SessionCompactionController = {
    state: compactionStateFixture(subject, {
      compaction: { status: "refused", reason: "compaction-running" },
      latestCompaction: {
        status: "running",
        compactionId: "60000000-0000-4000-8000-000000000001",
        executor,
        requestedAt: "2026-07-18T20:00:00.000Z",
        ...(props.cause === undefined ? {} : { cause: props.cause }),
      },
    }),
    starting: false,
    stateUnknown: false,
    compact: vi.fn(async () => undefined),
    compactFirst: vi.fn(async () => "started" as const),
  };
  return (
    <ComposerContextMeterProvider
      compaction={{ controller, names: { provider: () => undefined, model: () => undefined } }}
      status="not-planned"
      subjectKey="compacting-thread"
    >
      <ComposerContextMeterGate enabled>{props.children}</ComposerContextMeterGate>
    </ComposerContextMeterProvider>
  );
}
