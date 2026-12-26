import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import {
  MEMBER_REMOVAL_STEPS,
  MEMBER_UPDATE_MAX_WAIT_MINUTES,
  MEMBER_UPDATE_STEPS,
  type MemberBuildDownload,
  type MemberInstallRefusalReason,
  type MemberInstallResult,
  type MemberRemovalPlan,
  type MemberRemovalProgress,
  type MemberRemovalStep,
  type MemberUpdateDrain,
  type MemberUpdateDrainKind,
  type MemberUpdateFailure,
  type MemberUpdatePlan,
  type MemberUpdateProgress,
  type MemberUpdateStep,
  type ShieldServer,
} from "@octant/contracts/shield-servers";
import { useEffect, useId, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { MemberBuildDownloadStatus } from "./MemberBuildDownloadStatus";
import { MaskedMemberPlan } from "./MemberInstallSheet";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";

export const MEMBER_UPDATE_ACTION = "Update";
export const MEMBER_REMOVAL_ACTION = "Remove Octant";

type StepRunState = "waiting" | "running" | "succeeded" | "failed" | "not-run";

const STATE_LABELS: Readonly<Record<StepRunState, string>> = {
  waiting: "Waiting",
  running: "Running…",
  succeeded: "Done",
  failed: "Failed",
  "not-run": "Not run",
};

/** How often a sheet reads its running steps. */
const PROGRESS_POLL_MS = 1_000;

/** How long an update waits for running work unless the person picks another bound. */
const DEFAULT_WAIT_MINUTES = 10;

/** Why the swapped build was rolled back, as the sheet says it. */
const ROLLBACK_REASONS: Readonly<Record<MemberUpdateFailure, string>> = {
  "server-unreachable": "the server could not be reached",
  "digest-mismatch": "the copy did not match the build checked here",
  "build-mismatch": "what arrived was not the build checked here",
  "command-failed": "the update did not apply",
  "timed-out": "a step did not finish in time",
  "recovery-required": "its store needs restoring",
  "rollback-unsafe": "its store was migrated",
  "health-check-failed": "it did not pass its health check",
  "hello-unproven": "its hello was not signed by its own key",
  "version-mismatch": "its hello named another version",
  "protocol-not-covered": "its protocol range does not cover this computer",
};

type Sheet<Plan, Progress> =
  | { readonly kind: "reading" }
  | { readonly kind: "plan"; readonly plan: Plan }
  | {
      readonly kind: "refused";
      readonly reason: MemberInstallRefusalReason;
      readonly message: string;
    }
  | { readonly kind: "progress"; readonly progress: Progress }
  | { readonly kind: "download"; readonly download: MemberBuildDownload };

interface MemberSheetProps {
  readonly server: ShieldServer;
  readonly maskedServerLabel?: string | undefined;
  readonly client: Pick<ShieldServersClient, "memberInstall">;
  readonly onClose: () => void;
}

/**
 * Reads the plan once, then a running progress every second until it stops.
 * `pick` turns an answer into the sheet's next state, or nothing for an
 * answer this sheet does not show. `readAgain` reads the plan again, once a
 * build downloaded for the server is ready.
 */
function useMemberSheet<Plan, Progress extends { readonly state: string }>(input: {
  readonly client: Pick<ShieldServersClient, "memberInstall">;
  readonly prepare: Parameters<ShieldServersClient["memberInstall"]>[0];
  readonly read: (progress: Progress) => Parameters<ShieldServersClient["memberInstall"]>[0];
  readonly pick: (result: MemberInstallResult) => Sheet<Plan, Progress> | undefined;
  readonly failure: string;
}) {
  const { client, prepare, read, pick, failure } = input;
  const [state, setState] = useState<Sheet<Plan, Progress>>({ kind: "reading" });
  const [attempt, setAttempt] = useState(0);
  const prepareKey = JSON.stringify(prepare);

  useEffect(() => {
    let current = true;
    // Closing the sheet ends its prepare request, so the host starts no
    // download for a sheet that is gone.
    const request = new AbortController();
    client.memberInstall(prepare, request.signal).then(
      (result) => {
        const next = pick(result);
        if (current && next !== undefined) setState(next);
      },
      () => {
        if (current) setState({ kind: "refused", reason: "unavailable", message: failure });
      },
    );
    return () => {
      current = false;
      request.abort();
    };
    // The prepare command is read by its contents; a new object each render is the same read.
  }, [attempt, client.memberInstall, prepareKey]);

  const running = state.kind === "progress" && state.progress.state === "running";
  useEffect(() => {
    if (!running || state.kind !== "progress") return;
    // Polls until the operation leaves "running". A failed read (a paired
    // device briefly offline) schedules the next one instead of leaving the
    // sheet on its running steps; a refusal is terminal and is shown.
    const command = read(state.progress);
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => {
      timer = setTimeout(() => {
        client.memberInstall(command).then(
          (result) => {
            if (!current) return;
            const next = pick(result);
            if (next?.kind === "refused") {
              setState(next);
            } else if (next?.kind === "progress") {
              setState(next);
              if (next.progress.state === "running") poll();
            } else {
              poll();
            }
          },
          () => {
            if (current) poll();
          },
        );
      }, PROGRESS_POLL_MS);
    };
    poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // `read` and `pick` are rebuilt each render and say the same thing; the
    // operation's id, read once when it starts running, drives the poll.
  }, [client.memberInstall, running]);

  const readAgain = () => setAttempt((count) => count + 1);
  return [state, setState, readAgain] as const;
}

function StepList<Step extends string>(props: {
  readonly labels: Readonly<Record<Step, string>>;
  readonly steps: ReadonlyArray<{
    readonly step: Step;
    readonly state?: StepRunState | undefined;
    readonly message?: string | undefined;
  }>;
}) {
  const display = useSettingsDisplay();
  return (
    <ol aria-label="Steps" className="member-install__steps">
      {props.steps.map((step) => (
        <li data-state={step.state} key={step.step}>
          <span className="member-install__step-name">{props.labels[step.step]}</span>
          {step.state === undefined ? null : (
            <span className="member-install__step-state">{STATE_LABELS[step.state]}</span>
          )}
          {step.message === undefined || display.enabled ? null : (
            <span className="member-install__step-message">{step.message}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

function Refusal(props: { readonly message: string; readonly onClose: () => void }) {
  const display = useSettingsDisplay();
  return (
    <>
      <OctantAlert tone="danger">
        {display.enabled ? "Octant could not complete the server request." : props.message}
      </OctantAlert>
      <OctantDialogFooter>
        <OctantButton onClick={props.onClose} type="button" variant="outline">
          Close
        </OctantButton>
      </OctantDialogFooter>
    </>
  );
}

function updateStepLabels(from: string, to: string): Readonly<Record<MemberUpdateStep, string>> {
  return {
    copy: "Copy the build",
    verify: "Verify it on the server",
    drain: "Drain running turns",
    swap: `Swap to ${to}`,
    confirm: "Confirm its signed hello",
    "roll-back": `Roll back to ${from}`,
  };
}

function minutesText(minutes: number): string {
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

/**
 * Update: one sheet that states, before anything runs, which signed build
 * replaces which, how running turns stop (waiting up to a bound the person
 * picks, or stopping now), and what makes Octant roll the member back, then
 * shows each step as it runs. The host checks the person, the build and the
 * member's hello itself.
 */
export function MemberUpdateSheet(props: MemberSheetProps) {
  const { server, client } = props;
  const display = useSettingsDisplay();
  const serverName = display.enabled ? (props.maskedServerLabel ?? "Server") : server.alias;
  const title = `Update Octant on ${serverName}`;
  const titleId = useId();
  const [confirming, setConfirming] = useState(false);
  const [drainKind, setDrainKind] = useState<MemberUpdateDrainKind>("wait");
  const [waitMinutes, setWaitMinutes] = useState(DEFAULT_WAIT_MINUTES);
  const [state, setState, readAgain] = useMemberSheet<MemberUpdatePlan, MemberUpdateProgress>({
    client,
    prepare: { kind: "prepare-member-update", serverId: server.serverId },
    read: (progress) => ({ kind: "read-member-update", updateId: progress.updateId }),
    pick: (result) =>
      result.kind === "member-update-plan"
        ? { kind: "plan", plan: result.plan }
        : result.kind === "member-update-progress"
          ? { kind: "progress", progress: result.progress }
          : result.kind === "member-build-download"
            ? { kind: "download", download: result.download }
            : result.kind === "member-install-refused"
              ? { kind: "refused", reason: result.reason, message: result.message }
              : undefined,
    failure: "Octant could not read the server. Try again.",
  });
  // The confirmed plan's versions stay known while the steps run, for their labels.
  const [versions, setVersions] = useState<{ readonly from: string; readonly to: string }>();
  const labels =
    state.kind === "plan"
      ? updateStepLabels(state.plan.fromVersion, state.plan.toVersion)
      : updateStepLabels(
          display.text(versions?.from ?? "the previous version"),
          display.text(versions?.to ?? "it"),
        );

  async function confirm(plan: MemberUpdatePlan) {
    setConfirming(true);
    setVersions({ from: plan.fromVersion, to: plan.toVersion });
    const drain: MemberUpdateDrain =
      drainKind === "wait" && plan.drains.includes("wait")
        ? { kind: "wait", minutes: waitMinutes }
        : { kind: "stop-now" };
    try {
      const result = await client.memberInstall({
        kind: "confirm-member-update",
        planId: plan.planId,
        drain,
      });
      if (result.kind === "member-update-progress") {
        setState({ kind: "progress", progress: result.progress });
      } else if (result.kind === "member-install-refused") {
        setState({ kind: "refused", reason: result.reason, message: result.message });
      }
    } catch {
      setState({
        kind: "refused",
        reason: "unavailable",
        message: "Octant could not start the update. Nothing ran.",
      });
    } finally {
      setConfirming(false);
    }
  }

  return (
    <OctantDialog
      className="member-install__dialog"
      label={title}
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader title={title} titleId={titleId} />
      {state.kind === "reading" ? (
        <p className="member-install__note" role="status">
          Reading {serverName} over SSH…
        </p>
      ) : null}
      {state.kind === "download" ? (
        <>
          <MemberBuildDownloadStatus
            client={client}
            download={state.download}
            key={state.download.downloadId}
            onReady={readAgain}
          />
          <OctantDialogFooter>
            <OctantButton onClick={props.onClose} type="button" variant="outline">
              Close
            </OctantButton>
          </OctantDialogFooter>
        </>
      ) : null}
      {state.kind === "refused" ? (
        <Refusal message={state.message} onClose={props.onClose} />
      ) : null}
      {state.kind === "plan" && display.enabled ? (
        <MaskedMemberPlan onClose={props.onClose} />
      ) : null}
      {state.kind === "plan" && !display.enabled ? (
        <>
          <dl aria-label="What the update will do" className="member-install__facts">
            <dt>Server</dt>
            <dd>
              {state.plan.user}@{state.plan.alias}
            </dd>
            <dt>Octant</dt>
            <dd>
              From {state.plan.fromVersion} to {state.plan.toVersion}, from the {state.plan.ring}{" "}
              release. Its release signature and every file's digest were checked on this computer,
              and the server checks the signature again before swapping.
            </dd>
            <dt>Running turns</dt>
            <dd>
              <OctantRadioGroup
                aria-label="Before the swap"
                className="member-update__drains"
                onValueChange={setDrainKind}
                value={drainKind}
              >
                {state.plan.drains.map((kind) => (
                  <OctantRadioGroupItem
                    key={kind}
                    value={kind}
                    variant={drainKind === kind ? "secondary" : "ghost"}
                  >
                    {kind === "wait"
                      ? `Wait up to ${minutesText(waitMinutes)} for running work`
                      : "Stop now"}
                  </OctantRadioGroupItem>
                ))}
              </OctantRadioGroup>
              {drainKind === "wait" ? (
                <>
                  <OctantNumberStepper
                    field
                    label="Minutes to wait for running work"
                    max={MEMBER_UPDATE_MAX_WAIT_MINUTES}
                    min={1}
                    onChange={setWaitMinutes}
                    suffix="min"
                    value={waitMinutes}
                  />
                  <span>
                    {state.plan.alias} refuses new turns at once and lets running ones finish, for
                    up to {minutesText(waitMinutes)}. Then it stops; any turn still running
                    continues by itself once it starts again.
                  </span>
                </>
              ) : (
                <span>
                  {state.plan.alias} refuses new turns and stops now, before the swap. Turns the
                  stop cuts off continue by themselves once it starts again.
                </span>
              )}
            </dd>
            <dt>Swap</dt>
            <dd>
              <code>octant server upgrade</code> on {state.plan.alias} installs it beside{" "}
              {state.plan.fromVersion} in <code>{state.plan.installRoot}</code>, switches to it, and
              goes back by itself if its health check fails.
              {state.plan.storeMigration
                ? ` This version migrates Octant's store, so it makes a verified backup first. If it is rolled back after the swap, Octant does not start ${state.plan.fromVersion} against the migrated store: you restore the backup.`
                : ""}
            </dd>
            <dt>Rolls back when</dt>
            <dd>
              After the swap this computer checks {state.plan.alias}'s signed hello. If it does not
              answer, is not signed by {state.plan.alias}'s own key, names a version other than{" "}
              {state.plan.toVersion}, or speaks no protocol this computer does, Octant puts{" "}
              {state.plan.fromVersion} back and says why.
            </dd>
          </dl>
          <StepList labels={labels} steps={MEMBER_UPDATE_STEPS.map((step) => ({ step }))} />
          <OctantDialogFooter>
            <OctantButton onClick={props.onClose} type="button" variant="outline">
              Cancel
            </OctantButton>
            <OctantButton
              disabled={confirming}
              onClick={() => void confirm(state.plan)}
              type="button"
            >
              Update to {state.plan.toVersion}
            </OctantButton>
          </OctantDialogFooter>
        </>
      ) : null}
      {state.kind === "progress" ? (
        <>
          <StepList labels={labels} steps={state.progress.steps} />
          <div aria-live="polite">
            {state.progress.state === "updated" ? (
              <p className="member-install__note">
                {serverName} runs Octant {display.text(versions?.to ?? "")}.
              </p>
            ) : state.progress.state === "rolled-back" ? (
              <p className="member-install__note">
                {serverName} was rolled back to {display.text(versions?.from ?? "")}, because{" "}
                {state.progress.rollbackReason === undefined
                  ? "the update did not apply"
                  : ROLLBACK_REASONS[state.progress.rollbackReason]}
                .
              </p>
            ) : state.progress.state === "failed" ? (
              <p className="member-install__note">Nothing ran after the step that failed.</p>
            ) : null}
          </div>
          <OctantDialogFooter>
            <OctantButton onClick={props.onClose} type="button" variant="outline">
              {state.progress.state === "running" ? "Hide" : "Close"}
            </OctantButton>
          </OctantDialogFooter>
        </>
      ) : null}
    </OctantDialog>
  );
}

function removalStepLabels(deleteData: boolean): Readonly<Record<MemberRemovalStep, string>> {
  return {
    leave: "Leave the hub",
    identify: "Verify computer identity",
    stop: "Stop and remove the service",
    delete: deleteData ? "Delete the install and the data folder" : "Delete the install",
  };
}

/**
 * Remove Octant: one sheet that says plainly what is deleted and what stays,
 * with the data folder kept unless the person ticks it, then shows each step.
 */
export function MemberRemovalSheet(props: MemberSheetProps) {
  const { server, client } = props;
  const display = useSettingsDisplay();
  const serverName = display.enabled ? (props.maskedServerLabel ?? "Server") : server.alias;
  const title = `Remove Octant from ${serverName}`;
  const titleId = useId();
  const deleteDataId = useId();
  const [confirming, setConfirming] = useState(false);
  const [deleteData, setDeleteData] = useState(false);
  const [state, setState] = useMemberSheet<MemberRemovalPlan, MemberRemovalProgress>({
    client,
    prepare: { kind: "prepare-member-removal", serverId: server.serverId },
    read: (progress) => ({ kind: "read-member-removal", removalId: progress.removalId }),
    pick: (result) =>
      result.kind === "member-removal-plan"
        ? { kind: "plan", plan: result.plan }
        : result.kind === "member-removal-progress"
          ? { kind: "progress", progress: result.progress }
          : result.kind === "member-install-refused"
            ? { kind: "refused", reason: result.reason, message: result.message }
            : undefined,
    failure: "Octant could not read the server. Try again.",
  });

  async function confirm(plan: MemberRemovalPlan) {
    setConfirming(true);
    try {
      const result = await client.memberInstall({
        kind: "confirm-member-removal",
        planId: plan.planId,
        deleteData,
      });
      if (result.kind === "member-removal-progress") {
        setState({ kind: "progress", progress: result.progress });
      } else if (result.kind === "member-install-refused") {
        setState({ kind: "refused", reason: result.reason, message: result.message });
      }
    } catch {
      setState({
        kind: "refused",
        reason: "unavailable",
        message: "Octant could not start removing Octant. Nothing ran.",
      });
    } finally {
      setConfirming(false);
    }
  }

  return (
    <OctantDialog
      className="member-install__dialog"
      label={title}
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader title={title} titleId={titleId} />
      {state.kind === "reading" ? (
        <p className="member-install__note" role="status">
          Reading {serverName} over SSH…
        </p>
      ) : null}
      {state.kind === "refused" ? (
        <Refusal message={state.message} onClose={props.onClose} />
      ) : null}
      {state.kind === "plan" && display.enabled ? (
        <MaskedMemberPlan onClose={props.onClose} />
      ) : null}
      {state.kind === "plan" && !display.enabled ? (
        <>
          <dl aria-label="What removing Octant will do" className="member-install__facts">
            <dt>Server</dt>
            <dd>
              {state.plan.user}@{state.plan.alias}. The server stays registered here.
            </dd>
            {state.plan.direct ? (
              <>
                <dt>Identity</dt>
                <dd>
                  Verify the installed computer before stopping its service. Device pairings remain
                  separate.
                </dd>
              </>
            ) : (
              <>
                <dt>Hub</dt>
                <dd>
                  {state.plan.alias} leaves your hub. If it cannot, this hub removes it from its
                  roster.
                </dd>
              </>
            )}
            <dt>Service</dt>
            <dd>
              {state.plan.user}'s Octant{" "}
              {state.plan.service === "systemd-user" ? "systemd user service" : "launchd agent"} is
              stopped and removed.
            </dd>
            <dt>Deleted</dt>
            <dd>
              <span>
                The install, <code>{state.plan.installRoot}</code>, and Octant's install and update
                work folders beside it.
              </span>
              {deleteData ? (
                <span>
                  The data folder, <code>{state.plan.dataFolder}</code>, with Octant's threads,
                  settings and keys on {state.plan.alias}. This cannot be undone.
                </span>
              ) : null}
            </dd>
            <dt>Kept</dt>
            <dd>
              {deleteData ? (
                `Service logs Octant keeps outside the data folder on ${state.plan.alias} (for example ~/.local/state/octant/logs on Linux or ~/Library/Logs/Octant on a Mac); logs inside the data folder go with it. Delete those by hand if you want them gone. Files Octant did not make stay on the server too.`
              ) : (
                <span>
                  The data folder, <code>{state.plan.dataFolder}</code>, with Octant's threads,
                  settings and keys on {state.plan.alias}.
                </span>
              )}
            </dd>
          </dl>
          <label className="member-install__choice" htmlFor={deleteDataId}>
            <OctantCheckbox
              checked={deleteData}
              id={deleteDataId}
              onChange={(event) => setDeleteData(event.currentTarget.checked)}
            />
            <span>Also delete the data folder</span>
          </label>
          <StepList
            labels={removalStepLabels(deleteData)}
            steps={MEMBER_REMOVAL_STEPS.map((step) => ({
              step: state.plan.direct && step === "leave" ? ("identify" as const) : step,
            }))}
          />
          <OctantDialogFooter>
            <OctantButton onClick={props.onClose} type="button" variant="outline">
              Cancel
            </OctantButton>
            <OctantButton
              disabled={confirming}
              onClick={() => void confirm(state.plan)}
              type="button"
              variant="destructive"
            >
              {deleteData ? "Remove Octant and its data" : "Remove Octant"}
            </OctantButton>
          </OctantDialogFooter>
        </>
      ) : null}
      {state.kind === "progress" ? (
        <>
          <StepList
            labels={removalStepLabels(state.progress.deleteData)}
            steps={state.progress.steps}
          />
          <div aria-live="polite">
            {state.progress.state === "removed" ? (
              <p className="member-install__note">
                Octant is removed from {serverName}
                {state.progress.deleteData ? ", with its data folder." : "; its data folder stays."}
              </p>
            ) : state.progress.state === "failed" ? (
              <p className="member-install__note">Nothing ran after the step that failed.</p>
            ) : null}
          </div>
          <OctantDialogFooter>
            <OctantButton onClick={props.onClose} type="button" variant="outline">
              {state.progress.state === "running" ? "Hide" : "Close"}
            </OctantButton>
          </OctantDialogFooter>
        </>
      ) : null}
    </OctantDialog>
  );
}
