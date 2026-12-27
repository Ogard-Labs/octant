import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** The step's own Python, read as text: the scripts workspace declares no YAML parser. */
const workflow = readFileSync(
  resolve(import.meta.dirname, "..", ".github", "workflows", "mobile-ci.yml"),
  "utf8",
);
const step = workflow.slice(workflow.indexOf("- name: Merge Simulator shard evidence"));
const program = /python3 - << 'PY'\n([\s\S]*?)\n {10}PY\n/.exec(step)?.[1] ?? "";

let temp = "";
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), "octant-ios-shards-"));
});
afterEach(() => rmSync(temp, { recursive: true, force: true }));

function ran(shard: number, attempt: number, scenarios: ReadonlyArray<string>): void {
  const folder = `octant-ios-offline-native-shard-${String(shard)}-attempt-${String(attempt)}`;
  const at = join(temp, "shards", folder);
  mkdirSync(at, { recursive: true });
  const checks = scenarios.map((scenario) => ({ scenario, attempt }));
  writeFileSync(join(at, "acceptance.json"), JSON.stringify({ checks, simulator: folder }));
  writeFileSync(
    join(at, "cleanup.json"),
    JSON.stringify({ ownedSimulatorAbsent: true, ownedCommandsJoined: true }),
  );
}
const merge = () =>
  spawnSync("python3", ["-"], {
    input: program.replaceAll(/^ {10}/gm, ""),
    encoding: "utf8",
    env: { ...process.env, RUNNER_TEMP: temp, BUILD_RESULT: "success", SHARD_RESULT: "success" },
  });

describe("the iOS Simulator shards' evidence", () => {
  it("is taken from the last attempt of each shard", () => {
    ran(1, 1, ["standard", "dark", "way-in"]);
    ran(2, 1, []);
    ran(2, 2, ["large-text"]);
    ran(2, 10, ["large-text", "host-updates"]);
    const { status, stderr } = merge();
    expect([status, stderr]).toEqual([0, ""]);
    const merged = JSON.parse(readFileSync(join(temp, "merged", "acceptance.json"), "utf8")) as {
      readonly checks: ReadonlyArray<unknown>;
    };
    expect(merged.checks).toEqual([
      { scenario: "standard", attempt: 1 },
      { scenario: "large-text", attempt: 10 },
      { scenario: "dark", attempt: 1 },
      { scenario: "host-updates", attempt: 10 },
      { scenario: "way-in", attempt: 1 },
    ]);
  });

  it("is refused when a shard left none", () => {
    ran(1, 1, ["standard", "dark", "way-in"]);
    expect(merge().status).not.toBe(0);
  });
});
