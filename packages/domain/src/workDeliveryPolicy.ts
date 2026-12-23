/** Historical manual marks remain readable and reversible. */
export type WorkDeliverySatisfaction = "pending" | "done";

export interface WorkDeliverySatisfactionInput {
  /** A person marked the Work thread Done. */
  readonly completionConfirmed: boolean;
}

export function evaluateWorkDeliverySatisfaction(
  input: WorkDeliverySatisfactionInput,
): WorkDeliverySatisfaction {
  return input.completionConfirmed ? "done" : "pending";
}
