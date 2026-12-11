import {
  decodeProviderProposedPlan,
  decodeThreadPlanId,
  decodeThreadPlanRevisionId,
  decodeThreadPlanStepId,
  MAX_PROVIDER_PLAN_CHARACTERS,
  MAX_THREAD_PLAN_STEPS,
  type ProviderExecutionPolicy,
  type ProviderProposedPlan,
  type ProviderToolDefinition,
  type ThreadPlanId,
  type ThreadPlanRevisionId,
} from "@octant/contracts";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { redactHostSecrets } from "../process/secretRedaction";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { PlanServiceError, type PlanService } from "./planService";

export const PROPOSE_PLAN_TOOL_NAME = "octant_propose_plan";

const MAX_PLAN_SUMMARY_CHARACTERS = 2_048;

export const PROPOSE_PLAN_TOOL_DEFINITION: ProviderToolDefinition = {
  name: PROPOSE_PLAN_TOOL_NAME,
  description:
    "Propose a structured thread plan while in Plan mode and put it before the person for review and approval. The thread stays in Plan (read-only) until the person approves the plan; if they request changes, refine the plan and propose it again.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "steps"],
    properties: {
      title: {
        type: "string",
        description: "Short, clear title for the proposed plan (1 to 512 characters).",
      },
      summary: {
        type: "string",
        description: "Optional brief overview of the approach shown above the numbered steps.",
      },
      steps: {
        type: "array",
        minItems: 1,
        maxItems: MAX_THREAD_PLAN_STEPS,
        description: "Ordered steps the thread will carry out once the person approves the plan.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["title"],
          properties: {
            title: {
              type: "string",
              description: "Actionable step title (1 to 512 characters).",
            },
            rationale: {
              type: "string",
              description: "Optional brief explanation of why this step is needed.",
            },
          },
        },
      },
    },
  },
};

/** Identifies the exact proposed ThreadPlan revision shown on an approval card. */
export interface RecordedThreadPlanRef {
  readonly threadId: string;
  readonly planId: ThreadPlanId;
  readonly revisionId: ThreadPlanRevisionId;
  readonly expectedVersion: number;
}

export type PlanApprovalOutcome =
  | { readonly status: "approved"; readonly nextLevel: string }
  | { readonly status: "changes-requested"; readonly feedback: string }
  | { readonly status: "declined" }
  | { readonly status: "cancelled" }
  | { readonly status: "unavailable"; readonly message: string };

export interface PlanProposalToolOptions {
  readonly threadId: string;
  readonly readPosture: () => ProviderExecutionPolicy;
  readonly isUnattended?: () => boolean;
  readonly planService: Pick<PlanService, "read" | "execute">;
  readonly askPlanApproval: (
    request: {
      readonly title: string;
      readonly formattedPlan: string;
      readonly planRef: RecordedThreadPlanRef;
    },
    signal?: AbortSignal,
  ) => Promise<PlanApprovalOutcome>;
  readonly uuid: () => string;
}

function isPlanLayoutOrPrintable(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return (code >= 0x20 && code !== 0x7f) || code === 0x09 || code === 0x0a || code === 0x0d;
}

function sanitizePlanText(value: string): string {
  const redacted = redactSecretsAndPrivateKeys(redactHostSecrets(value));
  return Array.from(redacted, (character) => (isPlanLayoutOrPrintable(character) ? character : " "))
    .join("")
    .trim();
}

function sanitizeProposedPlan(plan: ProviderProposedPlan): ProviderProposedPlan {
  return decodeProviderProposedPlan({
    title: sanitizePlanText(plan.title).slice(0, 512).trim(),
    steps: plan.steps.map((step) => {
      const rationale =
        step.rationale === undefined
          ? undefined
          : sanitizePlanText(step.rationale).slice(0, 2_048).trim();
      return {
        title: sanitizePlanText(step.title).slice(0, 512).trim(),
        ...(rationale === undefined || rationale.length === 0 ? {} : { rationale }),
      };
    }),
  });
}

/**
 * Formats a structured plan into plain, secret-redacted text for the Approve
 * plan card. Bounded to `MAX_PROVIDER_PLAN_CHARACTERS` so the evidence and
 * Work request schemas always accept it.
 */
export function formatProviderProposedPlan(plan: ProviderProposedPlan, summary?: string): string {
  const sanitized = sanitizeProposedPlan(plan);
  const lines: string[] = [sanitized.title];
  if (summary !== undefined) {
    const cleanSummary = sanitizePlanText(summary).slice(0, MAX_PLAN_SUMMARY_CHARACTERS).trim();
    if (cleanSummary.length > 0) {
      lines.push("", cleanSummary);
    }
  }
  lines.push("");
  for (const [index, step] of sanitized.steps.entries()) {
    lines.push(`${String(index + 1)}. ${step.title}`);
    if (step.rationale !== undefined && step.rationale.length > 0) {
      lines.push(`   ${step.rationale}`);
    }
  }
  return lines.join("\n").slice(0, MAX_PROVIDER_PLAN_CHARACTERS).trim();
}

/**
 * Records a provider's structured proposal into the thread's durable ThreadPlan
 * as `proposed` (proposing when no active plan exists, revising otherwise). It
 * never approves the plan: approval happens only when the person accepts the
 * card.
 */
export async function recordProviderProposedThreadPlan(
  planService: Pick<PlanService, "read" | "execute">,
  input: {
    readonly threadId: string;
    readonly plan: ProviderProposedPlan;
    readonly uuid: () => string;
  },
): Promise<
  | { readonly status: "recorded"; readonly planRef: RecordedThreadPlanRef }
  | { readonly status: "failed"; readonly message: string }
> {
  let sanitized: ProviderProposedPlan;
  try {
    sanitized = sanitizeProposedPlan(input.plan);
  } catch {
    return { status: "failed", message: "The proposed plan is invalid." };
  }
  const current = planService.read(input.threadId);
  const revisionId = decodeThreadPlanRevisionId(input.uuid());
  const steps = sanitized.steps.map((step) => ({
    stepId: decodeThreadPlanStepId(input.uuid()),
    title: step.title,
    ...(step.rationale === undefined ? {} : { rationale: step.rationale }),
  }));
  const proposingNew = current.plan === null || current.plan.status === "withdrawn";
  const planId = proposingNew ? decodeThreadPlanId(input.uuid()) : current.plan.id;
  const expectedVersion = current.plan?.version ?? 0;
  try {
    const updated = await planService.execute(
      proposingNew
        ? {
            kind: "propose-thread-plan",
            threadId: input.threadId,
            expectedVersion,
            planId,
            revisionId,
            title: sanitized.title,
            steps,
          }
        : {
            kind: "revise-thread-plan",
            threadId: input.threadId,
            expectedVersion,
            planId,
            revisionId,
            title: sanitized.title,
            steps,
          },
    );
    return {
      status: "recorded",
      planRef: {
        threadId: input.threadId,
        planId: updated.plan.id,
        revisionId: updated.plan.revisionId,
        expectedVersion: updated.plan.version,
      },
    };
  } catch (error) {
    return {
      status: "failed",
      message:
        error instanceof PlanServiceError ? error.message : "Could not record proposed plan.",
    };
  }
}

/**
 * Checks that the exact proposed plan revision shown on the approval card is
 * still the thread's current proposed plan before the host leaves Plan.
 */
export function isRecordedThreadPlanCurrent(
  planService: Pick<PlanService, "read">,
  planRef: RecordedThreadPlanRef,
): { readonly status: "current" } | { readonly status: "refused"; readonly message: string } {
  const current = planService.read(planRef.threadId).plan;
  if (
    current === null ||
    String(current.id) !== String(planRef.planId) ||
    String(current.revisionId) !== String(planRef.revisionId) ||
    current.version !== planRef.expectedVersion ||
    current.status !== "proposed"
  ) {
    return {
      status: "refused",
      message:
        "The proposed plan changed or was withdrawn before approval. Propose the updated plan again.",
    };
  }
  return { status: "current" };
}

/** Approves the exact proposed ThreadPlan revision the person accepted on the card. */
export async function approveRecordedThreadPlan(
  planService: Pick<PlanService, "execute">,
  planRef: RecordedThreadPlanRef,
): Promise<
  { readonly status: "approved" } | { readonly status: "refused"; readonly message: string }
> {
  try {
    await planService.execute({
      kind: "approve-thread-plan",
      threadId: planRef.threadId,
      planId: planRef.planId,
      revisionId: planRef.revisionId,
      expectedVersion: planRef.expectedVersion,
    });
    return { status: "approved" };
  } catch (error) {
    return {
      status: "refused",
      message:
        error instanceof PlanServiceError
          ? error.message
          : "Could not approve the proposed plan revision.",
    };
  }
}

function parsePlanProposalInput(
  inputJson: string,
):
  | { readonly status: "ok"; readonly plan: ProviderProposedPlan; readonly summary?: string }
  | { readonly status: "invalid"; readonly message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(inputJson);
  } catch {
    return { status: "invalid", message: "Plan proposal input must be valid JSON." };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { status: "invalid", message: "Plan proposal input must be a JSON object." };
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "title" && key !== "steps" && key !== "summary") {
      return { status: "invalid", message: `Unknown plan proposal field "${key}".` };
    }
  }
  let summary: string | undefined;
  if (record.summary !== undefined) {
    if (typeof record.summary !== "string") {
      return { status: "invalid", message: "Plan summary must be a string." };
    }
    const trimmed = record.summary.trim();
    if (trimmed.length > MAX_PLAN_SUMMARY_CHARACTERS) {
      return {
        status: "invalid",
        message: `Plan summary must be at most ${String(MAX_PLAN_SUMMARY_CHARACTERS)} characters.`,
      };
    }
    if (trimmed.length > 0) summary = trimmed;
  }
  try {
    const plan = decodeProviderProposedPlan({
      title: record.title,
      steps: record.steps,
    });
    return summary === undefined ? { status: "ok", plan } : { status: "ok", plan, summary };
  } catch {
    return {
      status: "invalid",
      message: `Plan proposal requires a non-empty title and 1 to ${String(MAX_THREAD_PLAN_STEPS)} steps with non-empty titles.`,
    };
  }
}

/**
 * Plan-mode-only app-managed tool that lets any tool-capable provider submit a
 * structured plan to Octant's ThreadPlan and wait on the person's Approve plan
 * card. Authority is re-checked on every call: unattended turns and turns not
 * in Plan are refused, and leaving Plan only happens when the person approves
 * the card.
 */
export function createPlanProposalTools(options: PlanProposalToolOptions): AppManagedToolSet {
  return {
    definitions: [PROPOSE_PLAN_TOOL_DEFINITION],
    execute: async ({ name, inputJson, signal }) => {
      if (name !== PROPOSE_PLAN_TOOL_NAME) {
        return {
          isError: true,
          result: { status: "refused", message: `Unknown tool "${name}".` },
        };
      }
      if (options.isUnattended?.() === true) {
        return {
          isError: true,
          result: {
            status: "refused",
            message: "Unattended turns cannot ask the person to leave Plan.",
          },
        };
      }
      if (options.readPosture() !== "plan") {
        return {
          isError: true,
          result: {
            status: "refused",
            message: "Plan proposals are only accepted while the thread is in Plan mode.",
          },
        };
      }
      const parsed = parsePlanProposalInput(inputJson);
      if (parsed.status === "invalid") {
        return {
          isError: true,
          result: { status: "invalid", message: parsed.message },
        };
      }
      const recorded = await recordProviderProposedThreadPlan(options.planService, {
        threadId: options.threadId,
        plan: parsed.plan,
        uuid: options.uuid,
      });
      if (recorded.status === "failed") {
        return {
          isError: true,
          result: { status: "failed", message: recorded.message },
        };
      }
      const formattedPlan = formatProviderProposedPlan(parsed.plan, parsed.summary);
      const outcome = await options.askPlanApproval(
        {
          title: sanitizePlanText(parsed.plan.title).slice(0, 512).trim(),
          formattedPlan,
          planRef: recorded.planRef,
        },
        signal,
      );
      switch (outcome.status) {
        case "approved":
          return {
            result: {
              status: "approved",
              planId: String(recorded.planRef.planId),
              revisionId: String(recorded.planRef.revisionId),
              nextLevel: outcome.nextLevel,
              message: `The person approved the plan and moved the thread out of Plan to ${outcome.nextLevel}. This turn ends so the next turn can carry the plan out.`,
            },
          };
        case "changes-requested":
          return {
            result: {
              status: "changes-requested",
              planId: String(recorded.planRef.planId),
              revisionId: String(recorded.planRef.revisionId),
              feedback: outcome.feedback,
              message:
                "The person kept the thread in Plan and requested changes to the plan. Update your plan to address their feedback and propose it again.",
            },
          };
        case "declined":
          return {
            result: {
              status: "declined",
              planId: String(recorded.planRef.planId),
              revisionId: String(recorded.planRef.revisionId),
              message:
                "The person chose to keep planning. Stay in Plan mode, refine the plan with them, and propose it again when ready.",
            },
          };
        case "cancelled":
          return {
            result: {
              status: "cancelled",
              planId: String(recorded.planRef.planId),
              revisionId: String(recorded.planRef.revisionId),
              message: "The plan approval card was closed before it was answered.",
            },
          };
        case "unavailable":
          return {
            isError: true,
            result: {
              status: "unavailable",
              planId: String(recorded.planRef.planId),
              revisionId: String(recorded.planRef.revisionId),
              message: outcome.message,
            },
          };
      }
    },
  };
}
