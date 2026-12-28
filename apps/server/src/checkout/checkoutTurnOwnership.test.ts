import {
  decodeThreadId,
  decodeCodeOperationId,
  decodeCodeCheckoutId,
  decodeProviderSessionId,
  decodeCodeEvidenceReference,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { CheckoutTurnOwnership, turnFoldersOverlap } from "./checkoutTurnOwnership";

const threadId = decodeThreadId("93000000-0000-4000-8000-000000000001");
const otherThread = decodeThreadId("93000000-0000-4000-8000-000000000002");
const operationId = decodeCodeOperationId("93000000-0000-4000-8000-000000000003");
const otherOperation = decodeCodeOperationId("93000000-0000-4000-8000-000000000004");
const command = {
  kind: "start-provider-turn",
  operationId,
  threadId,
  checkoutId: decodeCodeCheckoutId("93000000-0000-4000-8000-000000000005"),
  sessionId: decodeProviderSessionId("93000000-0000-4000-8000-000000000006"),
  prompt: decodeCodeEvidenceReference({
    contentId: "93000000-0000-4000-8000-000000000007",
    digest: "0".repeat(64),
    byteLength: 10,
  }),
} as const;

describe("Checkout turn ownership", () => {
  it("recognizes overlapping writable roots through extra and selected folders in either direction", () => {
    const first = { checkoutRoot: "/project/app", extraFolders: ["/assets"] };
    for (const second of [
      { checkoutRoot: "/other", extraFolders: ["/project/app"] },
      { checkoutRoot: "/other", extraFolders: ["/project/app/src"] },
      { checkoutRoot: "/other", providerRoot: "/project" },
      { checkoutRoot: "/other", extraFolders: ["/assets/icons"] },
    ]) {
      expect(turnFoldersOverlap(first, second)).toBe(true);
      expect(turnFoldersOverlap(second, first)).toBe(true);
    }
    expect(turnFoldersOverlap(first, { checkoutRoot: "/project/app-test" })).toBe(false);
  });

  it("keeps admission busy through overlapping checks without claiming an operation", () => {
    const ownership = new CheckoutTurnOwnership();
    const first = ownership.holdAdmission(threadId);
    const second = ownership.holdAdmission(threadId);
    first();
    first();
    expect(ownership.turnUnderWay(threadId)).toBe(true);
    expect(ownership.holdsTurn(threadId)).toBe(false);
    expect(ownership.operationLive(operationId)).toBe(false);
    expect(ownership.turnUnderWay(otherThread)).toBe(false);
    second();
    expect(ownership.turnUnderWay(threadId)).toBe(false);
  });

  it("a stale start releases neither its retry nor a later start in the same thread", () => {
    const ownership = new CheckoutTurnOwnership();
    const retry = { ...command };
    const later = { ...command, operationId: otherOperation };
    ownership.noteStart(command);
    ownership.noteStart(retry);
    ownership.noteStart(later);
    ownership.clearStart(command);
    expect(ownership.pending(threadId, operationId)).toBe(true);
    expect(ownership.pending(otherThread, operationId)).toBe(false);
    expect(ownership.liveInThread(threadId, operationId)).toBe(true);
    ownership.clearStart(retry);
    expect(ownership.operationLive(operationId)).toBe(false);
    expect(ownership.holdsTurn(threadId)).toBe(true);
    ownership.clearStart(later);
    expect(ownership.turnUnderWay(threadId)).toBe(false);
  });

  it("ties recovery to the thread even when a retry finishes before the first start", () => {
    const ownership = new CheckoutTurnOwnership();
    const retry = { ...command };
    ownership.noteStart(command);
    ownership.noteStart(retry);
    ownership.clearStart(retry);
    expect(ownership.pending(threadId, operationId)).toBe(true);
    expect(ownership.liveInThread(threadId, operationId)).toBe(true);
    expect(ownership.liveInThread(otherThread, operationId)).toBe(false);
    ownership.clearStart(command);
    expect(ownership.operationLive(operationId)).toBe(false);
  });

  it("a replayed running result cannot launch or abandon a different accepted turn", () => {
    const ownership = new CheckoutTurnOwnership();
    const launch = vi.fn();
    const turn = { thread: { id: threadId }, operationId };
    ownership.accept(turn, launch);
    expect(ownership.takeUnlaunched(threadId, otherOperation)).toBeUndefined();
    expect(ownership.takeUnlaunched(otherThread, operationId)).toBeUndefined();
    ownership.takeUnlaunched(threadId, operationId)?.launch();
    expect(ownership.takeUnlaunched(threadId, operationId)).toBeUndefined();
    expect(launch).toHaveBeenCalledOnce();
    const next = { thread: { id: threadId }, operationId: otherOperation };
    ownership.release(turn);
    ownership.accept(next, vi.fn());
    ownership.release(turn);
    expect(ownership.active.get(threadId)).toBe(next);
  });

  it("a journaled wait ends event polling while the provider is still shutting down", () => {
    const ownership = new CheckoutTurnOwnership();
    const turn = { thread: { id: threadId }, operationId, lastPersistedState: "waiting" as const };
    ownership.noteStart(command);
    expect(ownership.holdsOperation(operationId)).toBe(true);
    ownership.accept(turn, vi.fn());
    expect(ownership.holdsOperation(operationId)).toBe(false);
    expect(ownership.operationLive(operationId)).toBe(true);
    expect(ownership.detachAll()).toEqual([turn]);
    expect(ownership.turnUnderWay(threadId)).toBe(false);
  });
});
