import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { describe, expect, it, vi } from "vitest";
import { decodeCodeDeliveryTarget, MAX_CODE_OPERATION_TEXT_BYTES } from "@octant/contracts";
import {
  MobileCheckoutCreationFailure,
  createMobileCheckoutThreadWithFirstTurn,
  fetchMobileCheckoutProjects,
  listMobileCheckoutProjects,
} from "./mobileCheckoutThreadCreateClient";
import { decodeOperationEvidenceLine } from "./operationEvidenceLine";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const hostId = "11111111-1111-4111-8111-111111111111";
const projectId = "20000000-0000-4000-8000-000000000001";
const providerInstanceId = "10000000-0000-4000-8000-000000000001";
const threadId = "60000000-0000-4000-8000-000000000099";
const checkoutId = "70000000-0000-4000-8000-000000000001";
const bindingRevisionId = "30000000-0000-4000-8000-000000000001";
const repositoryId = `repo_${"a".repeat(64)}`;
const now = "2026-08-10T09:30:00.000Z";
const legacyDeliveryTarget = decodeCodeDeliveryTarget({
  branchIntent: "feature/mobile-code-flow",
  remoteName: "origin",
  proposedBaseRepository: "octocat/octant",
  proposedBaseBranch: "development",
  outcomeKind: "opened-pr",
  confirmedAt: now,
});

/** The landscape the desktop draws for the only Project in a list. */
const mark = { hue: 345, scene: "sun-right" };
const codeProject = {
  id: projectId,
  name: "Octant",
  lifecycle: "active",
  pinned: true,
  rank: "0/1",
  version: 1,
  createdAt: now,
  updatedAt: now,
  type: "code",
  binding: { canonicalRoot: "/repos/octant" },
  bindingRevisionId,
  codeAccessPersistence: "current-session",
} as const;

const checkout = {
  id: checkoutId,
  repositoryId,
  kind: "existing-worktree",
  availability: "available",
  head: { kind: "branch", name: "development", oid: "a".repeat(40) },
  observedAt: now,
} as const;

describe("creating a thread with a checkout from the phone", () => {
  it("lists only active Projects with checkout support and their repository roots", () => {
    expect(
      listMobileCheckoutProjects([
        codeProject,
        { ...codeProject, id: "20000000-0000-4000-8000-000000000003", origin: "scratch" },
        { ...codeProject, id: "20000000-0000-4000-8000-000000000002", lifecycle: "archived" },
      ] as never),
    ).toEqual([{ projectId, name: "Octant", root: "/repos/octant", version: 1, mark }]);
  });

  it("keeps private folders available for grouping and promotion without offering them as Projects", () => {
    const scratch = { ...codeProject, origin: "scratch" };
    expect(listMobileCheckoutProjects([scratch] as never)).toEqual([]);
    expect(listMobileCheckoutProjects([scratch] as never, { includeScratch: true })).toEqual([
      { projectId, name: "Octant", root: "/repos/octant", version: 1, origin: "scratch" },
    ]);
  });

  it("marks a Project as the desktop does once an older one is archived", async () => {
    const older = {
      ...codeProject,
      id: "20000000-0000-4000-8000-000000000017",
      name: "Older",
      lifecycle: "archived",
      createdAt: "2026-08-01T09:30:00.000Z",
    } as const;
    const listed = await fetchMobileCheckoutProjects({
      hostId,
      authenticatedFetch: async ({ path }) =>
        path === "/api/projects/bootstrap"
          ? Response.json({
              active: [codeProject],
              archived: [older],
              availability: [{ projectId, status: "available", observedAt: now }],
              memory: [],
            })
          : new Response("missing", { status: 404 }),
    });
    expect(listed.map((project) => project.name)).toEqual(["Octant"]);
    // The archived Project keeps the colour both would have had.
    expect(listed[0]?.mark).toEqual({ ...mark, hue: 25 });
  });

  it("carries a stored new-thread workspace habit with the listed Project", () => {
    expect(
      listMobileCheckoutProjects([
        { ...codeProject, newThreadWorkspace: "managed-worktree" },
      ] as never),
    ).toEqual([
      {
        projectId,
        name: "Octant",
        root: "/repos/octant",
        version: 1,
        mark,
        newThreadWorkspace: "managed-worktree",
      },
    ]);
  });

  it("names the GitHub repository a Project is connected to, for a start that asks nothing", () => {
    expect(
      listMobileCheckoutProjects([
        {
          ...codeProject,
          connectedRepository: { host: "github.com", owner: "octocat", repository: "octant" },
        },
      ] as never),
    ).toEqual([
      {
        projectId,
        name: "Octant",
        root: "/repos/octant",
        version: 1,
        mark,
        connectedRepository: "octocat/octant",
      },
    ]);
  });

  /**
   * A Project that never chose, or that chose the current checkout, must bind
   * that checkout. Inventing a managed worktree here would ignore the habit
   * desktop already honors.
   */
  it("binds the Project's current checkout instead of creating a managed worktree", async () => {
    const commands: Array<Record<string, unknown>> = [];
    const fileId = "85000000-0000-4000-8000-000000000001";
    const fetch = vi.fn(async (request: { method: string; path: string; body?: string }) => {
      if (request.method === "GET" && request.path === "/api/code/bootstrap") {
        return Response.json({
          settings: {
            defaultExecutionPolicy: "full-access",
            defaultPermissionPersistence: "project-default",
            version: 1,
            updatedAt: now,
          },
          threads: [],
          checkouts: [checkout],
          activity: [],
        });
      }
      if (request.method === "POST" && request.path === "/api/code/commands") {
        const payload = JSON.parse(request.body ?? "{}") as Record<string, unknown>;
        commands.push(payload);
        if (payload.kind === "prepare-code-project-checkout") {
          return Response.json({ kind: "checkout-prepared", bindingRevisionId, checkout });
        }
        if (payload.kind === "get-worktree-remote-facts") {
          return Response.json({
            kind: "worktree-remote-facts-retrieved",
            projectId,
            facts: { remotes: ["origin"], defaultRemote: "origin" },
          });
        }
        if (payload.kind === WIRE_THREAD_COMMAND.checkout.create) {
          const thread = payload.thread as {
            readonly id: string;
            readonly checkoutId: string;
            readonly title: string;
          };
          return Response.json({
            kind: "thread-created",
            thread: {
              id: thread.id,
              projectId,
              bindingRevisionId,
              repositoryId,
              checkoutId: thread.checkoutId,
              title: thread.title,
              lifecycle: "active",
              providerInstanceId,
              modelId: "gpt-5.6",
              executionPolicy: "approval-gated",
              permissionPersistence: "current-session",
              deliveryTarget: legacyDeliveryTarget,
              version: 1,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
        if (payload.kind === "start-provider-turn") {
          return Response.json({
            kind: "provider-turn-state",
            operationId: payload.operationId,
            state: "running",
          });
        }
        return new Response("unexpected command", { status: 500 });
      }
      if (request.method === "PUT" && request.path === "/api/code/evidence") {
        return Response.json({
          contentId: "80000000-0000-4000-8000-000000000001",
          digest: "b".repeat(64),
          byteLength: 16,
        });
      }
      return new Response("missing", { status: 404 });
    });
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    await expect(
      createMobileCheckoutThreadWithFirstTurn({
        transport,
        prompt: "Review this PR, do not merge",
        project: { projectId, name: "Octant", root: "/repos/octant" },
        providerInstanceId,
        modelId: "gpt-5.6",
        modelOptionValues: { effort: "high" },
        threadId,
        attach: async (id) => {
          expect(id).toBe(threadId);
          expect(commands.at(-1)?.kind).toBe(WIRE_THREAD_COMMAND.checkout.create);
          return [fileId];
        },
        uuid: vi
          .fn()
          .mockReturnValueOnce("81000000-0000-4000-8000-000000000001")
          .mockReturnValueOnce("82000000-0000-4000-8000-000000000001"),
      }),
    ).resolves.toMatchObject({ threadId, mode: "code" });

    expect(commands.map((command) => command.kind)).toEqual([
      "prepare-code-project-checkout",
      "get-worktree-remote-facts",
      WIRE_THREAD_COMMAND.checkout.create,
      "start-provider-turn",
    ]);
    expect(commands[2]).toMatchObject({
      kind: WIRE_THREAD_COMMAND.checkout.create,
      thread: {
        checkoutId,
        modelOptionValues: { effort: "high" },
        executionPolicy: "approval-gated",
        deliveryTarget: {
          branchIntent: "development",
          proposedBaseBranch: "development",
          remoteName: "origin",
          proposedBaseRepository: repositoryId,
          outcomeKind: "local-implementation",
        },
      },
    });
    expect(commands[3]).toMatchObject({ threadId, attachmentIds: [fileId] });
  });

  it.each(["current-checkout", "managed-worktree"] as const)(
    "names the issue a %s thread starts from, except in a Project on a server",
    async (workspace) => {
      const issue = { issueContext: { owner: "acme", name: "octant", number: 412 } } as never;
      const created = async (project: { readonly onServer?: true }) => {
        const commands: Array<Record<string, unknown>> = [];
        const authenticatedFetch = async (request: { path: string; body?: string }) => {
          if (request.path !== "/api/code/commands")
            return Response.json({
              defaultExecutionPolicy: "full-access",
              defaultPermissionPersistence: "project-default",
              version: 1,
              updatedAt: now,
            });
          const command = JSON.parse(request.body ?? "{}") as Record<string, unknown>;
          commands.push(command);
          if (command.kind === "prepare-code-project-checkout")
            return Response.json({ kind: "checkout-prepared", bindingRevisionId, checkout });
          if (command.kind === "get-worktree-remote-facts")
            return Response.json({
              kind: "worktree-remote-facts-retrieved",
              projectId,
              facts: { remotes: ["origin"], defaultRemote: "origin" },
            });
          if (command.kind === "list-code-worktree-branch-names")
            return Response.json({
              kind: "worktree-branch-names-listed",
              projectId,
              names: ["main"],
              truncated: false,
            });
          // What was asked is all this looks at.
          return new Response("stop here", { status: 503 });
        };
        await expect(
          createMobileCheckoutThreadWithFirstTurn({
            transport: { hostId, authenticatedFetch } as unknown as MobileRemoteTransport,
            prompt: "Work on acme/octant#412",
            project: { projectId, name: "Octant", root: "/repos/octant", ...project },
            workspace,
            issue,
            providerInstanceId,
            modelId: "gpt-5.6",
            threadId,
          }),
        ).rejects.toThrow();
        return commands.at(-1);
      };
      expect(await created({})).toMatchObject({
        kind:
          workspace === "managed-worktree"
            ? WIRE_THREAD_COMMAND.checkout.createManaged
            : WIRE_THREAD_COMMAND.checkout.create,
        issueContext: { owner: "acme", name: "octant", number: 412 },
      });
      const onServer = await created({ onServer: true });
      expect(onServer?.kind).toBe(WIRE_THREAD_COMMAND.checkout.create);
      expect(onServer).not.toHaveProperty("issueContext");
    },
  );

  it("starts a checkout thread from the phone without reading the host's checkout bootstrap", async () => {
    const paths: string[] = [];
    const fetch = vi.fn(async (request: { method: string; path: string }) => {
      paths.push(request.path);
      if (request.method === "GET" && request.path === "/api/code/settings") {
        return Response.json({
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
          version: 1,
          updatedAt: now,
        });
      }
      return new Response("Project checkout is unauthorized.", { status: 403 });
    });

    await expect(
      createMobileCheckoutThreadWithFirstTurn({
        transport: {
          hostId,
          authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
        },
        prompt: "Fix search",
        project: { projectId, name: "Octant", root: "/repos/octant" },
        providerInstanceId,
        modelId: "gpt-5.6",
        threadId,
      }),
    ).rejects.toMatchObject({ category: "rejected" });
    expect(paths).toEqual(["/api/code/settings", "/api/code/commands"]);
  });

  it("does not send a No project file to a repository or to a different thread", async () => {
    const folder = { ...checkout, kind: "plain-folder", head: { kind: "none" } };
    for (const prepared of [checkout, folder]) {
      const paths: string[] = [];
      const attach = vi.fn(async () => ["85000000-0000-4000-8000-000000000001"]);
      const transport: MobileRemoteTransport = {
        hostId,
        authenticatedFetch: async (request) => {
          if (request.path === "/api/code/settings") {
            return Response.json({
              defaultExecutionPolicy: "approval-gated",
              defaultPermissionPersistence: "current-session",
              version: 1,
              updatedAt: now,
            });
          }
          const command = JSON.parse(String(request.body)) as {
            readonly kind: string;
            readonly thread?: Record<string, unknown>;
          };
          paths.push(command.kind);
          if (command.kind === "prepare-code-project-checkout") {
            return Response.json({
              kind: "checkout-prepared",
              bindingRevisionId,
              checkout: prepared,
            });
          }
          return Response.json({
            kind: "thread-created",
            thread: { ...command.thread, id: "60000000-0000-4000-8000-000000000098" },
          });
        },
      };
      await expect(
        createMobileCheckoutThreadWithFirstTurn({
          transport,
          prompt: "Plan the trip",
          project: { projectId, name: "Trip", origin: "scratch", root: "/private/trip" },
          providerInstanceId,
          modelId: "gpt-5.6",
          threadId,
          attach,
        }),
      ).rejects.toMatchObject({ category: "rejected" });
      expect(paths).toEqual(
        prepared === checkout
          ? ["prepare-code-project-checkout"]
          : ["prepare-code-project-checkout", WIRE_THREAD_COMMAND.checkout.create],
      );
      expect(attach).not.toHaveBeenCalled();
    }
  });

  it("fails closed when the host refuses the Project checkout", async () => {
    const fetch = vi.fn(async (request: { method: string; path: string }) => {
      if (request.method === "GET" && request.path === "/api/code/bootstrap") {
        return Response.json({
          settings: {
            defaultExecutionPolicy: "approval-gated",
            defaultPermissionPersistence: "current-session",
            version: 1,
            updatedAt: now,
          },
          threads: [],
          checkouts: [],
          activity: [],
        });
      }
      if (request.method === "POST" && request.path === "/api/code/commands") {
        return new Response("Project checkout is unauthorized.", { status: 403 });
      }
      return new Response("missing", { status: 404 });
    });

    await expect(
      createMobileCheckoutThreadWithFirstTurn({
        transport: {
          hostId,
          authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
        },
        prompt: "Fix search",
        project: { projectId, name: "Octant", root: "/repos/octant" },
        providerInstanceId,
        modelId: "gpt-5.6",
        threadId,
      }),
    ).rejects.toMatchObject({ category: "rejected" });
  });

  it("fails closed when the bound checkout cannot be prepared", async () => {
    const fetch = vi.fn(async (request: { method: string; path: string }) => {
      if (request.method === "GET" && request.path === "/api/code/bootstrap") {
        return Response.json({
          settings: {
            defaultExecutionPolicy: "approval-gated",
            defaultPermissionPersistence: "current-session",
            version: 1,
            updatedAt: now,
          },
          threads: [],
          checkouts: [],
          activity: [],
        });
      }
      if (request.method === "POST" && request.path === "/api/code/commands") {
        return new Response("The bound repository is unavailable.", { status: 409 });
      }
      return new Response("missing", { status: 404 });
    });

    await expect(
      createMobileCheckoutThreadWithFirstTurn({
        transport: {
          hostId,
          authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
        },
        prompt: "Fix search",
        project: { projectId, name: "Octant", root: "/repos/octant" },
        providerInstanceId,
        modelId: "gpt-5.6",
        threadId,
      }),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("prepares a checkout, creates an approval-gated thread, and starts its first turn", async () => {
    const editedCheckout = {
      branchIntent: "feature/mobile-code-flow",
      remoteName: "origin",
      proposedBaseRepository: "octocat/octant",
      proposedBaseBranch: "release",
    };
    const calls: Array<{
      method: string;
      path: string;
      body?: string;
      headers?: Record<string, string>;
    }> = [];
    const fetch = vi.fn(
      async (request: {
        method: string;
        path: string;
        body?: string;
        headers?: Record<string, string>;
      }) => {
        calls.push(request);
        if (request.method === "GET" && request.path === "/api/projects/bootstrap") {
          return Response.json({
            active: [codeProject],
            archived: [],
            availability: [{ projectId, status: "available", observedAt: now }],
            memory: [],
          });
        }
        if (request.method === "GET" && request.path === "/api/code/settings") {
          return Response.json({
            defaultExecutionPolicy: "full-access",
            defaultPermissionPersistence: "project-default",
            worktrees: { branchPrefix: "henrik/" },
            version: 1,
            updatedAt: now,
          });
        }
        if (request.method === "POST" && request.path === "/api/code/commands") {
          const payload = JSON.parse(request.body ?? "{}") as Record<string, unknown>;
          if (payload.kind === "prepare-code-project-checkout") {
            return Response.json({ kind: "checkout-prepared", bindingRevisionId, checkout });
          }
          if (payload.kind === "get-worktree-remote-facts") {
            return Response.json({
              kind: "worktree-remote-facts-retrieved",
              projectId,
              facts: { remotes: ["origin"], defaultRemote: "origin" },
            });
          }
          if (payload.kind === "list-code-worktree-branch-names") {
            return Response.json({
              kind: "worktree-branch-names-listed",
              projectId,
              names: ["main", "henrik"],
              truncated: false,
            });
          }
          if (payload.kind === WIRE_THREAD_COMMAND.checkout.createManaged) {
            expect(payload).toMatchObject({
              projectId,
              providerInstanceId,
              modelId: "gpt-5.6",
              modelOptionValues: { effort: "high" },
              executionPolicy: "approval-gated",
              permissionPersistence: "current-session",
              sourceBranch: "release",
              startFromOrigin: false,
              deliveryTarget: {
                ...editedCheckout,
                outcomeKind: "local-implementation",
              },
            });
            const thread = {
              id: threadId,
              projectId,
              bindingRevisionId,
              repositoryId,
              checkoutId,
              title: "Polish the mobile Code flow",
              lifecycle: "active",
              providerInstanceId,
              modelId: "gpt-5.6",
              executionPolicy: "approval-gated",
              permissionPersistence: "current-session",
              deliveryTarget: payload.deliveryTarget,
              version: 1,
              createdAt: now,
              updatedAt: now,
            };
            return Response.json({
              kind: "managed-thread-created",
              thread,
              checkout,
              provenance: {
                receiptId: "90000000-0000-4000-8000-000000000001",
                mode: "local",
                branch: "development",
                resolvedHead: "a".repeat(40),
              },
            });
          }
          if (payload.kind === "start-provider-turn") {
            return Response.json({
              kind: "provider-turn-state",
              operationId: payload.operationId,
              state: "running",
            });
          }
        }
        if (request.method === "PUT" && request.path === "/api/code/evidence") {
          expect(request.headers).toMatchObject({
            "content-type": "text/plain; charset=utf-8",
            "x-octant-code-thread-id": threadId,
          });
          expect(request.body).toBe("Polish the mobile Code flow");
          return Response.json({
            contentId: "80000000-0000-4000-8000-000000000001",
            digest: "b".repeat(64),
            byteLength: 27,
          });
        }
        return new Response("missing", { status: 404 });
      },
    );
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    await expect(fetchMobileCheckoutProjects(transport)).resolves.toEqual([
      { projectId, name: "Octant", root: "/repos/octant", version: 1, mark },
    ]);
    await expect(
      createMobileCheckoutThreadWithFirstTurn({
        transport,
        prompt: "Polish the mobile Code flow",
        project: {
          projectId,
          name: "Octant",
          root: "/repos/octant",
          connectedRepository: "octocat/octant",
        },
        // The person's choice for this thread, over a Project that never chose.
        workspace: "managed-worktree",
        providerInstanceId,
        modelId: "gpt-5.6",
        modelOptionValues: { effort: "high" },
        threadId,
        reviewCheckout: vi.fn(async (proposal) => {
          expect(proposal).toMatchObject({
            // The person's prefix from Settings, not the default one.
            branchIntent: expect.stringMatching(/^henrik-mobile-[a-z0-9]+$/),
            remoteName: "origin",
            proposedBaseRepository: "octocat/octant",
            proposedBaseBranch: "development",
            workspace: "managed-worktree",
            boundRoot: "/repos/octant",
          });
          expect(proposal).not.toHaveProperty("suggestedOutcomeKind");
          return editedCheckout;
        }),
        uuid: vi
          .fn()
          .mockReturnValueOnce("81000000-0000-4000-8000-000000000001")
          .mockReturnValueOnce("82000000-0000-4000-8000-000000000001"),
      }),
    ).resolves.toMatchObject({
      hostId,
      mode: "code",
      threadId,
      title: "Polish the mobile Code flow",
    });

    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /api/projects/bootstrap",
      "GET /api/server-projects",
      "GET /api/code/settings",
      "POST /api/code/commands",
      "POST /api/code/commands",
      "POST /api/code/commands",
      "POST /api/code/commands",
      "PUT /api/code/evidence",
      "POST /api/code/commands",
    ]);
  });

  it("reuses the created thread after evidence staging, attachment upload or first-turn startup fails", async () => {
    const calls: string[] = [];
    const startRequestIdentities: Array<{
      readonly kind?: string;
      readonly operationId?: unknown;
      readonly sessionId?: unknown;
    }> = [];
    let createCount = 0;
    let evidenceAttempts = 0;
    let startAttempts = 0;
    const createdThread = {
      id: threadId,
      projectId,
      bindingRevisionId,
      repositoryId,
      checkoutId,
      title: "Open a pull request for the mobile Code flow",
      lifecycle: "active",
      providerInstanceId,
      modelId: "gpt-5.6",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: legacyDeliveryTarget,
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as const;
    const fetch = vi.fn(async (request: { method: string; path: string; body?: string }) => {
      calls.push(`${request.method} ${request.path}`);
      if (request.method === "GET" && request.path === "/api/code/bootstrap") {
        return Response.json({
          settings: {
            defaultExecutionPolicy: "full-access",
            defaultPermissionPersistence: "project-default",
            version: 1,
            updatedAt: now,
          },
          threads: createCount === 0 ? [] : [createdThread],
          checkouts: [checkout],
          activity: [],
        });
      }
      if (request.method === "GET" && request.path === `/api/code/threads/${threadId}`) {
        return Response.json({ thread: createdThread, checkout, lastSequence: 0 });
      }
      if (request.method === "POST" && request.path === "/api/code/commands") {
        const payload = JSON.parse(request.body ?? "{}") as {
          kind?: string;
          operationId?: string;
          sessionId?: string;
        };
        if (payload.kind === "prepare-code-project-checkout") {
          return Response.json({ kind: "checkout-prepared", bindingRevisionId, checkout });
        }
        if (payload.kind === "get-worktree-remote-facts") {
          return Response.json({
            kind: "worktree-remote-facts-retrieved",
            projectId,
            facts: { remotes: ["origin"], defaultRemote: "origin" },
          });
        }
        if (payload.kind === WIRE_THREAD_COMMAND.checkout.createManaged) {
          createCount += 1;
          return Response.json({
            kind: "managed-thread-created",
            thread: createdThread,
            checkout,
            provenance: {
              receiptId: "90000000-0000-4000-8000-000000000001",
              mode: "local",
              branch: "development",
              resolvedHead: "a".repeat(40),
            },
          });
        }
        if (payload.kind === "start-provider-turn") {
          startRequestIdentities.push({
            kind: payload.kind,
            operationId: payload.operationId,
            sessionId: payload.sessionId,
          });
          startAttempts += 1;
          if (startAttempts === 1) return new Response("offline", { status: 503 });
          return Response.json({
            kind: "provider-turn-state",
            operationId: payload.operationId,
            state: "running",
          });
        }
      }
      if (request.method === "PUT" && request.path === "/api/code/evidence") {
        evidenceAttempts += 1;
        if (evidenceAttempts === 1) return new Response("offline", { status: 503 });
        return Response.json({
          contentId: "80000000-0000-4000-8000-000000000001",
          digest: "b".repeat(64),
          byteLength: 45,
        });
      }
      return new Response("missing", { status: 404 });
    });
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    const uuid = vi
      .fn()
      .mockReturnValueOnce("81000000-0000-4000-8000-000000000001")
      .mockReturnValueOnce("82000000-0000-4000-8000-000000000001")
      .mockReturnValueOnce("83000000-0000-4000-8000-000000000001")
      .mockReturnValueOnce("84000000-0000-4000-8000-000000000001");
    const baseInput = {
      transport,
      prompt: "Open a pull request for the mobile Code flow",
      project: {
        projectId,
        name: "Octant",
        root: "/repos/octant",
        newThreadWorkspace: "managed-worktree" as const,
      },
      providerInstanceId,
      modelId: "gpt-5.6",
      threadId,
      reviewCheckout: vi.fn(async () => legacyDeliveryTarget),
      uuid,
    };

    const firstFailure = await createMobileCheckoutThreadWithFirstTurn(baseInput).then(
      () => undefined,
      (cause) => cause,
    );
    expect(firstFailure).toBeInstanceOf(MobileCheckoutCreationFailure);
    const firstRetry = (firstFailure as MobileCheckoutCreationFailure).retry;
    expect(firstRetry).toMatchObject({
      threadId,
      deliveryTarget: legacyDeliveryTarget,
      operationId: "81000000-0000-4000-8000-000000000001",
      sessionId: "82000000-0000-4000-8000-000000000001",
    });
    for (const ids of [[], ["invalid"]]) {
      const attach = vi.fn(async () => ids);
      await expect(
        createMobileCheckoutThreadWithFirstTurn({ ...baseInput, retry: firstRetry, attach }),
      ).rejects.toMatchObject({ category: "rejected", retry: { threadId } });
      expect(attach).toHaveBeenCalledWith(threadId);
      expect(startAttempts).toBe(0);
    }
    await expect(
      createMobileCheckoutThreadWithFirstTurn({
        ...baseInput,
        retry: firstRetry,
      }),
    ).rejects.toMatchObject({ retry: { threadId } });
    const secondFailure = await createMobileCheckoutThreadWithFirstTurn({
      ...baseInput,
      retry: firstRetry,
    }).then(
      () => undefined,
      (cause) => cause,
    );
    expect(secondFailure).toBeUndefined();

    expect(createCount).toBe(1);
    expect(baseInput.reviewCheckout).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call === "POST /api/code/commands")).toHaveLength(5);
    expect(startRequestIdentities).toEqual([
      {
        kind: "start-provider-turn",
        operationId: "81000000-0000-4000-8000-000000000001",
        sessionId: "82000000-0000-4000-8000-000000000001",
      },
      {
        kind: "start-provider-turn",
        operationId: "81000000-0000-4000-8000-000000000001",
        sessionId: "82000000-0000-4000-8000-000000000001",
      },
    ]);
    expect(uuid).toHaveBeenCalledTimes(2);
  });

  it("reconciles a recorded provider result instead of retrying the start command", async () => {
    let refused = false;
    const attach = vi.fn(async () => ["85000000-0000-4000-8000-000000000002"]);
    const operationId = "81000000-0000-4000-8000-000000000001";
    const createdThread = {
      id: threadId,
      projectId,
      bindingRevisionId,
      repositoryId,
      checkoutId,
      title: "Start a Code task",
      lifecycle: "active",
      providerInstanceId,
      modelId: "gpt-5.6",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: legacyDeliveryTarget,
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as const;
    let startCalls = 0;
    const fetch = vi.fn(async (request: { method: string; path: string; body?: string }) => {
      if (request.method === "GET" && request.path === "/api/code/bootstrap") {
        return Response.json({
          settings: {
            defaultExecutionPolicy: "full-access",
            defaultPermissionPersistence: "project-default",
            version: 1,
            updatedAt: now,
          },
          threads: [createdThread],
          checkouts: [checkout],
          activity: [],
        });
      }
      if (request.method === "GET" && request.path === `/api/code/threads/${threadId}`) {
        return Response.json({ thread: createdThread, checkout, lastSequence: 0 });
      }
      if (
        request.method === "GET" &&
        request.path ===
          `/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0`
      ) {
        return new Response(
          `${JSON.stringify({
            threadId,
            operationId,
            cursor: 1,
            occurredAt: now,
            event: {
              kind: "operation-result",
              result: refused
                ? {
                    kind: "operation-failed",
                    operationId,
                    failure: { category: "failed", message: "File missing." },
                  }
                : { kind: "provider-turn-state", operationId, state: "running" },
            },
          })}\n`,
          { headers: { "content-type": "application/x-ndjson" } },
        );
      }
      if (request.method === "PUT" && request.path === "/api/code/evidence") {
        return Response.json({
          contentId: "80000000-0000-4000-8000-000000000001",
          digest: "b".repeat(64),
          byteLength: 16,
        });
      }
      if (request.method === "POST" && request.path === "/api/code/commands") {
        const payload = JSON.parse(request.body ?? "{}") as { kind?: string };
        if (payload.kind === "prepare-code-project-checkout") {
          return Response.json({ kind: "checkout-prepared", bindingRevisionId, checkout });
        }
        if (payload.kind === "get-worktree-remote-facts") {
          return Response.json({
            kind: "worktree-remote-facts-retrieved",
            projectId,
            facts: { remotes: ["origin"], defaultRemote: "origin" },
          });
        }
        if (payload.kind === WIRE_THREAD_COMMAND.checkout.createManaged) {
          return Response.json({
            kind: "managed-thread-created",
            thread: createdThread,
            checkout,
            provenance: {
              receiptId: "90000000-0000-4000-8000-000000000001",
              mode: "local",
              branch: "development",
              resolvedHead: "a".repeat(40),
            },
          });
        }
        if (payload.kind === "start-provider-turn") {
          startCalls += 1;
          return new Response("response lost", { status: 503 });
        }
        return new Response("unexpected command", { status: 500 });
      }
      return new Response("missing", { status: 404 });
    });
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    const baseInput = {
      transport,
      prompt: "Start a Code task",
      attach,
      project: {
        projectId,
        name: "Octant",
        root: "/repos/octant",
        newThreadWorkspace: "managed-worktree" as const,
      },
      providerInstanceId,
      modelId: "gpt-5.6",
      threadId,
      reviewCheckout: vi.fn(async () => legacyDeliveryTarget),
      uuid: vi.fn().mockReturnValue(operationId),
    };

    const firstFailure = await createMobileCheckoutThreadWithFirstTurn(baseInput).then(
      () => undefined,
      (cause) => cause,
    );
    expect(firstFailure).toBeInstanceOf(MobileCheckoutCreationFailure);
    const retry = (firstFailure as MobileCheckoutCreationFailure).retry;

    await expect(
      createMobileCheckoutThreadWithFirstTurn({ ...baseInput, retry }),
    ).resolves.toMatchObject({
      threadId,
      mode: "code",
    });
    refused = true;
    await expect(
      createMobileCheckoutThreadWithFirstTurn({ ...baseInput, retry }),
    ).rejects.toMatchObject({
      retry: { threadId, operationId },
    });
    expect(startCalls).toBe(1);
    expect(attach).toHaveBeenCalledExactlyOnceWith(threadId);
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        path: `/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0`,
      }),
    );
  });

  it("skips an operation event of a kind this app does not know, and still refuses a known kind that is malformed", () => {
    const operationId = "81000000-0000-4000-8000-000000000001";
    const line = (event: Record<string, unknown>) => ({
      threadId,
      operationId,
      cursor: 1,
      occurredAt: now,
      event,
    });
    expect(decodeOperationEvidenceLine(line({ kind: "asked-in-a-later-build" }))).toBeUndefined();
    expect(
      decodeOperationEvidenceLine(line({ kind: "operation-state", state: "running" })),
    ).toMatchObject({ event: { kind: "operation-state", state: "running" } });
    expect(() =>
      decodeOperationEvidenceLine(line({ kind: "operation-state", state: "nowhere" })),
    ).toThrow();
  });

  it("rejects an oversized first prompt before creating a thread", async () => {
    const fetch = vi.fn();
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    await expect(
      createMobileCheckoutThreadWithFirstTurn({
        transport,
        prompt: "x".repeat(MAX_CODE_OPERATION_TEXT_BYTES + 1),
        project: { projectId, name: "Octant", root: "/repos/octant" },
        providerInstanceId,
        modelId: "gpt-5.6",
        threadId,
      }),
    ).rejects.toMatchObject({
      category: "rejected",
      message: expect.stringContaining("64 KiB"),
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
