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
import { recipesOf } from "./writingWorkflowsSkill.test-support";

/**
 * Every recipe in the writing-workflows skill, described by the real worker the
 * way a person's Review and the agent's validate describe a file. CI sets
 * `OCTANT_REQUIRE_WORKFLOW_WORKER=1`, so a missing Electron fails there.
 */
const electron = WORKER_PLATFORM ? resolveTestElectron() : undefined;
const withWorker = electron === undefined ? describe.skip : describe;

const EXPECTED_CALL_SITES: Readonly<Record<string, ScriptedWorkflowCallSites>> = {
  "reviewed-fix": { agent: 2, command: 0, ask: 1, wait: 0, start: 0 },
  "wait-for-signal": { agent: 1, command: 0, ask: 0, wait: 1, start: 0 },
  "two-children": { agent: 0, command: 0, ask: 0, wait: 0, start: 2 },
  "check-tests": { agent: 0, command: 1, ask: 0, wait: 0, start: 0 },
  "weekday-summary": { agent: 0, command: 0, ask: 0, wait: 0, start: 0 },
  "observed-arrival": { agent: 0, command: 0, ask: 0, wait: 0, start: 0 },
  "weekday-check": { agent: 2, command: 1, ask: 1, wait: 1, start: 0 },
  "new-issue": { agent: 0, command: 0, ask: 0, wait: 0, start: 0 },
  "webhook-reaction": { agent: 0, command: 0, ask: 0, wait: 0, start: 0 },
  "pull-request-to-merge": { agent: 0, command: 0, ask: 0, wait: 1, start: 0 },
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

  it("ships the complete set of recipes", () => {
    expect(recipesOf(writingWorkflowsSkillContent()).map((recipe) => recipe.name)).toEqual([
      "reviewed-fix",
      "wait-for-signal",
      "two-children",
      "check-tests",
      "weekday-summary",
      "observed-arrival",
      "weekday-check",
      "new-issue",
      "webhook-reaction",
      "pull-request-to-merge",
    ]);
  });

  it.each(recipesOf(writingWorkflowsSkillContent()))("validates $name", async (recipe) => {
    if (electron === undefined) throw new Error("expected the Electron binary");
    const { launcher } = makeTestWorkers({ electron, workerEntryPoint });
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
      if (recipe.name === "check-tests") {
        expect(described.declaration).toMatchObject({
          commands: { tests: { run: "bun run test", env: ["CI"] } },
        });
      }
      if (recipe.name === "weekday-check") {
        expect(described.declaration).toMatchObject({
          commands: { tests: { run: "bun run test", timeout: "20 minutes" } },
          triggers: [{ kind: "weekly-local", weekdays: [1, 2, 3, 4, 5], localTime: "07:00" }],
        });
      }
      expect(scriptedWorkflowJsonBytes(described.declaration)).toBeLessThanOrEqual(
        MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES,
      );
    }
    expect(countScriptedWorkflowCallSites(recipe.source)).toEqual(EXPECTED_CALL_SITES[recipe.name]);
  });
});
