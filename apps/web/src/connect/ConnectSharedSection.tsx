import {
  connectSharedBothWords,
  connectSharedLacksWords,
  connectSharedMissingMediaWords,
  connectSharedRightLabel,
  connectSharedStandingWords,
  connectSharedWorkWords,
} from "@octant/client-runtime/connect-shared-words";
import type { CanvasId, ThreadId } from "@octant/contracts";
import type { ConnectSharedId } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedHostAsked,
  ConnectSharedHostAsker,
  ConnectSharedHostFound,
  ConnectSharedHostOwn,
  ConnectSharedHostWork,
  ConnectSharedPageTarget,
} from "@octant/contracts/connect-shared-host";
import { useId, useRef, useState } from "react";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { SurfaceSection } from "../surface/SurfaceHeader";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { RefreshCw } from "../ui/icons";
import { connectDay, connectUsedAgo } from "./connectWindowWords";
import { ConnectShareArtifactDialog } from "./ConnectShareArtifactDialog";
import {
  ConnectBeginAnewDialog,
  ConnectSharedAskerDialog,
  ConnectSharedNumbers,
} from "./ConnectSharedPrompts";
import { useConnectShares, type ConnectShares } from "./useConnectShares";
import "./connect-shared.css";

export interface ConnectSharedCopyTarget {
  readonly canvasId: CanvasId;
  readonly threadId: ThreadId;
  readonly title: string;
}

export interface ConnectSharedSectionProps {
  readonly hub: HubAdministrationBridge;
  /** Opens a shared artifact or kept 30-day work on its dedicated page. */
  readonly onOpenShared: (target: ConnectSharedPageTarget) => void;
  /** Opens an owned artifact that lives on this computer. */
  readonly onOpenOwnCanvas?: ((canvasId: CanvasId, title: string) => void) | undefined;
  /** Opens a newly kept standalone copy as the person's own artifact. */
  readonly onOpenCopied?: ((copied: ConnectSharedCopyTarget) => void) | undefined;
  /** Opens Settings › Computers & devices › Octant Connect. */
  readonly onOpenConnectSettings?: (() => void) | undefined;
}

export function ConnectSharedSection(props: ConnectSharedSectionProps) {
  const shares = useConnectShares(props.hub, { for: "page" });
  const status = shares?.status;
  const [pasting, setPasting] = useState(false);
  const [reviewingAsker, setReviewingAsker] = useState<ConnectSharedHostAsker>();
  const [comparingAsked, setComparingAsked] = useState<ConnectSharedHostAsked>();
  const [managingOwn, setManagingOwn] = useState<ConnectSharedHostOwn>();
  const [discardingWork, setDiscardingWork] = useState<ConnectSharedHostWork>();
  const [recoveringWork, setRecoveringWork] = useState<ConnectSharedHostWork>();
  const [beginningHeld, setBeginningHeld] = useState<ReadonlyArray<ConnectSharedHostOwn>>();
  const [actionNotice, setActionNotice] = useState<string>();
  const [actionError, setActionError] = useState<string>();

  if (shares === undefined) return null;

  const own = status?.own ?? [];
  const others = status?.others ?? [];
  const asks = status?.asks ?? [];
  const asked = status?.asked ?? [];
  const work = status?.work ?? [];
  const held = own.filter((item) => item.standing.kind === "held");
  const signedIn = status?.address !== undefined;
  const now = Date.now();

  const keepWorkCopy = async (item: ConnectSharedHostWork) => {
    setActionNotice(undefined);
    setActionError(undefined);
    if (item.missingMedia !== undefined && !item.missingMedia.canFetch) {
      setRecoveringWork(item);
      return;
    }
    const outcome = await shares.run({
      kind: "keep-copy",
      from: { kind: "work", workId: item.workId },
    });
    if (outcome.refused !== undefined) {
      const updated = outcome.status?.work?.find((each) => each.workId === item.workId) ?? item;
      if (outcome.kind === "media-missing" && updated.missingMedia !== undefined) {
        setRecoveringWork(updated);
        return;
      }
      setActionError(outcome.refused);
      return;
    }
    if (outcome.copied !== undefined) {
      setActionNotice(`Kept “${outcome.copied.title}” as your own artifact.`);
      props.onOpenCopied?.(outcome.copied);
    }
  };

  const keepWorkWithoutMissingMedia = async (item: ConnectSharedHostWork) => {
    const missing = item.missingMedia;
    if (missing === undefined) return;
    setActionNotice(undefined);
    setActionError(undefined);
    const outcome = await shares.run({
      kind: "keep-work-without-missing-media",
      workId: item.workId,
      expectedMissingDigest: missing.digest,
    });
    if (outcome.refused !== undefined) {
      if (outcome.kind === "media-changed") {
        const updated = outcome.status?.work?.find((each) => each.workId === item.workId);
        setRecoveringWork(updated?.missingMedia === undefined ? undefined : updated);
      }
      setActionError(outcome.refused);
      return;
    }
    setRecoveringWork(undefined);
    if (outcome.copied !== undefined) {
      setActionNotice(
        `Kept “${outcome.copied.title}” with placeholders for missing media. Your saved work stays on this computer until ${connectDay(item.keptUntil, now)}.`,
      );
      props.onOpenCopied?.(outcome.copied);
    }
  };

  const confirmDiscardWork = async () => {
    if (discardingWork === undefined) return;
    const target = discardingWork;
    setDiscardingWork(undefined);
    setActionNotice(undefined);
    setActionError(undefined);
    const outcome = await shares.run({ kind: "discard-work", workId: target.workId });
    if (outcome.refused !== undefined) setActionError(outcome.refused);
  };

  const declineAsker = async (asker: ConnectSharedHostAsker) => {
    setActionError(undefined);
    const outcome = await shares.run({
      kind: "refuse",
      invitation: asker.invitation,
      answer: asker.answer,
    });
    if (outcome.refused !== undefined) setActionError(outcome.refused);
  };

  return (
    <div className="connect-shared" data-testid="connect-shared-section">
      <div className="connect-shared__toolbar">
        <p className="connect-shared__summary">
          {!signedIn
            ? "Sign in to Octant Connect to share artifacts with other people or accept invitations."
            : status?.takes === false
              ? "Sharing between people is turned off on your Octant Connect right now."
              : status?.people !== undefined
                ? status.people.most === undefined
                  ? `Sharing with ${String(status.people.count)} ${status.people.count === 1 ? "person" : "people"}.`
                  : `Sharing with ${String(status.people.count)} of ${String(status.people.most)} people.`
                : "Share artifacts end-to-end encrypted with people on the same Octant Connect."}
        </p>
        <div className="connect-shared__actions">
          <OctantButton onClick={() => setPasting(true)} type="button" variant="default">
            Paste an invitation…
          </OctantButton>
          <OctantButton
            disabled={shares.busy}
            onClick={() => void shares.run({ kind: "look" })}
            type="button"
            variant="secondary"
          >
            <RefreshCw aria-hidden="true" size={16} />
            Check now
          </OctantButton>
        </div>
      </div>

      {held.length > 0 ? (
        <OctantAlert
          action={
            <OctantButton
              onClick={() => setBeginningHeld(held)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Review & begin anew…
            </OctantButton>
          }
          tone="warning"
        >
          {held.length === 1
            ? `“${held[0]?.title ?? "A shared artifact"}” is held after Octant Connect came back from a backup.`
            : `${String(held.length)} shared artifacts are held after Octant Connect came back from a backup.`}
        </OctantAlert>
      ) : null}

      {actionNotice === undefined ? null : <OctantAlert tone="success">{actionNotice}</OctantAlert>}
      {actionError === undefined ? null : <OctantAlert tone="danger">{actionError}</OctantAlert>}

      {asks.length === 0 ? null : (
        <SurfaceSection label="Waiting to be let in">
          <ul className="connect-shared__list">
            {asks.map((asker) => (
              <li
                className="connect-shared__row"
                key={`${String(asker.invitation)}:${asker.answer}`}
              >
                <div className="connect-shared__row-main">
                  <span className="connect-shared__title">
                    {asker.name} ({asker.address})
                  </span>
                  <span className="connect-shared__meta">
                    {asker.title === undefined ? null : <span>{asker.title}</span>}
                    <span>{connectSharedRightLabel(asker.may)}</span>
                    <span>Asked {connectUsedAgo(asker.at, now)}</span>
                    {asker.mustCompare === true ? (
                      <span className="connect-shared__badge connect-shared__badge--held">
                        Compare 20-digit numbers
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className="connect-shared__actions">
                  <OctantButton
                    disabled={shares.busy}
                    onClick={() => void declineAsker(asker)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    No
                  </OctantButton>
                  <OctantButton
                    disabled={shares.busy}
                    onClick={() => setReviewingAsker(asker)}
                    size="sm"
                    type="button"
                    variant="default"
                  >
                    {asker.mustCompare === true ? "Compare & let in…" : "Let in…"}
                  </OctantButton>
                </div>
              </li>
            ))}
          </ul>
        </SurfaceSection>
      )}

      {others.length === 0 && asked.length === 0 ? null : (
        <SurfaceSection label="Shared with me">
          <ul className="connect-shared__list">
            {others.map((item) => {
              const standing = connectSharedStandingWords(item.standing);
              const fromLabel = item.from.name ?? item.from.address ?? "Someone";
              return (
                <li className="connect-shared__row" key={String(item.share)}>
                  <div className="connect-shared__row-main">
                    <OctantButton
                      className="connect-shared__open"
                      onClick={() => props.onOpenShared({ kind: "share", share: item.share })}
                      type="button"
                      variant="bare"
                    >
                      {item.title ?? "Shared artifact"}
                    </OctantButton>
                    <span className="connect-shared__meta">
                      <span>
                        From {fromLabel}
                        {item.from.name !== undefined && item.from.address !== undefined
                          ? ` (${item.from.address})`
                          : ""}
                      </span>
                      <span className="connect-shared__badge">
                        {connectSharedRightLabel(item.may)}
                      </span>
                      {item.changedAt === undefined ? null : (
                        <span>Updated {connectUsedAgo(item.changedAt, now)}</span>
                      )}
                      {item.unsent === true ? (
                        <span className="connect-shared__badge">Sending changes…</span>
                      ) : null}
                      {item.standing.kind !== "in-step" ? (
                        <span
                          className={`connect-shared__badge${
                            standing.tone === "held" ? " connect-shared__badge--held" : ""
                          }`}
                        >
                          {standing.state}
                        </span>
                      ) : null}
                      {item.isNearlyFull === true ? (
                        <span className="connect-shared__badge connect-shared__badge--held">
                          Nearly full
                        </span>
                      ) : null}
                    </span>
                    {standing.detail === undefined ? null : (
                      <p className="connect-shared__detail">{standing.detail}</p>
                    )}
                    {item.both === undefined ? null : (
                      <p className="connect-shared__detail">{connectSharedBothWords(item.both)}</p>
                    )}
                  </div>
                  <div className="connect-shared__actions">
                    <OctantButton
                      onClick={() => props.onOpenShared({ kind: "share", share: item.share })}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Open
                    </OctantButton>
                  </div>
                </li>
              );
            })}
            {asked.map((req) => (
              <li className="connect-shared__row" key={String(req.invitation)}>
                <div className="connect-shared__row-main">
                  <span className="connect-shared__title">
                    Invitation from {req.name ?? req.address}
                  </span>
                  <span className="connect-shared__meta">
                    {req.name === undefined ? null : <span>{req.address}</span>}
                    <span
                      className={`connect-shared__badge${
                        req.isNo === true ? " connect-shared__badge--held" : ""
                      }`}
                    >
                      {req.isNo === true ? "Not let in" : "Waiting for owner"}
                    </span>
                    <span>Asked {connectUsedAgo(req.at, now)}</span>
                    <span>Expires {connectDay(req.until, now)}</span>
                  </span>
                </div>
                {req.card === undefined ? null : (
                  <div className="connect-shared__actions">
                    <OctantButton
                      onClick={() => setComparingAsked(req)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Compare numbers…
                    </OctantButton>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </SurfaceSection>
      )}

      {own.length === 0 ? null : (
        <SurfaceSection label="Shared by me">
          <ul className="connect-shared__list">
            {own.map((item) => {
              const standing = connectSharedStandingWords(item.standing, { isOwner: true });
              const lacks =
                item.lacks === undefined ? undefined : connectSharedLacksWords(item.lacks);
              const title = item.title ?? "Shared artifact";
              const itemCanvasId = item.canvasId;
              const openOwnCanvas = props.onOpenOwnCanvas;
              return (
                <li className="connect-shared__row" key={String(item.share)}>
                  <div className="connect-shared__row-main">
                    {itemCanvasId !== undefined && openOwnCanvas !== undefined ? (
                      <OctantButton
                        className="connect-shared__open"
                        onClick={() => openOwnCanvas(itemCanvasId, title)}
                        type="button"
                        variant="bare"
                      >
                        {title}
                      </OctantButton>
                    ) : (
                      <span className="connect-shared__title">{title}</span>
                    )}
                    <span className="connect-shared__meta">
                      <span>
                        {item.people === 0
                          ? "Invitation open"
                          : item.people === 1
                            ? "1 person"
                            : `${String(item.people)} people`}
                      </span>
                      {item.changedAt === undefined ? null : (
                        <span>Updated {connectUsedAgo(item.changedAt, now)}</span>
                      )}
                      {item.standing.kind !== "in-step" ? (
                        <span
                          className={`connect-shared__badge${
                            standing.tone === "held" ? " connect-shared__badge--held" : ""
                          }`}
                        >
                          {standing.state}
                        </span>
                      ) : null}
                      {item.isNearlyFull === true ? (
                        <span className="connect-shared__badge connect-shared__badge--held">
                          Nearly full
                        </span>
                      ) : null}
                    </span>
                    {standing.detail === undefined ? null : (
                      <p className="connect-shared__detail">{standing.detail}</p>
                    )}
                    {lacks === undefined ? null : <p className="connect-shared__detail">{lacks}</p>}
                    {item.both === undefined ? null : (
                      <p className="connect-shared__detail">{connectSharedBothWords(item.both)}</p>
                    )}
                  </div>
                  <div className="connect-shared__actions">
                    <OctantButton
                      onClick={() => setManagingOwn(item)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Manage…
                    </OctantButton>
                  </div>
                </li>
              );
            })}
          </ul>
        </SurfaceSection>
      )}

      {work.length === 0 ? null : (
        <SurfaceSection label="Kept from ended or moved shares (30 days)">
          <ul className="connect-shared__list">
            {work.map((item) => (
              <li className="connect-shared__row" key={item.workId}>
                <div className="connect-shared__row-main">
                  <OctantButton
                    className="connect-shared__open"
                    onClick={() => props.onOpenShared({ kind: "work", workId: item.workId })}
                    type="button"
                    variant="bare"
                  >
                    {item.title}
                  </OctantButton>
                  <span className="connect-shared__meta">
                    {item.from?.name === undefined && item.from?.address === undefined ? null : (
                      <span>From {item.from.name ?? item.from.address}</span>
                    )}
                    <span>Written {connectUsedAgo(item.writtenAt, now)}</span>
                    <span>Kept until {connectDay(item.keptUntil, now)}</span>
                  </span>
                  <p className="connect-shared__detail">{connectSharedWorkWords(item.kind)}</p>
                  {item.missingMedia === undefined ? null : (
                    <p className="connect-shared__detail">
                      This computer has your edits, but{" "}
                      {connectSharedMissingMediaWords(item.missingMedia)}{" "}
                      {item.missingMedia.total === 1 ? "is missing" : "are missing"}. You can keep a
                      copy with placeholders for those files.
                    </p>
                  )}
                </div>
                <div className="connect-shared__actions">
                  <OctantButton
                    onClick={() => props.onOpenShared({ kind: "work", workId: item.workId })}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    View
                  </OctantButton>
                  <OctantButton
                    disabled={shares.busy}
                    onClick={() => void keepWorkCopy(item)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Keep a copy
                  </OctantButton>
                  <OctantButton
                    disabled={shares.busy}
                    onClick={() => setDiscardingWork(item)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Discard
                  </OctantButton>
                </div>
              </li>
            ))}
          </ul>
        </SurfaceSection>
      )}

      <OctantDialogPresence>
        {!pasting ? null : (
          <ConnectPasteInvitationDialog
            onClose={() => setPasting(false)}
            onOpenConnectSettings={props.onOpenConnectSettings}
            shares={shares}
          />
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {reviewingAsker === undefined ? null : (
          <ConnectSharedAskerDialog
            asker={reviewingAsker}
            onClose={() => setReviewingAsker(undefined)}
            shares={shares}
          />
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {comparingAsked === undefined || comparingAsked.card === undefined ? null : (
          <ConnectCompareAskedDialog
            asked={comparingAsked}
            onClose={() => setComparingAsked(undefined)}
            shares={shares}
          />
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {managingOwn === undefined ? null : (
          <ConnectShareArtifactDialog
            artifactTitle={managingOwn.title}
            canvasId={managingOwn.canvasId}
            hub={props.hub}
            onClose={() => setManagingOwn(undefined)}
            onOpenConnectSettings={props.onOpenConnectSettings}
            shareId={managingOwn.share as ConnectSharedId}
          />
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {discardingWork === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Discard"
            destructive
            onCancel={() => setDiscardingWork(undefined)}
            onConfirm={() => void confirmDiscardWork()}
            pending={shares.busy}
            title={`Discard “${discardingWork.title}”?`}
          >
            This removes the kept copy from this computer. If you want to keep it as your own
            artifact, choose Keep a copy instead.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {recoveringWork === undefined || recoveringWork.missingMedia === undefined ? null : (
          <ConnectWorkMissingMediaDialog
            busy={shares.busy}
            item={recoveringWork}
            now={now}
            onClose={() => setRecoveringWork(undefined)}
            onKeepWithoutMissing={() => void keepWorkWithoutMissingMedia(recoveringWork)}
            onRetryFull={
              recoveringWork.missingMedia.canFetch
                ? () => {
                    const current = recoveringWork;
                    setRecoveringWork(undefined);
                    void keepWorkCopy(current);
                  }
                : undefined
            }
          />
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {beginningHeld === undefined || beginningHeld.length === 0 ? null : (
          <ConnectBeginAnewDialog
            onClose={() => setBeginningHeld(undefined)}
            reason="restore"
            shares={shares}
            targets={beginningHeld}
          />
        )}
      </OctantDialogPresence>
    </div>
  );
}

function ConnectWorkMissingMediaDialog(props: {
  readonly item: ConnectSharedHostWork;
  readonly now: number;
  readonly busy: boolean;
  readonly onKeepWithoutMissing: () => void;
  readonly onRetryFull?: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const missing = props.item.missingMedia;
  if (missing === undefined) return null;
  const summary = connectSharedMissingMediaWords(missing);
  const until = connectDay(props.item.keptUntil, props.now);
  return (
    <OctantDialog
      className="connect-shared__dialog"
      describedBy={descriptionId}
      label="Keep a copy without missing media"
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader
        description={`This computer has your edits, but ${summary} ${missing.total === 1 ? "is missing" : "are missing"}. You can keep a copy with placeholders for those files. Your saved work stays here until ${until}.`}
        descriptionId={descriptionId}
        onClose={props.onClose}
        title={`Keep a copy of “${props.item.title}”?`}
        titleId={titleId}
      />
      <OctantDialogFooter>
        <OctantButton
          disabled={props.busy}
          onClick={props.onClose}
          type="button"
          variant="secondary"
        >
          Cancel
        </OctantButton>
        {props.onRetryFull === undefined ? null : (
          <OctantButton
            disabled={props.busy}
            onClick={props.onRetryFull}
            type="button"
            variant="secondary"
          >
            Try again
          </OctantButton>
        )}
        <OctantButton
          disabled={props.busy}
          onClick={props.onKeepWithoutMissing}
          type="button"
          variant="default"
        >
          Keep a copy without missing media
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}

function ConnectCompareAskedDialog(props: {
  readonly shares: ConnectShares;
  readonly asked: ConnectSharedHostAsked;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const myCard = props.shares.status?.card;
  const entries = [
    ...(myCard === undefined ? [] : [{ label: "Your computer", card: myCard }]),
    ...(props.asked.card === undefined
      ? []
      : [
          {
            label: `${props.asked.name ?? props.asked.address}'s computer`,
            card: props.asked.card,
          },
        ]),
  ];
  return (
    <OctantDialog
      className="connect-shared__dialog"
      describedBy={descriptionId}
      label="Compare 20-digit numbers"
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader
        description="Compare both numbers with the person who invited you by phone or a photo of the screen."
        descriptionId={descriptionId}
        onClose={props.onClose}
        title="Compare 20-digit numbers"
        titleId={titleId}
      />
      <ConnectSharedNumbers entries={entries} shares={props.shares} />
      <OctantDialogFooter>
        <OctantButton onClick={props.onClose} type="button" variant="default">
          Done
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}

function ConnectPasteInvitationDialog(props: {
  readonly shares: ConnectShares;
  readonly onOpenConnectSettings?: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const { shares } = props;
  const titleId = useId();
  const descriptionId = useId();
  const pasteId = useId();
  const nameId = useId();
  const [pasted, setPasted] = useState("");
  const [checked, setChecked] = useState<{
    readonly pasted: string;
    readonly found: ConnectSharedHostFound;
    readonly ownCard?: string | undefined;
  }>();
  const [displayName, setDisplayName] = useState(shares.status?.name ?? "");
  const [hasCompared, setHasCompared] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [askedDone, setAskedDone] = useState(false);
  const checkTokenRef = useRef(0);

  const found = checked?.found;

  const checkInvitation = async () => {
    const text = pasted.trim();
    if (text === "" || shares.busy) return;
    const token = (checkTokenRef.current += 1);
    setProblem(undefined);
    setNeedsSignIn(false);
    setChecked(undefined);
    setHasCompared(false);
    const outcome = await shares.run({ kind: "find", pasted: text });
    if (checkTokenRef.current !== token) return;
    if (outcome.found !== undefined) {
      setChecked({
        pasted: text,
        found: outcome.found,
        ownCard: outcome.status?.card ?? shares.status?.card,
      });
      return;
    }
    if (outcome.kind === "no-sign-in" || outcome.kind === "invitation-elsewhere") {
      setNeedsSignIn(true);
    }
    setProblem(outcome.refused ?? "Could not read that invitation.");
  };

  const askToBeLetIn = async () => {
    if (checked === undefined || shares.busy) return;
    const trimmed = displayName.trim();
    if (trimmed === "") {
      setProblem("Enter the name you want others to see.");
      return;
    }
    setProblem(undefined);
    const ownCard = checked.ownCard ?? shares.status?.card;
    const outcome = await shares.run({
      kind: "ask",
      pasted: checked.pasted,
      name: trimmed,
      hasCompared,
      expected: {
        offer: checked.found.offer,
        card: checked.found.card,
        ...(ownCard === undefined ? {} : { ownCard }),
      },
    });
    if (outcome.refused !== undefined) {
      setProblem(outcome.refused);
      return;
    }
    setAskedDone(true);
  };

  const myCard = checked?.ownCard ?? shares.status?.card;
  const mustCompare = found?.mustCompare === true;
  const canAsk =
    checked !== undefined &&
    found !== undefined &&
    found.hasAsked !== true &&
    displayName.trim() !== "" &&
    (!mustCompare || (hasCompared && myCard !== undefined));

  return (
    <OctantDialog
      className="connect-shared__dialog"
      describedBy={descriptionId}
      label="Paste an invitation"
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader
        description="Paste the invitation message or code someone sent you. Nothing opens until they let you in."
        descriptionId={descriptionId}
        onClose={props.onClose}
        title="Paste an invitation"
        titleId={titleId}
      />

      {askedDone && found !== undefined ? (
        <>
          <OctantAlert tone="success">
            Asked {found.name} ({found.address}) to let you in. Once they say yes, the artifact will
            appear in Shared with me.
          </OctantAlert>
          <p className="connect-shared__detail">
            You can compare these 20-digit numbers with {found.name} so both of you know nobody is
            in between:
          </p>
          <ConnectSharedNumbers
            entries={[
              ...(myCard === undefined ? [] : [{ label: "Your computer", card: myCard }]),
              { label: `${found.name}'s computer`, card: found.card },
            ]}
            shares={shares}
          />
          <OctantDialogFooter>
            <OctantButton onClick={props.onClose} type="button" variant="default">
              Done
            </OctantButton>
          </OctantDialogFooter>
        </>
      ) : (
        <>
          <OctantField>
            <OctantFieldLabel htmlFor={pasteId}>Invitation message or code</OctantFieldLabel>
            <OctantTextarea
              autoFocus
              id={pasteId}
              onChange={(event) => {
                checkTokenRef.current += 1;
                setPasted(event.target.value);
                setChecked(undefined);
                setHasCompared(false);
                setProblem(undefined);
                setNeedsSignIn(false);
              }}
              placeholder="Paste the message holding [octant-share …]"
              rows={4}
              value={pasted}
            />
          </OctantField>

          {found === undefined ? (
            <>
              {problem === undefined ? null : (
                <OctantAlert
                  action={
                    needsSignIn && props.onOpenConnectSettings !== undefined ? (
                      <OctantButton
                        onClick={() => {
                          props.onClose();
                          props.onOpenConnectSettings?.();
                        }}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Open Octant Connect…
                      </OctantButton>
                    ) : undefined
                  }
                  tone={needsSignIn ? "warning" : "danger"}
                >
                  {problem}
                  {needsSignIn
                    ? " An invitation does not grant an account on a Connect service where sign-up is closed or waitlisted."
                    : ""}
                </OctantAlert>
              )}
              <OctantDialogFooter>
                <OctantButton onClick={props.onClose} type="button" variant="secondary">
                  Cancel
                </OctantButton>
                <OctantButton
                  disabled={shares.busy || pasted.trim() === ""}
                  onClick={() => void checkInvitation()}
                  type="button"
                  variant="default"
                >
                  Check invitation
                </OctantButton>
              </OctantDialogFooter>
            </>
          ) : (
            <>
              <div className="connect-shared__section">
                <p className="connect-shared__detail">
                  <strong>{found.name}</strong> ({found.address}) wants to share an artifact with
                  you as <strong>{connectSharedRightLabel(found.may)}</strong>.
                </p>
                <p className="connect-shared__detail">
                  Others in the share will see your name. If you edit, what you write becomes{" "}
                  {found.name}'s too.
                </p>

                {mustCompare ? (
                  <OctantAlert tone="warning">
                    This computer has seen {found.address} with a different computer before. Compare
                    both 20-digit numbers with them before asking to be let in.
                  </OctantAlert>
                ) : null}

                <ConnectSharedNumbers
                  entries={[
                    ...(myCard === undefined ? [] : [{ label: "Your computer", card: myCard }]),
                    { label: `${found.name}'s computer`, card: found.card },
                  ]}
                  shares={shares}
                />

                {found.hasAsked === true ? (
                  <OctantAlert tone="neutral">
                    You already asked to be let in with this invitation.
                  </OctantAlert>
                ) : (
                  <>
                    <OctantField>
                      <OctantFieldLabel htmlFor={nameId}>Your name to others</OctantFieldLabel>
                      <OctantInput
                        id={nameId}
                        maxLength={80}
                        onChange={(event) => setDisplayName(event.target.value)}
                        placeholder="e.g. Ben"
                        value={displayName}
                      />
                    </OctantField>
                    {mustCompare ? (
                      <label className="connect-shared__actions">
                        <OctantCheckbox
                          checked={hasCompared}
                          onChange={(event) => setHasCompared(event.target.checked)}
                        />
                        <span>I compared both 20-digit numbers and they match</span>
                      </label>
                    ) : null}
                  </>
                )}
              </div>

              {problem === undefined ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}

              <OctantDialogFooter
                reason={
                  found.hasAsked === true
                    ? undefined
                    : displayName.trim() === ""
                      ? "Enter your name first."
                      : mustCompare && !hasCompared
                        ? "Confirm that both 20-digit numbers match first."
                        : undefined
                }
              >
                <OctantButton onClick={props.onClose} type="button" variant="secondary">
                  Cancel
                </OctantButton>
                {found.hasAsked === true ? null : (
                  <OctantButton
                    disabled={!canAsk || shares.busy}
                    onClick={() => void askToBeLetIn()}
                    type="button"
                    variant="default"
                  >
                    Ask to be let in
                  </OctantButton>
                )}
              </OctantDialogFooter>
            </>
          )}
        </>
      )}
    </OctantDialog>
  );
}
