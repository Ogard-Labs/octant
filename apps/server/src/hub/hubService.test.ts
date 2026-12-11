import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createPublicKey, verify } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeHubJoinRequest } from "@octant/contracts";
import { hubRosterSigningPayload } from "@octant/domain";
import { digestFromListenerPin, publicKeyFingerprint, verifySignature } from "./hubCrypto";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import { createRosterSigningKeyStore } from "./rosterSigningKey";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;

async function startHub(listenerStatus?: Parameters<typeof startHubTestHost>[0]["listenerStatus"]) {
  const network = new HubTestNetwork();
  const hub = await startHubTestHost({
    name: "Mac mini",
    address: "100.101.102.103",
    network,
    cleanups,
    ...(listenerStatus === undefined ? {} : { listenerStatus }),
  });
  const member = await startHubTestHost({
    name: "Laptop",
    address: "100.101.102.104",
    network,
    cleanups,
  });
  return { network, hub, member };
}

/** The request a joining host sends, as its own server would make it. */
function joinRequest(
  member: HubTestHost,
  ticket: { readonly ticketId: string; readonly ticketProof: string },
  overrides: { readonly listenerOrigin?: string; readonly identityKeyFingerprint?: string } = {},
) {
  return decodeHubJoinRequest({
    ticketId: ticket.ticketId,
    ticketProof: ticket.ticketProof,
    member: {
      memberId: member.hostId,
      name: member.name,
      identityKeyFingerprint:
        overrides.identityKeyFingerprint ?? publicKeyFingerprint(member.hostPublicKey),
      listenerPin: digestFromListenerPin(member.listener.tlsPin ?? "") ?? "",
      privateNames: [],
      addresses: [member.address],
    },
    identityPublicKey: member.hostPublicKey,
    listenerOrigin: overrides.listenerOrigin ?? member.origin,
  });
}

describe("the hub role of a host", () => {
  it("keeps a native roster key stable across restart without ordinary file access", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-native-roster-"));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    let stored: Buffer | undefined;
    const files = {
      dataDirectory: directory,
      read: () =>
        stored === undefined
          ? { status: "missing" as const }
          : { status: "ready" as const, bytes: Buffer.from(stored) },
      create: vi.fn((candidate: Buffer) => {
        stored ??= Buffer.from(candidate);
        return { status: "ready" as const, bytes: Buffer.from(stored) };
      }),
    };
    const first = createRosterSigningKeyStore(directory, files).signer();
    expect(files.create).toHaveBeenCalledTimes(1);
    const restarted = createRosterSigningKeyStore(directory, files).signer();
    expect(restarted.publicKey).toBe(first.publicKey);
    expect(
      verify(
        "sha256",
        Buffer.from("owned roster fixture"),
        {
          key: createPublicKey({
            key: Buffer.from(first.publicKey, "base64url"),
            format: "der",
            type: "spki",
          }),
          dsaEncoding: "ieee-p1363",
        },
        Buffer.from(restarted.sign("owned roster fixture"), "base64url"),
      ),
    ).toBe(true);
    expect(readdirSync(directory)).toEqual([]);
    stored = Buffer.from("malformed owned roster fixture");
    expect(() => createRosterSigningKeyStore(directory, files).signer()).toThrow(
      "unavailable or unsafe",
    );
    expect(files.create).toHaveBeenCalledTimes(1);
  });

  it("refuses Windows roster signing without native storage before creating a file", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-native-roster-"));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
    try {
      expect(() => createRosterSigningKeyStore(directory).signer()).toThrow(
        "unavailable or unsafe",
      );
      expect(readdirSync(directory)).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses mismatched native storage or an unsafe roster key without provisioning", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-native-roster-"));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const read = vi.fn(() => ({ status: "refused" as const }));
    const create = vi.fn(() => {
      throw Error("Unexpected native key creation.");
    });
    const wrong = { dataDirectory: directory + "-other", read, create };
    expect(() => createRosterSigningKeyStore(directory, wrong).signer()).toThrow(
      "unavailable or unsafe",
    );
    expect(read).not.toHaveBeenCalled();
    expect(() =>
      createRosterSigningKeyStore(directory, { ...wrong, dataDirectory: directory }).signer(),
    ).toThrow("unavailable or unsafe");
    expect(create).not.toHaveBeenCalled();
    expect(readdirSync(directory)).toEqual([]);
  });
  it("signs a roster that lists the hub, and bumps its sequence on every change", async () => {
    const { hub } = await startHub();

    const enabled = hub.hub.enable(window);
    if (enabled.status !== "enabled") throw new Error(enabled.status);

    expect(enabled.roster.roster.sequence).toBe(1);
    expect(enabled.roster.roster.members).toMatchObject([
      { name: "Mac mini", role: "hub", memberId: hub.hostId },
    ]);
    expect(hub.state.load().hub?.roster?.signature).toBe(enabled.roster.signature);
    expect(hub.hub.disable(window)).toEqual({ status: "disabled" });
    const again = hub.hub.enable(window);
    if (again.status !== "enabled") throw new Error(again.status);
    expect(again.roster.roster.sequence).toBe(2);
  });

  it("keeps its roster signing key and state where only the person's account reads them", async () => {
    const { hub } = await startHub();
    hub.hub.enable(window);

    const directory = join(hub.directory, "hub");
    expect(statSync(directory).mode & 0o777).toBe(0o700);
    expect(statSync(join(directory, "roster-signing-key.pem")).mode & 0o777).toBe(0o600);
    expect(statSync(join(directory, "hub-state.json")).mode & 0o777).toBe(0o600);
  });

  it("refuses to turn on over a certificate it cannot give members a pin for", async () => {
    const { hub } = await startHub({ tlsPin: null, certificateSource: "pasted" });

    expect(hub.hub.enable(window)).toEqual({ status: "refused", kind: "listener-has-no-pin" });
  });

  it("makes no join code while the hub role is off", async () => {
    const { hub } = await startHub();

    expect(hub.hub.mintJoinCode({ owner: false })).toEqual({
      status: "refused",
      kind: "hub-role-off",
    });
  });

  it("remembers which join codes it made for an owner", async () => {
    const { hub, member } = await startHub();
    hub.hub.enable(window);
    const ownerCode = hub.hub.mintJoinCode({ owner: true });
    const plainCode = hub.hub.mintJoinCode({ owner: false });
    if (ownerCode.status !== "minted" || plainCode.status !== "minted") throw new Error("no code");

    const tickets = hub.state.load().hub?.joinTickets ?? [];

    expect(tickets.map((ticket) => ticket.owner)).toEqual([true, false]);
    expect(member.spoke.status()).toEqual({ membership: "none" });
  });

  it("verifies its roster with the key it hands a joining member", async () => {
    const { hub, member } = await startHub();
    hub.hub.enable(window);
    const minted = hub.hub.mintJoinCode({ owner: false });
    if (minted.status !== "minted") throw new Error(minted.status);
    await member.spoke.startJoin({ code: minted.code });
    const [pending] = hub.administration.listPendingPairings();
    if (pending === undefined) throw new Error("No pairing to approve.");
    hub.administration.approvePairing({ ticketId: pending.ticketId });
    const ticket = hub.state.load().hub?.joinTickets[0];
    if (ticket === undefined) throw new Error("No join ticket.");

    const joined = hub.hub.acceptJoin(
      joinRequest(member, {
        ticketId: ticket.ticketId,
        // The proof the code carried reaches the hub only from the member.
        ticketProof: JSON.parse(
          Buffer.from(minted.code.slice("octant-pair-1.".length), "base64url").toString("utf8"),
        ).ticketProof,
      }),
    );

    if (joined.status !== "joined") throw new Error(joined.status);
    expect(
      verifySignature({
        payload: hubRosterSigningPayload(joined.response.roster.roster),
        signature: joined.response.roster.signature,
        publicKey: joined.response.hub.rosterSigningPublicKey,
      }),
    ).toBe(true);
  });
});

describe("admitting a member that asks to join", () => {
  it("refuses a pairing ticket that was not made as a join code", async () => {
    const { hub, member } = await startHub();
    hub.hub.enable(window);
    // A phone's pairing ticket pairs a device; it does not make a member.
    const ticket = hub.administration.createPairingTicket({ sourceClass: "tailscale" });

    const outcome = hub.hub.acceptJoin(
      joinRequest(member, { ticketId: String(ticket.ticketId), ticketProof: ticket.ticketProof }),
    );

    expect(outcome).toEqual({ status: "refused", kind: "not-a-join-code" });
  });

  it("refuses a join code the person has not approved", async () => {
    const { hub, member } = await startHub();
    hub.hub.enable(window);
    const minted = hub.hub.mintJoinCode({ owner: false });
    if (minted.status !== "minted") throw new Error(minted.status);
    await member.spoke.startJoin({ code: minted.code });
    const ticket = hub.state.load().hub?.joinTickets[0];
    if (ticket === undefined) throw new Error("No join ticket.");

    const outcome = hub.hub.acceptJoin(
      joinRequest(member, { ticketId: ticket.ticketId, ticketProof: "A".repeat(43) }),
    );

    expect(outcome).toEqual({ status: "refused", kind: "not-approved" });
  });

  it("refuses a member that names a public listener address", async () => {
    const { hub, member } = await startHub();
    hub.hub.enable(window);

    const outcome = hub.hub.acceptJoin(
      joinRequest(
        member,
        { ticketId: "11111111-1111-4111-8111-111111111111", ticketProof: "A".repeat(43) },
        { listenerOrigin: "https://203.0.113.7:8443" },
      ),
    );

    expect(outcome).toEqual({ status: "refused", kind: "member-origin-not-private" });
  });

  it("refuses a key that is not the one the member's roster entry names", async () => {
    const { hub, member } = await startHub();
    hub.hub.enable(window);

    const outcome = hub.hub.acceptJoin(
      joinRequest(
        member,
        { ticketId: "11111111-1111-4111-8111-111111111111", ticketProof: "A".repeat(43) },
        { identityKeyFingerprint: "0".repeat(64) },
      ),
    );

    expect(outcome).toEqual({ status: "refused", kind: "identity-mismatch" });
  });

  it("admits nobody while the hub role is off", async () => {
    const { hub, member } = await startHub();

    const outcome = hub.hub.acceptJoin(
      joinRequest(member, {
        ticketId: "11111111-1111-4111-8111-111111111111",
        ticketProof: "A".repeat(43),
      }),
    );

    expect(outcome).toEqual({ status: "refused", kind: "hub-role-off" });
  });

  it("refuses to remove the hub itself or a member it does not know", async () => {
    const { hub } = await startHub();
    hub.hub.enable(window);

    expect(await hub.hub.removeMember({ memberId: hub.hostId }, window)).toEqual({
      status: "refused",
      kind: "cannot-remove-the-hub",
    });
    expect(
      await hub.hub.removeMember({ memberId: "44444444-4444-4444-8444-444444444444" }, window),
    ).toEqual({ status: "refused", kind: "not-a-member" });
  });

  it("raises a new-member alert on the hub when a spoke joins, updates its role for a standby, and lets the hub dismiss or remove it", async () => {
    const { network, hub, member } = await startHub();
    const spare = await startHubTestHost({
      name: "Studio",
      address: "100.101.102.105",
      network,
      cleanups,
    });
    hub.hub.enable(window);

    const joinHost = async (joining: HubTestHost) => {
      const minted = hub.hub.mintJoinCode({ owner: false });
      if (minted.status !== "minted") throw new Error(minted.status);
      await joining.spoke.startJoin({ code: minted.code });
      const [pending] = hub.administration.listPendingPairings();
      if (pending === undefined) throw new Error("No pending pairing request.");
      const approved = hub.administration.approvePairing({ ticketId: pending.ticketId });
      // Mirror wiring/remote.ts raising a direct-pairing alert at approval time.
      hub.pairedDeviceAlerts.raise({
        deviceId: String(approved.device.deviceId),
        name: approved.device.deviceLabel,
        deviceKeyFingerprint: approved.device.deviceKeyFingerprint,
      });
      const joined = await joining.spoke.finishJoin(window);
      expect(joined.status).toBe("joined");
    };

    await joinHost(member);
    await joinHost(spare);

    // Naming a spoke as standby updates its unsettled alert's role to standby-hub.
    spare.spoke.setGrant(
      { items: ["roster", "introduce", "owners", "standby"], actProjects: [] },
      window,
    );
    const spareEntry = hub.hub
      .status()
      .roster?.roster.members.find((entry) => String(entry.memberId) === spare.hostId);
    if (spareEntry === undefined) throw new Error("Expected spare on roster.");
    const ordered = await hub.hub.setStandbyOrder([spareEntry.memberId], window);
    expect(ordered.status).toBe("ordered");

    const hubStatus = hub.hub.status();
    expect(hubStatus.alerts).toHaveLength(2);
    expect(hubStatus.alerts[0]).toMatchObject({
      memberId: member.hostId,
      name: "Laptop",
      role: "spoke",
      privateAddress: "100.101.102.104",
      identityKeyFingerprint: publicKeyFingerprint(member.hostPublicKey),
    });
    expect(hubStatus.alerts[1]).toMatchObject({
      memberId: spare.hostId,
      name: "Studio",
      role: "standby-hub",
      privateAddress: "100.101.102.105",
      identityKeyFingerprint: publicKeyFingerprint(spare.hostPublicKey),
    });
    // Joining the hub replaces the preliminary paired-device alerts so the hub sees one alert per computer.
    expect(hub.pairedDeviceAlerts.list()).toEqual([]);

    // Dismissing clears the alert while keeping the member on the roster.
    const standbyAlertId = String(hubStatus.alerts[1]?.alertId);
    expect(hub.hub.dismissAlert(standbyAlertId, window)).toEqual({
      status: "dismissed",
      alertId: standbyAlertId,
    });
    expect(hub.hub.status().alerts.map((entry) => entry.name)).toEqual(["Laptop"]);
    expect(
      hub.hub
        .status()
        .roster?.roster.members.some((entry) => String(entry.memberId) === spare.hostId),
    ).toBe(true);

    // Removing from the alert removes the member from the hub roster and clears the alert.
    const spokeAlertId = String(hubStatus.alerts[0]?.alertId);
    expect(await hub.hub.removeFromAlert(spokeAlertId, window)).toEqual({
      status: "removed",
      alertId: spokeAlertId,
    });
    expect(hub.hub.status().alerts).toEqual([]);
    expect(
      hub.hub
        .status()
        .roster?.roster.members.some((entry) => String(entry.memberId) === member.hostId),
    ).toBe(false);
  });
});
