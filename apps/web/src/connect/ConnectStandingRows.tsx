import { connectAskedAgo, connectRefusalWords } from "@octant/client-runtime/connect-words";
import type {
  ConnectAfterSignIn,
  ConnectHostAsking,
  ConnectHostRefusalKind,
  ConnectHostStatus,
} from "@octant/contracts/octant-connect";
import { useEffect, useRef, useState } from "react";
import { SettingRow, SettingsEmptyRow, SettingsState } from "../settings/primitives";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { ConnectProveDialog } from "./ConnectProveDialog";
import { connectConfirmWords, connectReplacedWords } from "./connectWindowWords";
import { useConnectAnswers } from "./useConnectAnswers";
import type { ConnectHost } from "./useConnectHost";

/** Whether anything about being accepted is left to do or to know here. */
export const connectStandingNeedsPerson = ({ asking, standing }: ConnectHostStatus): boolean =>
  asking.length > 0 || (standing.kind !== "in" && standing.kind !== "unknown");

/**
 * Whether there is an account to show and a choice to make: this computer is
 * in, or its service is older and keeps no list to be on. A sign-in that waits
 * reads neither names nor profile.
 */
export const connectStandingIsSettled = ({ standing }: ConnectHostStatus): boolean =>
  standing.kind === "in" || standing.kind === "service-older";

/** Why the list is as it was, though the person signed in again to have it changed. */
const notDoneWords = (kind: ConnectHostRefusalKind): string =>
  // Then the sign-in is the old one too, and these words say that nothing changed.
  kind === "another-account"
    ? connectRefusalWords(kind)
    : `You are signed in, but your list was not changed. ${connectRefusalWords(kind)}`;

/**
 * Accepting, once: who asks this computer to be let in, and what this computer
 * itself still waits for. Rows of one group, for Settings and first run alike.
 */
export function ConnectStandingRows(props: {
  readonly connect: ConnectHost;
  readonly status: ConnectHostStatus;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  /** Opens the accept dialog, which stands beside these rows and outlives them. */
  readonly onEnterCode: (request: ConnectHostAsking) => void;
  readonly focusedSetting?: string | undefined;
  readonly now?: (() => number) | undefined;
}) {
  const { connect } = props;
  const { asking, notDone, signedIn, standing } = props.status;
  const { confirm, decline } = useConnectAnswers(connect);
  const [problem, setProblem] = useState<string>();
  const [startingOver, setStartingOver] = useState(false);
  const [proving, setProving] = useState<ConnectAfterSignIn>();
  const opener = useRef<HTMLElement | null>(null);
  const answer = async (refused: Promise<string | undefined>) => {
    setProblem(undefined);
    setProblem(await refused);
  };
  const run = async (command: Parameters<ConnectHost["run"]>[0]) =>
    await answer(connect.run(command).then(({ refused }) => refused));
  /** Whoever is only in the person's mail cannot do these, so the host may ask who this is first. */
  const replaceList = async (kind: ConnectAfterSignIn) => {
    setProblem(undefined);
    const { kind: refusal, refused } = await connect.run({ kind });
    if (refusal === "needs-proof") setProving(kind);
    else setProblem(refused);
  };
  const focused = props.focusedSetting === "connect-accept";
  const now = props.now?.() ?? Date.now();
  const nobody = standing.kind === "waiting" && standing.nobody === true;
  const ownEnded = standing.kind === "replaced" && standing.ownEnded === true;
  const asked = standing.kind === "replaced" && !standing.kept && !ownEnded;
  const told = problem ?? (notDone === undefined ? undefined : notDoneWords(notDone));
  const putListBack = (variant: "default" | "secondary") => (
    <OctantButton
      aria-haspopup="dialog"
      disabled={connect.busy}
      onClick={(event) => {
        opener.current = event.currentTarget;
        void replaceList("put-list-back");
      }}
      size="sm"
      type="button"
      variant={variant}
    >
      Put my list back
    </OctantButton>
  );
  return (
    <>
      {asking.map((request) => (
        <SettingRow
          description={`It asked ${connectAskedAgo(request.askedAt, now)}; accept it only if you have it with you.`}
          focused={focused}
          key={request.joinId}
          label={`Accept a new ${request.name}?`}
          more="Accepted, it can use all your computers, the ones you add later too. Not mine signs it out."
          scope="host"
          settingId={`connect-accept-${request.joinId}`}
        >
          <div className="row">
            <OctantButton
              aria-haspopup="dialog"
              disabled={connect.busy}
              onClick={() => props.onEnterCode(request)}
              size="sm"
              type="button"
            >
              Enter its code…
            </OctantButton>
            <OctantButton
              disabled={connect.busy}
              onClick={() => void answer(decline(request))}
              size="sm"
              type="button"
              variant="secondary"
            >
              Not mine
            </OctantButton>
          </div>
        </SettingRow>
      ))}
      {standing.kind !== "waiting" ? null : (
        <SettingRow
          description={
            nobody ? (
              standing.ownList === true ? (
                "This computer still has your earlier list. After starting a new one, your other computers and devices are accepted again."
              ) : (
                "Start a new list with this one. Your other computers and devices are then accepted again."
              )
            ) : standing.code === undefined ? (
              <AskingComputers />
            ) : (
              "Type this code in Octant on a computer you already use. If it asks for six digits, update Octant there first."
            )
          }
          focused={focused}
          label={nobody ? "No computer is on your list" : "Waiting to be accepted"}
          scope="host"
          settingId="connect-accept"
          {...(nobody
            ? {}
            : {
                more: "You do this once. Then all your computers connect by themselves. If none of your computers can accept this one, start over: every computer and device must then be accepted again.",
              })}
        >
          <div className="row">
            {standing.code === undefined ? null : (
              <code aria-label="Code" className="oct-meta--mono remote-pairing-code">
                {standing.code}
              </code>
            )}
            {standing.ownList === true ? putListBack("secondary") : null}
            <OctantButton
              aria-haspopup="dialog"
              disabled={connect.busy}
              onClick={(event) => {
                opener.current = event.currentTarget;
                setStartingOver(true);
              }}
              size="sm"
              type="button"
              variant={nobody ? "secondary" : "ghost"}
            >
              {nobody ? "Start a new list…" : "Start over…"}
            </OctantButton>
          </div>
        </SettingRow>
      )}
      {standing.kind !== "stopped" ? null : (
        <SettingRow
          description="Octant stopped showing codes, because they kept changing."
          focused={focused}
          label="The code kept changing"
          more="Try again when you are at the other computer. If it happens again, ask whoever runs your Octant Connect to look at that server."
          scope="host"
          settingId="connect-accept"
        >
          <OctantButton
            disabled={connect.busy}
            onClick={() => void run({ kind: "ask-again" })}
            size="sm"
            type="button"
            variant="secondary"
          >
            Try again
          </OctantButton>
        </SettingRow>
      )}
      {standing.kind !== "confirm" ? null : (
        <SettingRow
          description={connectConfirmWords(standing.code).detail}
          focused={focused}
          label={connectConfirmWords(standing.code).title}
          scope="host"
          settingId="connect-accept"
        >
          <div className="row">
            <OctantButton
              disabled={connect.busy}
              onClick={() => void answer(confirm(standing.code, true))}
              size="sm"
              type="button"
            >
              Yes
            </OctantButton>
            <OctantButton
              disabled={connect.busy}
              onClick={() => void answer(confirm(standing.code, false))}
              size="sm"
              type="button"
              variant="secondary"
            >
              No, sign out
            </OctantButton>
          </div>
        </SettingRow>
      )}
      {standing.kind !== "replaced" ? null : (
        <SettingRow
          description={
            ownEnded
              ? "This computer was signed out of your own list, so it cannot be put back. Use the other list, or sign out here."
              : asked
                ? connectReplacedWords(standing.at, now).detail
                : "Nothing changed on this computer. Someone else can sign in as you. Check who can open your mail, then put your list back."
          }
          focused={focused}
          label={connectReplacedWords(standing.at, now).title}
          scope="host"
          settingId="connect-accept"
        >
          <div className="row">
            {asked || ownEnded ? null : putListBack("default")}
            <OctantButton
              disabled={connect.busy}
              onClick={() => void run({ kind: "answer-replaced", mine: true })}
              size="sm"
              type="button"
              variant="secondary"
            >
              {asked ? "Yes, it was me" : "Use the other list"}
            </OctantButton>
            {!asked ? null : (
              <OctantButton
                disabled={connect.busy}
                onClick={() => void run({ kind: "answer-replaced", mine: false })}
                size="sm"
                type="button"
                variant="secondary"
              >
                No
              </OctantButton>
            )}
          </div>
        </SettingRow>
      )}
      {standing.kind !== "service-older" ? null : (
        <SettingsEmptyRow>
          This Octant Connect is older than this app, so it cannot connect your computers for you.
          Update it where it runs.
        </SettingsEmptyRow>
      )}
      {told === undefined ? null : <SettingsState kind="error">{told}</SettingsState>}
      <OctantDialogPresence>
        {!startingOver ? null : (
          <OctantConfirmDialog
            confirmLabel="Start over"
            destructive
            onCancel={() => setStartingOver(false)}
            onConfirm={() => {
              setStartingOver(false);
              void replaceList("start-over");
            }}
            restoreFocus={opener}
            title="Start over with this computer?"
          >
            {nobody ? null : "Do this only if none of your computers can accept this one. "}
            Every computer and device must be accepted again. Passkeys stay. Afterwards, remove any
            you do not know.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {proving === undefined || signedIn === undefined ? null : (
          <ConnectProveDialog
            connect={connect}
            externalUrlHost={props.externalUrlHost}
            onClose={() => setProving(undefined)}
            restoreFocus={opener}
            signedIn={signedIn}
            status={props.status}
            then={proving}
          />
        )}
      </OctantDialogPresence>
    </>
  );
}

/** A computer that is on answers within seconds, so by now none of them is. */
const NO_ANSWER_MS = 10_000;

function AskingComputers() {
  const [unanswered, setUnanswered] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setUnanswered(true), NO_ANSWER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return unanswered
    ? "No computer has answered yet. Open Octant on one you already use. After several tries, a new code can take ten minutes."
    : "Asking your computers…";
}
