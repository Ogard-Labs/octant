import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HUB_MEMBERSHIP_CHANGED } from "@octant/contracts";
import { REMOTE_ACCESS_EVENT_NAMES } from "@octant/contracts/remote-access";
import { Effect } from "effect";
import { afterEach, expect, it } from "vitest";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import {
  readDeviceRegistration,
  readStoredDeviceRegistration,
} from "../persistence/remoteAccessProjection";
import { canonicalDeviceKeyFacts } from "../remote/deviceKeyFacts";
import { startOctantServer } from "../server";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** Starts a computer that holds one device nobody is recorded as having let in, and says what it finds when it serves. */
async function firstRouteServed(options: {
  readonly stateFile: string;
  readonly deviceId: string;
  readonly membership?: "joined-hub";
}) {
  const { deviceId } = options;
  const dataDirectory = mkdtempSync(join(tmpdir(), "octant-group-startup-"));
  folders.push(dataDirectory);
  const hostId = randomUUID();
  const at = new Date().toISOString();
  const keyFacts = canonicalDeviceKeyFacts(
    generateKeyPairSync("ec", { namedCurve: "P-256" })
      .publicKey.export({ format: "pem", type: "spki" })
      .toString(),
  )!;
  mkdirSync(join(dataDirectory, "hub"));
  const file = join(dataDirectory, "hub", "hub-state.json");
  writeFileSync(file, options.stateFile);
  let served:
    | {
        readonly standing: string | undefined;
        readonly stored: string | undefined;
        readonly stateFile: string;
      }
    | undefined;

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const persistence = yield* Persistence;
        const event = (eventName: string, payload: unknown) => ({
          eventId: randomUUID(),
          eventName,
          eventVersion: 1,
          correlationId: randomUUID(),
          actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: at,
          payload,
        });
        persistence.journal.append({
          aggregate: { aggregateType: "remote-host", aggregateId: hostId },
          expectedVersion: 0,
          events: [
            event("remote.host-identity-initialized@1", {
              hostId,
              displayName: "This Mac",
              hostKeyFingerprint: "a".repeat(64),
              keyGeneration: 1,
              createdAt: at,
            }),
          ],
        });
        persistence.journal.append({
          aggregate: { aggregateType: "remote-device", aggregateId: deviceId },
          expectedVersion: 0,
          events: [
            event(REMOTE_ACCESS_EVENT_NAMES.deviceRegistered, {
              device: {
                hostId,
                deviceId,
                deviceKeyFingerprint: keyFacts.fingerprint,
                devicePublicKey: keyFacts.canonicalPem,
                deviceLabel: "Study",
                origin: "https://mac.example.test",
                protocolFloor: 1,
                credentialGeneration: 1,
                createdAt: at,
                expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
                lastSeenAt: at,
                state: "active",
              },
            }),
          ],
        });
        if (options.membership !== undefined) {
          persistence.journal.append({
            aggregate: { aggregateType: "hub-membership", aggregateId: hostId },
            expectedVersion: 0,
            events: [
              event(HUB_MEMBERSHIP_CHANGED, {
                change: options.membership,
                actingPrincipal: { kind: "local-window" },
              }),
            ],
          });
        }
        yield* startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          serve: () => {
            served = {
              standing: readDeviceRegistration(persistence.connection, deviceId)?.state,
              stored: readStoredDeviceRegistration(persistence.connection, deviceId)?.state,
              stateFile: readFileSync(file, "utf8"),
            };
            return { url: new URL("http://127.0.0.1:13775"), stop: () => undefined };
          },
        });
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
  );

  return served;
}

it("has ended a leftover group before the computer serves its first route", async () => {
  const deviceId = randomUUID();
  const served = await firstRouteServed({
    deviceId,
    stateFile: JSON.stringify({
      hub: {
        enabled: true,
        members: [{ memberId: randomUUID(), identityPublicKey: "A".repeat(44), deviceId }],
        joinTickets: [],
      },
    }),
  });

  expect(served).toEqual({ standing: "revoked", stored: "revoked", stateFile: "{}" });
});

it("turns a device away in every area when the group's state cannot be read", async () => {
  const stateFile = '{"hub":';
  const served = await firstRouteServed({
    deviceId: randomUUID(),
    stateFile,
    membership: "joined-hub",
  });

  // The journal still has it, so the next start withdraws it for good.
  expect(served).toEqual({ standing: "revoked", stored: "active", stateFile });
});

it("keeps a device that has no record on a computer that never was in a group", async () => {
  const stateFile = '{"hub":';
  const served = await firstRouteServed({ deviceId: randomUUID(), stateFile });

  expect(served).toEqual({ standing: "active", stored: "active", stateFile });
});
