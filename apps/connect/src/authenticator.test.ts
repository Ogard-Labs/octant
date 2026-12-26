import { describe, expect, test } from "bun:test";
import {
  authenticatorCode,
  authenticatorSetup,
  authenticatorStep,
  mintAuthenticatorSecret,
} from "./authenticator.ts";

/** "12345678901234567890", which RFC 6238 counts its examples with. */
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("a code from an authenticator app", () => {
  test("is the one the standard says", () => {
    const examples = [
      [59, "287082"],
      [1_111_111_109, "081804"],
      [1_111_111_111, "050471"],
      [1_234_567_890, "005924"],
      [2_000_000_000, "279037"],
      [20_000_000_000, "353130"],
    ] as const;
    for (const [seconds, code] of examples) {
      expect(authenticatorCode(SECRET, Math.floor(seconds / 30))).toBe(code);
      expect(authenticatorStep(SECRET, code, seconds * 1000)).toBe(Math.floor(seconds / 30));
    }
  });

  test("works thirty seconds early and late, however it is spaced, and not after that", () => {
    const now = 1_234_567_890_000;
    const step = Math.floor(now / 30_000);
    for (const away of [-1, 0, 1]) {
      const code = authenticatorCode(SECRET, step + away);
      expect(authenticatorStep(SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(
        step + away,
      );
    }
    for (const away of [-2, 2]) {
      expect(
        authenticatorStep(SECRET, authenticatorCode(SECRET, step + away), now),
      ).toBeUndefined();
    }
    expect(authenticatorStep(SECRET, "", now)).toBeUndefined();
  });

  test("starts from a secret of its own, in a link any such app reads", () => {
    const secret = mintAuthenticatorSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(mintAuthenticatorSecret()).not.toBe(secret);
    const { link, qr } = authenticatorSetup(secret, "connect.example.ts.net");
    const { hostname, pathname, protocol, searchParams } = new URL(link);
    expect([protocol, hostname]).toEqual(["otpauth:", "totp"]);
    expect(decodeURIComponent(pathname)).toBe("/Octant Connect panel:connect.example.ts.net");
    expect(searchParams.get("secret")).toBe(secret);
    expect(searchParams.get("issuer")).toBe("Octant Connect panel");
    expect(qr.path).toMatch(/^(M\d+ \d+h1v1h-1z)+$/);
    expect(qr.size).toBeGreaterThan(29);
  });
});
