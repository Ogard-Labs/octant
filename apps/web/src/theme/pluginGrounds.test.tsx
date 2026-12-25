import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import { ExtensionPackageState, type ExtensionActivationState } from "@octant/contracts/extensions";
import { renderHook, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { useHostPluginContributions } from "./pluginGrounds";

const on: ExtensionActivationState = {
  installed: true,
  trusted: true,
  pluginDesired: true,
  componentDesired: true,
  compatible: true,
  policyAllowed: true,
  quarantined: false,
  draining: false,
  broken: false,
  unavailable: false,
  interrupted: false,
  waiting: false,
};

const groundsPackageId = "20000000-0000-4000-8000-00000000c0de";
const widgetsPackageId = "20000000-0000-4000-8000-00000000beef";

function packageState(
  packageId: string,
  component: Record<string, unknown>,
  effectiveState: unknown = { kind: "effective" },
): ExtensionPackageState {
  return Schema.decodeUnknownSync(ExtensionPackageState)({
    extensionId: packageId.replace(/^2/, "1"),
    packageId,
    slug: "pack",
    displayName: "Night pack",
    stateVersion: 1,
    version: "1.0.0",
    digest: `sha256:${"c".repeat(64)}`,
    source: { kind: "local-folder", sourceRef: "pack" },
    compatibility: { platforms: ["macos"], modes: ["chat", "work", "code"], providerFamilies: [] },
    activation: on,
    components: [{ component, activation: on, effectiveState }],
    diagnostics: [],
  });
}

const groundPackage = packageState(groundsPackageId, {
  id: "dots",
  kind: "ground",
  displayName: "Night dots",
  declaredCapabilities: [],
  ground: { characterSet: "·•●" },
});

function widgetPackage(effectiveState?: unknown) {
  return packageState(
    widgetsPackageId,
    {
      id: "standup-notes",
      kind: "home-widget",
      displayName: "Stand-up",
      declaredCapabilities: [],
      homeWidget: {
        glyph: "list",
        sizes: ["small"],
        defaultSize: "small",
        read: "working-threads",
        view: { piece: "list" },
      },
    },
    effectiveState,
  );
}

function extensionClient(packages: () => ReadonlyArray<ExtensionPackageState>) {
  const snapshot = vi.fn(async () => ({
    sequence: 1,
    snapshotAt: "2026-12-04T12:00:00.000Z",
    packages: packages(),
    collisions: [],
  }));
  const client: ExtensionClient = { snapshot } as never;
  return { client, snapshot };
}

describe("what plugins contribute, read from the host's extension snapshot", () => {
  it("reads grounds and Home widgets from one snapshot request", async () => {
    const { client, snapshot } = extensionClient(() => [groundPackage, widgetPackage()]);

    const { result } = renderHook(() => useHostPluginContributions(client, 0));

    // A placed plugin widget waits for the host's answer rather than reading as off.
    expect(result.current.homeWidgets).toEqual({ status: "unread" });
    await waitFor(() => expect(result.current.homeWidgets.status).toBe("read"));
    expect(snapshot).toHaveBeenCalledTimes(1);
    expect(result.current.grounds.map((ground) => ground.displayName)).toEqual(["Night dots"]);
    expect(result.current.homeWidgets).toEqual({
      status: "read",
      widgets: [
        expect.objectContaining({
          id: `plugin:${widgetsPackageId}:standup-notes`,
          pluginName: "Night pack",
        }),
      ],
    });
  });

  it("keeps the grounds it gave when only the Home widgets change, so the grounds menu draws nothing again", async () => {
    let widgetOn = true;
    const { client, snapshot } = extensionClient(() => [
      groundPackage,
      widgetPackage(
        widgetOn ? { kind: "effective" } : { kind: "blocked", reason: "plugin-disabled" },
      ),
    ]);
    const { result, rerender } = renderHook(
      ({ revision }) => useHostPluginContributions(client, revision),
      { initialProps: { revision: 0 } },
    );
    await waitFor(() => expect(result.current.homeWidgets.status).toBe("read"));
    const grounds = result.current.grounds;

    widgetOn = false;
    rerender({ revision: 1 });

    await waitFor(() =>
      expect(result.current.homeWidgets).toEqual({
        status: "read",
        widgets: [],
        // Still installed, so a place it holds on Home can say it is off.
        off: [expect.objectContaining({ displayName: "Stand-up" })],
      }),
    );
    expect(snapshot).toHaveBeenCalledTimes(2);
    expect(result.current.grounds).toBe(grounds);
  });
});
