import type { WorkRequest } from "@octant/contracts";
import { accessLevelName } from "@octant/domain/access-level-names";
import { t, tShared } from "../language/translate";

/**
 * What the phone shows for an agent's ask to plan first or to leave Plan with
 * a plan. Keep the full plan and name the resulting access once so the
 * person approves exactly the plan the agent wrote wherever they are.
 */
export interface LevelChangePresentation {
  readonly entering: boolean;
  readonly label: string;
  readonly summary: string;
  readonly plan?: string;
  readonly detail: string;
  readonly approveLabel: string;
  readonly keepLabel: string;
}

/** Undefined for any request that is not a pending level change. */
export function levelChangePresentation(request: WorkRequest): LevelChangePresentation | undefined {
  if (request.status !== "pending" || request.detail.kind !== "approval") return undefined;
  const change = request.detail.levelChange;
  if (change === undefined) return undefined;
  const summary = request.detail.description;
  if (change.to === "plan") {
    return {
      entering: true,
      label: t("Plan first"),
      summary,
      detail: t("This turn ends; the next one runs in Plan, read-only."),
      approveLabel: t("Switch to Plan"),
      keepLabel: t("Keep working"),
    };
  }
  const level = tShared(accessLevelName(change.to));
  return {
    entering: false,
    label: t("Approve the plan"),
    summary,
    ...(change.plan === undefined ? {} : { plan: change.plan }),
    detail: t`This turn ends; the next one runs at ${level}.`,
    approveLabel: t("Approve plan"),
    keepLabel: t("Keep planning"),
  };
}
