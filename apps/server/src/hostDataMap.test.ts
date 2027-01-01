import { describe, expect, it } from "vitest";
import { decodeHostDataMap } from "@octant/contracts/host-data-map";
import { composeHostDataMap, desktopCredentialStore } from "./hostDataMap";
import { localHostDisplayName } from "./localHostDisplayName";

const dataDirectory = "/Users/ada/Library/Application Support/Octant";

describe("composeHostDataMap", () => {
  it("lists where the desktop app keeps Browser profile sign-ins, and only when it has them", () => {
    const withProfiles = composeHostDataMap({
      hostId: "host-under-test",
      serviceMode: "desktop",
      platform: "darwin",
      dataDirectory,
      browserProfilesDirectory: "/Users/ada/Library/Application Support/Octant/Partitions",
    });
    expect(decodeHostDataMap(withProfiles).host.caches).toContainEqual({
      name: "Browser profiles (sign-ins)",
      location: {
        kind: "known",
        path: "/Users/ada/Library/Application Support/Octant/Partitions",
      },
    });

    const without = composeHostDataMap({
      hostId: "host-under-test",
      serviceMode: "service",
      platform: "linux",
      dataDirectory,
    });
    expect(decodeHostDataMap(without).host.caches.map((cache) => cache.name)).not.toContain(
      "Browser profiles (sign-ins)",
    );
  });

  it("reports verified host and Project locations without secret material", () => {
    const report = composeHostDataMap({
      hostId: "host-under-test",
      serviceMode: "desktop",
      platform: "darwin",
      dataDirectory,
      homeDirectory: "/Users/ada",
      credentialStore: desktopCredentialStore(),
      projects: [
        { id: "11111111-1111-4111-8111-111111111111", name: "Notes", type: "chat" },
        {
          id: "22222222-2222-4222-8222-222222222222",
          name: "Studio",
          type: "code",
          boundRoot: "/Users/ada/src/studio",
        },
      ],
    });
    const decoded = decodeHostDataMap(report);
    expect(decoded.host.displayName).toBe(localHostDisplayName("darwin"));
    expect(decoded.host.kind).toBe("desktop");
    expect(decoded.host.journal).toEqual({
      kind: "known",
      path: `${dataDirectory}/octant.sqlite3`,
    });
    expect(decoded.host.projections).toEqual(decoded.host.journal);
    // Kept for artifacts that Octant Connect holds, and erased with their thread.
    expect(decoded.host.artifacts.slice(1).map(({ location }) => location)).toEqual(
      ["artifact-enclosures", "remote/connect-library"].map((relative) => ({
        kind: "known",
        path: `${dataDirectory}/${relative}`,
      })),
    );
    expect(decoded.host.caches).toContainEqual({
      name: "Local provider usage history",
      location: { kind: "known", path: `${dataDirectory}/local-usage-cache.sqlite3` },
    });
    // An extra provider account keeps its sign-in and history outside the
    // store, in a folder Octant assigned and never deletes.
    expect(decoded.host.caches).toContainEqual({
      name: "Claude account folders",
      location: { kind: "known", path: "/Users/ada/.claude-accounts" },
    });
    expect(decoded.host.caches).toContainEqual({
      name: "Provider plan usage",
      location: { kind: "known", path: `${dataDirectory}/providers/plan-usage.json` },
    });
    expect(decoded.host.caches).toContainEqual({
      name: "Provider usage readings",
      location: { kind: "known", path: `${dataDirectory}/providers/usage-readings.json` },
    });
    expect(decoded.host.caches).toContainEqual({
      name: "Codex account homes",
      location: { kind: "known", path: "/Users/ada/.codex-accounts" },
    });
    // The host roots its chat stores at <dataDirectory>/chat, so a map that
    // names <dataDirectory>/scratch points at a directory nothing writes.
    expect(decoded.host.caches).toContainEqual({
      name: "Scratch space for text conversations",
      location: { kind: "known", path: `${dataDirectory}/chat/scratch` },
    });
    expect(decoded.host.caches).toContainEqual({
      name: "Computer use driver",
      location: { kind: "known", path: `${dataDirectory}/computer-use` },
    });
    expect(decoded.host.caches).toContainEqual({
      name: "Leftover SSH target host-key pins (unused)",
      location: { kind: "known", path: `${dataDirectory}/ssh-targets` },
    });
    // Every directory the confirmed purge sweep reaches outside the journal
    // must be visible in the map, so the map cannot under-state erasure.
    expect(decoded.host.caches).toContainEqual({
      name: "Attachments in text conversations",
      location: { kind: "known", path: `${dataDirectory}/chat/threads` },
    });
    for (const relative of [
      "code-threads",
      "generated-images",
      "browser-captures",
      "agent-messages",
      "agent-run-scratch",
      "runtime-scratch",
      "agent-run-workspace-receipts",
      "managed-worktree-receipts",
    ]) {
      expect(decoded.host.caches.some((entry) => entry.location.kind === "known")).toBe(true);
      expect(
        decoded.host.caches.some(
          (entry) =>
            entry.location.kind === "known" &&
            entry.location.path === `${dataDirectory}/${relative}`,
        ),
      ).toBe(true);
    }
    expect(decoded.host.credentials).toEqual({
      kind: "known",
      backend: "keychain",
      entries: [
        { service: "app.octant.provider-credentials" },
        { service: "app.octant.host-identity.v1" },
        { service: "app.octant.replica-device-keys.v1" },
        { service: "app.octant.replica-store-credentials.v1" },
        { service: "app.octant.mcp-server-credentials.v1" },
        { service: "app.octant.desktop-provider-credentials.v1" },
        { service: "app.octant.push-platform-credentials.v1" },
        { service: "app.octant.ssh-keys.v1" },
        { service: "app.octant.web-search-credentials.v1" },
        { service: "app.octant.thread-secret-credentials.v1" },
        { service: "app.octant.cloud-machine-credentials.v1" },
        { service: "app.octant.connect-keys.v1" },
        { service: "app.octant.cloud-documents.v1" },
        { service: "app.octant.storage-vault-keys.v1" },
        { service: "app.octant.storage-account-credentials.v1" },
        { service: "app.octant.onepassword-service-accounts.v1" },
      ],
    });
    expect(decoded.host.outbound.map((entry) => entry.category)).toEqual([
      "provider-calls",
      "update-checks",
      "marketplace-fetches",
    ]);
    // Static service names that happen to include the words "secret" or
    // "password" are service labels, never credential material.
    expect(
      JSON.stringify(decoded)
        .replaceAll("thread-secret-credentials.v1", "")
        .replaceAll("onepassword-service-accounts.v1", ""),
    ).not.toMatch(/sk-|password|secret|token/i);
    expect(decoded.projects.kind).toBe("known");
    if (decoded.projects.kind !== "known") return;
    expect(decoded.projects.projects).toHaveLength(2);
    expect(decoded.projects.projects[1]?.boundRoot).toEqual({
      kind: "known",
      path: "/Users/ada/src/studio",
    });
    expect(decoded.projects.projects[0]?.boundRoot).toBeUndefined();
  });

  it("names the speech model download only on a host that can make one", () => {
    const base = { hostId: "host-under-test", serviceMode: "desktop", platform: "darwin" } as const;
    const speech = (report: ReturnType<typeof composeHostDataMap>) =>
      decodeHostDataMap(report).host.outbound.find(
        (entry) => entry.category === "speech-model-downloads",
      );
    expect(speech(composeHostDataMap(base))).toBeUndefined();
    expect(speech(composeHostDataMap({ ...base, speechModelDownloads: true }))).toEqual({
      kind: "known",
      category: "speech-model-downloads",
      leavesMachine: true,
      purpose:
        "When you press Download model in Settings › Voice, images & video, macOS fetches Apple's speech model for your language from Apple. No audio and no text is sent.",
    });
  });

  it("fails closed to unknown when the host cannot verify a category", () => {
    const report = composeHostDataMap({
      hostId: "host-under-test",
      serviceMode: "service",
      platform: "linux",
    });
    const decoded = decodeHostDataMap(report);
    expect(decoded.host.kind).toBe("headless");
    expect(decoded.host.displayName).toBe(localHostDisplayName("linux"));
    expect(decoded.host.journal).toEqual({ kind: "unknown" });
    expect(decoded.host.credentials).toEqual({ kind: "unknown" });
    expect(decoded.projects).toEqual({ kind: "unknown" });
    expect(decoded.host.caches.every((entry) => entry.location.kind === "unknown")).toBe(true);
  });

  it("reports that a headless host checks the signed release feed only when asked to update", () => {
    const report = composeHostDataMap({
      hostId: "host-under-test",
      serviceMode: "web",
      platform: "darwin",
      dataDirectory: "/var/lib/octant",
    });
    const decoded = decodeHostDataMap(report);
    expect(decoded.host.kind).toBe("headless");
    const updates = decoded.host.outbound.find((entry) => entry.category === "update-checks");
    expect(updates).toEqual({
      kind: "known",
      category: "update-checks",
      leavesMachine: true,
      purpose:
        "Only when you ask to update this headless host, it checks the signed release feed for its ring and system. No automatic check runs.",
    });
  });

  it("drops a Project whose id is not a project id rather than inventing one", () => {
    const report = composeHostDataMap({
      hostId: "host-under-test",
      serviceMode: "desktop",
      platform: "darwin",
      dataDirectory,
      projects: [{ id: "not-a-project", name: "Broken", type: "chat" }],
    });
    expect(report.projects).toEqual({ kind: "known", projects: [] });
  });

  it("treats a relative bound root as unknown", () => {
    const report = composeHostDataMap({
      hostId: "host-under-test",
      serviceMode: "desktop",
      platform: "darwin",
      dataDirectory,
      projects: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          name: "Studio",
          type: "work",
          boundRoot: "relative/root",
        },
      ],
    });
    const decoded = decodeHostDataMap(report);
    if (decoded.projects.kind !== "known") throw new Error("expected known projects");
    expect(decoded.projects.projects[0]?.boundRoot).toEqual({ kind: "unknown" });
  });

  it("names Octant Nightly's test-host Keychain services, not Octant's", () => {
    const store = desktopCredentialStore("octant-nightly-test-data");
    expect(store.entries).toHaveLength(desktopCredentialStore().entries.length);
    for (const { service } of store.entries)
      expect(service.startsWith("app.octant.desktop.nightly.test-data.")).toBe(true);
    expect(store.entries).toContainEqual({
      service: "app.octant.desktop.nightly.test-data.provider-credentials",
    });
  });
});
