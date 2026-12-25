import { decodeProviderInstanceId } from "@octant/contracts";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "vitest";
import { makeCodexDriver } from "./codexDriver";
import { makeCodexProcessLive } from "./codexProcess";
import { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";
import { verifySavedVisualReply } from "./visualReply.test-support";

const binaryPath = process.env.OCTANT_CODEX_VISUAL_SMOKE_BINARY;
const modes = ["chat", "work", "code"] as const;
it.skipIf(!binaryPath).each(modes)(
  "saves, finds and reopens an interactive reply from the installed provider in %s",
  { timeout: 150_000 },
  async (mode) => {
    if (!binaryPath) throw new Error("An installed Codex binary is required");
    const projectRoot = await mkdtemp(join(tmpdir(), "octant-provider-visual-"));
    const registry = new ProviderRuntimeRegistry();
    const instanceId = decodeProviderInstanceId(crypto.randomUUID());
    try {
      execFileSync("git", ["init", "--quiet", projectRoot]);
      const driver = makeCodexDriver({
        instanceId,
        binaryPath,
        runtimeRegistry: registry,
        idleLeaseMs: 0,
        process: makeCodexProcessLive({ shutdownTimeoutMs: 2_000, startupTimeoutMs: 20_000 }),
      });
      await verifySavedVisualReply(
        driver,
        instanceId,
        projectRoot,
        mode,
        process.env.OCTANT_BROWSER_EXECUTABLE,
      );
    } finally {
      await registry.closeAll();
      await rm(projectRoot, { recursive: true, force: true });
    }
  },
);
