import { matchesGlob } from "node:path/posix";

// Keep the native jobs independent inside the workflow's union of path filters.
// Desktop startup itself is exercised by the packaged Windows job. These
// credential fixtures load the store and broker directly, never main.ts.
const windowsPaths = {
  cli: [
    "packages/cli/src/cli.ts",
    "packages/cli/src/serverLifecycle.ts",
    "packages/cli/src/serverRun.ts",
    "packages/cli/src/serviceManager.ts",
    "packages/cli/src/web.ts",
    "packages/cli/src/windowsHost.ts",
    "packages/host-runtime/native/windows-host-owner/**",
    "packages/host-runtime/src/windowsHost*",
    "apps/server/src/windowsForeground.ts",
    "scripts/windows-cli/**",
  ],
  credentials: [
    "apps/desktop/native/windows-credential-helper/**",
    "apps/desktop/src/desktopCredentialStore*",
    "apps/desktop/src/hostIdentityKeychain*",
    "apps/desktop/src/windowsHostIdentity*",
    "packages/host-runtime/src/windowsCredentialStore*",
    "scripts/smoke-windows-credentials.ts",
    "scripts/windows-credential-coordination.ps1",
    "scripts/smoke-windows-host-identity.ts",
    "scripts/windows-host-identity-fixture.ps1",
    "scripts/run-windows-host-identity-electron.ts",
    "packages/host-runtime/src/credentialBroker*",
    "apps/server/src/providers/credentialBrokerClient*",
    "apps/server/src/replica/replicaDeviceKeyService*",
  ],
  "host-owner": [
    "packages/host-runtime/native/windows-host-owner/**",
    "packages/host-runtime/src/windowsHost*",
    "packages/host-runtime/src/windowsSqliteStore*",
    "packages/host-runtime/src/desktopIdentity.ts",
    "packages/host-runtime/src/windowsServerIdentity*",
    "packages/host-runtime/src/windowsListenerTls*",
    "packages/host-runtime/src/windowsRosterSigningKey*",
    "packages/host-runtime/src/windowsAuthorityState*",
    "apps/server/src/windowsForeground.ts",
    "apps/server/src/defaultFolder.ts",
    "apps/server/src/persistence/dataLifecycleErrors.ts",
    "apps/server/src/persistence/migrationBackup.ts",
    "apps/server/src/persistence/migrations.ts",
    "apps/server/src/persistence/sqlitePort*",
    "apps/server/src/persistence/storeBackup.ts",
    "apps/server/src/hub/*StateStore*",
    "apps/server/src/hub/nativeAuthorityState*",
    "apps/server/src/hub/tailscaleCertificate*",
    "apps/server/src/remote/privateListenerHostIdentity*",
    "apps/server/src/remote/selfMadeListenerCertificate*",
    "apps/server/src/hub/rosterSigningKey*",
    "apps/server/src/threadSecrets/threadSecretFiles*",
    "packages/host-runtime/src/ownerControlProtocol.ts",
    "packages/host-runtime/src/owner.ts",
    "packages/host-runtime/src/ownerReceipt.ts",
    "scripts/windows-host-owner/**",
  ],
  confinement: [
    "scripts/windows-confinement/**",
    "apps/desktop/native/windows-confine/**",
    "apps/server/src/process/windowsConfinement*",
    "apps/server/src/process/seatbeltProfile.ts",
    "apps/server/src/process/secretGuard.ts",
    "apps/server/src/extensions/nodeExtensionProcessPort.ts",
    "apps/server/src/extensions/windowsExtensionConfinement.windows.test.ts",
    "apps/server/src/process/hostJsRuntime.ts",
    "packages/domain/src/windowsConfinementPolicy*",
    "packages/domain/src/secretGuardPolicy.ts",
    "packages/plugin-host/src/activation.ts",
    "scripts/smoke-windows-confinement.ts",
  ],
};

// What the phone's way in shows and does is decided in these files too. The
// Simulator test that walks it has to run when only they change.
export const phoneSignInPaths = [
  "packages/client-runtime/src/connectComputers.ts",
  "packages/client-runtime/src/connectDevice.ts",
  "packages/client-runtime/src/connectDeviceCircle.ts",
  "packages/client-runtime/src/connectTunnel.ts",
  "packages/client-runtime/src/connectWords.ts",
  "packages/domain/src/octantConnectCircle.ts",
  "packages/domain/src/octantConnectPolicy.ts",
  "packages/domain/src/publicOctantConnect.ts",
];

const mobileJobs = ["android-modules", "ios-modules", "ios-acceptance"];
const windowsJobs = [...Object.keys(windowsPaths), "launcher"];

function mobileChecks(files: ReadonlyArray<string>): ReadonlyArray<string> {
  if (files.includes(".github/workflows/mobile-ci.yml") || files.includes("bun.lock"))
    return mobileJobs;
  const jobs = new Set<string>();
  for (const path of files) {
    if (path.startsWith("scripts/mobile-ios-native/") || phoneSignInPaths.includes(path))
      jobs.add("ios-acceptance");
    if (!path.startsWith("apps/mobile/") || /\.test\.tsx?$|\.md$/.test(path)) continue;
    if (/^apps\/mobile\/modules\/[^/]+\/test\//.test(path)) continue;

    // The offline Simulator builds Release with push off. The module build
    // also covers the Debug configuration and the push-enabled extensions.
    if (/^apps\/mobile\/modules\/[^/]+\/android\//.test(path)) {
      jobs.add("android-modules");
      continue;
    }
    jobs.add("ios-acceptance");
    if (
      /^apps\/mobile\/modules\/[^/]+\/(ios|notification-service|share-extension|shortcuts|status-widget)\//.test(
        path,
      )
    ) {
      jobs.add("ios-modules");
    } else if (/^apps\/mobile\/(modules\/|plugins\/|app\.config\.ts$|package\.json$)/.test(path)) {
      return mobileJobs;
    }
  }
  return mobileJobs.filter((job) => jobs.has(job));
}

export function selectNativeJobs(files: ReadonlyArray<string>): ReadonlyArray<string> {
  if (files.length === 0 || files.includes("scripts/ci-native-scope.ts"))
    return [...mobileJobs, ...windowsJobs];
  const jobs = [...mobileChecks(files)];
  if (files.includes(".github/workflows/windows-native.yml")) return [...jobs, ...windowsJobs];
  for (const [job, patterns] of Object.entries(windowsPaths)) {
    if (patterns.some((pattern) => files.some((file) => matchesGlob(file, pattern)))) {
      jobs.push(job);
      if (job === "confinement") jobs.push("launcher");
    }
  }
  return jobs;
}
