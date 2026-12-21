import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  continuationDestination,
  DesktopContinuation,
  decodeDesktopContinuationCommand,
  decodeDesktopContinuationTarget,
  decodeDesktopOffer,
} from "./continueOnDesktop";

const threadId = "30000000-0000-4000-8000-000000000001";
const turnId = "40000000-0000-4000-8000-000000000002";
const diff = { checkoutId: turnId, path: "src/app.ts" };

describe("desktop locations", () => {
  it("admits a turn of any mode and a checkout file in Code only", () => {
    for (const mode of ["chat", "work", "code"]) {
      const target = { mode, threadId, turnId };
      expect(decodeDesktopContinuationTarget(target)).toEqual(target);
      for (const addition of [
        { prompt: "draft" },
        { url: "http://example.org" },
        { windowId: threadId },
        { diff },
      ]) {
        expect(() => decodeDesktopContinuationTarget({ ...target, ...addition })).toThrow();
      }
    }
    const file = { mode: "code", threadId, diff };
    expect(decodeDesktopContinuationTarget(file)).toEqual(file);
    expect(() => decodeDesktopContinuationTarget({ ...file, mode: "chat" })).toThrow();
    expect(() =>
      decodeDesktopContinuationTarget({ ...file, diff: { ...diff, path: "../outside" } }),
    ).toThrow();
  });
});

it("offers the selected phone only an exact thread, turn or file on this host", () => {
  const offer = { kind: "offer", deviceId: turnId };
  for (const target of [
    { mode: "chat", threadId },
    { mode: "work", threadId, turnId },
    { mode: "code", threadId, diff },
  ]) {
    expect(decodeDesktopContinuationCommand({ ...offer, target })).toEqual({ ...offer, target });
    for (const other of [
      { text: "message" },
      { draft: "private" },
      { hostId: turnId },
      { url: "https://example.org" },
    ]) {
      expect(() =>
        decodeDesktopContinuationCommand({ ...offer, target: { ...target, ...other } }),
      ).toThrow();
    }
  }
});

it("binds a message to its turn and an exact changed line to its side and snapshot", () => {
  const reply = {
    mode: "chat",
    threadId,
    turnId,
    message: { role: "assistant", contentId: threadId },
  };
  expect(decodeDesktopContinuationTarget(reply)).toEqual(reply);
  const line = { side: "original", number: 7, stateToken: "a".repeat(64) };
  const file = { mode: "code", threadId, diff: { ...diff, line } };
  expect(decodeDesktopContinuationTarget(file)).toEqual(file);
  for (const invalid of [
    { ...reply, turnId: undefined },
    { ...reply, mode: "code" },
    { ...reply, message: { role: "user", text: "input" } },
    ...[{ number: 0 }, { side: "both" }, { stateToken: "" }].map((change) => ({
      ...file,
      diff: { ...diff, line: { ...line, ...change } },
    })),
  ])
    expect(() => decodeDesktopContinuationTarget(invalid)).toThrow();
});

it("names a design on a thread for a window to send, and never for a phone", () => {
  const canvas = { canvasId: threadId, blockId: "site" };
  const design = { mode: "work", threadId, canvas };
  expect(decodeDesktopContinuationTarget(design)).toEqual(design);
  expect(continuationDestination(decodeDesktopContinuationTarget(design))).toBe("design");
  const offer = { kind: "offer", deviceId: turnId, target: design };
  expect(decodeDesktopContinuationCommand(offer)).toEqual(offer);
  // A design goes as a place alone, never with a draft; a thread may carry one.
  expect(() => decodeDesktopContinuationCommand({ ...offer, draftText: "Look" })).toThrow();
  expect(
    decodeDesktopContinuationCommand({
      kind: "offer",
      deviceId: turnId,
      target: { mode: "work", threadId },
      draftText: "Look",
    }),
  ).toMatchObject({ draftText: "Look" });
  expect(() =>
    Schema.decodeUnknownSync(DesktopContinuation)({
      target: design,
      title: "Site",
      draftText: "Look",
    }),
  ).toThrow();
  for (const invalid of [
    { ...design, turnId },
    { mode: "code", threadId, diff, canvas },
    { ...design, canvas: { ...canvas, blockId: "" } },
    { ...design, canvas: { ...canvas, blockId: "../site" } },
    { ...design, canvas: { ...canvas, canvasId: "not-a-canvas" } },
    { ...design, canvas: { ...canvas, frameId: "home" } },
  ])
    expect(() => decodeDesktopContinuationTarget(invalid)).toThrow();
  // A phone sends the computer a thread, a turn or a file, never a design.
  expect(() => decodeDesktopOffer(design)).toThrow();
  expect(() => decodeDesktopOffer({ kind: "offer", target: design, draftText: "hi" })).toThrow();
  expect(decodeDesktopOffer({ mode: "work", threadId })).toEqual({ mode: "work", threadId });
});
