import { Schema } from "effect";
import { expect, it } from "vitest";
import {
  decodePersonalMoveCommand,
  decodePersonalMoveRecord,
  decodePersonalMoveReply,
  decodePersonalMoveRequest,
  decodePersonalMoveResult,
  encodePersonalMoveCommand,
  encodePersonalMoveReply,
  encodePersonalMoveRequest,
  encodePersonalMoveResult,
  PersistedPersonalMoveRecord,
} from "./threadMoveRequests";

const id = "11111111-1111-4111-8111-111111111111";
const digest = "a".repeat(64);
const move = {
  moveId: id,
  source: id,
  destination: id,
  threadId: id,
  provider: id,
  model: "continueCode",
  sendVersion: 1,
  receiveVersion: 1,
  revision: 1,
  digest,
};
const project = { projectId: id, bindingRevisionId: id, name: "code" };
const checkout = {
  checkout: { repository: digest, head: "b".repeat(40), branch: "work", plan: true },
  project,
};
const start = { checkoutId: id, expectedVersion: 1 };

it("translates the first message at the computer or phone boundary only", () => {
  const confirm = { kind: "confirm", destination: id, threadId: id, review: digest } as const;
  expect(decodePersonalMoveCommand({ ...confirm, continueChat: true })).toEqual({
    ...confirm,
    continueText: true,
  });
  expect(encodePersonalMoveCommand({ ...confirm, continueFolder: true })).toEqual({
    ...confirm,
    continueWork: true,
  });
  expect(() =>
    decodePersonalMoveCommand({ ...confirm, continueWork: true, continueFolder: true }),
  ).toThrow();
  const complete = {
    status: "complete",
    name: "Office",
    destination: id,
    destinationThreadId: id,
  } as const;
  const next = { ...start, submissionId: id };
  const answer = { ...complete, nextCheckout: next };
  expect(encodePersonalMoveResult(answer)).toEqual({ ...complete, nextCode: next });
  expect(decodePersonalMoveResult(encodePersonalMoveResult(answer))).toEqual(answer);
});

it("retains Project, provider and branch text in both directions between computers", () => {
  const activate = { kind: "activate", destinationThreadId: id } as const;
  const wire = {
    ...activate,
    claimCodeStart: true,
    move: { ...move, code: checkout, continueCode: true },
  };
  const request = decodePersonalMoveRequest(wire);
  expect(request).toEqual({
    ...activate,
    claimCheckoutStart: true,
    move: { ...move, checkout, continueCheckout: true },
  });
  expect(encodePersonalMoveRequest(request)).toEqual(wire);
  const active = { status: "active", moveId: id, destinationThreadId: id, digest } as const;
  const reply = decodePersonalMoveReply({ ...active, newCode: start });
  expect(reply).toEqual({ ...active, newCheckout: start });
  expect(encodePersonalMoveReply(reply)).toEqual({ ...active, newCode: start });
  const folder = { nameDigest: digest, bindingDigest: digest, plan: false };
  expect(decodePersonalMoveRequest({ kind: "check", work: folder })).toEqual({
    kind: "check",
    folder,
  });
});

it("replays a released receipt and accepts only current fields for new journal entries", () => {
  const replay = Schema.decodeUnknownSync(PersistedPersonalMoveRecord, {
    onExcessProperty: "error",
  });
  const receipt = { phase: "active", destinationThreadId: id } as const;
  const previous = {
    ...receipt,
    move: { ...move, code: checkout, continueCode: true },
    codeStart: start,
  };
  const current = {
    ...receipt,
    move: { ...move, checkout, continueCheckout: true },
    checkoutStart: start,
  };
  expect(replay(previous)).toEqual(current);
  expect(replay(current)).toEqual(current);
  expect(decodePersonalMoveRecord(current)).toEqual(current);
  expect(() => decodePersonalMoveRecord(previous)).toThrow();
  expect(() => replay({ ...previous, checkoutStart: start })).toThrow();
  expect(() => replay({ ...previous, move: { ...previous.move, checkout } })).toThrow();
});
