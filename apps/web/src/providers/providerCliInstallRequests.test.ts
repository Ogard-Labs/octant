import type { ProviderClient } from "@octant/client-runtime/provider-client";
import { describe, expect, it, vi } from "vitest";
import { installProviderCli } from "./providerCliInstallRequests";

describe("installing a missing runtime from a window", () => {
  it("asks the host again while a runtime is still installing and reports how it ended", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "provider-cli-installed",
        driverKind: "codex",
        status: "installing",
      })
      .mockResolvedValueOnce({
        kind: "provider-cli-installed",
        driverKind: "codex",
        status: "failed",
        reason: "installer-failed",
        message: "The installer did not finish. Try again, or install it from its maker.",
      });
    const client = { execute } as unknown as ProviderClient;
    await expect(installProviderCli(client, "codex")).resolves.toEqual({
      status: "failed",
      message: "The installer did not finish. Try again, or install it from its maker.",
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenNthCalledWith(1, {
      kind: "install-provider-cli",
      driverKind: "codex",
    });
    expect(execute).toHaveBeenNthCalledWith(2, {
      kind: "install-provider-cli",
      driverKind: "codex",
      waiting: true,
    });
  });

  it("says the host could not be reached rather than throwing", async () => {
    const client = {
      execute: vi.fn().mockRejectedValue(new Error("network down")),
    } as unknown as ProviderClient;
    const outcome = await installProviderCli(client, "claude");
    expect(outcome.status).toBe("failed");
  });
});
