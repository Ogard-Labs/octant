import type { MobileRemoteTransport } from "@octant/client-runtime";
import { decodeUtcTimestamp } from "@octant/contracts";
import {
  decodeHostUpdateRequest,
  type HostUpdateManagementSnapshot,
  type HostUpdateStatus,
} from "@octant/contracts/host-update";
import { AppState, Platform } from "react-native";
import type { MobileMockScenario } from "../../dev/mobileMockScenarioId";
import { createInMemoryMobileHostRegistryStorage } from "../../hosts/HostRegistry";
import { createHostUpdateRequestStore } from "../../hosts/hostUpdateRequestStore";

// Only the disposable native test builds and component tests import this file.
export function withHostUpdates(demo: MobileMockScenario): MobileMockScenario {
  const studio = demo.hosts.find((host) => host.label === "Studio Mac");
  const original = demo.transports.find((entry) => entry.hostId === studio?.hostId);
  if (!studio || !original || !demo.offlineDemo) throw new Error("Missing offline Studio");
  const health = demo.health.map((entry) =>
    entry.hostId === studio.hostId ? { ...entry, label: "Linux Studio" } : entry,
  );
  const offline = health.map((entry) =>
    entry.hostId === studio.hostId ? { ...entry, kind: "unavailable" as const } : entry,
  );
  const listeners = new Set<() => void>();
  let current = health;
  function change(next: typeof health) {
    current = next;
    listeners.forEach((notify) => notify());
  }
  const linux = simulatedLinux(
    original,
    studio.origin,
    () => change(offline),
    () => current === health,
  );
  const store = createHostUpdateRequestStore(createInMemoryMobileHostRegistryStorage());
  return {
    ...demo,
    hosts: demo.hosts.map((host) => (host === studio ? { ...host, label: "Linux Studio" } : host)),
    health,
    connection: {
      health: () => current,
      subscribe: (notify) => {
        listeners.add(notify);
        return () => listeners.delete(notify);
      },
      resume: (origin) => {
        if (origin === studio.origin && current === offline) change(health);
      },
    },
    transports: demo.transports.map((entry) => (entry === original ? linux : entry)),
    updateRequests: new Map([[linux, store]]),
  };
}

// Native Response has no static json() helper.
function reply(body: unknown) {
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
}

function simulatedLinux(
  original: MobileRemoteTransport,
  origin: string,
  loseConnection: () => void,
  connected: () => boolean,
): MobileRemoteTransport {
  const now = decodeUtcTimestamp(new Date().toISOString());
  const initial = { hostKind: "headless", fromVersion: "1.0.0", ring: "stable" } as const;
  let status: HostUpdateStatus = { ...initial, state: "idle" };
  let restarting = false;
  let inspection: "poll" | "retry" | "done" = "done";
  let invalidSequence = false;

  function inspect(): HostUpdateManagementSnapshot {
    return {
      status,
      runningVersion: status.state === "updated" ? "2.0.1" : initial.fromVersion,
      serviceState: "running",
      bootReady: true,
      capabilities: {
        managementApiVersion: 1,
        minManagementApiVersion: 1,
        wireVersion: "1",
        minWireVersion: "1",
        maxWireVersion: "1",
        hostKind: "headless",
        owner: "self-managed",
        origin: "installer",
        canCheck: true,
        canSelfUpdate: true,
        canChangePolicy: false,
        canRollback: true,
        canRestart: true,
        canSchedule: false,
        supportedChannels: ["stable"],
      },
      policy: {
        schemaVersion: 1,
        mode: "manual",
        ring: "stable",
        cadenceHours: 24,
        updatedAt: now,
      },
      workInFlightCount: 0,
      pendingApprovalCount: 0,
      history: [],
      quarantinedVersions: [],
    };
  }

  return {
    hostId: original.hostId,
    async authenticatedFetch(request) {
      if (request.method === "GET" && request.path === "/api/remote/auth/device") {
        return reply({
          deviceId: "44444444-4444-4444-8444-444444444444",
          deviceLabel: "Phone",
          origin,
          credentialGeneration: 1,
          createdAt: now,
          lastSeenAt: now,
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          state: "active",
          actsAsHostPerson: true,
          accessLevel: "full",
        });
      }
      if (request.path !== "/api/host-control/update") return original.authenticatedFetch(request);
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const command = decodeHostUpdateRequest(JSON.parse(String(request.body)));
      // A duplicate start or an unrelated request must fail the whole
      // rehearsal, even if the app ignores the error and polls again.
      if (invalidSequence) return new Response(null, { status: 409 });
      if (restarting || !connected()) {
        if (restarting && command.action === "inspect") {
          // A changed session stops automatic polling. Only Retry status
          // can perform the next inspection before the app backgrounds.
          if (inspection === "poll") {
            inspection = "retry";
            return new Response(null, { status: 401 });
          }
          inspection = "done";
        }
        invalidSequence =
          command.action !== "inspect" &&
          !(command.action === "status" && command.requestId === status.requestId);
        throw new Error("Linux Studio is restarting");
      }
      if (command.action === "inspect") return reply(inspect());
      if (
        command.action === "prepare" &&
        (status.state === "idle" || status.state === "rolled-back") &&
        command.requestId !== status.requestId &&
        command.ring === initial.ring &&
        command.expectedCurrentVersion === initial.fromVersion
      ) {
        status = {
          ...initial,
          state: "update-available",
          requestId: command.requestId,
          toVersion: status.state === "idle" ? "2.0.0" : "2.0.1",
        };
        return reply(status);
      }
      if (
        command.action === "start" &&
        status.state === "update-available" &&
        command.requestId === status.requestId &&
        command.targetVersion === status.toVersion &&
        command.expectedCurrentVersion === initial.fromVersion &&
        command.ring === initial.ring
      ) {
        // The host accepted the request but its reply was lost. No amount of
        // foreground polling can substitute for actually backgrounding the app.
        status = { ...status, state: "running" };
        restarting = true;
        inspection = Platform.OS === "android" ? "poll" : "done";
        const subscription = AppState.addEventListener("change", (state) => {
          if (state !== "background") return;
          subscription.remove();
          if (inspection !== "done") invalidSequence = true;
          // Stay offline when the phone returns. Only the real Reconnect
          // action on this computer can make the same request observable.
          loseConnection();
          restarting = false;
        });
        throw new Error("Lost the start reply");
      }
      if (
        command.action === "status" &&
        command.requestId &&
        command.requestId === status.requestId
      ) {
        const observed = status;
        // Only looking up this request advances it. The following inspection
        // must confirm the version that came back, including after rollback.
        if (status.state === "running") {
          status = { ...status, state: "installing" };
        } else if (status.state === "installing") {
          status =
            status.toVersion === "2.0.0"
              ? { ...status, state: "rolled-back", storeRestored: true }
              : { ...status, state: "updated" };
        }
        return reply(observed);
      }
      invalidSequence = true;
      return new Response(null, { status: 409 });
    },
  };
}
