import { defaultOctantHarnessSettings } from "@octant/domain/octant-harness-policy";

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Expected an object.");
  return value as Record<string, unknown>;
}

/**
 * Turns Octant Harness on with the settings command the app sends when a
 * person saves its first endpoint. A fresh host keeps it off, so a smoke that
 * runs a thread on an endpoint asks for it first. The app's own start may
 * write settings at the same moment, so a refused write is read again.
 */
export async function turnOnOctantHarness(
  send: (path: string, body?: unknown) => Promise<unknown>,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const shell = record(await send("/api/shell/bootstrap"));
      const answer = record(
        await send("/api/shell/commands", {
          kind: "replace-settings",
          windowId: record(shell.workspace).windowId,
          expectedVersion: shell.settingsVersion,
          settings: {
            ...record(shell.settings),
            octantHarness: defaultOctantHarnessSettings(true),
          },
        }),
      );
      if (answer.kind === "settings-replaced") return;
      throw new Error("The host did not turn Octant Harness on.");
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}
