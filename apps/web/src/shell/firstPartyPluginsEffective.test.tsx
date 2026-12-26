import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  firstPartyPluginCatalog,
  firstPartyPluginsEffectiveFromSnapshot,
} from "./firstPartyPluginCatalog";
import { useHostFirstPartyPluginsEffective } from "./firstPartyPluginsEffective";

function manifest(slug: string) {
  const found = firstPartyPluginCatalog().find((plugin) => plugin.slug === slug);
  if (found === undefined) throw new Error(`${slug} is not in the first-party catalog.`);
  return found;
}

/** The row the host writes for a bundled plugin, switched on or off. */
function bundledRow(slug: string, desired: boolean, source = manifest(slug).source) {
  const plugin = manifest(slug);
  const activation = {
    installed: true,
    trusted: true,
    pluginDesired: desired,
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
  return {
    extensionId: plugin.extensionId,
    packageId: plugin.packageId,
    stateVersion: 1,
    version: plugin.version,
    digest: plugin.digest,
    source,
    compatibility: plugin.compatibility,
    activation,
    components: plugin.components.map((component) => ({
      component,
      activation,
      effectiveState: desired
        ? { kind: "effective" }
        : { kind: "blocked", reason: "plugin-disabled" },
    })),
    diagnostics: [],
  };
}

function snapshotOf(...packages: ReadonlyArray<unknown>): ExtensionSnapshot {
  return { packages } as unknown as ExtensionSnapshot;
}

describe("first-party plugins read from the host snapshot", () => {
  it("reads plain bundledFeatureSwitches without fake package rows", () => {
    const github = manifest("github");
    const board = manifest("board");
    const effective = firstPartyPluginsEffectiveFromSnapshot({
      packages: [],
      bundledFeatureSwitches: [
        {
          extensionId: github.extensionId,
          slug: github.slug,
          displayName: github.displayName,
          componentId: "github-integration" as never,
          stateVersion: 1 as never,
          desired: false,
        },
        {
          extensionId: board.extensionId,
          slug: board.slug,
          displayName: board.displayName,
          componentId: "board" as never,
          stateVersion: 0 as never,
          desired: true,
        },
      ],
    });
    expect(effective.get("github-integration")).toBe(false);
    expect(effective.get("board")).toBe(true);
    expect(effective.get("linear-integration")).toBe(true);
  });

  it("turns off only the plugin the host reports switched off", () => {
    const effective = firstPartyPluginsEffectiveFromSnapshot(
      snapshotOf(bundledRow("github", false), bundledRow("board", true)),
    );
    expect(effective.get("github-integration")).toBe(false);
    expect(effective.get("board")).toBe(true);
    // No row: the host has no switch for it, so it stays on.
    expect(effective.get("linear-integration")).toBe(true);
  });

  it("keeps every plugin on before the snapshot has loaded", () => {
    const effective = firstPartyPluginsEffectiveFromSnapshot(undefined);
    expect([...effective.values()].every(Boolean)).toBe(true);
    expect(effective.get("github-integration")).toBe(true);
  });

  it("does not let an installed package that reuses a bundled plugin's id switch it off", () => {
    const effective = firstPartyPluginsEffectiveFromSnapshot(
      snapshotOf(
        bundledRow("github", false, {
          kind: "catalog",
          catalogId: "octant",
          entryId: "x",
        } as never),
      ),
    );
    expect(effective.get("github-integration")).toBe(true);
  });
});

function Harness(props: { readonly client: ExtensionClient; readonly revision: number }) {
  const effective = useHostFirstPartyPluginsEffective(props.client, props.revision);
  return <output aria-label="github">{String(effective.get("github-integration"))}</output>;
}

describe("useHostFirstPartyPluginsEffective", () => {
  it("stays on while the snapshot loads, then follows each extension change the host reports", async () => {
    let release: (snapshot: ExtensionSnapshot) => void = () => undefined;
    const snapshot = vi
      .fn<() => Promise<ExtensionSnapshot>>()
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockResolvedValue(snapshotOf(bundledRow("github", true)));
    const client = { snapshot } as unknown as ExtensionClient;
    const view = render(<Harness client={client} revision={0} />);
    expect(screen.getByLabelText("github")).toHaveTextContent("true");

    release(snapshotOf(bundledRow("github", false)));
    await waitFor(() => expect(screen.getByLabelText("github")).toHaveTextContent("false"));

    view.rerender(<Harness client={client} revision={1} />);
    await waitFor(() => expect(screen.getByLabelText("github")).toHaveTextContent("true"));
    expect(snapshot).toHaveBeenCalledTimes(2);
  });

  it("keeps the last answer when the extension service cannot be reached", async () => {
    const snapshot = vi
      .fn<() => Promise<ExtensionSnapshot>>()
      .mockResolvedValueOnce(snapshotOf(bundledRow("github", false)))
      .mockRejectedValue(new Error("unreachable"));
    const client = { snapshot } as unknown as ExtensionClient;
    const view = render(<Harness client={client} revision={0} />);
    await waitFor(() => expect(screen.getByLabelText("github")).toHaveTextContent("false"));
    view.rerender(<Harness client={client} revision={1} />);
    await waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("github")).toHaveTextContent("false");
  });

  it("starts a fresh snapshot read when changeRevision advances while an earlier read is still in flight", async () => {
    let releaseFirst: (snapshot: ExtensionSnapshot) => void = () => undefined;
    let releaseSecond: (snapshot: ExtensionSnapshot) => void = () => undefined;
    const snapshot = vi
      .fn<() => Promise<ExtensionSnapshot>>()
      .mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (releaseSecond = resolve)));
    const client = { snapshot } as unknown as ExtensionClient;

    const view = render(<Harness client={client} revision={0} />);
    expect(snapshot).toHaveBeenCalledTimes(1);

    // An extension change arrives before the first snapshot settles.
    view.rerender(<Harness client={client} revision={1} />);
    expect(snapshot).toHaveBeenCalledTimes(2);

    // The stale pre-change snapshot resolves first; the fresh revision-1 read must win.
    releaseFirst(snapshotOf(bundledRow("github", true)));
    releaseSecond(snapshotOf(bundledRow("github", false)));
    await waitFor(() => expect(screen.getByLabelText("github")).toHaveTextContent("false"));
  });
});
