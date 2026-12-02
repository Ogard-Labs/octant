import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ExtensionSnapshot, McpServerConnection } from "@octant/contracts/extension-rpc";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectorsView } from "./ConnectorsView";
import { buildLibrary } from "./libraryModel";

const EXTENSION = "44000000-0000-4000-8000-000000000002";

function snapshotWith(packages: ExtensionSnapshot["packages"] = []): ExtensionSnapshot {
  return {
    sequence: 0 as never,
    snapshotAt: "2026-10-20T12:00:00.000Z" as never,
    packages,
    collisions: [],
  };
}

function addedPackage(
  slug: string,
  extensionId = EXTENSION,
  addedInSettings = true,
): ExtensionSnapshot["packages"][number] {
  return {
    extensionId,
    packageId: "44000000-0000-4000-8000-000000000003",
    slug,
    displayName: slug,
    version: "1.0.0",
    digest: `sha256:${"a".repeat(64)}`,
    // What the host reports for a package it wrote: inspection rewrites the
    // installed source to the generic kind, so it never reads "user-added";
    // the host's own mark says it wrote the package.
    source: { kind: "plugin-package", sourceRef: "local-linear" },
    ...(addedInSettings ? { addedInSettings: true } : {}),
    activation: { installed: true, trusted: true, pluginDesired: true },
    compatibility: { platforms: [], modes: [], providerFamilies: [] },
    components: [
      {
        component: {
          id: "mcp-linear",
          kind: "mcp-server",
          displayName: "Linear",
          declaredCapabilities: ["mcp"],
        },
        activation: { componentDesired: true },
        effectiveState: { kind: "effective" },
      },
    ],
    diagnostics: [],
  } as never;
}

function showCatalog(
  packages: ExtensionSnapshot["packages"] = [],
  connections: ReadonlyArray<McpServerConnection> = [],
) {
  const onOpenConnector = vi.fn();
  render(
    <ConnectorsView
      items={buildLibrary({ snapshot: snapshotWith(packages), connections })}
      disabled={false}
      onOpenConnector={onOpenConnector}
    />,
  );
  return onOpenConnector;
}

beforeEach(() => localStorage.clear());

describe("Connectors", () => {
  it("opens the catalog item for shared setup and manages a connection the host installed", async () => {
    const user = userEvent.setup();
    const onOpenConnector = showCatalog([addedPackage("connector-linear")]);
    await user.click(screen.getByRole("button", { name: "Connect Notion" }));
    expect(onOpenConnector).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "connector:notion",
        connectorId: "notion",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Manage Linear" }));
    expect(onOpenConnector).toHaveBeenLastCalledWith(
      expect.objectContaining({
        connectorId: "linear",
        packageRef: expect.objectContaining({ extensionId: EXTENSION }),
      }),
    );
  });

  it("searches by keyword and keeps the hidden set on this computer", async () => {
    const user = userEvent.setup();
    showCatalog();
    const search = screen.getByRole("textbox", { name: "Search connectors" });
    await user.type(search, "postgres");
    expect(screen.getByRole("button", { name: "Connect Neon" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Connect Notion" })).toBeNull();
    await user.clear(search);
    await user.click(screen.getByRole("button", { name: "Hide Notion" }));
    expect(screen.queryByRole("button", { name: "Connect Notion" })).toBeNull();
    expect(JSON.parse(localStorage.getItem("octant.connectors.hidden") ?? "[]")).toEqual([
      "notion",
    ]);
    await user.click(screen.getByRole("button", { name: "Show hidden (1)" }));
    expect(screen.getByRole("button", { name: "Connect Notion" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show all again" }));
    expect(localStorage.getItem("octant.connectors.hidden")).toBe("[]");
  });

  it("shows the reason an installed connection needs sign-in", () => {
    showCatalog(
      [addedPackage("connector-linear")],
      [
        {
          extensionId: EXTENSION,
          packageId: "44000000-0000-4000-8000-000000000003",
          componentId: "mcp-linear",
          packageName: "connector-linear",
          serverName: "Linear",
          transport: "streamable-http",
          state: "needs-sign-in",
          reason: "The sign-in expired. Sign in again.",
        } as never,
      ],
    );
    const popular = within(screen.getByRole("region", { name: "Popular" }));
    expect(popular.getByText("Needs sign-in")).toBeVisible();
    expect(popular.getByText("The sign-in expired. Sign in again.")).toBeVisible();
  });

  it("offers setup when a third-party package shares the catalog slug", () => {
    showCatalog([addedPackage("connector-linear", EXTENSION, false)]);
    expect(screen.getByRole("button", { name: "Connect Linear" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Manage Linear" })).toBeNull();
  });
});
