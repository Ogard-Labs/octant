import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { localEnvironment, pairedUpdatePreferences } from "./localEnvironment";

it("keeps the local environment choice across launches without editing service settings", () => {
  const directory = mkdtempSync(join(tmpdir(), "octant-environment-"));
  try {
    expect(localEnvironment(directory)).toBe(true);
    expect(pairedUpdatePreferences(directory)).toBeUndefined();
    pairedUpdatePreferences(directory, { ring: "candidate", automaticChecks: true });
    expect(pairedUpdatePreferences(directory)).toEqual({
      ring: "candidate",
      automaticChecks: true,
    });
    pairedUpdatePreferences(directory, { ring: "stable", automaticChecks: false });
    expect(pairedUpdatePreferences(directory)?.automaticChecks).toBe(false);
    writeFileSync(
      join(directory, "desktop-paired-updates.json"),
      '{"ring":"invalid","automaticChecks":true}',
    );
    expect(pairedUpdatePreferences(directory)).toBeUndefined();
    expect(localEnvironment(directory, false)).toBe(false);
    expect(localEnvironment(directory)).toBe(false);
    expect(() => localEnvironment(directory, "on")).toThrow();
    expect(localEnvironment(directory)).toBe(false);
    expect(localEnvironment(directory, true)).toBe(true);
    expect(localEnvironment(directory)).toBe(true);
    writeFileSync(join(directory, "desktop-local-environment.json"), "bad data");
    expect(localEnvironment(directory)).toBe(false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
