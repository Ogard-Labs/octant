import type { UsageDashboardClient, UsageQueryFilter } from "@octant/client-runtime";
import type { SpendCeilingClient } from "@octant/client-runtime/spend-ceiling-client";
import type { ProviderInstanceId, SpendCeilingThreadType } from "@octant/contracts";
import {
  ThreadSpendCeiling,
  ThreadUsagePanel,
  useThreadSpendCeiling,
} from "../usage/ThreadUsagePanel";
import { EnvironmentContextSection } from "./EnvironmentContextSection";
import { EnvironmentPlanRows } from "./EnvironmentPlanRows";

/** What the mode's Environment knows of the thread's usage. */
export interface EnvironmentUsageSource {
  readonly subjectType: SpendCeilingThreadType;
  readonly subjectId: string;
  readonly projectId?: string | undefined;
  /** The account the thread runs on, whose plan the first rows show. */
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  readonly usageDashboardClient?: UsageDashboardClient | undefined;
  readonly spendCeilingClient?: SpendCeilingClient | undefined;
  /** Whether the spend ceiling's row shows when no ceiling is set. */
  readonly spendCeilingShown?: boolean | undefined;
  readonly onOpenUsageDashboard?: ((filter: UsageQueryFilter) => void) | undefined;
}

/**
 * Environment's last part: what is left of the account's plan, then the
 * context window, which opens to what this thread has used and its ceiling. A
 * ceiling that refused a turn is why the thread stopped, so it stands in view
 * under the context row instead of inside it.
 */
export function EnvironmentUsage(props: {
  readonly source: EnvironmentUsageSource;
  /** The thread as the context meter names it; see {@link EnvironmentContextSection}. */
  readonly contextSubjectKey?: string | undefined;
}) {
  const { source } = props;
  const ceiling = useThreadSpendCeiling({
    client: source.spendCeilingClient,
    subjectId: source.subjectId,
    subjectType: source.subjectType,
    projectId: source.projectId,
  });
  const spendCeiling =
    ceiling === undefined ? null : (
      <ThreadSpendCeiling
        ceiling={ceiling}
        key={`${source.subjectType}:${source.subjectId}`}
        shown={source.spendCeilingShown === true}
      />
    );
  const refused = ceiling?.snapshot?.refusal !== undefined;
  const reported = source.usageDashboardClient !== undefined || ceiling !== undefined;
  return (
    <>
      <EnvironmentPlanRows providerInstanceId={source.providerInstanceId} />
      <EnvironmentContextSection
        {...(props.contextSubjectKey === undefined ? {} : { subjectKey: props.contextSubjectKey })}
      >
        {!reported ? undefined : (
          <>
            <ThreadUsagePanel
              client={source.usageDashboardClient}
              subjectId={source.subjectId}
              subjectType={source.subjectType}
              {...(source.onOpenUsageDashboard === undefined
                ? {}
                : { onOpenUsageDashboard: source.onOpenUsageDashboard })}
            />
            {refused ? null : spendCeiling}
          </>
        )}
      </EnvironmentContextSection>
      {refused ? spendCeiling : null}
    </>
  );
}
