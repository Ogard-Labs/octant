import { describe, expect, it, vi } from "vitest";
import { turnOnOctantHarness } from "./turn-on-octant-harness";

const windowId = "00000000-0000-4000-8000-000000000001";

/** A host whose settings another writer may change between the read and the write. */
function host(refusals: number) {
  let version = 3;
  let left = refusals;
  return vi.fn(async (path: string, body?: unknown): Promise<unknown> => {
    if (path === "/api/shell/bootstrap")
      return {
        settings: { textThreadsEnabled: true, defaultFolder: "/smoke/folder" },
        settingsVersion: version,
        workspace: { windowId },
      };
    if (left > 0) {
      left -= 1;
      version += 1;
      throw new Error("409 stale");
    }
    return { kind: "settings-replaced", sent: body };
  });
}

describe("turning Octant Harness on for a smoke", () => {
  it("keeps the host's other settings and turns the harness on", async () => {
    const send = host(0);
    await turnOnOctantHarness(send);

    expect(send).toHaveBeenLastCalledWith("/api/shell/commands", {
      kind: "replace-settings",
      windowId,
      expectedVersion: 3,
      settings: {
        textThreadsEnabled: true,
        octantHarness: expect.objectContaining({ enabled: true }),
      },
    });
  });

  it("reads the settings again when another write came first", async () => {
    const send = host(1);
    await turnOnOctantHarness(send);

    expect(send).toHaveBeenLastCalledWith(
      "/api/shell/commands",
      expect.objectContaining({ expectedVersion: 4 }),
    );
  });

  it("sends back no default folder, which the host refuses outside the home folder", async () => {
    const send = host(0);
    await turnOnOctantHarness(send);

    expect(JSON.stringify(send.mock.lastCall)).not.toContain("defaultFolder");
  });

  it("gives up with the host's own refusal", async () => {
    await expect(turnOnOctantHarness(host(9))).rejects.toThrow("409 stale");

    const message = "The default folder must be inside your home folder.";
    const send = vi.fn(async (path: string) =>
      path === "/api/shell/bootstrap"
        ? { settings: {}, settingsVersion: 0, workspace: { windowId } }
        : { category: "invalid", message },
    );
    await expect(turnOnOctantHarness(send)).rejects.toThrow(message);
  });
});
