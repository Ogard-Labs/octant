import type { CodeBoardCard, CodeThreadId, ThreadPlan } from "@octant/contracts";
import type { CodeBoardPlanProgressSource } from "./codeThreadBoardService";

export interface CodeBoardPlanReaderPort {
  read(threadId: string): { readonly plan: ThreadPlan | null };
}

/**
 * Adapts a durable plan-reader port to the Code board's step-completion count.
 * Reads the same per-thread state the Plan dock reads; no new subsystem, no new
 * write path.
 */
export function createCodeBoardPlanProgressSource(
  planService: CodeBoardPlanReaderPort,
): CodeBoardPlanProgressSource {
  return {
    read(threadId: CodeThreadId): CodeBoardCard["planProgress"] {
      const { plan } = planService.read(String(threadId));
      if (plan === null) return { kind: "none" };
      const steps = plan.steps.filter((step) => step.status !== "dropped");
      const done = steps.filter((step) => step.status === "done").length;
      return { kind: "present", done, total: steps.length };
    },
  };
}
