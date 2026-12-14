import type { DeviceAccessLevel } from "@octant/contracts/remote-access";
import { describe, expect, it } from "vitest";
import {
  admittedDeviceAuthorityKind,
  authorizePrincipalAction,
  authorizeRemoteAccessPause,
  classifyRemoteAction,
  classifyRemoteListenerAddress,
  privateListenerAddresses,
  remoteListenerOrigin,
  deviceRegistrationDeadline,
  evaluateDeviceRegistration,
  NEVER_EXPIRES_AT_MS,
  retimeDeviceRegistration,
  evaluatePairingClaim,
  evaluateSession,
  normalizeDeviceLabel,
  PAIRING_MAX_FAILED_ATTEMPTS,
  PAIRING_TICKET_TTL_MS,
  negotiateRemoteProtocol,
  SESSION_ROTATION_INTERVAL_MS,
} from "./remoteAccessPolicy";

describe("remote access policy", () => {
  it.each([
    "host.service.start",
    "host.service.stop",
    "host.service.restart",
    "host.service.enable",
    "host.service.disable",
    "host.service.status",
    "host.service.logs",
    "host.service.memory-limits",
    "host.store.backup",
    "host.store.restore",
    "host.store.retention",
    "host.store.purge",
    "host.store.data-map",
    "host.store.export",
    "host.store.spend-ceiling",
    "thread.external-content.clear",
  ])("requires a local principal for %s", (action) => {
    expect(authorizePrincipalAction({ principalKind: "remote-device", action })).toMatchObject({
      kind: "deny",
      reason: "local-host-required",
    });
    expect(authorizePrincipalAction({ principalKind: "local-window", action })).toEqual({
      kind: "allow",
    });
  });

  it("selects the highest safe mutual protocol and security floor", () => {
    expect(
      negotiateRemoteProtocol({
        server: { min: 1, max: 3, securityFloor: 2 },
        client: { min: 2, max: 4, securityFloor: 1 },
      }),
    ).toEqual({ kind: "negotiated", protocolVersion: 3, securityFloor: 2 });
  });

  it.each([
    [{ min: 1, max: 1, securityFloor: 2 }, { min: 1, max: 1, securityFloor: 1 }, "security-floor"],
    [{ min: 1, max: 1, securityFloor: 1 }, { min: 2, max: 3, securityFloor: 1 }, "incompatible"],
  ] as const)("fails closed for %s and %s", (server, client, reason) => {
    expect(negotiateRemoteProtocol({ server, client })).toEqual({ kind: "rejected", reason });
  });

  it("classifies only private or Tailscale remote addresses", () => {
    expect(classifyRemoteListenerAddress("127.0.0.1")).toBe("loopback");
    expect(classifyRemoteListenerAddress("192.168.1.10")).toBe("lan-private");
    expect(classifyRemoteListenerAddress("fe90::1")).toBe("lan-private");
    expect(classifyRemoteListenerAddress("100.100.10.2")).toBe("tailscale");
    expect(classifyRemoteListenerAddress("8.8.8.8")).toBe("public");
    expect(classifyRemoteListenerAddress("0.0.0.0")).toBe("invalid");
    expect(classifyRemoteListenerAddress("fc-not-an-ip")).toBe("invalid");
    expect(classifyRemoteListenerAddress("100.64.999.999")).toBe("public");
  });

  it("refuses a zero-padded IPv4 address that another parser reads as octal", () => {
    for (const address of ["010.0.0.1", "192.168.01.1", "100.064.0.1", "10.0.0.01"]) {
      expect(classifyRemoteListenerAddress(address)).toBe("public");
    }
    expect(classifyRemoteListenerAddress("10.0.0.0")).toBe("lan-private");
  });

  it("judges IPv6 private ranges on the expanded address, not its text prefix", () => {
    // Each of these starts with the letters of a private prefix but expands to
    // a first group outside fc00::/7 and fe80::/10.
    for (const address of ["fd::1", "fc::1", "fe8::1", "fe::1"]) {
      expect(classifyRemoteListenerAddress(address)).toBe("public");
    }
    for (const address of ["fd00::1", "fc00::1", "fdff:1234::9", "fe80::1", "febf::1"]) {
      expect(classifyRemoteListenerAddress(address)).toBe("lan-private");
    }
    expect(classifyRemoteListenerAddress("fec0::1")).toBe("public");
    expect(classifyRemoteListenerAddress("fd7a:115c:a1e0::7033:4105")).toBe("tailscale");
    expect(classifyRemoteListenerAddress("fd7a:115c:a1e0:ab12:4843:cd96:6258:b240")).toBe(
      "tailscale",
    );
    expect(classifyRemoteListenerAddress("fd7a:115c:a1e:ab12::1")).toBe("lan-private");
    expect(classifyRemoteListenerAddress("fd7a:115c::1")).toBe("lan-private");
  });

  it("builds a listener origin that brackets IPv6 and drops the default port", () => {
    expect(remoteListenerOrigin("192.168.1.20", 13774)).toBe("https://192.168.1.20:13774");
    expect(remoteListenerOrigin("fd7a:115c:a1e0::7033:4105", 8455)).toBe(
      "https://[fd7a:115c:a1e0::7033:4105]:8455",
    );
    expect(remoteListenerOrigin("mac.tailnet.ts.net", 443)).toBe("https://mac.tailnet.ts.net");
  });

  it("denies unknown actions and classifies high-risk work locally", () => {
    expect(classifyRemoteAction("chat.send-turn")).toEqual({ kind: "remote-approvable" });
    expect(classifyRemoteAction("desktop.enable-listener")).toEqual({
      kind: "local-host-required",
    });
    expect(classifyRemoteAction("provider.credentials.write")).toEqual({
      kind: "local-host-required",
    });
    expect(classifyRemoteAction("provider.oauth.begin")).toEqual({
      kind: "local-host-required",
    });
    expect(classifyRemoteAction("provider.oauth.sign-out")).toEqual({
      kind: "local-host-required",
    });
    expect(classifyRemoteAction("extension.trust")).toEqual({ kind: "local-host-required" });
    expect(classifyRemoteAction("project.root.bind")).toEqual({ kind: "local-host-required" });
    expect(classifyRemoteAction("code.remember-full-access")).toEqual({
      kind: "local-host-required",
    });
    expect(classifyRemoteAction("code.open-external-editor")).toEqual({
      kind: "local-host-required",
    });
    expect(classifyRemoteAction("host-key.rotate")).toEqual({ kind: "local-host-required" });
    expect(classifyRemoteAction("diagnostics.export")).toEqual({ kind: "local-host-required" });
    expect(classifyRemoteAction("invented.action")).toEqual({ kind: "rejected" });
  });

  it("authorizes remote-approvable actions and fails closed for local-host work", () => {
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "chat.send-turn" }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizePrincipalAction({
        principalKind: "remote-device",
        action: "desktop.enable-listener",
      }),
    ).toEqual({ kind: "deny", reason: "local-host-required" });
    expect(
      authorizePrincipalAction({
        principalKind: "local-window",
        action: "desktop.rotate-host-key",
      }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "invented.action" }),
    ).toEqual({ kind: "deny", reason: "unknown-action" });
  });

  it("lets a paired device watch a thread's running product without driving the host", () => {
    // A companion screen is a read of what the host is already showing, plus
    // the gestures that land inside that view. Pointing the host's browser
    // somewhere new, typing into it, or opening and closing its sessions are
    // not watching, so they stay on the host.
    expect(classifyRemoteAction("browser.observe")).toEqual({ kind: "remote-approvable" });
    expect(classifyRemoteAction("browser.interact")).toEqual({ kind: "remote-approvable" });
    expect(classifyRemoteAction("simulator.observe")).toEqual({ kind: "remote-approvable" });
    expect(classifyRemoteAction("terminal.read")).toEqual({ kind: "remote-approvable" });
    expect(classifyRemoteAction("browser.session.manage")).toEqual({
      kind: "local-host-required",
    });
    expect(classifyRemoteAction("terminal.write")).toEqual({ kind: "local-host-required" });
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "browser.observe" }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizePrincipalAction({
        principalKind: "remote-device",
        action: "browser.session.manage",
      }),
    ).toEqual({ kind: "deny", reason: "local-host-required" });
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "terminal.write" }),
    ).toEqual({ kind: "deny", reason: "local-host-required" });
  });

  it("lets a paired device watch and operate a Code thread's disposable desktop", () => {
    // Any client that may open the thread may view and operate its desktop:
    // the desktop holds nothing of the host's. The route re-derives the person
    // from the authenticated device and re-checks the thread each request.
    expect(classifyRemoteAction("code.desktop.operate")).toEqual({ kind: "remote-approvable" });
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "code.desktop.operate" }),
    ).toEqual({ kind: "allow" });
  });

  it("lets a paired device read a Code thread's language results but not open the host's editor", () => {
    // A language read answers from a confined server for a thread the device
    // already reaches; handing a file to the person's editor drives the host.
    expect(classifyRemoteAction("code.language.read")).toEqual({ kind: "remote-approvable" });
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "code.language.read" }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizePrincipalAction({ principalKind: "local-window", action: "code.language.read" }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizePrincipalAction({
        principalKind: "remote-device",
        action: "code.open-external-editor",
      }),
    ).toEqual({ kind: "deny", reason: "local-host-required" });
  });

  it("lets a remote device perform ordinary Automation Center mutations", () => {
    // Design §4.3/§10: a RemoteDevicePrincipal may run the ordinary Automation
    // commands on the owning host; it never gains local-window authority.
    expect(classifyRemoteAction("automation.manage")).toEqual({ kind: "remote-approvable" });
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "automation.manage" }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizePrincipalAction({ principalKind: "local-window", action: "automation.manage" }),
    ).toEqual({ kind: "allow" });
  });

  it("lets a paired device dictate through the host and keeps read-aloud on the computer", () => {
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "speech.transcribe" }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "speech.synthesize" }),
    ).toEqual({ kind: "deny", reason: "local-host-required" });
    expect(
      authorizePrincipalAction({ principalKind: "local-window", action: "speech.synthesize" }),
    ).toEqual({ kind: "allow" });
  });

  it("denies remote principal laundering and local-receipt minting", () => {
    expect(
      authorizePrincipalAction({
        principalKind: "remote-device",
        action: "chat.send-turn",
        requestedPrincipalKind: "local-window",
      }),
    ).toEqual({ kind: "deny", reason: "principal-laundering" });
    expect(
      authorizePrincipalAction({
        principalKind: "remote-device",
        action: "desktop.issue-local-approval",
      }),
    ).toEqual({ kind: "deny", reason: "remote-cannot-mint-local-receipt" });
    expect(
      authorizePrincipalAction({
        principalKind: "remote-device",
        action: "principal.upgrade-to-local-window",
      }),
    ).toEqual({ kind: "deny", reason: "remote-cannot-mint-local-receipt" });
  });

  it("lets a device the host's own person paired do what a local window does", () => {
    for (const action of [
      "desktop.enable-listener",
      "desktop.approve-device",
      "desktop.rotate-host-key",
      "provider.credentials.write",
      "extension.trust",
      "project.root.bind",
      "code.remember-full-access",
      "code.open-external-editor",
      "host-key.rotate",
      "diagnostics.export",
    ]) {
      expect(authorizePrincipalAction({ principalKind: "person-paired-device", action })).toEqual({
        kind: "allow",
      });
      // A hub-introduced device and an agent grant keep the restricted class.
      expect(authorizePrincipalAction({ principalKind: "remote-device", action })).toEqual({
        kind: "deny",
        reason: "local-host-required",
      });
    }
  });

  it("never lets a device the person paired become a local window or mint its receipts", () => {
    expect(
      authorizePrincipalAction({
        principalKind: "person-paired-device",
        action: "terminal.write",
        requestedPrincipalKind: "local-window",
      }),
    ).toEqual({ kind: "deny", reason: "principal-laundering" });
    for (const action of [
      "desktop.issue-local-approval",
      "desktop.bridge.invoke",
      "principal.upgrade-to-local-window",
    ]) {
      expect(authorizePrincipalAction({ principalKind: "person-paired-device", action })).toEqual({
        kind: "deny",
        reason: "remote-cannot-mint-local-receipt",
      });
    }
    expect(
      authorizePrincipalAction({
        principalKind: "person-paired-device",
        action: "invented.action",
      }),
    ).toEqual({ kind: "deny", reason: "unknown-action" });
  });

  it("judges a device the person paired by the level they chose for it", () => {
    const decide = (accessLevel: DeviceAccessLevel, action: string) =>
      authorizePrincipalAction({
        principalKind: admittedDeviceAuthorityKind({ admittedBy: "host-person", accessLevel }),
        action,
        accessLevel,
      }).kind;
    // Full is the person: every catalogued action, the host-only ones included.
    for (const action of [
      "chat.send-turn",
      "extension.tool-call.answer-once",
      "provider.credentials.write",
      "extension.install",
      "desktop.device.set-access-level",
    ]) {
      expect(decide("full", action)).toBe("allow");
    }
    // Approve and steer is what a device the hub introduced may do.
    expect(decide("approve-and-steer", "chat.send-turn")).toBe("allow");
    expect(decide("approve-and-steer", "extension.tool-call.answer-once")).toBe("allow");
    expect(decide("approve-and-steer", "provider.credentials.write")).toBe("deny");
    expect(decide("approve-and-steer", "extension.install")).toBe("deny");
    expect(decide("approve-and-steer", "desktop.device.set-access-level")).toBe("deny");
    // Read only reaches the catalogue's reads and nothing that changes the host.
    expect(decide("read-only", "project.overview.read")).toBe("allow");
    expect(decide("read-only", "settings.read-non-secret")).toBe("allow");
    expect(decide("read-only", "terminal.read")).toBe("allow");
    // Ending an outside agent's grant only takes authority away.
    expect(decide("read-only", "agent-access.revoke")).toBe("allow");
    // Moving the person's own read position records what they looked at and changes no thread.
    expect(decide("read-only", "thread.read-position.move")).toBe("allow");
    expect(decide("approve-and-steer", "thread.read-position.move")).toBe("allow");
    for (const action of [
      "chat.send-turn",
      "extension.tool-call.answer-once",
      "work.update-document",
      "code.local-servers.list",
      "integration.command",
      "provider.credentials.write",
    ]) {
      expect(
        authorizePrincipalAction({
          principalKind: "remote-device",
          action,
          accessLevel: "read-only",
        }),
      ).toEqual({
        kind: "deny",
        reason: action === "provider.credentials.write" ? "local-host-required" : "access-level",
      });
    }
  });

  it("keeps a device the hub introduced, or one with no level, as it was", () => {
    expect(admittedDeviceAuthorityKind({ admittedBy: "host-person" })).toBe("person-paired-device");
    expect(admittedDeviceAuthorityKind({ admittedBy: "hub-roster" })).toBe("remote-device");
    expect(admittedDeviceAuthorityKind({})).toBe("remote-device");
    expect(admittedDeviceAuthorityKind({ admittedBy: "hub-roster", accessLevel: "full" })).toBe(
      "remote-device",
    );
    expect(
      authorizePrincipalAction({ principalKind: "remote-device", action: "integration.command" }),
    ).toEqual({ kind: "allow" });
  });

  it("lets a window pause and resume remote access and a Full device only pause it", () => {
    expect(authorizeRemoteAccessPause({ principalKind: "local-window", paused: true })).toEqual({
      kind: "allow",
    });
    expect(authorizeRemoteAccessPause({ principalKind: "local-window", paused: false })).toEqual({
      kind: "allow",
    });
    expect(
      authorizeRemoteAccessPause({ principalKind: "person-paired-device", paused: true }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizeRemoteAccessPause({ principalKind: "person-paired-device", paused: false }),
    ).toEqual({
      kind: "deny",
      reason: "local-window-required",
    });
    expect(authorizeRemoteAccessPause({ principalKind: "remote-device", paused: true })).toEqual({
      kind: "deny",
      reason: "local-host-required",
    });
  });

  it("accepts only the first concurrent claim and fails closed for stolen or used tickets", () => {
    expect(
      evaluatePairingClaim({
        state: "pending",
        claimState: "unclaimed",
        attempts: 0,
        now: 10,
        expiresAt: 10 + PAIRING_TICKET_TTL_MS,
        proofMatches: true,
      }),
    ).toEqual({ kind: "claimed", attempts: 0 });
    expect(
      evaluatePairingClaim({
        state: "pending",
        claimState: "claimed",
        attempts: 0,
        now: 10,
        expiresAt: 10 + PAIRING_TICKET_TTL_MS,
        proofMatches: true,
      }),
    ).toEqual({ kind: "rejected", reason: "already-claimed" });
    expect(
      evaluatePairingClaim({
        state: "pending",
        claimState: "unclaimed",
        attempts: 0,
        now: 10,
        expiresAt: 10 + PAIRING_TICKET_TTL_MS,
        proofMatches: false,
      }),
    ).toEqual({ kind: "rejected", reason: "invalid-proof", attempts: 1 });
    expect(
      evaluatePairingClaim({
        state: "pending",
        claimState: "unclaimed",
        attempts: PAIRING_MAX_FAILED_ATTEMPTS - 1,
        now: 10,
        expiresAt: 10 + PAIRING_TICKET_TTL_MS,
        proofMatches: false,
      }),
    ).toEqual({ kind: "rejected", reason: "attempt-limit", attempts: PAIRING_MAX_FAILED_ATTEMPTS });
  });

  it("bounds and sanitizes device labels so they cannot inject logs or UI", () => {
    expect(normalizeDeviceLabel("  Ada's Safari  ")).toEqual({
      kind: "accepted",
      deviceLabel: "Ada's Safari",
    });
    expect(normalizeDeviceLabel("bad\nlabel<script>")).toEqual({
      kind: "rejected",
      reason: "invalid-label",
    });
    expect(normalizeDeviceLabel("x".repeat(129))).toEqual({
      kind: "rejected",
      reason: "invalid-label",
    });
  });

  it("expires a device at its registration deadline without inventing recovery", () => {
    const createdAt = 1_000;
    const expiresAt = deviceRegistrationDeadline({ createdAt, lifetime: "30-days" });
    expect(expiresAt).toBe(createdAt + 30 * 24 * 60 * 60 * 1_000);
    expect(evaluateDeviceRegistration({ state: "active", now: expiresAt - 1, expiresAt })).toEqual({
      kind: "active",
    });
    expect(evaluateDeviceRegistration({ state: "active", now: expiresAt, expiresAt })).toEqual({
      kind: "expired",
      reason: "registration-expired",
    });
    expect(evaluateDeviceRegistration({ state: "revoked", now: createdAt + 1, expiresAt })).toEqual(
      { kind: "rejected", reason: "revoked" },
    );
  });

  it("keeps a never-expiring pairing current past every other length", () => {
    const createdAt = 1_000;
    const expiresAt = deviceRegistrationDeadline({ createdAt, lifetime: "never" });
    expect(expiresAt).toBe(NEVER_EXPIRES_AT_MS);
    expect(
      evaluateDeviceRegistration({
        state: "active",
        now: createdAt + 50 * 365 * 24 * 60 * 60 * 1_000,
        expiresAt,
      }),
    ).toEqual({ kind: "active" });
  });

  it("moves only a still-current registration when the length changes, from its pairing time", () => {
    const day = 24 * 60 * 60 * 1_000;
    const createdAt = 1_000;
    const expiresAt = createdAt + 30 * day;
    const now = createdAt + 10 * day;
    expect(
      retimeDeviceRegistration({ state: "active", now, createdAt, expiresAt, lifetime: "1-year" }),
    ).toEqual({ kind: "retimed", expiresAt: createdAt + 365 * day });
    // Shortening below the device's age expires it at once.
    expect(
      retimeDeviceRegistration({ state: "active", now, createdAt, expiresAt, lifetime: "7-days" }),
    ).toEqual({ kind: "retimed", expiresAt: createdAt + 7 * day });
    expect(
      retimeDeviceRegistration({ state: "active", now, createdAt, expiresAt, lifetime: "never" }),
    ).toEqual({ kind: "retimed", expiresAt: NEVER_EXPIRES_AT_MS });
    expect(
      retimeDeviceRegistration({ state: "active", now, createdAt, expiresAt, lifetime: "30-days" }),
    ).toEqual({ kind: "unchanged" });
    // A lapsed, expired, or revoked pairing is never revived by a longer length.
    for (const lapsed of [
      { state: "active" as const, now: expiresAt },
      { state: "expired" as const, now },
      { state: "revoked" as const, now },
    ]) {
      expect(
        retimeDeviceRegistration({ ...lapsed, createdAt, expiresAt, lifetime: "never" }),
      ).toEqual({ kind: "unchanged" });
    }
  });

  it("treats session expiry as deny and exposes rotation without extending expiry", () => {
    expect(
      evaluateSession({
        now: SESSION_ROTATION_INTERVAL_MS,
        issuedAt: 0,
        idleExpiresAt: SESSION_ROTATION_INTERVAL_MS + 1,
        absoluteExpiresAt: SESSION_ROTATION_INTERVAL_MS + 100,
      }),
    ).toEqual({ kind: "active", rotate: true });
    expect(
      evaluateSession({ now: 201, issuedAt: 0, idleExpiresAt: 300, absoluteExpiresAt: 200 }),
    ).toEqual({ kind: "expired", reason: "absolute-expiry" });
    expect(
      evaluateSession({ now: 301, issuedAt: 0, idleExpiresAt: 300, absoluteExpiresAt: 400 }),
    ).toEqual({ kind: "expired", reason: "idle-expiry" });
    expect(
      evaluateSession({ now: -1, issuedAt: 0, idleExpiresAt: 300, absoluteExpiresAt: 400 }),
    ).toEqual({ kind: "expired", reason: "clock-skew" });
  });
});

it("finds every private LAN and Tailscale address and skips loopback, link-local and public ones", () => {
  const nic = (address: string, internal = false) => ({ address, family: "x", internal });
  expect(
    privateListenerAddresses({
      lo0: [nic("127.0.0.1", true), nic("::1", true)],
      en0: [nic("192.168.1.20"), nic("fe80::1c2:3%en0"), nic("FE80::1"), nic("fd12:3456::7")],
      en1: [nic("169.254.3.4"), nic("203.0.113.9"), nic("10.0.0.5")],
      utun4: [nic("100.101.102.103"), nic("fd7a:115c:a1e0::1234")],
      bridge0: [nic("192.168.1.20")],
    }),
  ).toEqual([
    { address: "192.168.1.20", addressClass: "lan-private" },
    { address: "fd12:3456::7", addressClass: "lan-private" },
    { address: "10.0.0.5", addressClass: "lan-private" },
    { address: "100.101.102.103", addressClass: "tailscale" },
    { address: "fd7a:115c:a1e0::1234", addressClass: "tailscale" },
  ]);
});
