import "../styles/ship-panel.css";
import type { ShipClient } from "@octant/client-runtime/ship-client";
import {
  GIT_HOST_CREDENTIAL_REFERENCE,
  type ShipBuildObservation,
  type ShipPlan,
  type ShipReceipt,
  type ShipTarget,
} from "@octant/contracts";
import { useCallback, useEffect, useState } from "react";
import { InfoTip, PaneBar } from "../shell/PaneBar";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSwitch } from "../ui/base/OctantSwitch";

export interface ShipPanelProps {
  readonly client?: ShipClient;
  readonly threadId: string;
  /**
   * Lets the person register, bind credentials for, and enable delivery
   * destinations even before any destination is enabled.
   */
  readonly allowConfiguration?: boolean;
  /**
   * The panel stands in a dialog: it draws the dialog's title block (the
   * title, what delivery is, and the close mark) in place of its pane bar.
   * The block is drawn here so its words arrive with the panel.
   */
  readonly onCloseDialog?: () => void;
}

const ABOUT_DELIVERY =
  "Octant delivers to a destination you already own and runs none of its own. Nothing is routed through Octant, and each delivery is approved on its own.";

export function deliveryToolIsPresent(
  targets: ReadonlyArray<ShipTarget>,
  plan?: ShipPlan,
): boolean {
  return plan !== undefined || targets.some((target) => target.enabled);
}

/**
 * Delivering this work to somewhere you own.
 *
 * The wording is deliberate about what Octant is not doing. There is no target
 * of its own to fall back to and nothing of yours routed through it: a target
 * is a remote you already have, and what travels is the reviewed revision.
 *
 * Nothing here decides anything. The host states what it is about to publish,
 * the person approves that exact act, and a refusal is shown in the host's own
 * words rather than re-derived here.
 */
export function ShipPanel(props: ShipPanelProps) {
  const { allowConfiguration = false, client, threadId } = props;
  const [targets, setTargets] = useState<ReadonlyArray<ShipTarget>>([]);
  const [receipts, setReceipts] = useState<ReadonlyArray<ShipReceipt>>([]);
  const [plan, setPlan] = useState<ShipPlan | undefined>(undefined);
  const [lastBuild, setLastBuild] = useState<ShipBuildObservation | undefined>(undefined);
  const [lastReceipt, setLastReceipt] = useState<ShipReceipt | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const [displayName, setDisplayName] = useState("");
  const [remoteName, setRemoteName] = useState("origin");
  const [branch, setBranch] = useState("");
  const [artifactDirectory, setArtifactDirectory] = useState("dist");

  const reload = useCallback(async () => {
    if (client === undefined) return;
    try {
      const nextTargets = await client.targets();
      setTargets(nextTargets);
      if (client.receipts !== undefined) {
        const nextReceipts = await client.receipts().catch(() => []);
        setReceipts(nextReceipts);
      }
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Delivery destinations could not be loaded.",
      );
    }
  }, [client]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (client === undefined) return null;

  const visibleTargets = allowConfiguration ? targets : targets.filter((target) => target.enabled);
  if (!allowConfiguration && !deliveryToolIsPresent(targets, plan) && notice === undefined) {
    return null;
  }

  const run = async (command: Parameters<ShipClient["execute"]>[0]) => {
    setBusy(true);
    try {
      const result = await client.execute(command);
      if (result.kind === "ship-refused") {
        setPlan(undefined);
        setNotice(result.message);
        return;
      }
      if (result.kind === "ship-plan") {
        setPlan(result.plan);
        setNotice(undefined);
        return;
      }
      if (result.kind === "ship-receipt") {
        setPlan(undefined);
        setLastReceipt(result.receipt);
        setReceipts((current) => [...current, result.receipt]);
        setNotice(
          result.receipt.outcome === "published"
            ? "Delivered."
            : (result.receipt.detail ?? "That delivery did not happen."),
        );
        return;
      }
      await reload();
      setNotice(undefined);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The delivery command failed.");
    } finally {
      setBusy(false);
    }
  };

  const runBuild = async (target: ShipTarget) => {
    if (client.observeBuild === undefined) {
      setNotice("Watched builds are unavailable right now.");
      return;
    }
    setBusy(true);
    try {
      const result = await client.observeBuild({
        targetId: target.id,
        threadId: threadId as never,
      });
      if (result.kind === "ship-refused") {
        setNotice(result.message);
        return;
      }
      setLastBuild(result.observation);
      setNotice(`Build observed (${result.observation.producedByRunId.slice(0, 8)}).`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The watched build failed.");
    } finally {
      setBusy(false);
    }
  };

  const approveAndDeliver = async (currentPlan: ShipPlan) => {
    if (client.approve === undefined) {
      setNotice("Single-act delivery approval is unavailable right now.");
      return;
    }
    setBusy(true);
    try {
      const approved = await client.approve({
        targetId: currentPlan.targetId,
        threadId: threadId as never,
        revision: currentPlan.revision,
        artifactDigest: currentPlan.artifactDigest,
      });
      if (approved.kind === "ship-refused") {
        setPlan(undefined);
        setNotice(approved.message);
        return;
      }
      const result = await client.execute({
        kind: "ship",
        targetId: currentPlan.targetId,
        threadId: threadId as never,
        approvalId: approved.approval.approvalId,
        revision: approved.approval.revision,
        artifactDigest: approved.approval.artifactDigest,
      });
      if (result.kind === "ship-refused") {
        setPlan(undefined);
        setNotice(result.message);
        return;
      }
      if (result.kind === "ship-receipt") {
        setPlan(undefined);
        setLastReceipt(result.receipt);
        setReceipts((current) => [...current, result.receipt]);
        setNotice(
          result.receipt.outcome === "published"
            ? "Delivered."
            : (result.receipt.detail ?? "That delivery did not happen."),
        );
        return;
      }
      await reload();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Delivery could not be completed.");
    } finally {
      setBusy(false);
    }
  };

  const registerDestination = async () => {
    const trimmedName = displayName.trim();
    const trimmedRemote = remoteName.trim();
    const trimmedBranch = branch.trim();
    const trimmedArtifactDir = artifactDirectory.trim();
    if (
      trimmedName.length === 0 ||
      trimmedRemote.length === 0 ||
      trimmedBranch.length === 0 ||
      trimmedArtifactDir.length === 0
    ) {
      setNotice("Fill in name, Git remote, branch, and build output folder first.");
      return;
    }
    await run({
      kind: "register-ship-target",
      threadId: threadId as never,
      displayName: trimmedName,
      destination: {
        kind: "git-branch",
        remoteName: trimmedRemote,
        branch: trimmedBranch,
        artifactDirectory: trimmedArtifactDir,
      },
    });
    setDisplayName("");
    setBranch("");
  };

  const recentReceipts = [...receipts].reverse().slice(0, 5);

  return (
    <section aria-label="Delivery" className="ship-panel">
      {props.onCloseDialog === undefined ? (
        <PaneBar title="Delivery">
          <InfoTip text={ABOUT_DELIVERY} />
        </PaneBar>
      ) : (
        <OctantDialogHeader
          description={ABOUT_DELIVERY}
          onClose={props.onCloseDialog}
          title="Delivery destinations"
          titleId="thread-delivery-destinations-title"
        />
      )}

      {visibleTargets.length === 0 ? (
        allowConfiguration ? (
          <p className="ship-panel__empty">No delivery destinations configured yet.</p>
        ) : null
      ) : (
        <ul className="ship-panel__targets">
          {visibleTargets.map((target) => (
            <li className="ship-panel__target" key={String(target.id)}>
              <div className="ship-panel__target-header">
                <span className="ship-panel__target-name">{target.displayName}</span>
                {allowConfiguration ? (
                  <OctantSwitch
                    checked={target.enabled}
                    disabled={busy}
                    label={`Enable ${target.displayName}`}
                    onCheckedChange={(enabled) =>
                      void run({
                        kind: "enable-ship-target",
                        targetId: target.id,
                        expectedVersion: target.version,
                        enabled,
                      })
                    }
                  />
                ) : null}
              </div>
              <span className="ship-panel__target-where">
                {`${target.destination.remoteName}/${target.destination.branch} · ${target.destination.artifactDirectory}`}
              </span>
              <span className="ship-panel__target-state">
                {target.enabled ? "Enabled" : "Disabled"}
                {target.credentialReference === undefined
                  ? " · No credential"
                  : " · Credential bound"}
              </span>
              <div className="ship-panel__actions">
                {allowConfiguration && target.credentialReference === undefined ? (
                  <OctantButton
                    disabled={busy}
                    onClick={() =>
                      void run({
                        kind: "bind-ship-credential",
                        targetId: target.id,
                        expectedVersion: target.version,
                        credentialReference: GIT_HOST_CREDENTIAL_REFERENCE,
                      })
                    }
                    type="button"
                    variant="secondary"
                  >
                    Bind Git credentials
                  </OctantButton>
                ) : null}
                {target.enabled && client.observeBuild !== undefined ? (
                  <OctantButton
                    disabled={busy}
                    onClick={() => void runBuild(target)}
                    type="button"
                    variant="secondary"
                  >
                    Run build
                  </OctantButton>
                ) : null}
                {target.enabled ? (
                  <OctantButton
                    disabled={busy}
                    onClick={() =>
                      void run({
                        kind: "plan-ship",
                        targetId: target.id,
                        threadId: threadId as never,
                      })
                    }
                    type="button"
                    variant="secondary"
                  >
                    Review delivery
                  </OctantButton>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {lastBuild === undefined ? null : (
        <div className="ship-panel__build">
          <p className="ship-panel__meta-line">
            {`Watched the build of ${lastBuild.revision.slice(0, 12)}`}
          </p>
          <ShipDetails
            facts={[
              ["Commit", lastBuild.revision],
              ["Built files", lastBuild.artifactDigest],
              ["Build run", lastBuild.producedByRunId],
            ]}
          />
        </div>
      )}

      {plan === undefined ? null : (
        <div className="ship-panel__plan">
          <p className="ship-panel__plan-line">
            {`Deliver ${plan.revision.slice(0, 12)} to ${plan.destination.remoteName}/${plan.destination.branch}`}
          </p>
          <p className="ship-panel__note">
            This makes the change visible to people outside this computer, and no checkpoint here
            undoes that.
          </p>
          {/* What is approved is in view, whole, and never behind a press. */}
          <ShipFacts
            facts={[
              ["Commit", plan.revision],
              ["Built files", plan.artifactDigest],
              ["Build run", plan.producedByRunId],
            ]}
          />
          <div className="ship-panel__actions">
            <OctantButton
              disabled={busy}
              onClick={() => setPlan(undefined)}
              type="button"
              variant="secondary"
            >
              Cancel
            </OctantButton>
            <OctantButton
              disabled={busy}
              onClick={() => void approveAndDeliver(plan)}
              type="button"
              variant="default"
            >
              Approve delivery
            </OctantButton>
          </div>
        </div>
      )}

      {lastReceipt === undefined ? null : (
        <div className="ship-panel__receipt">
          <p className="ship-panel__plan-line">
            {lastReceipt.outcome === "published"
              ? `Published ${lastReceipt.revision.slice(0, 12)} to ${lastReceipt.destination.remoteName}/${lastReceipt.destination.branch}`
              : `${lastReceipt.outcome === "refused" ? "Refused" : "Failed"}: ${lastReceipt.detail ?? "Delivery did not complete."}`}
          </p>
          <ShipDetails
            facts={[
              ["Commit", lastReceipt.revision],
              ["Built files", lastReceipt.artifactDigest],
            ]}
          />
        </div>
      )}

      {allowConfiguration ? (
        <div className="ship-panel__form">
          <p className="ship-panel__title">Add destination</p>
          <OctantInput
            aria-label="Destination name"
            disabled={busy}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Public site"
            value={displayName}
          />
          <OctantInput
            aria-label="Git remote"
            disabled={busy}
            onChange={(event) => setRemoteName(event.target.value)}
            placeholder="origin"
            value={remoteName}
          />
          <OctantInput
            aria-label="Destination branch"
            disabled={busy}
            onChange={(event) => setBranch(event.target.value)}
            placeholder="published"
            value={branch}
          />
          <OctantInput
            aria-label="Build output folder"
            disabled={busy}
            onChange={(event) => setArtifactDirectory(event.target.value)}
            placeholder="dist"
            value={artifactDirectory}
          />
          <div className="ship-panel__actions">
            <OctantButton
              disabled={busy}
              onClick={() => void registerDestination()}
              type="button"
              variant="secondary"
            >
              Add destination
            </OctantButton>
          </div>
        </div>
      ) : null}

      {recentReceipts.length === 0 ? null : (
        <div className="ship-panel__history">
          <p className="ship-panel__title">Recent deliveries</p>
          <ul className="ship-panel__targets">
            {recentReceipts.map((receipt) => (
              <li className="ship-panel__target" key={String(receipt.receiptId)}>
                <span className="ship-panel__target-where">
                  {`${receipt.destination.remoteName}/${receipt.destination.branch} · ${receipt.revision.slice(0, 12)} · ${receipt.outcome}`}
                </span>
                {receipt.detail === undefined ? null : (
                  <span className="ship-panel__target-state">{receipt.detail}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {notice === undefined ? null : (
        <p className="ship-panel__notice" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}

type ShipFactList = ReadonlyArray<readonly [name: string, value: string]>;

/** The full names behind a delivery's short line, for a person who checks them. */
function ShipFacts(props: { readonly facts: ShipFactList }) {
  return (
    <dl className="ship-panel__facts">
      {props.facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The same, folded, where nothing waits for an answer. */
function ShipDetails(props: { readonly facts: ShipFactList }) {
  return (
    <OctantCollapsible
      className="ship-panel__details"
      summary="Details"
      summaryClassName="ship-panel__details-summary"
    >
      <ShipFacts facts={props.facts} />
    </OctantCollapsible>
  );
}
