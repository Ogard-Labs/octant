import type { AutomationId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  createLaunchedShellClients,
  type CreateLaunchedShellClientsOptions,
} from "./createLaunchedShellClients";

const automationId = "aa000000-0000-4000-8000-000000000001" as AutomationId;

function launched(fetch: typeof globalThis.fetch) {
  const options: CreateLaunchedShellClientsOptions = {
    serverUrl: "http://127.0.0.1:4100",
    windowCapability: "window-capability",
    fetch,
    agentProfileClient: undefined,
    agentRunClient: undefined,
    agentRunSettingsClient: undefined,
    nativeHarnessClient: undefined,
    appleToolchainClient: undefined,
    automationClient: undefined,
    browserAutomationClient: undefined,
    canvasClient: undefined,
    folderlessThreadClient: undefined,
    checkoutThreadClient: undefined,
    computerUseClient: undefined,
    contextClient: undefined,
    extensionClient: undefined,
    hostClient: undefined,
    navigatorAssistantClient: undefined,
    planClient: undefined,
    shipClient: undefined,
    folderThreadClient: undefined,
    folderTurnClient: undefined,
  };
  return createLaunchedShellClients(options);
}

it("cancels a usage request during first load and keeps the window capability on retry", async () => {
  const fetch = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 403 }),
  );
  const { usageDashboardClient } = launched(fetch);
  const controller = new AbortController();
  const result = usageDashboardClient.load({ timeZone: "UTC" }, controller.signal);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "UsageDashboardClientFailure", status: 0 });
  expect(fetch).not.toHaveBeenCalled();
  await expect(usageDashboardClient.load({ timeZone: "UTC" })).rejects.toMatchObject({
    name: "UsageDashboardClientFailure",
    status: 403,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  expect(String(url)).toBe("http://127.0.0.1:4100/api/usage/dashboard");
  expect(new Headers(init?.headers).get("x-octant-window-capability")).toBe("window-capability");
  expect(init?.body).toBe(JSON.stringify({ timeZone: "UTC" }));
});

describe("the launched window's automation client", () => {
  it("reads a webhook automation's recent deliveries through the client it loads on first use", async () => {
    const answer = {
      kind: "automation-webhook-deliveries",
      automationId,
      deliveries: [{ at: 1, outcome: "accepted", deliveryId: "d-1" }],
    };
    const fetch = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify(answer), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const { automationClient } = launched(fetch);

    await expect(automationClient.webhookDeliveries?.(automationId)).resolves.toEqual(answer);
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      `http://127.0.0.1:4100/api/automations/webhook-deliveries?automationId=${automationId}`,
    );
  });
});

describe("the launched window's workflow client", () => {
  it("loads the workflow client only on its first call", async () => {
    const fetch = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ status: "page", items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const { loadScriptedWorkflowClient } = launched(fetch);
    expect(fetch).not.toHaveBeenCalled();

    const answer = await (
      await loadScriptedWorkflowClient()
    ).runs({
      projectId: "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f",
    });
    expect(answer).toMatchObject({ status: "page" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(new URL(String(url)).pathname).toBe("/api/workflows/runs");
    expect(new Headers(init?.headers).get("x-octant-window-capability")).toBe("window-capability");
  });
});
