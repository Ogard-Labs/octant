import { describe, expect, it, vi } from "vitest";
import { LOCAL_HOST_ID } from "@octant/contracts";
import { decodeFolderCandidateId } from "@octant/contracts/folder-browse";
import {
  browseMobileFolders,
  createMobileCodeProject,
  executeMobileGithubClone,
  listMobileGithubCloneOperations,
  listMobileGithubProfiles,
  readMobileGithubCatalogue,
  selectMobileFolder,
} from "./mobileGithubCloneClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const RECEIPT_ONE = `${"R".repeat(42)}A`;
const RECEIPT_TWO = `${"S".repeat(42)}A`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createTransport(
  impl: (init: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]) => Promise<Response>,
): {
  readonly transport: MobileRemoteTransport;
  readonly authenticatedFetch: ReturnType<typeof vi.fn>;
} {
  const authenticatedFetch = vi.fn(impl);
  return {
    transport: {
      hostId: "host-1",
      authenticatedFetch,
    } as unknown as MobileRemoteTransport,
    authenticatedFetch,
  };
}

describe("mobileGithubCloneClient", () => {
  it("lists connected gh profiles and maps 403 to refused", async () => {
    const ok = createTransport(async () =>
      jsonResponse({
        status: "ready",
        profiles: [
          {
            host: "github.com",
            login: "henrik",
            active: true,
            state: "ready",
            gitProtocol: "https",
            scopes: ["repo"],
          },
        ],
      }),
    );
    const listed = await listMobileGithubProfiles(ok.transport);
    expect(listed).toEqual({
      status: "ready",
      value: {
        status: "ready",
        profiles: [
          {
            host: "github.com",
            login: "henrik",
            active: true,
            state: "ready",
            gitProtocol: "https",
            scopes: ["repo"],
          },
        ],
      },
    });
    expect(ok.authenticatedFetch).toHaveBeenCalledWith(
      expect.objectContaining({ method: "GET", path: "/api/github/profiles" }),
    );

    const denied = createTransport(async () => jsonResponse({ category: "unauthorized" }, 403));
    expect(await listMobileGithubProfiles(denied.transport)).toMatchObject({ status: "refused" });
  });

  it("reads repositories for a profile, browses and selects folders, and executes batch clone", async () => {
    const { transport, authenticatedFetch } = createTransport(async (init) => {
      if (init.path === "/api/github/catalogue/reads") {
        return jsonResponse({
          kind: "repositories",
          page: {
            rows: [
              {
                nodeId: "R_kgDOAbc123",
                owner: "acme",
                name: "web",
                visibility: "private",
                defaultBranch: "main",
                viewerPermission: "admin",
                capabilities: [],
                host: "ghe.acme.internal",
                accountLogin: "corp",
              },
            ],
            sort: "pushed-desc",
            hasNextPage: false,
            freshness: { status: "fresh" },
          },
        });
      }
      if (init.path === "/api/folders/browse") {
        return jsonResponse({
          candidates: [
            {
              candidateId: "11111111-2222-4333-8444-555555555510",
              displayName: "work",
              isGitRepository: false,
              isSelectable: true,
            },
          ],
          breadcrumbs: [{ label: "Repos" }],
          hasMore: false,
          browsedAt: "2026-11-28T10:00:00.000Z",
        });
      }
      if (init.path === "/api/folders/select") {
        return jsonResponse({
          receiptId: RECEIPT_ONE,
          displayName: "work",
          selectedAt: "2026-11-28T10:00:00.000Z",
        });
      }
      if (init.path === "/api/github/clone/commands") {
        return jsonResponse({
          kind: "batch",
          results: [
            {
              requestId: "11111111-2222-4333-8444-555555555555",
              outcome: { kind: "refused", reason: "not-found" },
            },
          ],
        });
      }
      if (init.path === "/api/github/clone/operations") {
        return jsonResponse({ operations: [] });
      }
      if (init.path === "/api/projects/commands") {
        return jsonResponse({
          kind: "code-project-created",
          project: {
            id: "11111111-2222-4333-8444-555555555599",
            type: "code",
            name: "web",
            lifecycle: "active",
            pinned: false,
            rank: "0/1",
            version: 1,
            createdAt: "2026-11-28T10:00:00.000Z",
            updatedAt: "2026-11-28T10:00:00.000Z",
            binding: { canonicalRoot: "/Users/henrik/Repos/work/web" },
            bindingHistory: [
              {
                revisionId: "11111111-2222-4333-8444-555555555588",
                revision: 1,
                currentBinding: { canonicalRoot: "/Users/henrik/Repos/work/web" },
                actor: {
                  kind: "local-user",
                  actorId: "11111111-2222-4333-8444-555555555577",
                },
                changedAt: "2026-11-28T10:00:00.000Z",
              },
            ],
            codeAccessPersistence: "project-default",
          },
        });
      }
      return jsonResponse({}, 404);
    });

    const cat = await readMobileGithubCatalogue(transport, {
      kind: "repositories",
      pageSize: 30,
      profile: { host: "ghe.acme.internal", login: "corp" },
    });
    expect(cat.status).toBe("ready");

    const browsed = await browseMobileFolders(transport, {
      hostId: LOCAL_HOST_ID,
      mode: "code",
    });
    expect(browsed.status).toBe("ready");

    const selected = await selectMobileFolder(transport, {
      hostId: LOCAL_HOST_ID,
      mode: "code",
      candidateId: decodeFolderCandidateId("11111111-2222-4333-8444-555555555510"),
    });
    expect(selected.status).toBe("ready");

    const cloned = await executeMobileGithubClone(transport, {
      kind: "request-clone-batch",
      items: [
        {
          requestId: "11111111-2222-4333-8444-555555555555",
          nodeId: "R_kgDOAbc123",
          expectedOwner: "acme",
          expectedName: "web",
          profile: { host: "ghe.acme.internal", login: "corp" },
          destination: {
            parentReceiptId: RECEIPT_ONE as never,
            folderName: "web",
          },
        },
      ],
    });
    expect(cloned.status).toBe("ready");

    const ops = await listMobileGithubCloneOperations(transport);
    expect(ops).toEqual({ status: "ready", value: { operations: [] } });

    const created = await createMobileCodeProject(transport, {
      projectId: "11111111-2222-4333-8444-555555555599",
      name: "web",
      receiptId: RECEIPT_TWO,
    });
    expect(created).toEqual({
      status: "created",
      projectId: "11111111-2222-4333-8444-555555555599",
      name: "web",
    });
    expect(authenticatedFetch).toHaveBeenCalledTimes(6);
  });
});
