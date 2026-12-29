import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";

/** Only display names and navigation the thread already permits. */
export interface ThreadRoutineScope {
  readonly computer?: string | undefined;
  readonly project?: string | undefined;
  readonly thread: string;
  readonly coordinator: boolean;
  readonly watchingOnly: boolean;
  readonly actsAsHostPerson: boolean;
  readonly connected: boolean;
  readonly onRefresh: () => void;
  readonly onDetails: () => void;
  readonly onCoordinator?: (() => void) | undefined;
}

export function routineScopeLabel(scope: ThreadRoutineScope): string {
  return [scope.project, scope.computer, scope.thread]
    .filter((part): part is string => !!part)
    .map((part) => formatScreenshotSafeLabel(part))
    .join(" · ");
}
