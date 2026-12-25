import { describe, expect, it } from "vitest";
import { selectNativeJobs } from "./ci-native-scope";

const mobile = ["android-modules", "ios-modules", "ios-acceptance"];
const windows = ["cli", "credentials", "host-owner", "confinement", "launcher"];

describe("native checks for pull requests", () => {
  it("keeps all probes for an uncertain diff or a change to the selector", () => {
    for (const paths of [[], ["scripts/ci-native-scope.ts"]]) {
      expect(selectNativeJobs(paths)).toEqual([...mobile, ...windows]);
    }
  });

  it.each([
    ["bun.lock", mobile],
    ["apps/mobile/app.config.ts", mobile],
    ["apps/mobile/plugins/withOctantShare.ts", mobile],
    ["apps/mobile/modules/octant-share/expo-module.config.json", mobile],
    [".github/workflows/mobile-ci.yml", mobile],
    ["apps/mobile/modules/octant-share/ios/Share.swift", ["ios-modules", "ios-acceptance"]],
    ["apps/mobile/modules/octant-push/status-widget/Info.plist", ["ios-modules", "ios-acceptance"]],
    ["apps/mobile/modules/octant-push/android/src/main/AndroidManifest.xml", ["android-modules"]],
    ["apps/mobile/src/App.tsx", ["ios-acceptance"]],
    ["scripts/mobile-ios-native/run.py", ["ios-acceptance"]],
    ["apps/mobile/src/App.test.tsx", []],
    ["apps/mobile/README.md", []],
    ["apps/mobile/modules/octant-push/test/ios/main.swift", []],
    ["apps/desktop/src/main.ts", []],
    [".github/workflows/windows-native.yml", windows],
    ["apps/desktop/src/desktopCredentialStore.ts", ["credentials"]],
    ["apps/desktop/native/windows-credential-helper/CMakeLists.txt", ["credentials"]],
    ["packages/cli/src/serviceManager.ts", ["cli"]],
    ["packages/host-runtime/native/windows-host-owner/owner.cpp", ["cli", "host-owner"]],
    ["packages/host-runtime/src/windowsHostStartup.ts", ["cli", "host-owner"]],
    ["apps/server/src/windowsForeground.ts", ["cli", "host-owner"]],
    ["packages/host-runtime/src/windowsSqliteStore.ts", ["host-owner"]],
    ["packages/host-runtime/src/desktopIdentity.ts", ["host-owner"]],
    ["apps/server/src/defaultFolder.ts", ["host-owner"]],
    ["apps/server/src/persistence/sqlitePort.ts", ["host-owner"]],
    ["apps/server/src/persistence/sqlitePort.bun.ts", ["host-owner"]],
    ["apps/server/src/persistence/migrationBackup.ts", ["host-owner"]],
    ["apps/server/src/persistence/migrations.ts", ["host-owner"]],
    ["apps/server/src/persistence/storeBackup.ts", ["host-owner"]],
    ["apps/server/src/persistence/dataLifecycleErrors.ts", ["host-owner"]],
    ["apps/server/src/hub/peerStateStore.ts", ["host-owner"]],
    ["apps/server/src/extensions/nodeExtensionProcessPort.ts", ["confinement", "launcher"]],
    ["apps/server/src/process/hostJsRuntime.ts", ["confinement", "launcher"]],
  ])("selects only affected native checks for %s", (path, jobs) => {
    expect(selectNativeJobs([path])).toEqual(jobs);
  });

  it("combines shared and platform-specific changes without repeating a job", () => {
    expect(
      selectNativeJobs([
        "bun.lock",
        "packages/host-runtime/src/windowsHostProfile.ts",
        "packages/cli/src/windowsHost.ts",
        "scripts/smoke-windows-host-identity.ts",
      ]),
    ).toEqual([...mobile, "cli", "credentials", "host-owner"]);
    expect(selectNativeJobs(["bun.lock"])).toEqual(mobile);
  });
});
