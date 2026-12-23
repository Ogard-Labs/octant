import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createConnectStateStore, SIGNED_OUT } from "./connectState";

it("persists selected groups and their baselines without inheriting an all-settings opt-in", () => {
  const directory = mkdtempSync(join(tmpdir(), "octant-connect-state-"));
  try {
    const store = createConnectStateStore(directory);
    const threadSettings = {
      groups: ["archive"],
      seenRevision: 8,
      agreed: [
        { revision: 7, settings: { group: "archive", completedThreadArchiveAfterDays: 15 } },
      ],
    } as const;
    store.save({ ...SIGNED_OUT, threadSettings });
    expect(createConnectStateStore(directory).load().threadSettings).toEqual(threadSettings);

    const signedIn = {
      address: "https://connect.example.com",
      keyRef: randomUUID(),
      entryId: randomUUID(),
      email: "person@example.com",
      name: "Laptop",
      role: "desktop",
    };
    const previous = { ...SIGNED_OUT, signedIn, threadSettings: { seen: true } };
    writeFileSync(join(directory, "remote", "octant-connect.json"), JSON.stringify(previous));
    expect(store.load()).toEqual({ ...SIGNED_OUT, signedIn });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
