import {
  connectSharedBothWords,
  connectSharedHeldBackWords,
  connectSharedInvitationMessage,
  connectSharedLacksWords,
  connectSharedRightLabel,
  connectSharedStandingWords,
} from "@octant/client-runtime/connect-shared-words";
import type { CanvasId } from "@octant/contracts";
import type { ConnectSharedId, ConnectSharedRight } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedHostAsker,
  ConnectSharedHostOwn,
  ConnectSharedHostPerson,
  ConnectSharedHostPreview,
  ConnectSharedHostShare,
} from "@octant/contracts/connect-shared-host";
import { useEffect, useId, useState } from "react";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { connectDay } from "./connectWindowWords";
import {
  ConnectBeginAnewDialog,
  ConnectSharedAskerDialog,
  ConnectSharedNumbers,
} from "./ConnectSharedPrompts";
import { useConnectShares, type ConnectShares } from "./useConnectShares";
import "./connect-shared.css";

export const CANVAS_SHARE_PERSON_TITLE_ID = "canvas-share-person-title";

const RIGHT_OPTIONS = [
  { id: "view", label: "Can view" },
  { id: "edit", label: "Can edit" },
] as const;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface ConnectShareArtifactDialogProps {
  readonly hub: HubAdministrationBridge;
  /** The artifact on this computer, when opened from an artifact tab. */
  readonly canvasId?: CanvasId | undefined;
  /** The share id directly, e.g. when managing a share whose artifact is on another computer. */
  readonly shareId?: ConnectSharedId | undefined;
  readonly artifactTitle?: string | undefined;
  readonly onOpenConnectSettings?: (() => void) | undefined;
  readonly onClose: () => void;
}

export function ConnectShareArtifactDialog(props: ConnectShareArtifactDialogProps) {
  const shares = useConnectShares(props.hub, { for: "page" });
  const descriptionId = useId();
  const nameId = useId();
  const rightId = useId();
  const status = shares?.status;

  const own: ConnectSharedHostOwn | undefined = status?.own.find(
    (entry) =>
      (props.shareId !== undefined && entry.share === props.shareId) ||
      (props.canvasId !== undefined && entry.canvasId === props.canvasId),
  );
  const activeShare = own?.share ?? props.shareId;
  const activeCanvasId = own?.canvasId ?? props.canvasId;

  const [preview, setPreview] = useState<ConnectSharedHostPreview>();
  const [list, setList] = useState<ConnectSharedHostShare>();
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [may, setMay] = useState<ConnectSharedRight>("view");
  const [displayName, setDisplayName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [invitationMessage, setInvitationMessage] = useState<string>();
  const [copiedFlag, setCopiedFlag] = useState(false);
  const [comparingPerson, setComparingPerson] = useState<number>();
  const [reviewingAsker, setReviewingAsker] = useState<ConnectSharedHostAsker>();
  const [endingPerson, setEndingPerson] = useState<ConnectSharedHostPerson>();
  const [stoppingInfo, setStoppingInfo] = useState<{
    readonly mayLack: boolean;
    readonly writers: ReadonlyArray<{
      readonly name?: string | undefined;
      readonly address?: string | undefined;
    }>;
  }>();
  const [beginningAnew, setBeginningAnew] = useState<ConnectSharedHostOwn>();

  useEffect(() => {
    if (!nameTouched && status?.name !== undefined && displayName === "") {
      setDisplayName(status.name);
    }
  }, [displayName, nameTouched, status?.name]);

  const reload = async (currentShares: ConnectShares) => {
    setLoading(true);
    setProblem(undefined);
    try {
      if (activeCanvasId !== undefined) {
        const outcome = await currentShares.run({ kind: "preview", canvasId: activeCanvasId });
        if (outcome.preview !== undefined) setPreview(outcome.preview);
        else if (outcome.refused !== undefined) setProblem(outcome.refused);
      }
      if (activeShare !== undefined) {
        const outcome = await currentShares.run({ kind: "list", share: activeShare });
        if (outcome.list !== undefined) setList(outcome.list);
        else if (outcome.refused !== undefined && problem === undefined)
          setProblem(outcome.refused);
      } else {
        setList(undefined);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (shares === undefined || status?.address === undefined) return;
    void reload(shares);
  }, [activeCanvasId, activeShare, status?.address]);

  const signedIn = status?.address !== undefined;
  const now = Date.now();
  const isFirstShare = own === undefined;
  const asksForShare =
    activeShare === undefined
      ? []
      : (status?.asks.filter((asker) => asker.share === activeShare) ?? []);
  const guests = list?.people.filter((person) => person.own !== true) ?? [];
  const openInvitations = list?.invitations ?? [];
  const myCard = status?.card;

  const shareWithKnown = async (known: ConnectSharedHostPreview["known"][number]) => {
    if (shares === undefined || activeCanvasId === undefined || shares.busy) return;
    const trimmed = displayName.trim();
    if (trimmed === "") {
      setProblem("Enter the name you want others to see.");
      return;
    }
    setProblem(undefined);
    setNotice(undefined);
    const outcome = await shares.run({
      kind: "share",
      canvasId: activeCanvasId,
      may,
      name: trimmed,
      known: { share: known.share, person: known.person },
    });
    if (outcome.refused !== undefined) {
      setProblem(outcome.refused);
      return;
    }
    setNotice(`Shared with ${known.name ?? known.address ?? "them"}.`);
    await reload(shares);
  };

  const makeInvitation = async () => {
    if (shares === undefined || activeCanvasId === undefined || shares.busy) return;
    const trimmed = displayName.trim();
    if (trimmed === "") {
      setProblem("Enter the name you want others to see.");
      return;
    }
    setProblem(undefined);
    setNotice(undefined);
    setCopiedFlag(false);
    const outcome = await shares.run({
      kind: "share",
      canvasId: activeCanvasId,
      may,
      name: trimmed,
    });
    if (outcome.refused !== undefined) {
      setProblem(outcome.refused);
      return;
    }
    if (outcome.code !== undefined) {
      const message = connectSharedInvitationMessage({ inviterName: trimmed, code: outcome.code });
      setInvitationMessage(message);
      const copied = await copyText(message);
      setCopiedFlag(copied);
      setNotice(
        copied
          ? "Invitation copied to your clipboard. Send it in mail or chat — nothing opens until you let them in."
          : "Invitation ready below. Copy and send it in mail or chat — nothing opens until you let them in.",
      );
    }
    await reload(shares);
  };

  const changeRight = async (person: ConnectSharedHostPerson, nextMay: ConnectSharedRight) => {
    if (shares === undefined || activeShare === undefined || shares.busy) return;
    setProblem(undefined);
    const outcome = await shares.run({
      kind: "change-right",
      share: activeShare,
      person: person.person,
      may: nextMay,
    });
    if (outcome.refused !== undefined) setProblem(outcome.refused);
    else await reload(shares);
  };

  const confirmEndPerson = async () => {
    if (shares === undefined || activeShare === undefined || endingPerson === undefined) return;
    const target = endingPerson;
    setEndingPerson(undefined);
    setProblem(undefined);
    const outcome = await shares.run({
      kind: "end",
      share: activeShare,
      person: target.person,
    });
    if (outcome.refused !== undefined) setProblem(outcome.refused);
    else {
      setNotice(`Stopped sharing with ${target.name ?? target.address ?? "them"}.`);
      await reload(shares);
    }
  };

  const prepareStopAll = async () => {
    if (shares === undefined || activeShare === undefined || shares.busy) return;
    setProblem(undefined);
    const outcome = await shares.run({ kind: "close-preview", share: activeShare });
    if (outcome.refused !== undefined) {
      setProblem(outcome.refused);
      return;
    }
    setStoppingInfo(outcome.closePreview ?? { mayLack: false, writers: [] });
  };

  const confirmStopAll = async () => {
    if (shares === undefined || activeShare === undefined) return;
    setStoppingInfo(undefined);
    setProblem(undefined);
    const outcome = await shares.run({ kind: "stop", share: activeShare });
    if (outcome.refused !== undefined) setProblem(outcome.refused);
    else props.onClose();
  };

  const takeBack = async (
    invitation: ConnectSharedHostShare["invitations"][number]["invitation"],
  ) => {
    if (shares === undefined || shares.busy) return;
    setProblem(undefined);
    const outcome = await shares.run({ kind: "take-back", invitation });
    if (outcome.refused !== undefined) setProblem(outcome.refused);
    else await reload(shares);
  };

  const dismissBoth = async () => {
    if (shares === undefined || activeShare === undefined || shares.busy) return;
    await shares.run({ kind: "both-seen", share: activeShare });
  };

  const standing =
    own === undefined ? undefined : connectSharedStandingWords(own.standing, { isOwner: true });
  const lacksText = own?.lacks === undefined ? undefined : connectSharedLacksWords(own.lacks);
  const isHeldBack = preview?.leaves.kind === "held-back";

  return (
    <>
      <OctantDialog
        className="connect-shared__dialog"
        describedBy={descriptionId}
        label="Share with a person"
        labelledBy={CANVAS_SHARE_PERSON_TITLE_ID}
        onClose={props.onClose}
        open
      >
        <OctantDialogHeader
          description={
            props.artifactTitle === undefined
              ? "Share this artifact with named people on the same Octant Connect."
              : `Share “${props.artifactTitle}” with named people on the same Octant Connect.`
          }
          descriptionId={descriptionId}
          onClose={props.onClose}
          title="Share with a person"
          titleId={CANVAS_SHARE_PERSON_TITLE_ID}
        />

        {!signedIn || shares === undefined ? (
          <>
            <OctantAlert tone="neutral">
              Sign in to Octant Connect to share artifacts with other people. Sharing stays locked
              end-to-end so whoever runs Connect cannot read your artifact.
            </OctantAlert>
            <OctantDialogFooter>
              <OctantButton onClick={props.onClose} type="button" variant="secondary">
                Close
              </OctantButton>
              {props.onOpenConnectSettings === undefined ? null : (
                <OctantButton
                  onClick={() => {
                    props.onClose();
                    props.onOpenConnectSettings?.();
                  }}
                  type="button"
                  variant="default"
                >
                  Open Octant Connect…
                </OctantButton>
              )}
            </OctantDialogFooter>
          </>
        ) : (
          <>
            {status?.takes === false ? (
              <OctantAlert tone="warning">
                Whoever runs Octant Connect has sharing between people turned off right now. You can
                still view who is in a share and stop sharing.
              </OctantAlert>
            ) : null}

            {standing !== undefined && standing.detail !== undefined ? (
              <OctantAlert
                action={
                  own?.standing.kind === "held" ? (
                    <OctantButton
                      onClick={() => setBeginningAnew(own)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Begin anew…
                    </OctantButton>
                  ) : undefined
                }
                tone={standing.tone === "held" ? "warning" : "neutral"}
              >
                <strong>{standing.state}.</strong> {standing.detail}
              </OctantAlert>
            ) : null}

            {own?.isNearlyFull === true ? (
              <OctantAlert
                action={
                  <OctantButton
                    onClick={() => setBeginningAnew(own)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Begin anew…
                  </OctantButton>
                }
                tone="warning"
              >
                This share's book is 90% full. Begin it anew to keep adding changes.
              </OctantAlert>
            ) : null}

            {own?.both === undefined ? null : (
              <OctantAlert
                action={
                  <OctantButton
                    onClick={() => void dismissBoth()}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Dismiss
                  </OctantButton>
                }
                tone="neutral"
              >
                {connectSharedBothWords(own.both)}
              </OctantAlert>
            )}

            {lacksText === undefined ? null : <OctantAlert tone="neutral">{lacksText}</OctantAlert>}

            {preview?.leaves.kind === "held-back" ? (
              <OctantAlert tone="warning">{connectSharedHeldBackWords(preview.leaves)}</OctantAlert>
            ) : null}

            {activeCanvasId !== undefined && status?.takes !== false ? (
              <div className="connect-shared__section">
                <h3 className="connect-shared__section-title">
                  {isFirstShare ? "Share this artifact" : "Add someone"}
                </h3>

                {preview?.leaves.kind === "ready" ? (
                  <p className="connect-shared__detail">
                    {isFirstShare ? (
                      <>
                        Your Project, thread, computer name, and earlier versions stay private
                        {preview.leaves.sources > 0 || preview.leaves.links > 0
                          ? ` (${[
                              preview.leaves.sources > 0
                                ? `${String(preview.leaves.sources)} ${preview.leaves.sources === 1 ? "source" : "sources"}`
                                : undefined,
                              preview.leaves.links > 0
                                ? `${String(preview.leaves.links)} internal ${preview.leaves.links === 1 ? "link" : "links"}`
                                : undefined,
                            ]
                              .filter((part) => part !== undefined)
                              .join(" and ")} taken out)`
                          : ""}
                        . Presenter notes, spreadsheet formulas, hidden rows, and preselected
                        choices go along. Everybody in the share sees each other's names and every
                        version from now on, can copy what they read, and what they give their own
                        agents goes to their own AI provider.
                      </>
                    ) : (
                      <>
                        People added now also see the kept earlier versions of this share, the names
                        of others in it, and every version from now on. They can copy what they
                        read, and what they give their own agents goes to their own AI provider.
                      </>
                    )}
                  </p>
                ) : null}

                <div className="connect-shared__form-row">
                  <OctantField>
                    <OctantFieldLabel htmlFor={nameId}>Your name to others</OctantFieldLabel>
                    <OctantInput
                      id={nameId}
                      maxLength={80}
                      onChange={(event) => {
                        setNameTouched(true);
                        setDisplayName(event.target.value);
                      }}
                      placeholder="e.g. Anna"
                      value={displayName}
                    />
                  </OctantField>
                  <OctantField>
                    <OctantFieldLabel htmlFor={rightId}>Access</OctantFieldLabel>
                    <OctantSelectField
                      id={rightId}
                      onValueChange={(value) => {
                        if (value === "view" || value === "edit") setMay(value);
                      }}
                      options={[...RIGHT_OPTIONS]}
                      value={may}
                    />
                  </OctantField>
                </div>

                {preview !== undefined && preview.known.length > 0 ? (
                  <div className="connect-shared__section">
                    <h4 className="connect-shared__section-title">People you already share with</h4>
                    <ul className="connect-shared__list">
                      {preview.known.map((known) => (
                        <li
                          className="connect-shared__row"
                          key={`${String(known.share)}:${String(known.person)}`}
                        >
                          <div className="connect-shared__row-main">
                            <span className="connect-shared__title">
                              {known.name ?? known.address ?? "Someone"}
                            </span>
                            {known.address === undefined ? null : (
                              <span className="connect-shared__meta">{known.address}</span>
                            )}
                          </div>
                          <OctantButton
                            disabled={shares.busy || isHeldBack || displayName.trim() === ""}
                            onClick={() => void shareWithKnown(known)}
                            size="sm"
                            type="button"
                            variant="secondary"
                          >
                            Share ({connectSharedRightLabel(may)})
                          </OctantButton>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div className="connect-shared__actions">
                  <OctantButton
                    disabled={shares.busy || isHeldBack || displayName.trim() === ""}
                    onClick={() => void makeInvitation()}
                    type="button"
                    variant="default"
                  >
                    Copy an invitation
                  </OctantButton>
                  {loading ? (
                    <span className="connect-shared__summary">Checking artifact…</span>
                  ) : null}
                </div>

                {invitationMessage === undefined ? null : (
                  <>
                    <pre className="connect-shared__code-box">{invitationMessage}</pre>
                    <div className="connect-shared__actions">
                      <OctantButton
                        onClick={() =>
                          void copyText(invitationMessage).then((ok) => setCopiedFlag(ok))
                        }
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        {copiedFlag ? "Copied" : "Copy invitation again"}
                      </OctantButton>
                    </div>
                  </>
                )}
              </div>
            ) : null}

            {asksForShare.length === 0 ? null : (
              <div className="connect-shared__section">
                <h3 className="connect-shared__section-title">Waiting to be let in</h3>
                <ul className="connect-shared__list">
                  {asksForShare.map((asker) => (
                    <li className="connect-shared__row" key={asker.answer}>
                      <div className="connect-shared__row-main">
                        <span className="connect-shared__title">{asker.name}</span>
                        <span className="connect-shared__meta">
                          <span>{asker.address}</span>
                          <span>{connectSharedRightLabel(asker.may)}</span>
                        </span>
                      </div>
                      <div className="connect-shared__actions">
                        <OctantButton
                          disabled={shares.busy}
                          onClick={() => setReviewingAsker(asker)}
                          size="sm"
                          type="button"
                          variant="default"
                        >
                          {asker.mustCompare === true ? "Compare & let in…" : "Review…"}
                        </OctantButton>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeShare === undefined ? null : (
              <>
                {guests.length === 0 ? null : (
                  <div className="connect-shared__section">
                    <h3 className="connect-shared__section-title">People with access</h3>
                    <ul className="connect-shared__list">
                      {guests.map((person) => {
                        const showingNumbers = comparingPerson === person.person;
                        const label = person.name ?? person.address ?? "Someone";
                        const entries = [
                          ...(myCard === undefined
                            ? []
                            : [{ label: "Your computer", card: myCard }]),
                          ...person.cards.map((card, idx) => ({
                            label:
                              person.cards.length === 1
                                ? `${label}'s computer`
                                : `${label}'s computer ${String(idx + 1)}`,
                            card,
                          })),
                        ];
                        return (
                          <li className="connect-shared__row" key={person.person}>
                            <div className="connect-shared__row-main">
                              <span className="connect-shared__title">{label}</span>
                              <span className="connect-shared__meta">
                                {person.address === undefined ? null : (
                                  <span>{person.address}</span>
                                )}
                                {person.isByGone === true ? (
                                  <span className="connect-shared__badge connect-shared__badge--held">
                                    Added or changed by a signed-out computer
                                  </span>
                                ) : null}
                                {person.sealedWrong === true ? (
                                  <span className="connect-shared__badge connect-shared__badge--held">
                                    Sent a key that did not fit
                                  </span>
                                ) : null}
                              </span>
                              {showingNumbers ? (
                                <ConnectSharedNumbers entries={entries} shares={shares} />
                              ) : null}
                            </div>
                            <div className="connect-shared__actions">
                              <OctantSelectField
                                aria-label={`Access for ${label}`}
                                disabled={shares.busy}
                                onValueChange={(value) => {
                                  if (value === "view" || value === "edit") {
                                    void changeRight(person, value);
                                  }
                                }}
                                options={[...RIGHT_OPTIONS]}
                                value={person.may === "edit" ? "edit" : "view"}
                              />
                              <OctantButton
                                onClick={() =>
                                  setComparingPerson(showingNumbers ? undefined : person.person)
                                }
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                {showingNumbers ? "Hide numbers" : "Compare numbers"}
                              </OctantButton>
                              <OctantButton
                                disabled={shares.busy}
                                onClick={() => setEndingPerson(person)}
                                size="sm"
                                type="button"
                                variant="secondary"
                              >
                                Stop sharing
                              </OctantButton>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {openInvitations.length === 0 ? null : (
                  <div className="connect-shared__section">
                    <h3 className="connect-shared__section-title">Open invitations</h3>
                    <ul className="connect-shared__list">
                      {openInvitations.map((inv) => (
                        <li className="connect-shared__row" key={String(inv.invitation)}>
                          <div className="connect-shared__row-main">
                            <span className="connect-shared__title">
                              {inv.may === undefined
                                ? "Invitation from another computer"
                                : connectSharedRightLabel(inv.may)}
                            </span>
                            <span className="connect-shared__meta">
                              <span>Expires {connectDay(inv.until, now)}</span>
                            </span>
                          </div>
                          <div className="connect-shared__actions">
                            {inv.code === undefined ? null : (
                              <OctantButton
                                onClick={() => {
                                  const msg = connectSharedInvitationMessage({
                                    inviterName: displayName.trim() || status?.name || "Someone",
                                    code: inv.code ?? "",
                                  });
                                  setInvitationMessage(msg);
                                  void copyText(msg).then((ok) => {
                                    setCopiedFlag(ok);
                                    if (ok) setNotice("Invitation copied to your clipboard.");
                                  });
                                }}
                                size="sm"
                                type="button"
                                variant="secondary"
                              >
                                Copy
                              </OctantButton>
                            )}
                            <OctantButton
                              disabled={shares.busy}
                              onClick={() => void takeBack(inv.invitation)}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              Take back
                            </OctantButton>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            {notice === undefined ? null : <OctantAlert tone="success">{notice}</OctantAlert>}
            {problem === undefined ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}

            <OctantDialogFooter
              leading={
                activeShare === undefined ? undefined : (
                  <OctantButton
                    disabled={shares.busy}
                    onClick={() => void prepareStopAll()}
                    type="button"
                    variant="destructive"
                  >
                    Stop sharing for everybody…
                  </OctantButton>
                )
              }
            >
              <OctantButton onClick={props.onClose} type="button" variant="secondary">
                Done
              </OctantButton>
            </OctantDialogFooter>
          </>
        )}
      </OctantDialog>

      <OctantDialogPresence>
        {reviewingAsker === undefined || shares === undefined ? null : (
          <ConnectSharedAskerDialog
            asker={reviewingAsker}
            onClose={() => {
              setReviewingAsker(undefined);
              void reload(shares);
            }}
            shares={shares}
          />
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {endingPerson === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={`Stop sharing with ${endingPerson.name ?? endingPerson.address ?? "them"}`}
            destructive
            onCancel={() => setEndingPerson(undefined)}
            onConfirm={() => void confirmEndPerson()}
            pending={shares?.busy === true}
            title={`Stop sharing with ${endingPerson.name ?? endingPerson.address ?? "them"}?`}
          >
            They will get nothing newer and Octant will remove this share from their computers. What
            they have already read or copied cannot be called back. If this is the last artifact you
            share with them, sharing with them again will take a new invitation.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {stoppingInfo === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Stop sharing"
            destructive
            onCancel={() => setStoppingInfo(undefined)}
            onConfirm={() => void confirmStopAll()}
            pending={shares?.busy === true}
            title="Stop sharing with everybody?"
          >
            Nobody will get anything newer and Octant will remove this share from their computers.
            What they have already read or copied cannot be called back.
            {stoppingInfo.mayLack
              ? ` This computer cannot take the latest shared version into your artifact right now${
                  stoppingInfo.writers.length > 0
                    ? ` (changes by ${stoppingInfo.writers
                        .map((writer) => writer.name ?? writer.address ?? "someone")
                        .join(", ")})`
                    : ""
                }; that version will be kept on this computer for 30 days so you can still keep a copy.`
              : ""}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {beginningAnew === undefined || shares === undefined ? null : (
          <ConnectBeginAnewDialog
            onClose={() => {
              setBeginningAnew(undefined);
              void reload(shares);
            }}
            reason={beginningAnew.standing.kind === "held" ? "restore" : "full"}
            shares={shares}
            targets={[beginningAnew]}
          />
        )}
      </OctantDialogPresence>
    </>
  );
}
