import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import {
  decodeEventActor,
  decodeProviderRuntimeEvent,
  decodeFolderTurnAccepted,
} from "@octant/contracts";
import { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import { CheckoutRuntimeWorkRecorder } from "../checkout/checkoutRuntimeWorkRecorder";
import { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import { MachineChangeFeed } from "../machineChangeFeed";
import { FolderTurnLiveStore } from "../folder/folderTurnLiveStore";
import { FolderTurnProjection } from "../folder/folderTurnProjection";
import type { PersistenceService } from "../persistence/persistenceService";
import type { ScaleFixtureSummary } from "./scaleFixture";

// A warm navigation read finds the host's own registry and projection without
// exposing either to clients. All calls pass through, and the spies are gone
// before measuring. The feed cursor skips setup, including restart settlements.
export async function startStreamingTurns({
  windowGet,
  summary,
  persistence,
}: {
  readonly windowGet: (path: string) => Promise<Response>;
  readonly summary: ScaleFixtureSummary;
  readonly persistence: PersistenceService;
}) {
  const live = vi.spyOn(LiveTurnRegistry.prototype, "read");
  const latest = vi.spyOn(FolderTurnProjection.prototype, "latestForThread");
  const publish = vi.spyOn(MachineChangeFeed.prototype, "publish");
  try {
    const response = await windowGet("/api/work/navigation");
    if (!response.ok) throw new Error(`Work navigation answered ${response.status}`);
    await response.arrayBuffer();
    const registry = live.mock.contexts[0];
    const projection = latest.mock.contexts[0];
    if (!(registry instanceof LiveTurnRegistry) || !(projection instanceof FolderTurnProjection))
      throw new Error("Missing the host's live turns or Work projection");

    const actor = decodeEventActor({ kind: "system", actorId: randomUUID() });
    const clock = () => new Date().toISOString();
    const { journal, connection } = persistence;
    const evidence = new CodeEvidenceStore({ connection });
    const events = new CodeOperationEventStore({ journal, actor, clock, uuid: randomUUID });
    // The seeded operations hold open histories. Their running markers,
    // which navigation checks separately, belong to this process.
    const recorder = new CheckoutRuntimeWorkRecorder({
      journal,
      actor,
      clock,
      uuid: randomUUID,
      readVersion: persistence.readCheckoutRuntimeWorkAggregateVersion,
    });
    for (const { threadId, operationId } of summary.liveCheckoutTurns) {
      const result = recorder.open({
        id: operationId,
        threadId,
        kind: "provider-turn",
        remoteStep: undefined,
      });
      if (result.status !== "recorded") throw new Error("Could not start a checkout turn");
    }
    const workResponses = new FolderTurnLiveStore();
    const code = summary.liveCheckoutTurns.map(({ threadId, operationId, cursor }) => ({
      tracker: registry.tracker(threadId, "code-navigation"),
      append(text: string) {
        cursor = events.append({
          threadId,
          operationId,
          expectedCursor: cursor,
          event: { kind: "provider-content", channel: "message", content: evidence.put(text) },
        }).cursor;
      },
    }));
    // Startup interrupts the fixture's unfinished folder turns. Accept fresh
    // ones for those same threads, journaling before advancing the projection.
    const work = summary.liveFolderThreadIds.map((threadId) => {
      const previous = projection.latestForThread(threadId);
      if (!previous) throw new Error("Missing seeded folder turn");
      const turn = decodeFolderTurnAccepted({
        kind: "turn-accepted",
        requestId: randomUUID(),
        threadId,
        turnId: randomUUID(),
        projectId: previous.projectId,
        authority: previous.authority,
        providerSessionId: randomUUID(),
        prompt: previous.prompt,
        capabilities: previous.capabilities,
        acceptedAt: clock(),
      });
      journal.append({
        aggregate: { aggregateType: THREAD_PROTOCOL.folderTurn, aggregateId: turn.requestId },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "thread.folder.turn-accepted@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor,
            occurredAt: turn.acceptedAt,
            payload: turn,
          },
        ],
      });
      projection.apply(turn);
      return {
        tracker: registry.tracker(threadId, "work-navigation"),
        append: (text: string) => workResponses.appendResponse(threadId, turn.requestId, text),
      };
    });
    const feed = publish.mock.contexts[0];
    if (!(feed instanceof MachineChangeFeed)) throw new Error("Missing the host's change feed");
    journal.flushDerivedViews();
    const streams = [...code, ...work].map(({ tracker, append }) => {
      const identity = {
        instanceId: randomUUID(),
        sessionId: randomUUID(),
        correlationId: randomUUID(),
      };
      let sequence = 0;
      tracker.begin(clock());
      const observe = (event: object) =>
        tracker.observe(
          decodeProviderRuntimeEvent({
            ...identity,
            sequence: ++sequence,
            occurredAt: clock(),
            ...event,
          }),
        );
      return { tracker, append, observe };
    });
    return {
      feed,
      code: code.length,
      work: work.length,
      // Text alone does not invalidate navigation. Rotate a tool step through
      // each mode, so each turn completes one step per 14 bursts. The host
      // decides when (and whether) to publish an actual notice.
      burst(round: number) {
        const text = `${"streamed reply text ".repeat(29)}round ${round} ends. `;
        for (const [index, stream] of streams.entries()) {
          stream.observe({ kind: "text-delta", text });
          stream.append(text);
          if (index % code.length !== round % code.length) continue;
          const toolCallId = String(round);
          stream.observe({ kind: "tool-start", toolCallId, toolName: "Search" });
          stream.observe({ kind: "tool-success", toolCallId, summary: "Done" });
        }
      },
      stop() {
        for (const { tracker } of streams) tracker.end();
        workResponses.close();
      },
    };
  } finally {
    live.mockRestore();
    latest.mockRestore();
    publish.mockRestore();
  }
}
