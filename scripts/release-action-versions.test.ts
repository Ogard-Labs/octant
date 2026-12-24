import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const directory = join(import.meta.dirname, "..", ".github", "workflows");

// Check every step in a release workflow, including steps before credentials
// are introduced. Include new workflows that use secrets or cloud identity.
function needsPins(name: string, source: string): boolean {
  return (
    name.startsWith("release-") ||
    /\bsecrets\s*(?:\.(?!GITHUB_TOKEN\b)|\[|:\s*inherit)|\bid-token:\s*write/i.test(source)
  );
}

it("uses fixed action revisions with a version comment in release workflows", () => {
  const filenames = readdirSync(directory).filter((name) => /\.ya?ml$/.test(name));
  const inputs = filenames
    .map((name) => ({ name, source: readFileSync(join(directory, name), "utf8") }))
    .filter(({ name, source }) => needsPins(name, source));
  expect(inputs.map(({ name }) => name)).toEqual(
    expect.arrayContaining([
      "release-build.yml",
      "release-windows.yml",
      "mobile-android-internal.yml",
      "mobile-testflight.yml",
    ]),
  );
  // Vitest runs under Node. Parse with the workspace's Bun, including quoted
  // values and reusable workflows, without adding a YAML dependency.
  const output = execFileSync(
    "bun",
    [
      "-e",
      `
    const refs = JSON.parse(await Bun.stdin.text()).map(source => {
      const jobs = Object.values(Bun.YAML.parse(source).jobs);
      return jobs.flatMap(job => [job.uses, ...(job.steps ?? []).map(step => step.uses)]).filter(Boolean);
    });
    console.log(JSON.stringify(refs));
  `,
    ],
    { input: JSON.stringify(inputs.map((input) => input.source)), encoding: "utf8" },
  );
  const actions: readonly (readonly string[])[] = JSON.parse(output);
  for (const [index, { name, source }] of inputs.entries()) {
    const lines = source.split("\n");
    const refs = actions[index] ?? [];
    expect(refs.length, name).toBeGreaterThan(0);
    for (const ref of new Set(refs)) {
      if (ref.startsWith("./")) continue;
      expect(ref, name).toMatch(/@[0-9a-f]{40}$/);
      const annotated = lines.filter(
        (line) => line.includes(ref) && /\s+#\s+v?\d+\.\d+\.\d+\s*$/.test(line),
      );
      expect(annotated.length, name + " " + ref).toBe(refs.filter((value) => value === ref).length);
    }
  }
});
