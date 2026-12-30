import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REMOTE_ACCESS_EVENT_NAMES } from "@octant/contracts/remote-access";
import { Effect } from "effect";
import { afterEach, expect, it } from "vitest";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import { readDeviceRegistration } from "../persistence/remoteAccessProjection";
import { canonicalDeviceKeyFacts } from "../remote/deviceKeyFacts";
import { startOctantServer } from "../server";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

it("has ended a leftover group before the computer serves its first route", async () => {
  const dataDirectory = mkdtempSync(join(tmpdir(), "octant-group-startup-"));
  folders.push(dataDirectory);
  const hostId = randomUUID();
  const deviceId = randomUUID();
  const at = new Date().toISOString();
  const keyFacts = canonicalDeviceKeyFacts(
    generateKeyPairSync("ec", { namedCurve: "P-256" })
      .publicKey.export({ format: "pem", type: "spki" })
      .toString(),
  )!;
  mkdirSync(join(dataDirectory, "hub"));
  const file = join(dataDirectory, "hub", "hub-state.json");
  writeFileSync(
    file,
    JSON.stringify({
      hub: {
        enabled: true,
        members: [{ memberId: randomUUID(), identityPublicKey: "A".repeat(44), deviceId }],
        joinTickets: [],
      },
    }),
  );
  let stateWhenServed: string | undefined;
  let hubWhenServed: unknown;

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
        yield* startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          serve: () => {
            stateWhenServed = readDeviceRegistration(persistence.connection, deviceId)?.state;
            hubWhenServed = JSON.parse(readFileSync(file, "utf8"));
            return { url: new URL("http://127.0.0.1:13775"), stop: () => undefined };
          },
        });
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
  );

  expect(stateWhenServed).toBe("revoked");
  expect(hubWhenServed).toEqual({});
});
