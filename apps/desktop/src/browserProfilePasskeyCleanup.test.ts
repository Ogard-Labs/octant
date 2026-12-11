import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeProjectId } from "@octant/contracts";
import {
  cleanupBrowserProfilePasskeys,
  stripWebAuthnTouchIdMetadataSecret,
} from "./browserProfilePasskeyCleanup";

const projectA = decodeProjectId("40000000-0000-4000-8000-000000000001");
const projectB = decodeProjectId("40000000-0000-4000-8000-000000000002");
const OCTANT_GROUP = "ABCDE12345.app.octant.desktop.webauthn";
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function createPartitions(): string {
  const root = mkdtempSync(join(tmpdir(), "octant-passkey-cleanup-"));
  roots.push(root);
  const writePrefs = (folder: string, prefs: unknown) => {
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, "Preferences"), JSON.stringify(prefs));
  };
  writePrefs("octant-profile-personal", {
    theme: "dark",
    webauthn: { touchid: { metadata_secret: "personal-secret-token" } },
  });
  writePrefs(`octant-profile-project-${projectA}`, {
    profile: { name: "A" },
    webauthn: { touchid: { metadata_secret: "project-a-secret-token" } },
    electron: { webauthn: { touchid: { metadata_secret: "project-a-electron-secret" } } },
  });
  writePrefs(`octant-profile-project-${projectB}`, {
    profile: { name: "B" },
    webauthn: { touchid: { metadata_secret: "project-b-secret-token" } },
  });
  return root;
}

describe("browser profile passkey cleanup", () => {
  it("strips only Touch ID WebAuthn metadata secrets while preserving unrelated preferences", () => {
    const input = {
      spellcheck: { enabled: true },
      webauthn: { touchid: { metadata_secret: "secret-1" }, other: true },
      "electron.webauthn.touchid.metadata_secret": "secret-2",
    };
    const stripped = stripWebAuthnTouchIdMetadataSecret(input);
    expect(stripped.changed).toBe(true);
    expect(stripped.secret).toBe("secret-2");
    expect(stripped.next).toEqual({
      spellcheck: { enabled: true },
      webauthn: { other: true },
    });
    // Input is never mutated.
    expect(input.webauthn.touchid.metadata_secret).toBe("secret-1");
  });

  it("removes only the deleted profile's passkey metadata and Keychain entries while leaving sibling profiles untouched", async () => {
    const root = createPartitions();
    const clearAuthCache = vi.fn(async () => undefined);
    const removeKeychainPasskeys = vi.fn(async () => ({ status: "removed" as const }));

    const first = await cleanupBrowserProfilePasskeys({
      partitionsDirectory: root,
      profile: { kind: "project", projectId: projectA },
      session: { clearAuthCache },
      platform: "darwin",
      keychainAccessGroup: OCTANT_GROUP,
      removeKeychainPasskeys,
    });

    expect(first).toEqual({ status: "cleared" });
    expect(clearAuthCache).toHaveBeenCalledOnce();
    expect(removeKeychainPasskeys).toHaveBeenCalledExactlyOnceWith({
      keychainAccessGroup: OCTANT_GROUP,
      partitionFolder: `octant-profile-project-${projectA}`,
      metadataSecret: "project-a-secret-token",
    });

    // Target profile keeps unrelated preferences and loses both WebAuthn metadata secrets.
    expect(
      JSON.parse(
        readFileSync(join(root, `octant-profile-project-${projectA}`, "Preferences"), "utf8"),
      ),
    ).toEqual({ profile: { name: "A" } });

    // Sibling profiles stay completely intact.
    expect(
      JSON.parse(
        readFileSync(join(root, `octant-profile-project-${projectB}`, "Preferences"), "utf8"),
      ),
    ).toEqual({
      profile: { name: "B" },
      webauthn: { touchid: { metadata_secret: "project-b-secret-token" } },
    });
    expect(
      JSON.parse(readFileSync(join(root, "octant-profile-personal", "Preferences"), "utf8")),
    ).toEqual({
      theme: "dark",
      webauthn: { touchid: { metadata_secret: "personal-secret-token" } },
    });

    // Running cleanup a second time is idempotent and does not call Keychain deletion again.
    const second = await cleanupBrowserProfilePasskeys({
      partitionsDirectory: root,
      profile: { kind: "project", projectId: projectA },
      session: { clearAuthCache },
      platform: "darwin",
      keychainAccessGroup: OCTANT_GROUP,
      removeKeychainPasskeys,
    });
    expect(second).toEqual({ status: "cleared" });
    expect(removeKeychainPasskeys).toHaveBeenCalledOnce();
  });

  it("strips Octant metadata cleanly and reports unavailable when platform Keychain deletion is unavailable", async () => {
    const root = createPartitions();
    const result = await cleanupBrowserProfilePasskeys({
      partitionsDirectory: root,
      profile: { kind: "personal" },
      session: { clearAuthCache: async () => undefined },
      platform: "darwin",
      keychainAccessGroup: OCTANT_GROUP,
    });

    expect(result).toEqual({ status: "unavailable" });
    expect(
      JSON.parse(readFileSync(join(root, "octant-profile-personal", "Preferences"), "utf8")),
    ).toEqual({ theme: "dark" });
  });

  it("never calls Keychain deletion for a foreign or system Keychain group", async () => {
    const root = createPartitions();
    const removeKeychainPasskeys = vi.fn(async () => ({ status: "removed" as const }));
    const result = await cleanupBrowserProfilePasskeys({
      partitionsDirectory: root,
      profile: { kind: "personal" },
      session: { clearAuthCache: async () => undefined },
      platform: "darwin",
      keychainAccessGroup: "com.apple.safari.webauthn",
      removeKeychainPasskeys,
    });

    expect(result).toEqual({ status: "cleared" });
    expect(removeKeychainPasskeys).not.toHaveBeenCalled();
  });

  it("reports partial failure honestly while still stripping local metadata when Keychain removal fails", async () => {
    const root = createPartitions();
    const result = await cleanupBrowserProfilePasskeys({
      partitionsDirectory: root,
      profile: { kind: "personal" },
      session: { clearAuthCache: async () => undefined },
      platform: "darwin",
      keychainAccessGroup: OCTANT_GROUP,
      removeKeychainPasskeys: async () => ({ status: "failed" }),
    });

    expect(result).toEqual({ status: "partial-failure" });
    expect(
      JSON.parse(readFileSync(join(root, "octant-profile-personal", "Preferences"), "utf8")),
    ).toEqual({ theme: "dark" });
  });

  it("reports not-applicable on non-macOS hosts when no Touch ID metadata secret exists", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-passkey-linux-"));
    roots.push(root);
    const result = await cleanupBrowserProfilePasskeys({
      partitionsDirectory: root,
      profile: { kind: "personal" },
      session: { clearAuthCache: async () => undefined },
      platform: "linux",
    });

    expect(result).toEqual({ status: "not-applicable" });
  });
});
