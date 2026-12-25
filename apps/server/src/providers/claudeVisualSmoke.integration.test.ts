import { decodeProviderInstanceId } from "@octant/contracts";
import { it } from "vitest";
import { createClaudeSmokeHarness } from "./claudeSmokeTestHelpers";
import { verifyVisualReply } from "./visualReply.test-support";

const modes = ["chat", "work", "code"] as const;
it.skipIf(process.env.OCTANT_CLAUDE_VISUAL_SMOKE !== "1").each(modes)(
  "publishes inline HTML through the installed subscription provider in %s",
  { timeout: 180_000 },
  async (mode) => {
    const instanceId = decodeProviderInstanceId(crypto.randomUUID());
    const harness = await createClaudeSmokeHarness("subscription", instanceId);
    try {
      await harness.prepareRepository();
      await verifyVisualReply(harness.driver, instanceId, harness.projectRoot, mode);
    } finally {
      try {
        await harness.cleanupOwnedResources();
      } finally {
        await harness.removeTemporaryRepository();
      }
    }
  },
);
