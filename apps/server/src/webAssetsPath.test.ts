import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveWebAssetsPath } from "./webAssetsPath";

describe("the web build location", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("finds the web build beside the server when it runs from source", () => {
    vi.stubEnv("OCTANT_WEB_DIST_PATH", undefined);
    const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));

    expect(resolveWebAssetsPath()).toBe(resolve(repositoryRoot, "apps", "web", "dist"));
  });
});
