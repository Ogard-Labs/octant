import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeMemberInstallCommand, MemberInstallResult } from "./shieldServers";
import {
  decodeLaunchSessionExchange,
  decodeLaunchSessionExchangeRequest,
  decodeLaunchSessionFailure,
  decodeLaunchSessionReceipt,
  decodeLaunchSessionRequest,
  isCanonicalLaunchSessionToken,
  LaunchSessionToken,
} from "./launchSession";

const windowId = "11111111-1111-4111-8111-111111111111";
const token = `${"A".repeat(42)}A`;
const decodeToken = LaunchSessionToken.make(token);

describe("SSH browser launch", () => {
  it("requires a confirmed attachment and accepts no caller-selected destination", () => {
    const command = {
      kind: "launch-ssh-host-session",
      sshSessionId: "22222222-2222-4222-8222-222222222222",
      attachmentId: "33333333-3333-4333-8333-333333333333",
      confirmLaunch: true,
    };
    expect(decodeMemberInstallCommand(command)).toEqual(command);
    for (const extra of [
      { confirmLaunch: false },
      { attachmentId: undefined },
      { origin: "http://127.0.0.1:4444" },
      { serverId: windowId },
    ]) {
      expect(() => decodeMemberInstallCommand({ ...command, ...extra })).toThrow();
    }
  });

  it("uses the same canonical launch token as a local launch", () => {
    const accepts = Schema.is(MemberInstallResult);
    expect(accepts({ kind: "ssh-host-launch", launchToken: token })).toBe(true);
    expect(accepts({ kind: "ssh-host-launch", launchToken: token + "?url=other" })).toBe(false);
  });
});

describe("isCanonicalLaunchSessionToken", () => {
  it("accepts a canonical 256-bit base64url token", () => {
    expect(isCanonicalLaunchSessionToken(token)).toBe(true);
    expect(isCanonicalLaunchSessionToken(`${"A".repeat(42)}B`)).toBe(false);
    expect(isCanonicalLaunchSessionToken("short")).toBe(false);
    expect(isCanonicalLaunchSessionToken(undefined)).toBe(false);
  });
});

describe("decodeLaunchSessionRequest", () => {
  it("decodes an admin launch-session creation request", () => {
    expect(
      decodeLaunchSessionRequest({ windowId, capability: token, origin: "http://127.0.0.1:13773" }),
    ).toEqual({
      windowId,
      capability: token,
      origin: "http://127.0.0.1:13773",
    });
  });

  it.each<[unknown, string]>([
    [{ windowId, capability: "short", origin: "http://127.0.0.1:13773" }, "capability"],
    [{ windowId: "not-a-uuid", capability: token, origin: "http://127.0.0.1:13773" }, "windowId"],
    [{ capability: token, origin: "http://127.0.0.1:13773" }, "windowId"],
    [{ windowId, capability: token }, "origin"],
    [{ windowId, capability: token, origin: "http://127.0.0.1:13773", extra: 1 }, "excess"],
  ])("rejects an invalid request %#", (input) => {
    expect(() => decodeLaunchSessionRequest(input)).toThrow();
  });
});

describe("decodeLaunchSessionReceipt", () => {
  it("decodes a single-use token and its positive expiry", () => {
    expect(decodeLaunchSessionReceipt({ launchToken: token, expiresAt: 1_000 })).toEqual({
      launchToken: decodeToken,
      expiresAt: 1_000,
    });
  });

  it("rejects a non-positive expiry", () => {
    expect(() => decodeLaunchSessionReceipt({ launchToken: token, expiresAt: 0 })).toThrow();
  });
});

describe("decodeLaunchSessionExchangeRequest", () => {
  it("decodes a renderer exchange request", () => {
    expect(decodeLaunchSessionExchangeRequest({ launchToken: token })).toEqual({
      launchToken: decodeToken,
    });
  });

  it("rejects a malformed token", () => {
    expect(() => decodeLaunchSessionExchangeRequest({ launchToken: "short" })).toThrow();
  });
});

describe("decodeLaunchSessionExchange", () => {
  it("decodes the authenticated window identity and capability", () => {
    expect(decodeLaunchSessionExchange({ windowId, capability: token })).toEqual({
      windowId,
      capability: token,
    });
  });
});

describe("decodeLaunchSessionFailure", () => {
  it.each<[unknown, string]>([
    [{ category: "invalid", message: "Launch session token is invalid." }, "invalid"],
    [{ category: "unauthorized", message: "Launch session is unauthorized." }, "unauthorized"],
    [{ category: "unavailable", message: "Launch sessions are unavailable." }, "unavailable"],
  ])("decodes a %s failure", (value) => {
    expect(decodeLaunchSessionFailure(value)).toEqual(value);
  });

  it("rejects an unknown failure category", () => {
    expect(() => decodeLaunchSessionFailure({ category: "conflict", message: "nope" })).toThrow();
  });
});
