import { describe, expect, it } from "vitest";
import {
  CONNECT_SHARED_ROUTES,
  decodeConnectInvitationRequest,
  decodeConnectSharedAddRequest,
  decodeConnectSharedBookPart,
  decodeConnectSharedOutcome,
  decodeConnectShares,
} from "./connectSharedStore";

const DIGEST = "ab".repeat(32);
const SHARE = "5a".repeat(16);
const AT = "2026-12-29T12:00:00.000Z";
/** 12 bytes, 2 KB and 16 bytes more, in base64url. */
const NOTE = "n".repeat(2_768);

const none = {
  status: "ok",
  rules: 1,
  takes: true,
  space: { bytes: 0, mostBytes: 1_000 },
  people: { count: 0 },
  cards: [],
  shares: [],
  invitations: [],
  answers: [],
};
const head = { share: SHARE, person: 1, place: 0, last: "0".repeat(64) };

describe("what a computer hears about shares", () => {
  it("has a place for each thing that may be so, and for nothing else", () => {
    const every = {
      ...head,
      waitsFor: [DIGEST],
      held: true,
      stopped: true,
      leaving: true,
      asks: [DIGEST],
      leaves: [1],
    };
    const shares = { ...none, people: { count: 1, most: 5 }, shares: [head, every] };
    expect(decodeConnectShares(shares)).toEqual(shares);
    for (const other of [
      { ...head, more: 1 },
      { ...head, held: false },
      { ...head, waitsFor: [] },
      // Nobody leaves their own.
      { ...head, leaves: [0] },
      { ...head, share: SHARE.toUpperCase() },
    ]) {
      expect(() => decodeConnectShares({ ...none, shares: [other] })).toThrow();
    }
    expect(() => decodeConnectShares({ ...none, title: "Plan" })).toThrow();
  });

  it("is a part of a book, that nothing is left of it, or a refusal", () => {
    for (const answer of [
      { status: "ok", entries: [], place: 1, last: DIGEST, seals: [] },
      { status: "over" },
      { status: "refused", kind: "not-found" },
    ]) {
      expect(decodeConnectSharedBookPart(answer)).toEqual(answer);
    }
    expect(() => decodeConnectSharedBookPart({ status: "over", place: 1 })).toThrow();
    expect(() =>
      decodeConnectSharedBookPart({ status: "ok", entries: [], place: 0, last: DIGEST, seals: [] }),
    ).toThrow();
  });

  it("is that something was taken, why it was not, or a refusal", () => {
    for (const answer of [
      { status: "done" },
      { status: "not-taken", why: "key-due" },
      { status: "refused", kind: "too-many", retryAfterSeconds: 2 },
    ]) {
      expect(decodeConnectSharedOutcome(answer)).toEqual(answer);
    }
    expect(() => decodeConnectSharedOutcome({ status: "not-taken", why: "tired" })).toThrow();
  });
});

describe("what a computer sends", () => {
  it("adds one entry or more, and never none", () => {
    expect(() => decodeConnectSharedAddRequest({ share: SHARE, entries: [], seals: [] })).toThrow();
    const entry = { text: "{}", signature: `${"A".repeat(86)}==` };
    const withReplacing = { share: SHARE, entries: [entry], seals: [], replacing: SHARE };
    expect(decodeConnectSharedAddRequest(withReplacing)).toEqual(withReplacing);
    expect(() =>
      decodeConnectSharedAddRequest({ ...withReplacing, replacing: "not-a-share-id" }),
    ).toThrow();
    const withNextHead = {
      share: SHARE,
      entries: [entry],
      seals: [],
      nextHead: { place: 2, entry: DIGEST },
    };
    expect(decodeConnectSharedAddRequest(withNextHead)).toEqual(withNextHead);
    expect(() =>
      decodeConnectSharedAddRequest({
        ...withNextHead,
        nextHead: { place: 0, entry: DIGEST },
      }),
    ).toThrow();
  });

  it("invites with a locked note of the one size that all have", () => {
    const invites = { invitation: SHARE, share: SHARE, until: AT, offer: NOTE, seals: [] };
    expect(decodeConnectInvitationRequest(invites)).toEqual(invites);
    for (const offer of [NOTE.slice(1), `${NOTE}n`]) {
      expect(() => decodeConnectInvitationRequest({ ...invites, offer })).toThrow();
    }
  });

  it("goes to routes that begin alike, and to each once", () => {
    const routes = Object.values(CONNECT_SHARED_ROUTES);
    expect(new Set(routes).size).toBe(routes.length);
    for (const route of routes) expect(route).toMatch(/^\/v1\/shares(\/[a-z]+)?$/);
  });
});
