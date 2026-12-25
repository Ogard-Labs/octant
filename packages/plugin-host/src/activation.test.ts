import { describe, expect, it } from "vitest";
import type { ExtensionActivationState } from "@octant/contracts/extensions";
import {
  isExtensionComponentHostAdmitted,
  isExtensionComponentModeSafe,
  resolveExtensionActivation,
} from "./activation";

const effective: ExtensionActivationState = {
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

describe("effective extension activation", () => {
  it.each([
    ["chat", "skill-instructions", ["instructions"], true],
    ["chat", "mcp-server", ["mcp"], true],
    ["chat", "mcp-tool", ["mcp", "shell"], false],
    ["work", "skill-instructions", ["instructions"], true],
    ["work", "mcp-server", ["mcp"], true],
    ["work", "mcp-tool", ["mcp", "shell"], false],
    ["code", "board", [], true],
    ["work", "board", [], false],
    ["chat", "integration", ["network", "credentials"], false],
    ["work", "integration", ["network", "credentials"], false],
    ["code", "integration", ["network", "credentials"], true],
    ["chat", "appearance-pack", [], true],
    ["work", "appearance-pack", [], true],
    ["code", "appearance-pack", [], true],
    ["chat", "preview-viewer", [], true],
    ["work", "preview-viewer", [], true],
    ["code", "preview-viewer", [], true],
    ["chat", "ui-surface", [], true],
    ["work", "ui-surface", [], true],
    ["code", "ui-surface", [], true],
    ["chat", "desktop-provider", ["computer-use"], false],
    ["work", "desktop-provider", ["computer-use"], true],
    ["code", "desktop-provider", ["computer-use"], true],
    ["chat", "language-server", [], false],
    ["work", "language-server", [], false],
    ["code", "language-server", [], true],
    ["chat", "debug-adapter", [], false],
    ["work", "debug-adapter", [], false],
    ["code", "debug-adapter", ["filesystem", "shell", "network"], true],
    ["chat", "provider-driver", [], true],
    ["work", "provider-driver", [], true],
    ["code", "provider-driver", [], true],
    ["chat", "canvas-export-target", [], false],
    ["chat", "cloud-machine-target", ["network"], false],
    ["chat", "media-tool", [], false],
    ["chat", "theme", [], false],
    ["chat", "ground", [], false],
    ["chat", "home-widget", [], false],
    ["code", "code-tool", [], false],
  ] as const)(
    "maps %s %s mode safety from component kind and capabilities",
    (mode, kind, declaredCapabilities, expected) => {
      expect(
        isExtensionComponentModeSafe(mode, {
          id: "component" as never,
          kind,
          displayName: "Component",
          declaredCapabilities,
        }),
      ).toBe(expected);
    },
  );

  it.each([
    ["darwin", "mcp-server", true],
    ["linux", "mcp-server", true],
    ["win32", "mcp-server", true],
    ["darwin", "skill-instructions", true],
    ["linux", "language-server", false],
    ["darwin", "debug-adapter", false],
    ["darwin", "provider-driver", false],
    ["linux", "provider-driver", false],
    ["win32", "provider-driver", false],
    ["darwin", "canvas-export-target", false],
    ["linux", "cloud-machine-target", false],
    ["darwin", "media-tool", false],
    ["darwin", "theme", false],
    ["linux", "ground", false],
    ["win32", "home-widget", false],
    ["darwin", "code-tool", false],
    ["darwin", "pull-request-reviewer", false],
    ["linux", "pull-request-guide-writer", false],
    ["darwin", "ship-target", false],
    ["darwin", "hook", false],
    ["darwin", "app", false],
    ["darwin", "agent", false],
    ["darwin", "apple-development-adapter", false],
  ] as const)(
    "admits active stored kinds and refuses retired stored kinds on %s for %s: %s",
    (platform, kind, expected) => {
      expect(
        isExtensionComponentHostAdmitted(platform, {
          id: "component" as never,
          kind,
          displayName: "Component",
          declaredCapabilities: [],
        }),
      ).toBe(expected);
    },
  );

  it.each([
    ["host-prohibited", { hostAllowed: false }],
    ["mode-prohibited", { modeAllowed: false }],
    ["project-prohibited", { projectAllowed: false }],
    ["thread-prohibited", { threadAllowed: false }],
    ["stale-catalog-epoch", { catalogCurrent: false }],
    ["not-installed", { installed: false }],
    ["quarantined", { quarantined: true }],
    ["untrusted", { trusted: false }],
    ["plugin-disabled", { pluginDesired: false }],
    ["component-disabled", { componentDesired: false }],
    ["incompatible", { compatible: false }],
    ["draining", { draining: true }],
    ["broken", { broken: true }],
    ["unavailable", { unavailable: true }],
    ["interrupted", { interrupted: true }],
    ["waiting", { waiting: true }],
  ] as const)("returns the deterministic first block reason %s", (reason, patch) => {
    const result = resolveExtensionActivation({
      hostAllowed: true,
      modeAllowed: true,
      projectAllowed: true,
      threadAllowed: true,
      catalogCurrent: true,
      ...effective,
      ...patch,
    });
    expect(result).toEqual({ kind: "blocked", reason });
  });

  it("returns effective only when every independent dimension passes", () => {
    expect(
      resolveExtensionActivation({
        hostAllowed: true,
        modeAllowed: true,
        projectAllowed: true,
        threadAllowed: true,
        catalogCurrent: true,
        ...effective,
      }),
    ).toEqual({ kind: "effective" });
  });

  it("never lets a later pass override an earlier prohibition", () => {
    expect(
      resolveExtensionActivation({
        hostAllowed: false,
        modeAllowed: true,
        projectAllowed: true,
        threadAllowed: true,
        catalogCurrent: true,
        ...effective,
        waiting: true,
      }),
    ).toEqual({ kind: "blocked", reason: "host-prohibited" });
  });

  it("exhaustively selects the first blocked dimension for every truth-table row", () => {
    const dimensions = [
      ["host-prohibited", "hostAllowed", true, false],
      ["mode-prohibited", "modeAllowed", true, false],
      ["project-prohibited", "projectAllowed", true, false],
      ["thread-prohibited", "threadAllowed", true, false],
      ["stale-catalog-epoch", "catalogCurrent", true, false],
      ["not-installed", "installed", true, false],
      ["quarantined", "quarantined", false, true],
      ["untrusted", "trusted", true, false],
      ["plugin-disabled", "pluginDesired", true, false],
      ["component-disabled", "componentDesired", true, false],
      ["incompatible", "compatible", true, false],
      ["draining", "draining", false, true],
      ["broken", "broken", false, true],
      ["unavailable", "unavailable", false, true],
      ["interrupted", "interrupted", false, true],
      ["waiting", "waiting", false, true],
    ] as const;

    const mismatches: Array<{
      readonly row: number;
      readonly expected: unknown;
      readonly actual: unknown;
    }> = [];
    for (let row = 0; row < 2 ** dimensions.length; row += 1) {
      const state = {
        hostAllowed: true,
        modeAllowed: true,
        projectAllowed: true,
        threadAllowed: true,
        catalogCurrent: true,
        ...effective,
      };
      let expected:
        | { readonly kind: "effective" }
        | {
            readonly kind: "blocked";
            readonly reason: (typeof dimensions)[number][0];
          } = { kind: "effective" };
      for (const [index, [reason, key, pass, blocked]] of dimensions.entries()) {
        const isBlocked = (row & (1 << index)) !== 0;
        Object.assign(state, { [key]: isBlocked ? blocked : pass });
        if (isBlocked && expected.kind === "effective") {
          expected = { kind: "blocked", reason };
        }
      }
      const actual = resolveExtensionActivation(state);
      if (
        actual.kind !== expected.kind ||
        (actual.kind === "blocked" &&
          expected.kind === "blocked" &&
          actual.reason !== expected.reason)
      ) {
        mismatches.push({ row, expected, actual });
      }
    }
    expect(mismatches).toEqual([]);
  }, 30_000);
});
