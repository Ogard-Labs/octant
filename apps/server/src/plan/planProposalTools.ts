import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeProviderProposedPlan,
  decodeThreadPlanId,
  decodeThreadPlanRevisionId,
  decodeThreadPlanStepId,
  MAX_PROVIDER_PLAN_CHARACTERS,
  MAX_THREAD_PLAN_STEPS,
  type ProviderExecutionPolicy,
  type ProviderProposedPlan,
  type ThreadPlanId,
  type ThreadPlanRevisionId,
} from "@octant/contracts";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import type {
  PlatformPlanProposalHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  builtinPlanProposalToolPlugin,
  composeBuiltinPlatformToolSet,
  PROPOSE_PLAN_TOOL_DEFINITION,
  PROPOSE_PLAN_TOOL_NAME,
} from "@octant/plugin-host/platform-tools";
import { redactHostSecrets } from "../process/secretRedaction";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { PlanServiceError, type PlanService } from "./planService";

export { PROPOSE_PLAN_TOOL_DEFINITION, PROPOSE_PLAN_TOOL_NAME };

const MAX_PLAN_SUMMARY_CHARACTERS = 2_048;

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

export interface PlanProposalHostPortOptions {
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

export interface PlanProposalToolOptions extends PlanProposalHostPortOptions {
  readonly mode?: FolderBoundRoute;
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

function renderSanitizedProposedPlan(sanitized: ProviderProposedPlan, summary?: string): string {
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
  return lines.join("\n").trim();
}

export type FormattedProviderPlanResult =
  | { readonly status: "ok"; readonly text: string }
  | {
      readonly status: "too-large";
      readonly length: number;
      readonly maxLength: number;
      readonly message: string;
    };

/**
 * Formats a structured plan into plain, secret-redacted text for the Approve
 * plan card without truncating steps. Rejects proposals whose complete
 * formatted representation exceeds `MAX_PROVIDER_PLAN_CHARACTERS` so the
 * person never approves hidden steps.
 */
export function formatProviderProposedPlanChecked(
  plan: ProviderProposedPlan,
  summary?: string,
): FormattedProviderPlanResult {
  const formatted = renderSanitizedProposedPlan(sanitizeProposedPlan(plan), summary);
  if (formatted.length > MAX_PROVIDER_PLAN_CHARACTERS) {
    return {
      status: "too-large",
      length: formatted.length,
      maxLength: MAX_PROVIDER_PLAN_CHARACTERS,
      message: `The formatted plan is ${String(formatted.length)} characters, which exceeds the ${String(MAX_PROVIDER_PLAN_CHARACTERS)}-character review limit. Shorten the plan title, summary, or step rationales and propose it again.`,
    };
  }
  return { status: "ok", text: formatted };
}

/**
 * Formats a structured plan into plain, secret-redacted text without dropping
 * steps. Callers that record or open an approval card validate bounds through
 * {@link formatProviderProposedPlanChecked} first.
 */
export function formatProviderProposedPlan(plan: ProviderProposedPlan, summary?: string): string {
  return renderSanitizedProposedPlan(sanitizeProposedPlan(plan), summary);
}

/**
 * Records a provider's structured proposal into the thread's durable ThreadPlan
 * as `proposed` (proposing when no active plan exists, revising otherwise). It
 * validates the full formatted review size before writing anything and never
 * approves the plan: approval happens only when the person accepts the card.
 */
export async function recordProviderProposedThreadPlan(
  planService: Pick<PlanService, "read" | "execute">,
  input: {
    readonly threadId: string;
    readonly plan: ProviderProposedPlan;
    readonly summary?: string;
    readonly uuid: () => string;
  },
): Promise<
  | {
      readonly status: "recorded";
      readonly planRef: RecordedThreadPlanRef;
      readonly formattedPlan: string;
    }
  | { readonly status: "failed"; readonly message: string }
> {
  let sanitized: ProviderProposedPlan;
  try {
    sanitized = sanitizeProposedPlan(input.plan);
  } catch {
    return { status: "failed", message: "The proposed plan is invalid." };
  }
  const formatted = formatProviderProposedPlanChecked(sanitized, input.summary);
  if (formatted.status === "too-large") {
    return { status: "failed", message: formatted.message };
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
      formattedPlan: formatted.text,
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

/**
 * Host-side capability adapter for `PlatformPlanProposalHostPort`.
 * Enforces Plan posture, unattended turn refusal, schema validation, secret
 * redaction, full review-size bounds, durable ThreadPlan recording, and the
 * Approve plan card on the server; built-in and third-party platform tools
 * access only this capability port.
 */
export function createPlanProposalHostPort(
  options: PlanProposalHostPortOptions,
): PlatformPlanProposalHostPort {
  return {
    propose: async (input, signal) => {
      if (options.isUnattended?.() === true) {
        return {
          status: "refused",
          message: "Unattended turns cannot ask the person to leave Plan.",
        };
      }
      if (options.readPosture() !== "plan") {
        return {
          status: "refused",
          message: "Plan proposals are only accepted while the thread has Plan access.",
        };
      }
      let summary: string | undefined;
      if (input.summary !== undefined) {
        const trimmed = input.summary.trim();
        if (trimmed.length > MAX_PLAN_SUMMARY_CHARACTERS) {
          return {
            status: "invalid",
            message: `Plan summary must be at most ${String(MAX_PLAN_SUMMARY_CHARACTERS)} characters.`,
          };
        }
        if (trimmed.length > 0) summary = trimmed;
      }
      let plan: ProviderProposedPlan;
      try {
        plan = decodeProviderProposedPlan({
          title: input.title,
          steps: input.steps,
        });
      } catch {
        return {
          status: "invalid",
          message: `Plan proposal requires a non-empty title and 1 to ${String(MAX_THREAD_PLAN_STEPS)} steps with non-empty titles.`,
        };
      }
      const recorded = await recordProviderProposedThreadPlan(options.planService, {
        threadId: options.threadId,
        plan,
        ...(summary === undefined ? {} : { summary }),
        uuid: options.uuid,
      });
      if (recorded.status === "failed") {
        return { status: "failed", message: recorded.message };
      }
      const outcome = await options.askPlanApproval(
        {
          title: sanitizePlanText(plan.title).slice(0, 512).trim(),
          formattedPlan: recorded.formattedPlan,
          planRef: recorded.planRef,
        },
        signal,
      );
      const planId = String(recorded.planRef.planId);
      const revisionId = String(recorded.planRef.revisionId);
      switch (outcome.status) {
        case "approved":
          return { status: "approved", planId, revisionId, nextLevel: outcome.nextLevel };
        case "changes-requested":
          return { status: "changes-requested", planId, revisionId, feedback: outcome.feedback };
        case "declined":
          return { status: "declined", planId, revisionId };
        case "cancelled":
          return { status: "cancelled", planId, revisionId };
        case "unavailable":
          return { status: "unavailable", planId, revisionId, message: outcome.message };
      }
    },
  };
}

/**
 * Plan-mode-only platform tool composed strictly through
 * `@octant/plugin-host/platform-tools` over `PlatformPlanProposalHostPort`.
 * Authority, persistence, and approval stay inside the host adapter.
 */
export function createPlanProposalTools(options: PlanProposalToolOptions): AppManagedToolSet {
  const port: PlatformToolHostPort = {
    turn: {
      mode: options.mode ?? THREAD_ROUTE.checkout,
      inPlan: () => options.readPosture() === "plan",
      fullAccess: () => options.readPosture() === "full-access",
      allowed: () => true,
    },
    planProposal: createPlanProposalHostPort(options),
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinPlanProposalToolPlugin],
    port,
  });
  return {
    definitions: set.definitions,
    execute: async ({ name, inputJson, signal }) => {
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return outcome.isError === true
        ? { result: outcome.result, isError: true }
        : { result: outcome.result };
    },
  };
}
