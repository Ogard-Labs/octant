import { decodeThreadWithCheckout, type ThreadWithCheckout } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CredentialOperation } from "@octant/plugin-host/ports/credential-request";
import { describe, expect, it, vi } from "vitest";
import { CredentialRequests } from "./credentialRequests";
import { registeredCredentialOperations } from "./credentialRequestTools";
import { createCredentialTool, type CredentialToolSource } from "./credentialTool";
import { linearCredentialOperation } from "../plugins/linear/linearCredentialOperation";
const now = "2026-11-03T12:00:00.000Z";
function checkoutThread(overrides: Record<string, unknown> = {}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id: "20000000-0000-4000-8000-000000000001",
    projectId: "40000000-0000-4000-8000-000000000001",
    bindingRevisionId: "70000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "30000000-0000-4000-8000-000000000001",
    title: "Language reads",
    lifecycle: "active",
    providerInstanceId: "60000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/language",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

/** A thread with no saved credential command. */
const nothingSaved: CredentialToolSource<never> = {
  offered: false,
  list: () => [],
  use: async () => ({ result: { status: "unexpected" }, isError: true }),
  close: async () => undefined,
};

function credentialTool(input: {
  readonly service: CredentialRequests;
  readonly thread?: ThreadWithCheckout;
  readonly current?: ThreadWithCheckout;
  readonly operations?: () => ReadonlyArray<CredentialOperation>;
  readonly windowCurrent?: () => boolean;
}) {
  const thread = input.thread ?? checkoutThread();
  return createCredentialTool({
    registered: registeredCredentialOperations({
      service: input.service,
      windowId: "window",
      thread,
      readThread: () => input.current ?? thread,
      operations: input.operations ?? (() => [linearCredentialOperation]),
      windowCurrent: input.windowCurrent ?? (() => true),
    }),
    saved: nothingSaved,
  });
}

describe("credential tool: registered operations", () => {
  it("is not offered when no operation is registered and no command is saved", async () => {
    const service = new CredentialRequests();
    const tools = credentialTool({ service, operations: () => [] });
    expect(tools.definitions).toEqual([]);
    expect(
      await tools.execute({ name: "octant_credential", inputJson: '{"operation":"list"}' }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    service.close();
  });
  it("offers octant_credential with request, and no longer answers to the removed tool names", async () => {
    const service = new CredentialRequests();
    const thread = checkoutThread();
    const tools = credentialTool({ service, thread });
    expect(tools.definitions.map((d) => d.name)).toEqual(["octant_credential"]);
    expect(tools.definitions[0]?.inputSchema).toMatchObject({
      properties: { operation: { enum: ["help", "list", "request"] } },
    });
    for (const name of ["request_credential", "octant_command"]) {
      expect(
        await tools.execute({ name, inputJson: '{"operation":"linear-account-check"}' }),
      ).toMatchObject({ isError: true });
    }
    expect(service.view("window", String(thread.id)).requests).toEqual([]);
    const help = await tools.execute({
      name: "octant_credential",
      inputJson: '{"operation":"help"}',
    });
    expect(help).toMatchObject({ isError: false, result: { tool: "octant_credential" } });
    expect(JSON.stringify(help.result)).toContain("use the terminal or shell");
    service.close();
  });
  it("lists registered operations by name and reason, never their destination request", async () => {
    const service = new CredentialRequests();
    const tools = credentialTool({ service });
    const listed = await tools.execute({
      name: "octant_credential",
      inputJson: '{"operation":"list"}',
    });
    expect(listed).toEqual({
      isError: false,
      result: {
        operations: [
          {
            id: "linear-account-check",
            label: linearCredentialOperation.label,
            reason: linearCredentialOperation.reason,
          },
        ],
        savedCommands: [],
      },
    });
    expect(JSON.stringify(listed)).not.toContain("api.linear.app");
    service.close();
  });
  it("opens the private request and cancels it when the turn closes", async () => {
    const service = new CredentialRequests();
    const thread = checkoutThread();
    const tools = credentialTool({ service, thread });
    const pending = tools.execute({
      name: "octant_credential",
      inputJson: '{"operation":"request","id":"linear-account-check"}',
    });
    expect(service.view("window", String(thread.id)).requests).toHaveLength(1);
    await tools.close?.();
    expect(await pending).toMatchObject({ result: { status: "cancelled" } });
    service.close();
  });
  it("offers a registered integration operation and cancels it when withdrawn", async () => {
    const service = new CredentialRequests();
    const thread = checkoutThread();
    const operation = { ...linearCredentialOperation, id: "example-check" };
    let registered = true;
    const tools = credentialTool({
      service,
      thread,
      operations: () => (registered ? [operation] : []),
    });
    const pending = tools.execute({
      name: "octant_credential",
      inputJson: '{"operation":"request","id":"example-check"}',
    });
    expect(service.view("window", String(thread.id)).requests).toHaveLength(1);
    registered = false;
    expect(service.view("window", String(thread.id)).requests[0]?.state).toBe("cancelled");
    expect(await pending).toMatchObject({ result: { status: "cancelled" } });
    await tools.close?.();
    service.close();
  });
  it("refuses run-saved when the tool was offered only for a registered operation", async () => {
    const service = new CredentialRequests();
    const tools = credentialTool({ service });
    expect(
      await tools.execute({
        name: "octant_credential",
        inputJson: '{"operation":"run-saved","id":"anything"}',
      }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    service.close();
  });
  it.each(["plan", "disabled", "window", "rebound", "profile", "removed-name-profile"] as const)(
    "refuses the %s boundary",
    async (boundary) => {
      const service = new CredentialRequests();
      const thread = checkoutThread();
      const current =
        boundary === "plan"
          ? checkoutThread({ executionPolicy: "plan" })
          : boundary === "profile"
            ? checkoutThread({ toolConstraints: ["other-tool"] })
            : boundary === "removed-name-profile"
              ? checkoutThread({ toolConstraints: ["request_credential", "octant_command"] })
              : boundary === "rebound"
                ? checkoutThread({ bindingRevisionId: "70000000-0000-4000-8000-000000000002" })
                : thread;
      const tools = credentialTool({
        service,
        thread,
        current,
        operations: () => (boundary === "disabled" ? [] : [linearCredentialOperation]),
        windowCurrent: () => boundary !== "window",
      });
      expect(tools.definitions).toEqual([]);
      expect(
        await tools.execute({
          name: "octant_credential",
          inputJson: '{"operation":"request","id":"linear-account-check"}',
        }),
      ).toMatchObject({ result: { status: "refused" }, isError: true });
      expect(service.view("window", String(thread.id)).requests).toEqual([]);
      service.close();
    },
  );
  it("refuses a request once the thread enters Plan mid-turn", async () => {
    const service = new CredentialRequests();
    const thread = checkoutThread();
    let current = thread;
    const tools = createCredentialTool({
      registered: registeredCredentialOperations({
        service,
        windowId: "window",
        thread,
        readThread: () => current,
        operations: () => [linearCredentialOperation],
        windowCurrent: () => true,
      }),
      saved: nothingSaved,
    });
    expect(tools.definitions.map((d) => d.name)).toEqual(["octant_credential"]);
    current = checkoutThread({ executionPolicy: "plan" });
    expect(
      await tools.execute({
        name: "octant_credential",
        inputJson: '{"operation":"request","id":"linear-account-check"}',
      }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    expect(
      await tools.execute({ name: "octant_credential", inputJson: '{"operation":"list"}' }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    expect(service.view("window", String(thread.id)).requests).toEqual([]);
    service.close();
  });
});

describe("registered credential operations across text, folder and checkout bindings", () => {
  const nonReadOnlyOp: CredentialOperation = {
    id: "example-mutating-action",
    label: "Mutating token",
    reason: "Perform a mutating API call",
    consumer: "Example",
    actionLabel: "Run action",
    request: { url: "https://api.example.com/mutate", body: "{}", authorization: "bearer" },
    readOnly: false,
    accepted: () => true,
  };

  it.each([
    { label: "text thread without Project memory", mode: THREAD_ROUTE.text, projectId: undefined },
    {
      label: "text thread with Project memory",
      mode: THREAD_ROUTE.text,
      projectId: "40000000-0000-4000-8000-000000000010",
    },
    {
      label: "folder thread (Work)",
      mode: THREAD_ROUTE.folder,
      projectId: "40000000-0000-4000-8000-000000000020",
    },
    {
      label: "checkout thread (Code)",
      mode: THREAD_ROUTE.checkout,
      projectId: "40000000-0000-4000-8000-000000000030",
    },
  ] as const)(
    "runs linear-account-check via managed 1Password in a $label with Bots off",
    async ({ mode, projectId }) => {
      let lookups = 0;
      const bindingId = "10000000-0000-4000-8000-000000000001";
      const fetch = vi.fn(
        async (_request: Request) => new Response('{"data":{"viewer":{"id":"viewer-1"}}}'),
      );
      const service = new CredentialRequests({
        fetch,
        resolveManaged: async (request) => {
          lookups += 1;
          expect(request).toEqual({
            bindingId,
            bindingRevision: "rev-1",
            operationId: "linear-account-check",
          });
          return { status: "read", value: "lin_api_fixture_token" };
        },
        verifyManagedBindingCurrent: async () => true,
      });
      const threadId =
        mode === THREAD_ROUTE.checkout
          ? "20000000-0000-4000-8000-000000000030"
          : `thread-${mode}-${projectId ?? "unfiled"}`;
      const providerInstanceId = "60000000-0000-4000-8000-000000000001";
      const authority =
        mode === THREAD_ROUTE.text
          ? {
              mode: THREAD_ROUTE.text,
              threadId,
              projectId,
              providerInstanceId,
              modelId: "model-a",
              readThread: () => ({
                lifecycle: "active",
                toolsOff: false,
                projectId,
                providerInstanceId,
                modelId: "model-a",
              }),
            }
          : mode === THREAD_ROUTE.folder
            ? {
                mode: THREAD_ROUTE.folder,
                threadId,
                projectId,
                bindingRevisionId: "70000000-0000-4000-8000-000000000009",
                providerInstanceId,
                modelId: "model-a",
                readThread: () => ({
                  lifecycle: "active",
                  projectId,
                  bindingRevisionId: "70000000-0000-4000-8000-000000000009",
                  providerInstanceId,
                  modelId: "model-a",
                  executionPolicy: "approval-gated",
                }),
              }
            : {
                mode: THREAD_ROUTE.checkout,
                thread: checkoutThread({ id: threadId, projectId }),
                readThread: () => checkoutThread({ id: threadId, projectId }),
              };
      const tools = createCredentialTool({
        registered: registeredCredentialOperations({
          service,
          windowId: "window-local",
          authority,
          operations: () => [linearCredentialOperation, nonReadOnlyOp],
          windowCurrent: () => true,
        }),
      });
      expect(tools.definitions.map((d) => d.name)).toEqual(["octant_credential"]);
      expect(tools.definitions[0]?.inputSchema).toMatchObject({
        properties: { operation: { enum: ["help", "list", "request"] } },
      });

      const listed = await tools.execute({
        name: "octant_credential",
        inputJson: '{"operation":"list"}',
      });
      expect(listed.isError).toBe(false);
      const listedIds = (
        listed.result as { operations: ReadonlyArray<{ id: string }> }
      ).operations.map((entry) => entry.id);
      if (mode === THREAD_ROUTE.text) {
        // Chat gets ONLY enabled read-only operations.
        expect(listedIds).toEqual(["linear-account-check"]);
        expect(
          await tools.execute({
            name: "octant_credential",
            inputJson: '{"operation":"request","id":"example-mutating-action"}',
          }),
        ).toMatchObject({ result: { status: "unsupported-operation" }, isError: true });
      } else {
        expect(listedIds).toEqual(["linear-account-check", "example-mutating-action"]);
      }

      // Pending request produces zero lookups.
      const pending = tools.execute({
        name: "octant_credential",
        inputJson: '{"operation":"request","id":"linear-account-check"}',
      });
      const cards = service.view("window-local", threadId).requests;
      expect(cards).toHaveLength(1);
      expect(cards[0]?.threadRoute).toBe(mode);
      expect(lookups).toBe(0);
      expect(fetch).not.toHaveBeenCalled();

      // Allow once triggers exactly 1 lookup and 1 HTTPS dispatch, returning status only.
      expect(
        await service.answer(
          "window-paired-owner",
          {
            id: cards[0]?.id ?? "",
            action: "allow-managed",
            bindingId,
            bindingRevision: "rev-1",
          },
          { ownerAuthorized: true },
        ),
      ).toBe(true);
      const outcome = await pending;
      expect(outcome).toEqual({ result: { status: "used" }, isError: false });
      expect(JSON.stringify(outcome)).not.toContain("lin_api_fixture_token");
      expect(lookups).toBe(1);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch.mock.calls[0]?.[0].url).toBe("https://api.linear.app/graphql");
      expect(fetch.mock.calls[0]?.[0].headers.get("authorization")).toBe("lin_api_fixture_token");
      service.close();
    },
  );

  it("refuses Chat when Tools off, Side Chat, archived, or only non-read-only operations exist", async () => {
    const service = new CredentialRequests();
    const cases = [
      {
        name: "toolsOff",
        sideChat: false,
        toolsOff: true,
        lifecycle: "active",
        ops: [linearCredentialOperation],
      },
      {
        name: "sideChat",
        sideChat: true,
        toolsOff: false,
        lifecycle: "active",
        ops: [linearCredentialOperation],
      },
      {
        name: "archived",
        sideChat: false,
        toolsOff: false,
        lifecycle: "archived",
        ops: [linearCredentialOperation],
      },
      {
        name: "nonReadOnlyOnly",
        sideChat: false,
        toolsOff: false,
        lifecycle: "active",
        ops: [nonReadOnlyOp],
      },
    ] as const;
    for (const c of cases) {
      const tools = createCredentialTool({
        registered: registeredCredentialOperations({
          service,
          windowId: "window",
          authority: {
            mode: THREAD_ROUTE.text,
            threadId: `chat-${c.name}`,
            providerInstanceId: "p1",
            modelId: "m1",
            sideChat: c.sideChat,
            readThread: () => ({
              lifecycle: c.lifecycle,
              toolsOff: c.toolsOff,
              providerInstanceId: "p1",
              modelId: "m1",
            }),
          },
          operations: () => c.ops,
          windowCurrent: () => true,
        }),
      });
      expect(tools.definitions, c.name).toEqual([]);
      expect(
        await tools.execute({
          name: "octant_credential",
          inputJson: '{"operation":"request","id":"linear-account-check"}',
        }),
        c.name,
      ).toMatchObject({ isError: true });
    }
    service.close();
  });

  it("refuses Work folder threads in Plan, archived, or rebound states", async () => {
    const service = new CredentialRequests();
    for (const state of ["plan", "archived", "rebound"] as const) {
      const tools = createCredentialTool({
        registered: registeredCredentialOperations({
          service,
          windowId: "window",
          authority: {
            mode: THREAD_ROUTE.folder,
            threadId: `work-${state}`,
            projectId: "proj-1",
            bindingRevisionId: "rev-a",
            providerInstanceId: "p1",
            modelId: "m1",
            readThread: () => ({
              lifecycle: state === "archived" ? "archived" : "active",
              projectId: "proj-1",
              bindingRevisionId: state === "rebound" ? "rev-b" : "rev-a",
              providerInstanceId: "p1",
              modelId: "m1",
              executionPolicy: state === "plan" ? "plan" : "approval-gated",
            }),
          },
          operations: () => [linearCredentialOperation],
          windowCurrent: () => true,
        }),
      });
      expect(tools.definitions, state).toEqual([]);
      expect(
        await tools.execute({
          name: "octant_credential",
          inputJson: '{"operation":"request","id":"linear-account-check"}',
        }),
        state,
      ).toMatchObject({ result: { status: "refused" }, isError: true });
    }
    service.close();
  });
});
