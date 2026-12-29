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
import { useContext, useEffect, useId, useState } from "react";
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
  const canLetIn = !mustCompare || hasCompared;

  const letIn = async () => {
    if (!canLetIn || shares.busy) return;
    setProblem(undefined);
    const outcome = await shares.run({
      kind: "let-in",
      invitation: asker.invitation,
      answer: asker.answer,
      may,
      hasCompared,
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
          variant="outline"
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
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<ReadonlyArray<ConnectSharedHostBegunAnew>>();

  const targetKey = targets.map((item) => String(item.share)).join(",");
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      targets.map(async (item) => {
        const outcome = await shares.run({ kind: "list", share: item.share });
        return [String(item.share), outcome.list] as const;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const next = new Map<string, ConnectSharedHostShare>();
      for (const [share, list] of pairs) {
        if (list !== undefined) next.set(share, list);
      }
      setLists(next);
    });
    return () => {
      cancelled = true;
    };
  }, [targetKey, shares.run]);

  const begin = async () => {
    if (submitting || targets.length === 0) return;
    setSubmitting(true);
    setProblem(undefined);
    try {
      const outcome = await shares.run({
        kind: "begin-anew",
        shares: targets.map((item) => item.share),
      });
      if (outcome.refused !== undefined) {
        setProblem(outcome.refused);
        return;
      }
      setDone(outcome.begunAnew ?? []);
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
              const guests = list?.people.filter((person) => person.own !== true) ?? [];
              const standing = connectSharedStandingWords(item.standing, { isOwner: true });
              return (
                <li className="connect-shared__row" key={String(item.share)}>
                  <div className="connect-shared__row-main">
                    <span className="connect-shared__title">{item.title ?? "Shared artifact"}</span>
                    <span className="connect-shared__meta">
                      <span>{standing.state}</span>
                      <span>
                        {guests.length > 0
                          ? guests
                              .map(
                                (guest) =>
                                  `${guest.name ?? guest.address ?? "Someone"} (${connectSharedRightLabel(guest.may)})`,
                              )
                              .join(", ")
                          : item.people === 1
                            ? "1 person"
                            : `${String(item.people)} people`}
                      </span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          {reason === "restore" ? (
            <p className="connect-shared__detail">
              Anybody you let in after the backup was made is unknown to the service and will have
              to be invited again.
            </p>
          ) : null}
          {problem === undefined ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}
          <OctantDialogFooter>
            <OctantButton
              disabled={submitting}
              onClick={props.onClose}
              type="button"
              variant="outline"
            >
              Cancel
            </OctantButton>
            <OctantButton
              disabled={submitting}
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
