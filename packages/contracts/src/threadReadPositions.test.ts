import { describe, expect, it } from "vitest";
import { FolderlessNavigationRow } from "./folderlessThreads";
import { decodeHostAnswer } from "./hostAnswer";
import {
  MAX_THREAD_READ_POSITIONS_PER_REQUEST,
  decodeThreadReadPositionRequest,
  decodeThreadReadPositionResult,
  decodeThreadReadThrough,
} from "./threadReadPositions";

const THREAD = "11111111-1111-4111-8111-111111111111";

describe("thread read position contracts", () => {
  it("decodes a batch of read positions and a mark unread request", () => {
    expect(
      decodeThreadReadPositionRequest({
        kind: "read-through",
        positions: [{ mode: "code", threadId: THREAD, sequence: 42 }],
      }).kind,
    ).toBe("read-through");
    expect(
      decodeThreadReadPositionRequest({ kind: "mark-unread", mode: "chat", threadId: THREAD }).kind,
    ).toBe("mark-unread");
  });

  it("refuses an empty batch, an oversized batch and unknown fields", () => {
    expect(() =>
      decodeThreadReadPositionRequest({ kind: "read-through", positions: [] }),
    ).toThrow();
    const many = Array.from({ length: MAX_THREAD_READ_POSITIONS_PER_REQUEST + 1 }, () => ({
      mode: "code",
      threadId: THREAD,
      sequence: 1,
    }));
    expect(() =>
      decodeThreadReadPositionRequest({ kind: "read-through", positions: many }),
    ).toThrow();
    expect(() =>
      decodeThreadReadThrough({ mode: "code", threadId: THREAD, sequence: 1, extra: true }),
    ).toThrow();
    expect(() =>
      decodeThreadReadThrough({ mode: "code", threadId: THREAD, sequence: -1 }),
    ).toThrow();
  });

  it("decodes both answers a host gives", () => {
    expect(decodeThreadReadPositionResult({ kind: "recorded", accepted: 3 }).kind).toBe("recorded");
    expect(
      decodeThreadReadPositionResult({ kind: "refused", reason: "not-shared", message: "no" }).kind,
    ).toBe("refused");
  });

  it("decodes a Chat navigation row with and without read state", () => {
    const decode = decodeHostAnswer(FolderlessNavigationRow);
    const base = {
      id: THREAD,
      title: "Hello",
      providerInstanceId: "22222222-2222-4222-8222-222222222222",
      followUpOpen: false,
      updatedAt: "2026-12-12T12:00:00.000Z",
      lastSequence: 9,
    };
    const without = decode(base) as { readThrough?: number };
    expect(without.readThrough).toBeUndefined();
    const withState = decode({ ...base, readThrough: 5, markedUnread: true }) as {
      readThrough?: number;
      markedUnread?: true;
    };
    expect(withState.readThrough).toBe(5);
    expect(withState.markedUnread).toBe(true);
  });
});
