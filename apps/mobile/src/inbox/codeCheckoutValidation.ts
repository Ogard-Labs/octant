import type { MobileCodeCheckoutFields } from "@octant/client-runtime";
import { t, withinSentence } from "../language/translate";

export function validateCodeCheckoutFields(fields: MobileCodeCheckoutFields): string | undefined {
  for (const [value, label, limit] of [
    [fields.branchIntent, t("Branch"), 255],
    [fields.remoteName, t("Remote name"), 255],
    [fields.proposedBaseRepository, t("Base repository"), 512],
    [fields.proposedBaseBranch, t("Base branch"), 255],
  ] as const) {
    if (value.trim().length === 0) return t`${label} is required.`;
    if (value.trim() !== value) return t`Remove spaces around the ${withinSentence(label)}.`;
    if (value.length > limit) return t`${label} must be ${String(limit)} characters or fewer.`;
  }
  return undefined;
}
