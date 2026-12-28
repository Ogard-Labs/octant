import { describe, expect, it } from "vitest";
import { enabledModes, resolveAvailableMode } from "./modePolicy";

describe("mode policy", () => {
  it("always retains Code and removes disabled optional surfaces", () => {
    expect(enabledModes({ textThreadsEnabled: false, folderThreadsEnabled: false })).toEqual([
      "code",
    ]);
    expect(enabledModes({ textThreadsEnabled: true, folderThreadsEnabled: false })).toEqual([
      "chat",
      "code",
    ]);
  });

  it("falls back to Code when a persisted optional mode is disabled", () => {
    expect(
      resolveAvailableMode("chat", { textThreadsEnabled: false, folderThreadsEnabled: true }),
    ).toBe("code");
    expect(
      resolveAvailableMode("work", { textThreadsEnabled: true, folderThreadsEnabled: true }),
    ).toBe("work");
  });
});
