import { describe, expect, it } from "vitest";
import {
  diagnoseConnectionFailure,
  formatHostConnectionReport,
  hostConnectionFailureOf,
  hostConnectionStoppedAt,
  HostTransportFailed,
  redactConnectionDetail,
} from "./hostConnectionDiagnosis";
import { createRelayFallbackFetch } from "./pairedHostRelay";
import { RemoteConnectionError } from "./remoteConnection";
import { ListenerTrustRefused, ListenerUnreachable } from "./remoteListenerTrust";

const ORIGIN = "https://studio.tail1234.ts.net:8443";
const PIN = `sha256-${Buffer.alloc(32, 7).toString("base64url")}`;
const DEVICE_ID = "0b6f7a62-3c1e-4f0a-9d4e-5a1b2c3d4e5f";

describe("a connection diagnosis", () => {
  it("a name that does not resolve fails at address and leaves later stages not reached", () => {
    const diagnosis = diagnoseConnectionFailure(new ListenerUnreachable("address"));
    expect(diagnosis.route).toBe("direct");
    expect(diagnosis.stages).toEqual([
      { stage: "address", outcome: "failed", reason: "name-unresolved" },
      { stage: "reach", outcome: "not-reached" },
      { stage: "certificate", outcome: "not-reached" },
      { stage: "identity", outcome: "not-reached" },
      { stage: "session", outcome: "not-reached" },
    ]);
    expect(hostConnectionStoppedAt(diagnosis)).toBe("Finding the address");
  });

  it("a pin mismatch fails at certificate after address and reach passed", () => {
    // Wrapped as the connection wraps a transport failure.
    const error = new RemoteConnectionError(
      "unavailable",
      "Remote host is unavailable.",
      undefined,
      undefined,
      { cause: new ListenerTrustRefused("pin-mismatch") },
    );
    const diagnosis = diagnoseConnectionFailure(error);
    expect(diagnosis.stages.map((each) => [each.stage, each.outcome])).toEqual([
      ["address", "passed"],
      ["reach", "passed"],
      ["certificate", "failed"],
      ["identity", "not-reached"],
      ["session", "not-reached"],
    ]);
    expect(diagnosis.stages[2]?.reason).toBe("pin-mismatch");
    expect(diagnosis.nextSteps[0]).toMatch(/pair again/);
  });

  it("a browser's failure marks the transport stages unknown", () => {
    // A browser's fetch rejects with a bare TypeError that says nothing of why.
    const diagnosis = diagnoseConnectionFailure(
      new RemoteConnectionError(
        "unavailable",
        "Remote host is unavailable.",
        undefined,
        undefined,
        {
          cause: new TypeError("Failed to fetch"),
        },
      ),
    );
    expect(diagnosis.stages.every((each) => each.outcome === "unknown")).toBe(true);
    expect(hostConnectionStoppedAt(diagnosis)).toMatch(/can't see which step/);

    const signedIn = diagnoseConnectionFailure(
      new RemoteConnectionError("unauthorized", "Revoked.", "revoked", undefined, {
        stage: "session",
      }),
    );
    expect(signedIn.stages.at(-1)).toEqual({
      stage: "session",
      outcome: "failed",
      reason: "revoked",
    });
  });

  it("the relay route lists the relay stage and a relay failure names it", () => {
    const diagnosis = diagnoseConnectionFailure(new ListenerUnreachable("relay"));
    expect(diagnosis.route).toBe("relay");
    expect(diagnosis.stages.map((each) => each.stage)).toEqual([
      "relay",
      "certificate",
      "identity",
      "session",
    ]);
    expect(diagnosis.stages[0]?.outcome).toBe("failed");
  });

  it("a refusal that came through the relay names the relay route, not the direct dial that failed", async () => {
    const fetch = createRelayFallbackFetch({
      direct: async () => {
        throw new ListenerUnreachable("reach");
      },
      lookHome: () => Promise.reject(new ListenerUnreachable("reach")),
      relays: () => [
        async () => {
          throw new ListenerTrustRefused("pin-mismatch");
        },
      ],
    });
    const failure = await fetch(`${ORIGIN}/api/remote/hello`).catch((error: unknown) => error);
    const diagnosis = diagnoseConnectionFailure(failure);
    expect(diagnosis.route).toBe("relay");
    expect(diagnosis.stages).toEqual([
      { stage: "relay", outcome: "passed" },
      { stage: "certificate", outcome: "failed", reason: "pin-mismatch" },
      { stage: "identity", outcome: "not-reached" },
      { stage: "session", outcome: "not-reached" },
    ]);
  });

  it("a busy host names no step and asks the device to wait", () => {
    const diagnosis = diagnoseConnectionFailure(
      new RemoteConnectionError("unavailable", "Wait.", undefined, 60_000),
    );
    expect(diagnosis.stages.every((stage) => stage.outcome === "unknown")).toBe(true);
    expect(hostConnectionStoppedAt(diagnosis)).toMatch(/can't see which step/);
    expect(diagnosis.nextSteps).toEqual(["Wait a minute, then try again."]);
  });

  it("each failed stage offers next steps", () => {
    const failures = [
      new ListenerUnreachable("address"),
      new ListenerUnreachable("reach"),
      new ListenerUnreachable("relay"),
      new ListenerUnreachable("certificate"),
      new ListenerTrustRefused("not-private-address"),
      new RemoteConnectionError("host-changed", "Another host.", "host-changed"),
      new RemoteConnectionError("unavailable", "Wait.", undefined, 60_000),
      new TypeError("Failed to fetch"),
    ];
    for (const failure of failures) {
      const steps = diagnoseConnectionFailure(failure).nextSteps;
      expect(steps.length).toBeGreaterThanOrEqual(1);
      expect(steps.length).toBeLessThanOrEqual(3);
    }
    expect(diagnoseConnectionFailure(new ListenerUnreachable("reach")).nextSteps.join(" ")).toMatch(
      /same network|Tailscale/,
    );
  });

  it("keeps the stage of a failure reported from another process", () => {
    const failure = new HostTransportFailed("Octant couldn't reach that computer.", {
      stage: "reach",
      reason: "no-answer",
    });
    expect(failure).toBeInstanceOf(TypeError);
    expect(hostConnectionFailureOf(failure)).toEqual({ stage: "reach", reason: "no-answer" });
    expect(diagnoseConnectionFailure(failure).stages[1]).toEqual({
      stage: "reach",
      outcome: "failed",
      reason: "no-answer",
    });
  });

  it("the report holds no origin, address, name, pin, fingerprint or id", () => {
    const failure = new Error(
      `connect ECONNREFUSED 192.168.1.20:8443 for ${ORIGIN} at fd7a:115c:a1e0::1 (studio.local) ` +
        `pin ${PIN} fingerprint AB:CD:EF:01:23:45:67:89:AB device ${DEVICE_ID} key a1B2c3D4e5F6g7H8i9J0kLmN`,
    );
    const report = formatHostConnectionReport(
      diagnoseConnectionFailure(
        new RemoteConnectionError(
          "unavailable",
          "Remote host is unavailable.",
          undefined,
          undefined,
          {
            cause: failure,
          },
        ),
        "direct",
        { origin: ORIGIN },
      ),
      { appVersion: "0.9.4", at: new Date("2026-12-08T12:00:00.000Z") },
    );
    for (const secret of [
      ORIGIN,
      "studio.tail1234.ts.net",
      "studio.local",
      "192.168.1.20",
      "fd7a:115c:a1e0::1",
      PIN,
      "AB:CD:EF",
      DEVICE_ID,
      "a1B2c3D4e5F6g7H8i9J0kLmN",
    ]) {
      expect(report).not.toContain(secret);
    }
    expect(report).toContain("App version: 0.9.4");
    expect(report).toContain("Time: 2026-12-08T12:00:00.000Z");
    expect(report).toContain("Address class: tailscale");
    expect(report).toContain("Route: direct");
  });

  it("a failure with no step keeps the redacted reset underneath the wrapper", () => {
    const reset = Object.assign(new Error("read ECONNRESET from 192.168.1.20:8443"), {
      code: "ECONNRESET",
    });
    const diagnosis = diagnoseConnectionFailure(
      new RemoteConnectionError(
        "unavailable",
        "Remote host is unavailable.",
        undefined,
        undefined,
        {
          cause: reset,
        },
      ),
      "direct",
      { origin: "https://192.168.1.20:8443" },
    );
    expect(diagnosis.stages.every((each) => each.outcome === "unknown")).toBe(true);
    const report = formatHostConnectionReport(diagnosis, {
      appVersion: "0.9.4",
      at: new Date("2026-12-08T12:00:00.000Z"),
    });
    expect(report).toContain("ECONNRESET");
    expect(report).toContain("read ECONNRESET from [address]");
    expect(report).not.toContain("192.168.1.20");
  });

  it("prints a code from another process only when it is a plain code", () => {
    const failure = new HostTransportFailed("Octant couldn't reach that computer.", {
      stage: "reach",
      reason: "studio.local said no",
    });
    expect(diagnoseConnectionFailure(failure).stages[1]).toEqual({
      stage: "reach",
      outcome: "failed",
      reason: "unrecognized",
    });
  });

  it("redacts an IPv6 address that starts with :: and leaves a time of day alone", () => {
    expect(redactConnectionDetail("connect to ::ffff:192.0.2.1 at 12:30:45")).toBe(
      "connect to [address] at 12:30:45",
    );
    expect(redactConnectionDetail("dial [::1]:8443 and fe80::1%en0 failed")).toBe(
      "dial [address]:8443 and [address] failed",
    );
  });

  it("the error detail keeps the error's code and drops every address and name", () => {
    const failure = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:8443 (macbook.lan)"), {
      code: "ECONNREFUSED",
    });
    const diagnosis = diagnoseConnectionFailure(failure, "direct", {
      origin: "https://10.0.0.5:8443",
    });
    expect(diagnosis.errorDetail).toContain("ECONNREFUSED");
    expect(diagnosis.errorDetail).not.toContain("10.0.0.5");
    expect(diagnosis.errorDetail).not.toContain("macbook.lan");
    expect(diagnosis.errorDetail).toContain("[address]");
    expect(diagnosis.addressClass).toBe("lan-private");
    const lookup = diagnoseConnectionFailure(new Error("getaddrinfo ENOTFOUND studio"));
    expect(lookup.errorDetail).toContain("ENOTFOUND [host name]");
    expect(lookup.errorDetail).not.toContain("studio");
  });
});
