import { decodeProviderInstance } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { claudeSettingsFolders } from "./providerToolingAccount";

function claude(id: string, displayName: string, configuration: Record<string, unknown>) {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind: "claude",
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: "2026-07-18T12:00:00.000Z",
    updatedAt: "2026-07-18T12:00:00.000Z",
    configuration: { kind: "claude-agent-sdk", binaryPath: "/bin/claude", ...configuration },
  });
}

describe("which settings folder each Claude account runs with", () => {
  it("names the folder each account's launch uses, and the person's own", () => {
    const own = "71000000-0000-4000-8000-000000000001";
    const added = "71000000-0000-4000-8000-000000000002";
    const keyed = "71000000-0000-4000-8000-000000000003";
    const folders = claudeSettingsFolders(
      [
        claude(own, "Personal", { authentication: "subscription" }),
        claude(added, "Work", {
          authentication: "subscription",
          configDirectory: "/Users/ada/.claude-accounts/work",
        }),
        claude(keyed, "Key", { authentication: "api-key" }),
      ],
      { CLAUDE_CONFIG_DIR: "/Users/ada/.claude-own" },
      "/Users/ada",
    );

    expect(folders.own).toBe("/Users/ada/.claude-own");
    expect(folders.accounts.map((account) => [account.name, account.directory])).toEqual([
      ["Personal", "/Users/ada/.claude-own"],
      ["Work", "/Users/ada/.claude-accounts/work"],
      ["Key", expect.stringContaining(keyed)],
    ]);
  });
});
