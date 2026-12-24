import type { MobileCodeCheckoutFields } from "@octant/client-runtime";

export function validateCodeCheckoutFields(fields: MobileCodeCheckoutFields): string | undefined {
  for (const [value, label, limit] of [
    [fields.branchIntent, "Branch", 255],
    [fields.remoteName, "Remote name", 255],
    [fields.proposedBaseRepository, "Base repository", 512],
    [fields.proposedBaseBranch, "Base branch", 255],
  ] as const) {
    if (value.trim().length === 0) return `${label} is required.`;
    if (value.trim() !== value) return `Remove spaces around the ${label.toLowerCase()}.`;
    if (value.length > limit) return `${label} must be ${String(limit)} characters or fewer.`;
  }
  return undefined;
}
