import { buildCodeFileHelper } from "./build-code-file-helper";
import { buildDeviceHelper } from "./build-device-helper";
import { buildFidoHelper } from "./build-fido-helper";
import { buildKeychainHelper } from "./build-keychain-helper";
import { buildSandboxScope } from "./build-sandbox-scope";
import { buildSpeechHelper } from "./build-speech-helper";

/**
 * Compiles all macOS native desktop helpers concurrently instead of spawning
 * six serial `swiftc`/`clang` processes during `apps/desktop` builds.
 */
export async function buildDarwinHelpers(): Promise<void> {
  if (process.platform !== "darwin") return;
  const results = await Promise.allSettled([
    buildKeychainHelper(),
    buildCodeFileHelper(),
    buildSandboxScope(),
    buildDeviceHelper(),
    buildSpeechHelper(),
    buildFidoHelper(),
  ]);
  const rejected = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (rejected !== undefined) throw rejected.reason;
}

if (import.meta.main) await buildDarwinHelpers();
