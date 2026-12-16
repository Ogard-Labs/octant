import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES,
  MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES,
  scriptedWorkflowJsonBytes,
} from "@octant/contracts/scripted-workflows";
import { isScriptedWorkflowName } from "@octant/domain/scripted-workflow-policy";
import {
  countScriptedWorkflowCallSites,
  type ScriptedWorkflowCallSites,
} from "@octant/domain/scripted-workflow-source-policy";
import { writingWorkflowsSkillContent } from "@octant/plugin-host/bundled-skills";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeScriptedWorkflow } from "./scriptedWorkflowActivations";
import {
  WORKER_PLATFORM,
  buildTestWorker,
  makeTestWorkers,
  resolveTestElectron,
} from "./scriptedWorkflowWorker.test-support";

/**
 * Every recipe in the writing-workflows skill, described by the real worker the
 * way a person's Review and the agent's validate describe a file. CI sets
 * `OCTANT_REQUIRE_WORKFLOW_WORKER=1`, so a missing Electron fails there.
 */
const electron = WORKER_PLATFORM ? resolveTestElectron() : undefined;
const withWorker = electron === undefined ? describe.skip : describe;

interface Recipe {
  readonly name: string;
  readonly source: string;
}

function recipesOf(content: string): ReadonlyArray<Recipe> {
  return [
    ...content.matchAll(/^File: \.octant\/workflows\/([a-z0-9-]+)\.ts\n\n```ts\n([\s\S]*?)```/gm),
  ].flatMap((match) =>
    match[1] === undefined || match[2] === undefined ? [] : [{ name: match[1], source: match[2] }],
  );
}

const EXPECTED_CALL_SITES: Readonly<Record<string, ScriptedWorkflowCallSites>> = {
  "reviewed-fix": { agent: 2, ask: 1, wait: 0, start: 0 },
  "wait-for-signal": { agent: 1, ask: 0, wait: 1, start: 0 },
  "two-children": { agent: 0, ask: 0, wait: 0, start: 2 },
};

withWorker("the writing-workflows skill's recipes", () => {
  let directory = "";
  let workerEntryPoint = "";

  beforeAll(() => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-skill-recipes-")));
    workerEntryPoint = buildTestWorker(directory);
  });

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("ships exactly the three recipes", () => {
    expect(recipesOf(writingWorkflowsSkillContent()).map((recipe) => recipe.name)).toEqual([
      "reviewed-fix",
      "wait-for-signal",
      "two-children",
    ]);
  });

  it("each recipe in the skill validates", async () => {
    if (electron === undefined) throw new Error("expected the Electron binary");
    const { launcher } = makeTestWorkers({ electron, workerEntryPoint });
    for (const recipe of recipesOf(writingWorkflowsSkillContent())) {
      const described = await describeScriptedWorkflow(
        { launcher, scriptSeconds: () => 30 },
        recipe.source,
        `recipe-${recipe.name}`,
      );
      expect(described, recipe.name).toMatchObject({ status: "described" });
      expect(isScriptedWorkflowName(recipe.name)).toBe(true);
      expect(scriptedWorkflowJsonBytes(recipe.source)).toBeLessThanOrEqual(
        MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES,
      );
      if (described.status === "described") {
        expect(scriptedWorkflowJsonBytes(described.declaration)).toBeLessThanOrEqual(
          MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES,
        );
      }
      expect(countScriptedWorkflowCallSites(recipe.source)).toEqual(
        EXPECTED_CALL_SITES[recipe.name],
      );
    }
  });
});
