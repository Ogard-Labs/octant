import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { decodeCodeDeliveryTarget } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { openMobileWaitingThread, type MobileWaitingThread } from "./mobileWaitingThreadClient";

const projectId = "20000000-0000-4000-8000-000000000001";
const providerInstanceId = "10000000-0000-4000-8000-000000000001";
const threadId = "60000000-0000-4000-8000-000000000099";
const checkoutId = "70000000-0000-4000-8000-000000000001";
const bindingRevisionId = "30000000-0000-4000-8000-000000000001";
const repositoryId = `repo_${"a".repeat(64)}`;
const now = "2026-08-10T09:30:00.000Z";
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
};
const checkout = {
  id: checkoutId,
  repositoryId,
  kind: "existing-worktree",
  availability: "available",
  head: { kind: "branch", name: "main", oid: "a".repeat(40) },
  observedAt: now,
};

/** A computer that makes a thread once per id, and may lose an answer on the way. */
function computer(options: { readonly projects?: ReadonlyArray<unknown> } = {}) {
  const asked: string[] = [];
  const commands: Array<Record<string, unknown>> = [];
  let made: Record<string, unknown> | undefined;
  const state = {
    loses: undefined as string | undefined,
    conflict: undefined as string | undefined,
  };
  const answer = (method: string, path: string, body: Record<string, unknown>): Response => {
    if (path === `/api/code/threads/${threadId}`)
      return made === undefined
        ? new Response("missing", { status: 404 })
        : Response.json({ thread: made, checkout });
    if (path === "/api/projects/bootstrap")
      return Response.json({
        active: options.projects ?? [codeProject],
        archived: [],
        availability: [],
        memory: [],
      });
    if (path === "/api/code/settings")
      return Response.json({
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        version: 1,
        updatedAt: now,
      });
    if (method === "POST" && path === "/api/code/commands") {
      commands.push(body);
      if (body.kind === "prepare-code-project-checkout")
        return Response.json({ kind: "checkout-prepared", bindingRevisionId, checkout });
      if (body.kind === "get-worktree-remote-facts")
        return Response.json({
          kind: "worktree-remote-facts-retrieved",
          projectId,
          facts: { remotes: ["origin"], defaultRemote: "origin" },
        });
      if (body.kind === WIRE_THREAD_COMMAND.checkout.create) {
        if (state.conflict !== undefined)
          return Response.json(
            { category: "conflict", message: state.conflict, retryable: true },
            { status: 409 },
          );
        const wanted = body.thread as Record<string, unknown>;
        made = {
          id: wanted.id,
          projectId,
          bindingRevisionId,
          repositoryId,
          checkoutId: wanted.checkoutId,
          title: wanted.title,
          lifecycle: "active",
          providerInstanceId,
          modelId: "m1",
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
          deliveryTarget: decodeCodeDeliveryTarget({
            branchIntent: "main",
            remoteName: "origin",
            proposedBaseRepository: repositoryId,
            proposedBaseBranch: "main",
            outcomeKind: "local-implementation",
            confirmedAt: now,
          }),
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        return Response.json({ kind: "thread-created", thread: made });
      }
    }
    return new Response("missing", { status: 404 });
  };
  const transport: MobileRemoteTransport = {
    hostId: "studio",
    authenticatedFetch: async (request) => {
      asked.push(`${request.method} ${request.path}`);
      const body = (typeof request.body === "string" ? JSON.parse(request.body) : {}) as Record<
        string,
        unknown
      >;
      const response = answer(request.method, request.path, body);
      if (state.loses !== undefined && body.kind === state.loses) throw new Error("offline");
      return response;
    },
  };
  return { asked, commands, state, transport };
}
const thread: MobileWaitingThread = {
  mode: "code",
  threadId,
  projectId,
  providerInstanceId,
  modelId: "m1",
};
const kinds = (commands: ReadonlyArray<Record<string, unknown>>) =>
  commands
    .map((command) => command.kind)
    .filter((kind) => kind === WIRE_THREAD_COMMAND.checkout.create);

describe("a thread that waited to be made", () => {
  it("is made once however often it is asked for, and starts no turn", async () => {
    const at = computer();
    const open = () =>
      openMobileWaitingThread({ transport: at.transport, thread, prompt: "Fix it" });
    at.state.loses = WIRE_THREAD_COMMAND.checkout.create;
    expect(await open()).toEqual({ status: "unreachable" });
    at.state.loses = undefined;
    expect(await open()).toEqual({ status: "open", mode: "code" });
    expect(await open()).toEqual({ status: "open", mode: "code" });
    expect(kinds(at.commands)).toHaveLength(1);
    expect(at.commands.some((command) => command.kind === "start-provider-turn")).toBe(false);
    expect(
      at.commands.find((command) => command.kind === WIRE_THREAD_COMMAND.checkout.create),
    ).toMatchObject({
      thread: { id: threadId },
    });
  });

  it("is asked for again while the computer is still making it", async () => {
    const at = computer();
    const open = () =>
      openMobileWaitingThread({ transport: at.transport, thread, prompt: "Fix it" });
    at.state.conflict = "Code thread already exists.";
    expect(await open()).toEqual({ status: "unreachable" });
    at.state.conflict = undefined;
    expect(await open()).toEqual({ status: "open", mode: "code" });
  });

  it("is refused for any other conflict, which waiting does not settle", async () => {
    const at = computer();
    at.state.conflict = "That branch already exists.";
    expect(
      await openMobileWaitingThread({ transport: at.transport, thread, prompt: "Fix it" }),
    ).toMatchObject({ status: "refused" });
  });

  it("comes back with a reason when its Project has gone", async () => {
    const at = computer({ projects: [] });
    expect(
      await openMobileWaitingThread({ transport: at.transport, thread, prompt: "Fix it" }),
    ).toEqual({
      status: "refused",
      message: "That Project is not available on the computer now.",
    });
  });

  it("takes no answer at all for no refusal", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "studio",
      authenticatedFetch: async () => {
        throw new Error("offline");
      },
    };
    expect(await openMobileWaitingThread({ transport, thread, prompt: "Fix it" })).toEqual({
      status: "unreachable",
    });
  });

  it("finds a Chat already made and makes no second one", async () => {
    const asked: string[] = [];
    const transport: MobileRemoteTransport = {
      hostId: "studio",
      authenticatedFetch: async ({ method, path }) => {
        asked.push(`${method} ${path}`);
        return Response.json({});
      },
    };
    expect(
      await openMobileWaitingThread({
        transport,
        thread: { mode: "chat", threadId },
        prompt: "Hello",
      }),
    ).toEqual({ status: "open", mode: "chat" });
    expect(asked).toEqual([`GET /api/chat/threads/${threadId}`]);
  });
});
