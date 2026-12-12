import { HostResourceBudgetSnapshot, decodeHostAnswer } from "@octant/contracts";
import {
  requestAgentRunSettingsJson,
  type AgentRunSettingsClientOptions,
} from "./agentRunSettingsClient";

/**
 * Reads this host's resource figures and its own keep-awake hold. Only the
 * Settings page reads them, so this client and its schema load with that page
 * rather than with every window.
 */
export async function readHostResourceBudget(
  host: AgentRunSettingsClientOptions,
): Promise<HostResourceBudgetSnapshot> {
  const body = await requestAgentRunSettingsJson(
    host.fetch,
    new URL("/api/agent-run-settings/resources", host.baseUrl).toString(),
    { method: "GET", headers: { "x-octant-window-capability": host.windowCapability } },
  );
  return decodeHostAnswer(HostResourceBudgetSnapshot)(body);
}
