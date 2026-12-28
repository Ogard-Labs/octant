import { describe, expect, it } from "vitest";
import { decodeThreadWithFolderGrant } from "@octant/contracts";
import {
  createWorkExtensionCatalog,
  type WorkExtensionCatalog,
} from "./selectedExtensionCatalog.test-support";

const now = "2026-09-15T00:00:00.000Z";
const thread = decodeThreadWithFolderGrant({
  id: "94000000-0000-4000-8000-000000000004",
  projectId: "94000000-0000-4000-8000-000000000005",
  providerInstanceId: "94000000-0000-4000-8000-000000000003",
  modelId: "model-a",
  title: "Synthetic skill validation",
  lifecycle: "active",
  version: 1,
  createdAt: now,
  updatedAt: now,
});

async function resolved(catalog: WorkExtensionCatalog) {
  const result = await catalog.resolve({
    mode: "work",
    thread,
    selections: [catalog.selection],
    windowId: catalog.windowId,
  });
  if (result.kind !== "resolved" || result.stillEffective === undefined) {
    throw new Error(`Expected a resolved extension: ${JSON.stringify(result)}`);
  }
  return result;
}

describe("a resolved extension's standing", () => {
  it("is effective until the catalog changes", async () => {
    const catalog = await createWorkExtensionCatalog(thread);
    try {
      const result = await resolved(catalog);
      expect(result.context).toEqual([
        { kind: "skill-instructions", text: expect.stringContaining("synthetic checklist") },
      ]);
      expect(result.stillEffective?.()).toBe(true);
    } finally {
      await catalog.close();
    }
  });

  it("stays effective when another extension changes in the catalog", async () => {
    const catalog = await createWorkExtensionCatalog(thread);
    try {
      const result = await resolved(catalog);
      await catalog.installAnother();
      expect(result.stillEffective?.()).toBe(true);
    } finally {
      await catalog.close();
    }
  });

  it.each([
    ["its trust is withdrawn", (catalog: WorkExtensionCatalog) => catalog.distrust()],
    ["it is disabled", (catalog: WorkExtensionCatalog) => catalog.disable()],
    ["it is removed", (catalog: WorkExtensionCatalog) => catalog.uninstall()],
  ])("is no longer effective once %s", async (_change, change) => {
    const catalog = await createWorkExtensionCatalog(thread);
    try {
      const result = await resolved(catalog);
      await change(catalog);
      expect(result.stillEffective?.()).toBe(false);
    } finally {
      await catalog.close();
    }
  });
});
