import type {
  ExtensionContentDigest,
  ExtensionEffectiveState,
  ExtensionSource,
  ExtensionSourceReference,
  StandaloneSkillRecord,
} from "@octant/contracts/extensions";
import {
  REVIEW_IN_PARALLEL_SKILL_CONTENT,
  REVIEW_IN_PARALLEL_SKILL_DIGEST,
  WRITING_WORKFLOWS_API_DTS,
  WRITING_WORKFLOWS_SKILL_CONTENT,
  WRITING_WORKFLOWS_SKILL_DIGEST,
} from "./bundledSkillData";
import { sourceQualifiedSkillId } from "./model";

export const REVIEW_IN_PARALLEL_SKILL_NAME = "review-in-parallel";
const BUNDLED_SOURCE_REF = "app:review-in-parallel";

export { WRITING_WORKFLOWS_API_DTS };

export const WRITING_WORKFLOWS_SKILL_NAME = "writing-workflows";

const skillContent = REVIEW_IN_PARALLEL_SKILL_CONTENT;
const skillDigest = REVIEW_IN_PARALLEL_SKILL_DIGEST as ExtensionContentDigest;

const bundledSource: ExtensionSource = {
  kind: "bundled",
  sourceRef: BUNDLED_SOURCE_REF as ExtensionSourceReference,
};

const writingWorkflowsSource: ExtensionSource = {
  kind: "bundled",
  sourceRef: "app:writing-workflows" as ExtensionSourceReference,
};

const bundledEffectiveState: ExtensionEffectiveState = { kind: "effective" };

export function bundledSkillRecords(): ReadonlyArray<StandaloneSkillRecord> {
  return [reviewInParallelSkillRecord(), writingWorkflowsSkillRecord()];
}

export function reviewInParallelSkillRecord(): StandaloneSkillRecord {
  const skill = {
    qualifiedId: sourceQualifiedSkillId(bundledSource, REVIEW_IN_PARALLEL_SKILL_NAME, skillDigest),
    name: REVIEW_IN_PARALLEL_SKILL_NAME,
    sourceKind: bundledSource.kind,
    digest: skillDigest,
    available: true,
  };
  return {
    skill,
    source: bundledSource,
    displayName: "Review in parallel",
    description: "Fan out read-only parallel reviewers as independent linked threads.",
    provenance: { reviewed: true, reviewedAt: "2026-08-02T00:00:00.000Z" as never },
    contentBytes: new TextEncoder().encode(skillContent).byteLength,
    reviewed: true,
    desiredEnabled: true,
    effectiveState: bundledEffectiveState,
  };
}

export function reviewInParallelSkillContent(): string {
  return skillContent;
}

/**
 * Carries its text as `instructions`, so the harness skill tool loads it in
 * threads with folders and checkouts. The `modes` line is advisory. The
 * instructions can also be read in a thread without a folder.
 */
export function writingWorkflowsSkillRecord(): StandaloneSkillRecord {
  const digest = WRITING_WORKFLOWS_SKILL_DIGEST as ExtensionContentDigest;
  const skill = {
    qualifiedId: sourceQualifiedSkillId(
      writingWorkflowsSource,
      WRITING_WORKFLOWS_SKILL_NAME,
      digest,
    ),
    name: WRITING_WORKFLOWS_SKILL_NAME,
    sourceKind: writingWorkflowsSource.kind,
    digest,
    available: true,
  };
  return {
    skill,
    source: writingWorkflowsSource,
    displayName: "Writing workflows",
    description: "Write, check and hand over a scripted workflow file for a Project with a folder.",
    instructions: WRITING_WORKFLOWS_SKILL_CONTENT,
    provenance: { reviewed: true, reviewedAt: "2026-12-16T00:00:00.000Z" as never },
    contentBytes: new TextEncoder().encode(WRITING_WORKFLOWS_SKILL_CONTENT).byteLength,
    reviewed: true,
    desiredEnabled: true,
    effectiveState: bundledEffectiveState,
  };
}

export function writingWorkflowsSkillContent(): string {
  return WRITING_WORKFLOWS_SKILL_CONTENT;
}

/** The text of a bundled skill by its name, or undefined for a name nothing bundles. */
export function bundledSkillContent(name: string): string | undefined {
  if (name === REVIEW_IN_PARALLEL_SKILL_NAME) return reviewInParallelSkillContent();
  if (name === WRITING_WORKFLOWS_SKILL_NAME) return writingWorkflowsSkillContent();
  return undefined;
}
