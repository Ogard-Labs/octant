import { describe, expect, it } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  fetchMobileServerProjects,
  listMobileTerminalSessions,
  readMobileServerProjectResources,
  readMobileTerminalSessionHistory,
  wakeMobileCloudMachineForProject,
} from "./mobileServerProjectsClient";

const projectId = "50000000-0000-4000-8000-000000000001";
const serverId = "50000000-0000-4000-8000-000000000002";
const machineId = "50000000-0000-4000-8000-000000000003";
const threadId = "50000000-0000-4000-8000-000000000004";
const now = "2026-12-10T10:00:00.000Z";

describe("mobileServerProjectsClient", () => {
  it("fetches server Projects and tolerates older hosts without the route", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path }) => {
        expect(path).toBe("/api/server-projects");
        return Response.json({
          view: {
            projects: [
              {
                id: projectId,
                name: "Prod API",
                serverId,
                folder: "/srv/prod-api",
                boundAt: now,
                cloudMachine: {
                  machineId,
                  targetId: "hetzner",
                  state: "suspended",
                  stateObservedAt: now,
                },
              },
            ],
          },
        });
      },
    };

    const projects = await fetchMobileServerProjects(transport);
    expect(projects).toHaveLength(1);
    expect(projects[0]?.name).toBe("Prod API");
    expect(projects[0]?.cloudMachine?.state).toBe("suspended");

    const oldHost: MobileRemoteTransport = {
      hostId: "host-old",
      authenticatedFetch: async () => new Response("Not found", { status: 404 }),
    };
    expect(await fetchMobileServerProjects(oldHost)).toEqual([]);
  });

  it("reads Server Project vitals from /api/server-projects/resources", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path, query }) => {
        expect(path).toBe("/api/server-projects/resources");
        expect(query).toBe(`?projectId=${encodeURIComponent(projectId)}`);
        return Response.json({
          cores: 4,
          cpuPercent: 32,
          memory: { usedBytes: 2_000_000_000, totalBytes: 8_000_000_000 },
          disk: { usedBytes: 20_000_000_000, freeBytes: 60_000_000_000 },
          sampledAt: now,
        });
      },
    };

    const vitals = await readMobileServerProjectResources(transport, projectId);
    expect(vitals.status).toBe("ready");
    if (vitals.status === "ready") {
      expect(vitals.snapshot.cpuPercent).toBe(32);
      expect(vitals.snapshot.cores).toBe(4);
    }
  });

  it("wakes a cloud machine for a Server Project and maps refusals honestly", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path, body }) => {
        expect(path).toBe("/api/cloud-machines");
        sent.push(JSON.parse(String(body)) as Record<string, unknown>);
        return Response.json({
          kind: "cloud-machines-updated",
          view: { targets: [], machines: [] },
        });
      },
    };

    const result = await wakeMobileCloudMachineForProject(transport, projectId);
    expect(result.kind).toBe("cloud-machines-updated");
    expect(sent).toEqual([{ kind: "wake-cloud-machine-for-project", projectId }]);

    const refusedTransport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async () => new Response("forbidden", { status: 403 }),
    };
    const refused = await wakeMobileCloudMachineForProject(refusedTransport, projectId);
    expect(refused).toMatchObject({ kind: "cloud-machines-refused", reason: "needs-person" });
  });

  it("lists terminal sessions and reads imported terminal session history", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path }) => {
        if (path === "/api/terminal-sessions/list") {
          return Response.json({
            sessions: [
              {
                provider: "claude",
                sessionId: "sess-12345678",
                title: "Refactor parser",
                updatedAt: now,
              },
            ],
          });
        }
        return Response.json({
          imported: {
            provider: "claude",
            sessionId: "sess-12345678",
            title: "Refactor parser",
            updatedAt: now,
            importedAt: now,
            entries: [{ role: "user", text: "Fix the parser edge case" }],
            truncated: false,
          },
        });
      },
    };

    const listed = await listMobileTerminalSessions(transport, projectId);
    expect(listed.status).toBe("ready");
    if (listed.status === "ready") {
      expect(listed.sessions[0]?.title).toBe("Refactor parser");
    }

    const history = await readMobileTerminalSessionHistory(transport, threadId);
    expect(history?.entries[0]?.text).toBe("Fix the parser edge case");
  });
});
