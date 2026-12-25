import type { SettingsDeepLink, SettingsSettingId } from "@octant/contracts";
import { useEffect, useRef, useState } from "react";
import type { SettingsViewProps } from "../shell/SettingsView";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import {
  changedLimits,
  LimitLine,
  limitDefaultsPatch,
  OctantLimitsSettings,
  type ChangedLimit,
} from "./OctantLimitsSettings";
import { SettingRow, SettingsSection, SettingsState } from "./primitives";
import { settingId } from "./registry";
import { DEFAULT_AGENTS_AT_ONCE, useAgentsAtOnce, type AgentsAtOnce } from "./useAgentsAtOnce";

const AGENTS_AT_ONCE_ID = "resource-maxAgents";

function changedAgents(agents: AgentsAtOnce): ReadonlyArray<ChangedLimit> {
  return agents.kind === "ready" && agents.value !== DEFAULT_AGENTS_AT_ONCE
    ? [
        {
          id: AGENTS_AT_ONCE_ID,
          label: "Agents at once",
          now: String(agents.value),
          atStart: String(DEFAULT_AGENTS_AT_ONCE),
        },
      ]
    : [];
}

/** The page's first line. It never vouches for a limit that has not been read. */
function summaryOf(changed: number, agents: AgentsAtOnce): string {
  if (changed > 0) return `${String(changed)} changed`;
  if (agents.kind === "loading") return "Reading the limits…";
  if (agents.kind === "failed") return "The limits that could be read are at their defaults";
  return "All limits are at their defaults";
}

/**
 * Settings › Limits: what has been changed, then the two limits people come
 * for (agents at once, and what may be spent), then every other bound on
 * unattended work, a line each.
 */
export function LimitsSettingsPage(props: {
  readonly view: Pick<
    SettingsViewProps,
    "agentRunSettingsClient" | "onSettingsChange" | "settings"
  >;
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly onApplyDeepLink: (link: SettingsDeepLink) => void;
}) {
  const { focusedSetting, view } = props;
  const agents = useAgentsAtOnce(view.agentRunSettingsClient);
  const changed = [...changedAgents(agents), ...changedLimits(view.settings)];
  // What Show changed lists is fixed when it is pressed, so a row does not
  // leave from under the pointer the moment its number passes the default.
  const [shown, setShown] = useState<ReadonlySet<string>>();
  const [resetting, setResetting] = useState(false);
  const resetButton = useRef<HTMLButtonElement>(null);
  // A link names one limit, which the narrowed page may not show.
  useEffect(() => {
    if (focusedSetting !== undefined) setShown(undefined);
  }, [focusedSetting]);

  const reset = () => {
    const patch = limitDefaultsPatch(view.settings);
    if (Object.keys(patch).length > 0) void view.onSettingsChange(patch);
    if (agents.kind === "ready" && agents.value !== DEFAULT_AGENTS_AT_ONCE) {
      agents.set(DEFAULT_AGENTS_AT_ONCE);
    }
    setResetting(false);
    setShown(undefined);
  };

  return (
    <div className="settings-section-stack" id="settings-limits">
      <SettingsSection title="Changed limits">
        <div className="setgroup">
          <SettingRow
            accessibleLabel="Changed limits"
            description={
              changed.length === 0
                ? "A limit you change on this page is counted here, with the number Octant starts with beside it."
                : "Each has the number Octant starts with beside it."
            }
            label={summaryOf(changed.length, agents)}
            scope="host"
            settingId="limits-changed"
          >
            {changed.length === 0 && shown === undefined ? null : (
              <div className="host-settings__controls">
                <OctantButton
                  onClick={() =>
                    setShown(
                      shown === undefined ? new Set(changed.map((limit) => limit.id)) : undefined,
                    )
                  }
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {shown === undefined ? "Show changed" : "Show all"}
                </OctantButton>
                <OctantButton
                  aria-haspopup="dialog"
                  aria-label="Reset the changed limits"
                  disabled={changed.length === 0}
                  onClick={() => setResetting(true)}
                  ref={resetButton}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Reset
                </OctantButton>
              </div>
            )}
          </SettingRow>
        </div>
      </SettingsSection>
      {shown !== undefined && !shown.has(AGENTS_AT_ONCE_ID) ? null : (
        <AgentsAndSpending
          agents={agents}
          focusedSetting={focusedSetting}
          onOpenUsage={() =>
            props.onApplyDeepLink({ section: "usage", setting: settingId("spend-ceiling-shown") })
          }
          spending={shown === undefined}
        />
      )}
      <OctantLimitsSettings
        focusedSetting={focusedSetting}
        onSettingsChange={view.onSettingsChange}
        settings={view.settings}
        shown={shown}
      />
      <OctantDialogPresence>
        {resetting ? (
          <OctantConfirmDialog
            confirmLabel="Reset"
            details={
              <ul className="limits-reset">
                {changed.map((limit) => (
                  <li key={limit.id}>
                    {limit.label}: {limit.now} to {limit.atStart}
                  </li>
                ))}
              </ul>
            }
            onCancel={() => setResetting(false)}
            onConfirm={reset}
            restoreFocus={resetButton}
            title={
              changed.length === 1
                ? "Reset this limit to its default?"
                : `Reset ${String(changed.length)} limits to their defaults?`
            }
          >
            Limits you set on one thread, Project or coordinator stay as they are.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

function AgentsAndSpending(props: {
  readonly agents: AgentsAtOnce;
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly onOpenUsage: () => void;
  /** The spend ceiling is no number of this page's, so Show changed leaves it out. */
  readonly spending: boolean;
}) {
  const { agents } = props;
  return (
    <SettingsSection title="Agents and spending">
      <div className="setgroup">
        {agents.kind === "absent" ? null : (
          <LimitLine
            description="The most agents Octant runs at once on this computer, across every Project."
            focusedSetting={props.focusedSetting}
            id={AGENTS_AT_ONCE_ID}
            label="Agents at once"
            more="It can run fewer: Orchestration has a limit of its own for one thread and for Octant, and a busy computer holds new agents back while Automatic limits is on in This computer."
            startsAt={
              agents.kind === "ready" && agents.value !== DEFAULT_AGENTS_AT_ONCE
                ? String(DEFAULT_AGENTS_AT_ONCE)
                : undefined
            }
          >
            {agents.kind === "ready" ? (
              <OctantNumberStepper
                field
                label="Agents at once"
                max={16}
                min={1}
                onChange={agents.set}
                saved
                value={agents.value}
              />
            ) : agents.kind === "loading" ? (
              <span className="oct-meta">Reading…</span>
            ) : (
              <>
                <span className="oct-meta">Could not be read</span>
                <OctantButton onClick={agents.retry} size="sm" type="button" variant="secondary">
                  Retry
                </OctantButton>
              </>
            )}
          </LimitLine>
        )}
        {props.spending ? (
          <LimitLine
            description="A ceiling on tokens, turns, run time or money belongs to one thread or one Project; there is none for the whole computer."
            focusedSetting={props.focusedSetting}
            id="limits-spend-ceiling"
            label="Spend ceiling"
            meta="Set on a thread or a Project"
            more="Show spend ceiling in Usage puts its row on every thread and Project."
          >
            <OctantButton onClick={props.onOpenUsage} size="sm" type="button" variant="secondary">
              Open Usage
            </OctantButton>
          </LimitLine>
        ) : null}
      </div>
      {agents.kind === "ready" && agents.problem !== undefined ? (
        <SettingsState kind="error">{agents.problem}</SettingsState>
      ) : null}
    </SettingsSection>
  );
}
