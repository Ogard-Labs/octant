import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  REVIEW_IN_PARALLEL_SKILL_NAME,
  WRITING_WORKFLOWS_API_DTS,
  WRITING_WORKFLOWS_SKILL_NAME,
  bundledSkillContent,
  bundledSkillRecords,
  reviewInParallelSkillContent,
  reviewInParallelSkillRecord,
  writingWorkflowsSkillContent,
  writingWorkflowsSkillRecord,
} from "./bundledSkills";

function skillFile(name: string): string {
  return readFileSync(new URL(`../skills/${name}/SKILL.md`, import.meta.url), "utf8");
}

describe("bundled skills", () => {
  it("ships the review-in-parallel skill with bundled source kind", () => {
    const record = reviewInParallelSkillRecord();
    expect(record.skill.name).toBe(REVIEW_IN_PARALLEL_SKILL_NAME);
    expect(record.skill.sourceKind).toBe("bundled");
    expect(record.source).toEqual({ kind: "bundled", sourceRef: "app:review-in-parallel" });
    expect(record.desiredEnabled).toBe(true);
    expect(record.effectiveState).toEqual({ kind: "effective" });
  });

  it("describes linked-thread fan-out instead of AgentRun semantics", () => {
    const content = reviewInParallelSkillContent();
    expect(content).toContain("linked-thread");
    expect(content).toContain("not an AgentRun");
    expect(content).toContain("read-only");
  });

  it("exposes a stable bundled catalog entry", () => {
    expect(bundledSkillRecords().map((record) => record.skill.name)).toEqual([
      REVIEW_IN_PARALLEL_SKILL_NAME,
      WRITING_WORKFLOWS_SKILL_NAME,
    ]);
  });

  it("ships the writing-workflows skill with instructions for Projects with a folder", () => {
    const record = writingWorkflowsSkillRecord();
    expect(record.skill.name).toBe("writing-workflows");
    expect(record.description).toContain("a Project with a folder");
    expect(record.skill.sourceKind).toBe("bundled");
    expect(record.source).toEqual({ kind: "bundled", sourceRef: "app:writing-workflows" });
    expect(record.effectiveState).toEqual({ kind: "effective" });
    expect(record.instructions).toBe(writingWorkflowsSkillContent());
    expect(record.contentBytes).toBe(new TextEncoder().encode(record.instructions).byteLength);
    expect(writingWorkflowsSkillContent()).toContain("modes: work, code");
  });

  it("finds a bundled skill's text by its name and no other", () => {
    expect(bundledSkillContent("writing-workflows")).toBe(writingWorkflowsSkillContent());
    expect(bundledSkillContent("review-in-parallel")).toBe(reviewInParallelSkillContent());
    expect(bundledSkillContent("not-bundled")).toBeUndefined();
  });

  it("matches each browser-safe copy and content digest to the bundled skill", () => {
    expect(reviewInParallelSkillContent()).toBe(skillFile("review-in-parallel"));
    expect(writingWorkflowsSkillContent()).toBe(skillFile("writing-workflows"));
    expect(reviewInParallelSkillRecord().skill.digest).toBe(
      `sha256:${createHash("sha256").update(skillFile("review-in-parallel")).digest("hex")}`,
    );
    expect(writingWorkflowsSkillRecord().skill.digest).toBe(
      `sha256:${createHash("sha256").update(skillFile("writing-workflows")).digest("hex")}`,
    );
  });

  it("holds the workflow-api.d.ts its recipes reference, verbatim", () => {
    const content = writingWorkflowsSkillContent();
    expect(content).toContain(`\`\`\`ts\n${WRITING_WORKFLOWS_API_DTS}\`\`\``);
    const recipes = [
      ...content.matchAll(/^File: \.octant\/workflows\/([a-z0-9-]+)\.ts\n\n```ts\n([\s\S]*?)```/gm),
    ];
    expect(recipes.map((recipe) => recipe[1])).toEqual([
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
    for (const recipe of recipes) {
      expect(recipe[2]).toMatch(/^\/\/\/ <reference path="\.\/workflow-api\.d\.ts" \/>\n/);
    }
  });
});
