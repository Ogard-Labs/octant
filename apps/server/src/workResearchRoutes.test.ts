import { describe, expect, it, vi } from "vitest";
import { decodeProjectId, decodeWindowId } from "@octant/contracts";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { createWorkResearchRouteHandler } from "./workResearchRoutes";
import type { WorkResearchBriefEntry } from "./folder/workResearchProjection";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectId = decodeProjectId("00000000-0000-4000-8000-000000000902");
const otherProjectId = decodeProjectId("00000000-0000-4000-8000-000000000903");
const briefsUrl = `http://127.0.0.1/api/work/research/briefs?projectId=${String(projectId)}`;

function briefEntry(
  owner = projectId,
  briefId = "00000000-0000-4000-8000-000000000905",
): WorkResearchBriefEntry {
  return {
    briefId,
    brief: { briefId, projectId: owner, status: "draft", questions: [] },
    sources: new Map(),
    revokedSourceIds: new Set(),
    evidence: [],
    claims: [],
  } as unknown as WorkResearchBriefEntry;
}

function createRoute(
  options: {
    readonly accessible?: boolean;
    readonly projectType?: "work" | "code";
    readonly entries?: ReadonlyArray<WorkResearchBriefEntry>;
    readonly projectionRebuilt?: boolean;
  } = {},
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const snapshot = new Map<unknown, WorkResearchBriefEntry>(
    (options.entries ?? []).map((entry) => [entry.briefId, entry]),
  );
  return createWorkResearchRouteHandler({
    projection: { snapshot: () => snapshot },
    projectionRebuilt: () => options.projectionRebuilt ?? true,
    persistence: {
      readProject: vi.fn((id) => {
        if (String(id) !== String(projectId)) return undefined;
        return {
          id: projectId,
          name: "Knowledge",
          type: options.projectType ?? "work",
          lifecycle: "active",
          binding: { canonicalRoot: "/work" },
        } as never;
      }),
    },
    projects: {
      bootstrap: vi.fn().mockResolvedValue({
        active:
          options.accessible === false
            ? []
            : [
                {
                  id: projectId,
                  name: "Knowledge",
                  type: options.projectType ?? "work",
                  lifecycle: "active",
                },
              ],
        archived: [],
        availability: [],
        memory: [],
      }),
    },
    windowAuthorityStore: store,
    now: () => 1,
  });
}

const authHeaders = { "x-octant-window-capability": capability };

describe("Work research routes", () => {
  it("ignores paths it does not own", async () => {
    const response = await createRoute()(new Request("http://127.0.0.1/api/work/mutations"));

    expect(response).toBeUndefined();
  });

  it("requires window capability authentication for briefs", async () => {
    const response = await createRoute()(new Request(briefsUrl));

    expect(response?.status).toBe(401);
  });

  it("rejects a non-loopback host", async () => {
    const response = await createRoute()(
      new Request(`http://example.test/api/work/research/briefs?projectId=${String(projectId)}`, {
        headers: authHeaders,
      }),
    );

    expect(response?.status).toBe(400);
  });

  it("rejects a Project the window cannot reach", async () => {
    const response = await createRoute({ accessible: false })(
      new Request(briefsUrl, { headers: authHeaders }),
    );

    expect(response?.status).toBe(404);
  });

  it("rejects a checkout Project", async () => {
    const response = await createRoute({ projectType: "code" })(
      new Request(briefsUrl, { headers: authHeaders }),
    );

    expect(response?.status).toBe(404);
  });

  it("only reads: a request that would change a brief is refused", async () => {
    const response = await createRoute({ entries: [briefEntry()] })(
      new Request(briefsUrl, { method: "POST", headers: authHeaders, body: "{}" }),
    );

    expect(response?.status).toBe(400);
  });

  it("returns only briefs belonging to the requested Project", async () => {
    const response = await createRoute({
      entries: [briefEntry(), briefEntry(otherProjectId, "00000000-0000-4000-8000-000000000906")],
    })(new Request(briefsUrl, { headers: authHeaders }));

    expect(response?.status).toBe(200);
    const body = (await response?.json()) as {
      briefs: ReadonlyArray<{ brief: { projectId: string } }>;
    };
    expect(body.briefs).toHaveLength(1);
    expect(String(body.briefs[0]?.brief.projectId)).toBe(String(projectId));
  });

  it("reports research unavailable rather than an empty brief list when the projection could not be rebuilt", async () => {
    const listing = await createRoute({ projectionRebuilt: false, entries: [briefEntry()] })(
      new Request(briefsUrl, { headers: authHeaders }),
    );

    expect(listing?.status).toBe(503);
    const body = (await listing?.json()) as {
      readonly briefs?: unknown;
      readonly message?: string;
    };
    expect(body.briefs).toBeUndefined();
    expect(body.message).toContain("unavailable");
  });

  it("requires a projectId when listing briefs", async () => {
    const response = await createRoute()(
      new Request("http://127.0.0.1/api/work/research/briefs", {
        headers: { "x-octant-window-capability": capability },
      }),
    );

    expect(response?.status).toBe(400);
  });
});
