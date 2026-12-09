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
    chatClient: undefined,
    codeClient: undefined,
    computerUseClient: undefined,
    contextClient: undefined,
    extensionClient: undefined,
    hostClient: undefined,
    navigatorAssistantClient: undefined,
    planClient: undefined,
    shipClient: undefined,
    workThreadClient: undefined,
    workTurnClient: undefined,
  };
  return createLaunchedShellClients(options);
}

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
