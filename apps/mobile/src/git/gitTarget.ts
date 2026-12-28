import type { MobilePushTarget } from "@octant/client-runtime";
import type { CodeOperationCommand, ThreadWithCheckout } from "@octant/contracts";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { t } from "../language/translate";

export function gitTarget(
  thread: ThreadWithCheckout,
  branch: string | undefined,
  oid: string | undefined,
  to?: string,
) {
  const repository = formatScreenshotSafeLabel(thread.deliveryTarget.proposedBaseRepository);
  const from = branch === undefined ? t("Detached HEAD") : formatScreenshotSafeLabel(branch);
  return [repository, from, oid?.slice(0, 7), to ? "→ " + formatScreenshotSafeLabel(to) : undefined]
    .filter(Boolean)
    .join(" · ");
}
export function pushTarget(thread: ThreadWithCheckout, target: MobilePushTarget) {
  const repo = target.repository
    ? formatScreenshotSafeLabel(target.repository)
    : formatScreenshotSafeLabel(thread.deliveryTarget.proposedBaseRepository);
  return [
    repo,
    formatScreenshotSafeLabel(target.branch),
    target.headOid.slice(0, 7),
    target.remote,
  ].join(" · ");
}

/** Repeat the on-screen scope beside the host's actual approval text.
 * This context is local and never changes the operation or its approval. */
export function confirmGit(
  confirm:
    | ((command: CodeOperationCommand, scope?: string) => Promise<string | undefined>)
    | undefined,
  scope: string,
) {
  return confirm === undefined
    ? {}
    : { confirmOperation: (command: CodeOperationCommand) => confirm(command, scope) };
}
