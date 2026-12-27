import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";

type Step = {
  readonly uses?: string;
  readonly id?: string;
  readonly if?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly "timeout-minutes"?: number;
  readonly "continue-on-error"?: boolean;
};

// Parse the actual job steps, including aliases. Vitest runs under Node.
function workflowJobs(
  workflow: string,
): Readonly<Record<string, { readonly steps?: readonly Step[] }>> {
  const path = join(import.meta.dirname, "..", ".github", "workflows", workflow + ".yml");
  return JSON.parse(
    execFileSync(
      "bun",
      [
        "-e",
        "console.log(JSON.stringify(Bun.YAML.parse(await Bun.file(process.argv[1]).text()).jobs))",
        path,
      ],
      { encoding: "utf8" },
    ),
  );
}

const checkout = (step: Step) => step.uses?.startsWith("actions/checkout@");
const required = {
  ci: ["packages", "web", "server", "server-process", "node-compatibility"],
  "ci-scope": ["scope"],
  "visual-check": ["visual", "paired"],
};

for (const [workflow, names] of Object.entries(required)) {
  const jobs = workflowJobs(workflow);
  it(`${workflow} keeps checkout on the shared scope and test runners`, () => {
    for (const name of names) expect(jobs[name]?.steps?.some(checkout), name).toBe(true);
  });

  for (const [name, { steps = [] }] of Object.entries(jobs)) {
    const index = steps.findIndex(checkout);
    if (index < 0) continue;

    it(`${workflow} / ${name} retries only a failed checkout and requires the retry to pass`, () => {
      expect(steps.filter(checkout)).toHaveLength(2);
      const first = steps[index]!;
      const retry = steps[index + 1]!;
      expect(first.id).toBe("checkout");
      expect(first.if).toBe(
        name === "packages" ? "steps.preflight.outputs.active == 'true'" : undefined,
      );
      expect(first["timeout-minutes"]).toBe(1);
      expect(first["continue-on-error"]).toBe(true);
      expect(first.with?.["persist-credentials"]).toBe(false);
      if (name === "scope" || name === "visual") expect(first.with?.["fetch-depth"]).toBe(2);
      if (name === "static") {
        expect(first.with).toMatchObject({ "fetch-depth": 0, filter: "blob:none" });
      }

      expect(retry.uses).toBe(first.uses);
      expect(retry.with).toEqual(first.with);
      expect(retry.if).toBe("steps.checkout.outcome == 'failure'");
      expect(retry["timeout-minutes"]).toBe(2);
      expect(retry["continue-on-error"]).toBeUndefined();
    });
  }
}
