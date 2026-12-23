import { describe, expect, it } from "vitest";
import {
  ConnectName,
  decodeConnectAbout,
  decodeConnectBrowserAddRequest,
  decodeConnectHostCommand,
  decodeConnectHostStatus,
  decodeConnectOpenRequest,
  isConnectAddress,
} from "./octantConnect";
import { Schema } from "effect";

describe("a Connect address", () => {
  it("is an origin over https, or http on loopback", () => {
    for (const right of ["https://octant.example.com", "https://a.b:8443", "http://127.0.0.1:4110"])
      expect(isConnectAddress(right)).toBe(true);
    for (const wrong of [
      "http://octant.example.com",
      "https://octant.example.com/",
      "https://octant.example.com/path",
      "https://me@octant.example.com",
      "wss://octant.example.com",
      "octant.example.com",
    ])
      expect(isConnectAddress(wrong)).toBe(false);
  });
});

describe("Connect wire shapes", () => {
  it("refuses a name that could disguise itself", () => {
    const isName = Schema.is(ConnectName);
    expect(isName("Studio")).toBe(true);
    expect(isName("Stud\u202Eoi")).toBe(false);
    expect(isName("Studio\nhttps://x")).toBe(false);
  });

  it("refuses a field it does not know", () => {
    const about = {
      service: "octant-connect",
      wireVersion: 1,
      address: "https://octant.example.com",
      email: true,
    };
    expect(decodeConnectAbout(about)).toEqual(about);
    expect(() => decodeConnectAbout({ ...about, addresses: ["a@example.com"] })).toThrow();
    expect(() => decodeConnectAbout({ ...about, wireVersion: 2 })).toThrow();
    expect(() => decodeConnectHostCommand({ kind: "pair" })).toThrow();
  });

  it("reads a socket's first message from its signed text", () => {
    const body = {
      hostId: "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11",
      identityFingerprint: "a".repeat(64),
      pairingKeyFingerprint: "b".repeat(64),
    };
    expect(decodeConnectOpenRequest(JSON.stringify(body))).toEqual(body);
    expect(() => decodeConnectOpenRequest("{")).toThrow();
  });
});

describe("accepting by typing", () => {
  it("has no place for another device's code in what a window is told", () => {
    const asking = {
      joinId: "44444444-4444-4444-8444-444444444444",
      entryId: "55555555-5555-4555-8555-555555555555",
      name: "Ada's phone",
      platform: "ios",
      computer: false,
      askedAt: "2027-01-02T10:00:00.000Z",
    };
    const status = {
      standing: { kind: "in" },
      asking: [asking],
      reachable: true,
      remoteAccess: "on",
      profile: { kind: "off" },
    };
    expect(decodeConnectHostStatus(status)).toEqual(status);
    expect(() =>
      decodeConnectHostStatus({ ...status, asking: [{ ...asking, code: "482 915" }] }),
    ).toThrow();
  });

  it("accepts by the typed code alone, never by a request the window picks", () => {
    const accept = { kind: "accept", code: "482 915" };
    expect(decodeConnectHostCommand(accept)).toEqual(accept);
    const joinId = "44444444-4444-4444-8444-444444444444";
    for (const wrong of [
      { ...accept, joinId },
      { kind: "accept", joinId },
      { ...accept, code: "482915" },
      { ...accept, code: "4829 1537" },
    ]) {
      expect(() => decodeConnectHostCommand(wrong)).toThrow();
    }
  });
});

describe("the way back from the browser", () => {
  it("is a port of this computer or the phone app, and nowhere else", () => {
    const add = (back: unknown) => decodeConnectBrowserAddRequest({ add: "passkey", back });
    for (const back of [
      { kind: "app" },
      { kind: "loopback", port: 1024 },
      { kind: "loopback", port: 65_535 },
    ]) {
      expect(add(back)).toEqual({ add: "passkey", back });
    }
    for (const back of [
      undefined,
      { kind: "loopback" },
      { kind: "loopback", port: 1023 },
      { kind: "loopback", port: 65_536 },
      { kind: "loopback", port: 4110.5 },
      { kind: "loopback", port: 4110, host: "octant.example.com" },
      { kind: "app", url: "https://octant.example.com" },
    ]) {
      expect(() => add(back)).toThrow();
    }
  });
});
