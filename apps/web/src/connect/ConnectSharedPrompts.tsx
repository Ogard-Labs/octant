import {
  connectSharedRightLabel,
  connectSharedStandingWords,
} from "@octant/client-runtime/connect-shared-words";
import type { ConnectSharedRight } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedHostAsker,
  ConnectSharedHostBegunAnew,
  ConnectSharedHostOwn,
  ConnectSharedHostShare,
} from "@octant/contracts/connect-shared-host";
import { useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { WindowNoticeContext } from "../shell/windowNotice";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantToast } from "../ui/base/OctantToast";
import { connectUsedAgo } from "./connectWindowWords";
import { useConnectShares, type ConnectShares } from "./useConnectShares";
import "./connect-shared.css";

const RIGHT_OPTIONS = [
  { id: "view", label: "Can view" },
  { id: "edit", label: "Can edit" },
] as const;

/** Displays 20-digit verification numbers for one or more cards. */
export function ConnectSharedNumbers(props: {
  readonly shares: ConnectShares;
  readonly entries: ReadonlyArray<{ readonly label: string; readonly card: string }>;
}) {
  const { entries, shares } = props;
  const key = entries.map((entry) => entry.card).join(",");
  const [digits, setDigits] = useState<ReadonlyArray<string>>();
  const [failed, setFailed] = useState<string>();

  useEffect(() => {
    const cards = entries.map((entry) => entry.card);
    if (cards.length === 0) return;
    let cancelled = false;
    setDigits(undefined);
    setFailed(undefined);
    void shares.run({ kind: "numbers", cards }).then((outcome) => {
      if (cancelled) return;
      if (outcome.numbers !== undefined) setDigits(outcome.numbers);
      else setFailed(outcome.refused ?? "Could not calculate verification numbers.");
    });
    return () => {
      cancelled = true;
    };
  }, [key, shares.run]);

  if (entries.length === 0) return null;
  if (failed !== undefined) return <OctantAlert tone="warning">{failed}</OctantAlert>;
  if (digits === undefined) {
    return <p className="connect-shared__detail">Calculating 20-digit numbers…</p>;
  }
  return (
    <div className="connect-shared__numbers" aria-label="20-digit verification numbers">
      {entries.map((entry, index) => (
        <div className="connect-shared__number-row" key={`${entry.label}:${entry.card}`}>
          <span className="connect-shared__number-label">{entry.label}</span>
          <code className="connect-shared__digits">{digits[index] ?? "—"}</code>
        </div>
      ))}
    </div>
  );
}

/** Asks the owner whether to let someone in who used their invitation. */
export function ConnectSharedAskerDialog(props: {
  readonly shares: ConnectShares;
  readonly asker: ConnectSharedHostAsker;
  readonly onClose: () => void;
}) {
  const { asker, shares } = props;
  const titleId = useId();
  const descriptionId = useId();
  const rightId = useId();
  const [may, setMay] = useState<ConnectSharedRight>(asker.may);
  const [hasCompared, setHasCompared] = useState(false);
  const [problem, setProblem] = useState<string>();
  const myCard = shares.status?.card;
  const mustCompare = asker.mustCompare === true;
  const canLetIn = !mustCompare || (hasCompared && myCard !== undefined);

  const letIn = async () => {
    if (!canLetIn || shares.busy) return;
    setProblem(undefined);
    const outcome = await shares.run({
      kind: "let-in",
      invitation: asker.invitation,
      answer: asker.answer,
      may,
      hasCompared,
      expected: {
        offer: asker.offer,
        card: asker.card,
        ...(myCard === undefined ? {} : { ownCard: myCard }),
      },
    });
    if (outcome.refused === undefined) props.onClose();
    else setProblem(outcome.refused);
  };

  const refuse = async () => {
    if (shares.busy) return;
    setProblem(undefined);
    const outcome = await shares.run({
      kind: "refuse",
      invitation: asker.invitation,
      answer: asker.answer,
    });
    if (outcome.refused === undefined) props.onClose();
    else setProblem(outcome.refused);
  };

  const numberEntries = [
    ...(myCard === undefined ? [] : [{ label: "Your computer", card: myCard }]),
    { label: `${asker.name}'s computer`, card: asker.card },
  ];

  return (
    <OctantDialog
      className="connect-shared__dialog"
      describedBy={descriptionId}
      label={`Let ${asker.name} in`}
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader
        description={`${asker.name} (${asker.address}) used your invitation${
          asker.title === undefined ? "" : ` for “${asker.title}”`
        }. Let them in?`}
        descriptionId={descriptionId}
        onClose={props.onClose}
        title={`Let ${asker.name} in?`}
        titleId={titleId}
      />

      <p className="connect-shared__detail">
        “{asker.name}” is the name they wrote; {asker.address} is their Octant Connect account
        address.
      </p>

      {mustCompare ? (
        <OctantAlert tone="warning">
          This computer has seen {asker.address} with a different computer before. Compare both
          20-digit numbers with them by phone or a photo of the screen before letting them in.
        </OctantAlert>
      ) : (
        <p className="connect-shared__detail">
          Compare these 20-digit numbers with {asker.name} if you want extra certainty that nobody
          is in between.
        </p>
      )}

      <ConnectSharedNumbers entries={numberEntries} shares={shares} />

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

      {mustCompare ? (
        <label className="connect-shared__actions">
          <OctantCheckbox
            checked={hasCompared}
            onChange={(event) => setHasCompared(event.target.checked)}
          />
          <span>I compared both 20-digit numbers and they match</span>
        </label>
      ) : null}

      {problem === undefined ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}

      <OctantDialogFooter
        reason={canLetIn ? undefined : "Confirm that both 20-digit numbers match first."}
      >
        <OctantButton
          disabled={shares.busy}
          onClick={() => void refuse()}
          type="button"
          variant="secondary"
        >
          No
        </OctantButton>
        <OctantButton
          disabled={!canLetIn || shares.busy}
          onClick={() => void letIn()}
          type="button"
          variant="default"
        >
          Let in
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}

/** Begins held or nearly full shares anew in new books without new invitations where possible. */
export function ConnectBeginAnewDialog(props: {
  readonly shares: ConnectShares;
  readonly targets: ReadonlyArray<ConnectSharedHostOwn>;
  readonly reason: "restore" | "full";
  readonly onClose: () => void;
}) {
  const { reason, shares, targets } = props;
  const titleId = useId();
  const descriptionId = useId();
  const [lists, setLists] = useState<ReadonlyMap<string, ConnectSharedHostShare>>(new Map());
  const [loadErrors, setLoadErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [loadingLists, setLoadingLists] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<ReadonlyArray<ConnectSharedHostBegunAnew>>();
  const loadTokenRef = useRef(0);

  const targetKey = targets.map((item) => String(item.share)).join(",");
  const loadLists = useCallback(async () => {
    const token = (loadTokenRef.current += 1);
    setLoadingLists(true);
    const pairs = await Promise.all(
      targets.map(async (item) => {
        const outcome = await shares.run({ kind: "list", share: item.share });
        return [String(item.share), outcome.list, outcome.refused] as const;
      }),
    );
    if (loadTokenRef.current !== token) return;
    const next = new Map<string, ConnectSharedHostShare>();
    const errors = new Map<string, string>();
    for (const [share, list, refused] of pairs) {
      if (list !== undefined) next.set(share, list);
      else errors.set(share, refused ?? "Could not load who is in this share.");
    }
    setLists(next);
    setLoadErrors(errors);
    setLoadingLists(false);
  }, [targetKey, shares.run]);

  useEffect(() => {
    void loadLists();
    return () => {
      loadTokenRef.current += 1;
    };
  }, [loadLists]);

  const isElsewhere = (item: ConnectSharedHostOwn): boolean =>
    item.canvasId === undefined || item.standing.kind === "elsewhere";
  const localTargets = targets.filter((item) => !isElsewhere(item));
  const elsewhereTargets = targets.filter(isElsewhere);
  const allLoaded =
    !loadingLists &&
    localTargets.length > 0 &&
    localTargets.every((item) => lists.has(String(item.share))) &&
    localTargets.every((item) => !loadErrors.has(String(item.share)));
  const hasUnidentifiedGuest =
    allLoaded &&
    localTargets.some((item) => {
      const list = lists.get(String(item.share));
      return (
        list?.people.some(
          (person) =>
            person.own !== true && person.name === undefined && person.address === undefined,
        ) === true
      );
    });
  const canSubmit = allLoaded && !hasUnidentifiedGuest;

  const begin = async () => {
    if (submitting || !canSubmit || localTargets.length === 0) return;
    setSubmitting(true);
    setProblem(undefined);
    try {
      const reviewed: Array<{
        readonly share: ConnectSharedHostOwn["share"];
        readonly people: ReadonlyArray<{
          readonly person: number;
          readonly may: ConnectSharedRight;
          readonly cards: ReadonlyArray<string>;
        }>;
      }> = [];
      for (const item of localTargets) {
        const list = lists.get(String(item.share));
        if (list === undefined) return;
        reviewed.push({
          share: item.share,
          people: list.people
            .filter(
              (person): person is typeof person & { readonly may: ConnectSharedRight } =>
                person.own !== true && (person.may === "view" || person.may === "edit"),
            )
            .map((person) => ({
              person: person.person,
              may: person.may,
              cards: [...person.cards].sort(),
            })),
        });
      }
      const outcome = await shares.run({
        kind: "begin-anew",
        shares: localTargets.map((item) => item.share),
        reviewed,
      });
      if (outcome.refused !== undefined) {
        setProblem(outcome.refused);
        if (outcome.kind === "membership-changed") {
          void loadLists();
        }
        return;
      }
      if (outcome.begunAnew === undefined || outcome.begunAnew.length === 0) {
        setProblem(
          "No shares could be begun anew from this computer. Open Octant on the computer that holds the artifact.",
        );
        return;
      }
      setDone(outcome.begunAnew);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <OctantDialog
      className="connect-shared__dialog"
      describedBy={descriptionId}
      label="Begin shared artifacts anew"
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader
        description={
          reason === "restore"
            ? "Octant Connect came back from a backup and held these shares so nobody removed since can write to them. Beginning anew starts a fresh book for each with the people listed below."
            : "This share's book is nearly full. Beginning anew moves everyone into a fresh book with the current version."
        }
        descriptionId={descriptionId}
        onClose={props.onClose}
        title={reason === "restore" ? "Begin shares anew?" : "Begin share anew?"}
        titleId={titleId}
      />

      {done === undefined ? (
        <>
          <ul className="connect-shared__list">
            {targets.map((item) => {
              const list = lists.get(String(item.share));
              const error = loadErrors.get(String(item.share));
              const guests = list?.people.filter((person) => person.own !== true) ?? [];
              const standing = connectSharedStandingWords(item.standing, { isOwner: true });
              const missingHere = isElsewhere(item);
              return (
                <li className="connect-shared__row" key={String(item.share)}>
                  <div className="connect-shared__row-main">
                    <span className="connect-shared__title">{item.title ?? "Shared artifact"}</span>
                    <span className="connect-shared__meta">
                      <span>{standing.state}</span>
                      {missingHere ? (
                        <span>
                          On another of your computers — open Octant there to begin this share anew
                        </span>
                      ) : list === undefined ? (
                        <span>{error !== undefined ? error : "Loading who is in this share…"}</span>
                      ) : guests.length === 0 ? (
                        <span>No other people</span>
                      ) : (
                        <span>
                          {guests
                            .map((guest) => {
                              const identity =
                                guest.name !== undefined && guest.address !== undefined
                                  ? `${guest.name} (${guest.address})`
                                  : guest.name !== undefined
                                    ? `${guest.name} (account address unavailable)`
                                    : (guest.address ?? "Unidentified recipient");
                              return `${identity} — ${connectSharedRightLabel(guest.may)}`;
                            })
                            .join(", ")}
                        </span>
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          {elsewhereTargets.length > 0 ? (
            <OctantAlert tone="warning">
              {localTargets.length === 0
                ? elsewhereTargets.length === 1
                  ? "This artifact is on another of your computers. Open Octant on the computer that holds it to begin this share anew."
                  : "These artifacts are on other computers of yours. Open Octant on the computers that hold them to begin these shares anew."
                : `${elsewhereTargets.length === 1 ? "1 share is" : `${String(elsewhereTargets.length)} shares are`} on another computer and will stay pending until you begin ${elsewhereTargets.length === 1 ? "it" : "them"} anew there.`}
            </OctantAlert>
          ) : null}
          {(localTargets.some((item) => loadErrors.has(String(item.share))) ||
            hasUnidentifiedGuest) &&
          localTargets.length > 0 ? (
            <OctantAlert
              action={
                <OctantButton
                  disabled={loadingLists}
                  onClick={() => void loadLists()}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Reload lists
                </OctantButton>
              }
              tone="warning"
            >
              {hasUnidentifiedGuest
                ? "Octant could not confirm every recipient's name or account address. Reload the lists before beginning anew."
                : "Load who is in every share so you can review who will keep access before beginning anew."}
            </OctantAlert>
          ) : null}
          {reason === "restore" ? (
            <p className="connect-shared__detail">
              Anybody you let in after the backup was made is unknown to the service and will have
              to be invited again.
            </p>
          ) : null}
          {problem === undefined ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}
          <OctantDialogFooter
            reason={
              localTargets.length === 0
                ? "Open Octant on the computer that holds the artifact to begin anew."
                : loadingLists
                  ? "Loading who is in each share…"
                  : localTargets.some((item) => loadErrors.has(String(item.share)))
                    ? "Load every recipient list before beginning anew."
                    : hasUnidentifiedGuest
                      ? "Confirm every recipient's identity before beginning anew."
                      : undefined
            }
          >
            <OctantButton
              disabled={submitting}
              onClick={props.onClose}
              type="button"
              variant="secondary"
            >
              Cancel
            </OctantButton>
            <OctantButton
              disabled={submitting || !canSubmit}
              onClick={() => void begin()}
              type="button"
              variant="default"
            >
              Begin anew
            </OctantButton>
          </OctantDialogFooter>
        </>
      ) : (
        <>
          <OctantAlert tone="success">
            {done.length === 1
              ? "The share was begun anew."
              : `${String(done.length)} shares were begun anew.`}
          </OctantAlert>
          {elsewhereTargets.length > 0 ? (
            <OctantAlert tone="warning">
              {elsewhereTargets.length === 1
                ? `${elsewhereTargets[0]?.title ?? "1 share"} is still pending because its artifact is on another computer. Open Octant there to begin it anew.`
                : `${String(elsewhereTargets.length)} shares are still pending because their artifacts are on other computers. Open Octant there to begin them anew.`}
            </OctantAlert>
          ) : null}
          {done.some((item) => item.reinvite.length > 0) ? (
            <div className="connect-shared__section">
              <h3 className="connect-shared__section-title">Needs a new invitation</h3>
              <p className="connect-shared__detail">
                These people were added after the backup and could not be carried over
                automatically. Send them a new invitation from the artifact:
              </p>
              <ul className="connect-shared__list">
                {done.flatMap((item) =>
                  item.reinvite.map((person, index) => (
                    <li
                      className="connect-shared__row"
                      key={`${String(item.from)}:${person.address ?? person.name ?? String(index)}`}
                    >
                      <span className="connect-shared__title">
                        {person.name ?? person.address ?? "Someone"}
                        {person.name !== undefined && person.address !== undefined
                          ? ` (${person.address})`
                          : ""}
                      </span>
                    </li>
                  )),
                )}
              </ul>
            </div>
          ) : null}
          <OctantDialogFooter>
            <OctantButton onClick={props.onClose} type="button" variant="default">
              Done
            </OctantButton>
          </OctantDialogFooter>
        </>
      )}
    </OctantDialog>
  );
}

/**
 * Global sharing prompts in a desktop window: incoming invitation requests to
 * let someone in, and held shares waiting to be begun anew after a restore.
 */
export function ConnectSharedInWindow(props: { readonly hub: HubAdministrationBridge }) {
  const shares = useConnectShares(props.hub, { for: "notice" });
  const say = useContext(WindowNoticeContext);
  const [putAway, setPutAway] = useState<ReadonlySet<string>>(new Set());
  const [reviewingAsker, setReviewingAsker] = useState<ConnectSharedHostAsker>();
  const [reviewingHeld, setReviewingHeld] = useState<ReadonlyArray<ConnectSharedHostOwn>>();

  const status = shares?.status;
  const held = status?.own.filter((item) => item.standing.kind === "held") ?? [];
  const heldKey = `held:${held.map((item) => String(item.share)).join(",")}`;
  const asks = status?.asks ?? [];
  const now = Date.now();

  if (shares === undefined || status === undefined) return null;

  const dismiss = (key: string) => setPutAway((all) => new Set(all).add(key));

  const decline = (asker: ConnectSharedHostAsker) => {
    if (shares.busy) return;
    void shares
      .run({ kind: "refuse", invitation: asker.invitation, answer: asker.answer })
      .then((outcome) => {
        if (outcome.refused !== undefined) {
          say?.({ title: "Could not refuse invitation", detail: outcome.refused, tone: "danger" });
        }
      });
  };

  return (
    <>
      {asks.map((asker) => {
        const key = `${String(asker.invitation)}:${asker.answer}`;
        if (putAway.has(key) || reviewingAsker?.answer === asker.answer) return null;
        return (
          <OctantToast
            action={[
              {
                label: asker.mustCompare === true ? "Compare numbers…" : "Review & let in…",
                inPlace: true,
                onSelect: () => setReviewingAsker(asker),
              },
              {
                label: "No",
                inPlace: true,
                onSelect: () => decline(asker),
              },
            ]}
            detail={`${asker.name} (${asker.address}) used your invitation${
              asker.title === undefined ? "" : ` for “${asker.title}”`
            } ${connectUsedAgo(asker.at, now)}.${
              asker.mustCompare === true
                ? " Compare the 20-digit numbers first — this address was seen with another computer."
                : ""
            }`}
            key={key}
            lasting
            onDismiss={() => dismiss(key)}
            title={`${asker.name} used your invitation. Let them in?`}
            tone={asker.mustCompare === true ? "warning" : "neutral"}
          />
        );
      })}

      {held.length === 0 || putAway.has(heldKey) || reviewingHeld !== undefined ? null : (
        <OctantToast
          action={{
            label: "Review & begin anew…",
            inPlace: true,
            onSelect: () => setReviewingHeld(held),
          }}
          detail={
            held.length === 1
              ? `“${held[0]?.title ?? "A shared artifact"}” is held after Octant Connect came back from a backup.`
              : `${String(held.length)} shared artifacts are held after Octant Connect came back from a backup.`
          }
          key={heldKey}
          lasting
          onDismiss={() => dismiss(heldKey)}
          title="Begin shared artifacts anew?"
          tone="warning"
        />
      )}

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
        {reviewingHeld === undefined || reviewingHeld.length === 0 ? null : (
          <ConnectBeginAnewDialog
            onClose={() => setReviewingHeld(undefined)}
            reason="restore"
            shares={shares}
            targets={reviewingHeld}
          />
        )}
      </OctantDialogPresence>
    </>
  );
}
