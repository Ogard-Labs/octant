import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GitHub rejects a whole workflow file when one job's `if` reads a context it
 * does not have, and a pull request then shows no failed check, only missing
 * ones. Read as text: the scripts workspace declares no YAML parser.
 */
const directory = resolve(import.meta.dirname, "..", ".github", "workflows");
const jobCondition = /^ {4}if:(.*(?:\n(?: {5,}.*)?$)*)/gm;
const unavailable = /\b(?:env|job|matrix|runner|secrets|steps|strategy)\.\w+/g;

function unavailableContexts(workflow: string): ReadonlyArray<string> {
  return [...workflow.matchAll(jobCondition)].flatMap(
    ([, condition]) => condition?.match(unavailable) ?? [],
  );
}

describe("workflow job conditions", () => {
  it("finds a context GitHub does not offer there, on one line or several", () => {
    const job = (condition: string) =>
      `jobs:\n  a:\n    if: ${condition}\n    steps:\n      - if: matrix.shard == 1\n`;
    expect(unavailableContexts(job("needs.scope.outputs.native == ''"))).toEqual([]);
    expect(unavailableContexts(job("matrix.shard == 1"))).toEqual(["matrix.shard"]);
    expect(unavailableContexts(job(">-\n      inputs.a &&\n\n      steps.b.outputs.c"))).toEqual([
      "steps.b",
    ]);
  });

  it.each(readdirSync(directory).filter((name) => /\.ya?ml$/.test(name)))(
    "%s reads only contexts a job condition has",
    (name) => {
      expect(unavailableContexts(readFileSync(join(directory, name), "utf8"))).toEqual([]);
    },
  );
});
