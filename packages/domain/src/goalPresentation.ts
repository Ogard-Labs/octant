import type { ThreadGoalBudget, ThreadGoalCriterion } from "@octant/contracts";

/** The three limits as a person types them; an empty field is no limit. */
export interface GoalBudgetDraft {
  readonly turns: string;
  readonly minutes: string;
  readonly tokens: string;
}

export const EMPTY_GOAL_BUDGET_DRAFT: GoalBudgetDraft = { turns: "", minutes: "", tokens: "" };

const MS_PER_MINUTE = 60_000;

/** The draft a stored budget opens as; minutes are shown rounded up. */
export function goalBudgetDraftFrom(budget: ThreadGoalBudget): GoalBudgetDraft {
  return {
    turns: budget.turnBudget === undefined ? "" : String(budget.turnBudget),
    minutes:
      budget.timeBudgetMs === undefined
        ? ""
        : String(Math.ceil(budget.timeBudgetMs / MS_PER_MINUTE)),
    tokens: budget.tokenBudget === undefined ? "" : String(budget.tokenBudget),
  };
}

type ParsedLimit =
  | { readonly kind: "none" }
  | { readonly kind: "set"; readonly value: number }
  | { readonly kind: "invalid" };

function parseLimit(text: string): ParsedLimit {
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "none" };
  if (!/^\d+$/.test(trimmed)) return { kind: "invalid" };
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value > 0 ? { kind: "set", value } : { kind: "invalid" };
}

/** What the budget row says: the limits that are set, or None, or that a field needs a fix. */
export function goalBudgetReading(draft: GoalBudgetDraft): string {
  const turns = parseLimit(draft.turns);
  const minutes = parseLimit(draft.minutes);
  const tokens = parseLimit(draft.tokens);
  if (turns.kind === "invalid" || minutes.kind === "invalid" || tokens.kind === "invalid") {
    return "Needs a fix";
  }
  const parts = [
    turns.kind === "set" ? `${turns.value.toLocaleString("en")} turns` : undefined,
    minutes.kind === "set" ? `${minutes.value.toLocaleString("en")} min` : undefined,
    tokens.kind === "set" ? `${tokens.value.toLocaleString("en")} tokens` : undefined,
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? "None" : parts.join(" · ");
}

/**
 * The budget a revision sends, replacing the goal's whole budget.
 *
 * An untouched draft sends nothing, so the host keeps the budget it holds: the
 * form's goal is re-read while it is open, and a budget another window or device
 * lowered meanwhile would otherwise be replaced by this form's stale copy under
 * the refreshed version, with no conflict reported. Minutes are shown rounded
 * up, so a time limit the person left as shown keeps its exact stored value.
 */
export function goalBudgetFromDraft(
  draft: GoalBudgetDraft,
  opened: ThreadGoalBudget,
):
  | { readonly kind: "unchanged" }
  | { readonly kind: "valid"; readonly budget: ThreadGoalBudget }
  | { readonly kind: "invalid" } {
  const turns = parseLimit(draft.turns);
  const minutes = parseLimit(draft.minutes);
  const tokens = parseLimit(draft.tokens);
  if (turns.kind === "invalid" || minutes.kind === "invalid" || tokens.kind === "invalid") {
    return { kind: "invalid" };
  }
  const shown = goalBudgetDraftFrom(opened);
  if (
    draft.turns === shown.turns &&
    draft.minutes === shown.minutes &&
    draft.tokens === shown.tokens
  ) {
    return { kind: "unchanged" };
  }
  const timeUnchanged = opened.timeBudgetMs !== undefined && draft.minutes === shown.minutes;
  const timeBudgetMs =
    minutes.kind === "none"
      ? undefined
      : timeUnchanged
        ? opened.timeBudgetMs
        : minutes.value * MS_PER_MINUTE;
  return {
    kind: "valid",
    budget: {
      ...(turns.kind === "set" ? { turnBudget: turns.value } : {}),
      ...(timeBudgetMs === undefined ? {} : { timeBudgetMs }),
      ...(tokens.kind === "set" ? { tokenBudget: tokens.value } : {}),
    },
  };
}

/** "1 of 3 met", the count a collapsed row can state without opening. */
export function goalCriteriaSummary(criteria: ReadonlyArray<ThreadGoalCriterion>): string {
  const met = criteria.filter((criterion) => criterion.status === "met").length;
  return `${String(met)} of ${String(criteria.length)} met`;
}
