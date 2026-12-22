import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Runs the workflow's own decide step, with a stand-in for the script that
 * asks GitHub what was published last. Read as text: the scripts workspace
 * declares no YAML parser.
 */
const root = resolve(import.meta.dirname, "..");
const workflow = readFileSync(join(root, ".github", "workflows", "release-nightly.yml"), "utf8");

function decideScript(): string {
  const step = workflow.split("\n      - id: decide\n")[1]?.split("\n        run: |\n")[1];
  const lines = (step ?? "").split("\n");
  const end = lines.findIndex((line) => line.trim() !== "" && !line.startsWith("          "));
  expect(end).toBeGreaterThan(0);
  return lines
    .slice(0, end)
    .map((line) => line.slice(10))
    .join("\n");
}

describe.skipIf(process.platform === "win32")("what a Nightly run builds", () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "octant-nightly-decide-"));
    const bun = join(directory, "bun");
    writeFileSync(bun, '#!/bin/sh\necho "build=true" >> "$GITHUB_OUTPUT"\n');
    chmodSync(bun, 0o755);
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  function decide(run: { event: "schedule" | "workflow_dispatch"; ref: string; tag?: string }) {
    const output = join(directory, "output");
    writeFileSync(output, "");
    const result = spawnSync("bash", ["-c", decideScript()], {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: `${directory}${delimiter}${process.env.PATH ?? ""}`,
        FORCE: String(run.event === "workflow_dispatch"),
        ROLLBACK_REF: run.tag ?? "",
        GITHUB_REF: run.ref,
        GITHUB_OUTPUT: output,
        GITHUB_RUN_NUMBER: "42",
      },
    });
    return { status: result.status, said: result.stdout, output: readFileSync(output, "utf8") };
  }

  it("builds main when a person starts it without naming a tag", () => {
    const run = decide({ event: "workflow_dispatch", ref: "refs/heads/main" });
    expect(run.status).toBe(0);
    // An empty source is the workflow's own commit, as on the schedule.
    expect(run.output).toMatch(/^source_commit=$/m);
    expect(run.output).toMatch(/^version=\d+\.\d+\.\d+-preview\.\d{8}\.42$/m);
    expect(run.output).toMatch(/^build=true$/m);
  });

  it("refuses a manual run from another branch, with or without a tag", () => {
    for (const tag of [undefined, "v0.1.0-preview.20261221.40"]) {
      const run = decide({
        event: "workflow_dispatch",
        ref: "refs/heads/feature/unreviewed",
        ...(tag === undefined ? {} : { tag }),
      });
      expect(run.status).toBe(1);
      expect(run.said).toContain("A manual Nightly runs only from main.");
      expect(run.output).toBe("");
    }
  });

  it("still refuses to rebuild anything but a published Nightly tag", () => {
    const run = decide({
      event: "workflow_dispatch",
      ref: "refs/heads/main",
      tag: "v0.1.0-candidate.20261220.86",
    });
    expect(run.status).toBe(1);
    expect(run.said).toContain("is not a published Nightly tag");
    expect(run.output).toBe("");
  });

  it("leaves the scheduled run as it was", () => {
    const run = decide({ event: "schedule", ref: "refs/heads/main" });
    expect(run.status).toBe(0);
    expect(run.output).toMatch(/^source_commit=$/m);
  });
});
