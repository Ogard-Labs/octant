import { describe, expect, it } from "vitest";
import type { ForgeAdapter, ForgeKind } from "@octant/plugin-api/forge";
import {
  declaredForgeCapabilities,
  forgeAdapterDeclarationProblems,
  forgeActionVisibleToViewer,
  offeredForgeAdapters,
  type ForgeAdapterEntry,
} from "./forges";

const unused = async (): Promise<never> => {
  throw new Error("a withheld adapter is never invoked");
};

function adapter(forge: string, overrides: Partial<ForgeAdapter> = {}): ForgeAdapter {
  return {
    kind: "forge-adapter",
    forge: forge as ForgeKind,
    displayName: forge,
    capabilities: [],
    hosts: { claims: () => false, segments: { min: 2, max: 22 } },
    readRepository: unused,
    viewer: unused,
    listChangeRequests: unused,
    readChangeRequest: unused,
    ...overrides,
  };
}

const ready = { installed: true, trusted: true, enabled: true };

function entry(forgeAdapter: ForgeAdapter, facts = ready): ForgeAdapterEntry {
  return { pluginId: `example.${forgeAdapter.forge}`, adapter: forgeAdapter, facts };
}

describe("forge adapters", () => {
  it("refuses an adapter that declares a capability without its method at registration", () => {
    expect(forgeAdapterDeclarationProblems(adapter("gitlab", { capabilities: ["merge"] }))).toEqual(
      ["missing-method:merge"],
    );
    expect(
      forgeAdapterDeclarationProblems(
        adapter("gitlab", { capabilities: ["ci.rerun"], planCiRerun: unused }),
      ),
    ).toEqual(["missing-method:ci.rerun"]);
    expect(
      forgeAdapterDeclarationProblems(
        adapter("gitlab", { capabilities: ["merge"], merge: unused }),
      ),
    ).toEqual([]);
  });

  it("lets a forge declare unapprove only with its unapprove method", () => {
    expect(
      forgeAdapterDeclarationProblems(adapter("gitlab", { capabilities: ["review.unapprove"] })),
    ).toEqual(["missing-method:review.unapprove"]);
    const withUnapprove = adapter("gitlab", {
      capabilities: ["review.unapprove"],
      unapprove: unused,
    });
    expect(forgeAdapterDeclarationProblems(withUnapprove)).toEqual([]);
    expect([...declaredForgeCapabilities(withUnapprove)]).toEqual(["review.unapprove"]);
  });

  it("refuses a malformed forge token and paths outside 2 to 22 segments", () => {
    expect(forgeAdapterDeclarationProblems(adapter("GitLab"))).toEqual(["bad-forge"]);
    expect(
      forgeAdapterDeclarationProblems(
        adapter("gitlab", { hosts: { claims: () => false, segments: { min: 1, max: 23 } } }),
      ),
    ).toEqual(["bad-segments"]);
  });

  it("ignores capability values this host does not know, so a newer adapter still works", () => {
    const newer = adapter("gitlab", {
      capabilities: ["comment", "snippets.write"],
      comment: unused,
    });
    expect(forgeAdapterDeclarationProblems(newer)).toEqual([]);
    expect([...declaredForgeCapabilities(newer)]).toEqual(["comment"]);
    expect(offeredForgeAdapters([entry(newer)], new Set())).toHaveLength(1);
  });

  it("removes a disabled, untrusted or uninstalled forge plugin from lookup", () => {
    expect(
      offeredForgeAdapters(
        [
          entry(adapter("gitlab"), { ...ready, enabled: false }),
          entry(adapter("gitea"), { ...ready, trusted: false }),
          entry(adapter("forgejo"), { ...ready, installed: false }),
        ],
        new Set(),
      ),
    ).toEqual([]);
  });

  it("withholds both forge adapters that name the same forge", () => {
    const offered = offeredForgeAdapters(
      [entry(adapter("gitlab")), entry(adapter("gitlab")), entry(adapter("gitea"))],
      new Set(),
    );
    expect(offered.map((item) => item.adapter.forge)).toEqual(["gitea"]);
  });

  it("does not let a plugin adapter take the github forge from the host", () => {
    expect(offeredForgeAdapters([entry(adapter("github"))], new Set(["github"]))).toEqual([]);
  });

  it("hides an action the viewer may not take, while the adapter still declares it", () => {
    const declared = new Set(["merge", "review"] as const);
    const permissions = { merge: false, approve: true, pushToHead: true };
    expect(forgeActionVisibleToViewer("merge", declared, permissions)).toBe(false);
    expect(forgeActionVisibleToViewer("approve", declared, permissions)).toBe(true);
    // Without a permission read the forge's own refusal stays the answer.
    expect(forgeActionVisibleToViewer("merge", declared, undefined)).toBe(true);
    // An undeclared capability is never shown, whatever the viewer may do.
    expect(forgeActionVisibleToViewer("merge", new Set(), { ...permissions, merge: true })).toBe(
      false,
    );
  });
});
