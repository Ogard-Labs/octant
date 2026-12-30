import { connectLibraryNotHereWords } from "@octant/client-runtime/connect-library-words";
import {
  connectAddressName,
  connectDeletionWords,
  connectLinkedWords,
  connectTermsWords,
} from "@octant/client-runtime/connect-words";
import type {
  ConnectHostStatus,
  ConnectLeaveWhen,
  ConnectLeaving,
  ConnectTerms,
} from "@octant/contracts/octant-connect";
import { useContext, useEffect, useId, useRef, useState, type RefObject } from "react";
import { SettingRow, SettingsState, SettingsStateWord } from "../settings/primitives";
import { SettingsSetupLink } from "../settings/SettingsSetupLink";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { openExternalUrl, type ExternalUrlHost } from "../shell/openExternalUrl";
import { WindowNoticeContext } from "../shell/windowNotice";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantField, OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantFormDialog } from "../ui/base/OctantFormDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToast } from "../ui/base/OctantToast";
import { saveFile } from "../ui/saveFile";
import { connectCalendarDay, connectDay, connectMoment } from "./connectWindowWords";
import type { ConnectHost, ConnectOutcome } from "./useConnectHost";
import { useConnectLibrary } from "./useConnectLibrary";
import { useConnectShares } from "./useConnectShares";

// What a person is told and can do about themselves on an Octant Connect: the
// terms they accept by signing in, a copy of what is kept about them, and the
// end of their account. Rules: docs/design/connect-terms-and-data.md.

type SignedIn = NonNullable<ConnectHostStatus["signedIn"]>;

const COPY_NAME = "octant-connect-copy.json";
/** One that waits, or that was not on every list that something was left under. */
const NOT_FROM_HERE =
  "This sign-in may not do that. Accept this computer on another one of yours first, or sign in here again with a passkey.";
const whyNot = ({ kind, refused }: ConnectOutcome): string | undefined =>
  kind === "not-allowed" ? NOT_FROM_HERE : refused;

/** Said above whatever asks who the person is, with both pages to open. */
export function ConnectTermsSentence(props: {
  readonly address: string;
  readonly pages: Pick<ConnectTerms, "privacy" | "terms">;
  readonly externalUrlHost: ExternalUrlHost | undefined;
}) {
  const { privacy, terms } = props.pages;
  return (
    <p className="setgroup-note connect-terms">
      {connectLinkedWords(connectTermsWords(props.address), [terms, privacy]).map(
        ({ opens, text }) =>
          opens === undefined ? (
            text
          ) : (
            <SettingsSetupLink host={props.externalUrlHost} href={opens} key={text}>
              {text}
            </SettingsSetupLink>
          ),
      )}
    </p>
  );
}

/** That the account was asked to be deleted, first among its rows until it is kept or gone. */
export function ConnectGoesRow(props: {
  readonly connect: ConnectHost;
  readonly goesAt: string;
  readonly focused: boolean;
  readonly now: number;
}) {
  const { connect } = props;
  const [problem, setProblem] = useState<string>();
  return (
    <>
      <SettingRow
        description={`Everything kept there goes ${connectMoment(props.goesAt, props.now)}, unless one of your computers stops it first.`}
        focused={props.focused}
        label="Your account will be deleted"
        scope="host"
        settingId="connect-goes"
      >
        <OctantButton
          disabled={connect.busy}
          onClick={() =>
            void connect.run({ kind: "keep-account" }).then((done) => setProblem(whyNot(done)))
          }
          size="sm"
          type="button"
          variant="secondary"
        >
          Keep my account
        </OctantButton>
      </SettingRow>
      {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
    </>
  );
}

/** The terms and the privacy notice of the service, for as long as it has any. */
export function ConnectTermsRow(props: {
  readonly connect: ConnectHost;
  readonly terms: NonNullable<SignedIn["terms"]>;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly focused: boolean;
  readonly now: number;
}) {
  const { connect, now } = props;
  const { acceptedAt, from, privacy, terms } = props.terms;
  const [problem, setProblem] = useState<string>();
  const day = connectCalendarDay(from, now);
  const link = (href: string, words: string) => (
    <SettingsSetupLink host={props.externalUrlHost} href={href}>
      {words}
    </SettingsSetupLink>
  );
  return (
    <>
      <SettingRow
        description={
          <>
            {acceptedAt === undefined ? (
              <>
                New {link(terms, "terms")} hold from {day}.
              </>
            ) : (
              <>
                You accepted the {link(terms, "terms")} from {day}.
              </>
            )}{" "}
            The {link(privacy, "privacy notice")} says what is kept about you.
          </>
        }
        focused={props.focused}
        label="Terms"
        scope="host"
        settingId="connect-terms"
      >
        {acceptedAt === undefined ? (
          <OctantButton
            disabled={connect.busy}
            onClick={() =>
              void connect
                .run({ kind: "accept-terms", from })
                .then(({ refused }) => setProblem(refused))
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            Accept
          </OctantButton>
        ) : (
          <SettingsStateWord tone="ok">Accepted {connectDay(acceptedAt, now)}</SettingsStateWord>
        )}
      </SettingRow>
      {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
    </>
  );
}

/**
 * The two rows an account ends on: a copy of what is kept about it, and its
 * end. A computer that waits to be accepted has the second alone, since a
 * person who lost every other one has to be able to delete it too.
 */
export function ConnectDataRows(props: {
  readonly connect: ConnectHost;
  readonly hub: HubAdministrationBridge;
  readonly signedIn: SignedIn;
  readonly offersCopy: boolean;
  readonly focusedSetting: string | undefined;
  readonly now: number;
}) {
  const { connect, now, signedIn } = props;
  const say = useContext(WindowNoticeContext);
  const [copied, setCopied] = useState<{ readonly refused?: string }>();
  const [isDeleting, setIsDeleting] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const where = connectAddressName(signedIn.address);

  const take = async () => {
    setCopied(undefined);
    const outcome = await connect.run({ kind: "take-copy" });
    const { copy } = outcome;
    const isSaved =
      copy !== undefined && saveFile(COPY_NAME, new Blob([copy], { type: "application/json" }));
    setCopied(
      isSaved ? {} : { refused: whyNot(outcome) ?? "Octant could not save a file from here." },
    );
  };
  const done = (when: ConnectLeaveWhen, goesAt: string | undefined) => {
    setIsDeleting(false);
    if (when === "now") {
      say?.({
        title: `Your account on ${where} is deleted`,
        detail: "This computer is signed out of it, and every artifact on it is still here.",
        tone: "success",
      });
      return;
    }
    say?.({
      title: "Your account will be deleted",
      detail: `${where} deletes it ${goesAt === undefined ? "in seven days" : connectMoment(goesAt, now)}. Any of your computers can stop it until then.`,
    });
  };
  return (
    <>
      {!props.offersCopy ? null : (
        <SettingRow
          description={`Everything ${where} keeps about you, without your artifacts and public links.`}
          focused={props.focusedSetting === "connect-copy"}
          label="Your data"
          scope="host"
          settingId="connect-copy"
        >
          <OctantButton
            aria-label="Download your data"
            disabled={connect.busy}
            onClick={() => void take()}
            size="sm"
            type="button"
            variant="secondary"
          >
            Download…
          </OctantButton>
        </SettingRow>
      )}
      {copied === undefined ? null : copied.refused === undefined ? (
        <SettingsState kind="success">Saved {COPY_NAME}.</SettingsState>
      ) : (
        <SettingsState kind="error">{copied.refused}</SettingsState>
      )}
      <SettingRow
        description={`Deletes everything ${where} keeps for you and leaves the artifacts on your computers.`}
        focused={props.focusedSetting === "connect-delete-account"}
        label="Delete account"
        scope="host"
        settingId="connect-delete-account"
      >
        <OctantButton
          aria-haspopup="dialog"
          disabled={connect.busy}
          onClick={(event) => {
            opener.current = event.currentTarget;
            setIsDeleting(true);
          }}
          size="sm"
          type="button"
          variant="destructive"
        >
          Delete my account…
        </OctantButton>
      </SettingRow>
      <OctantDialogPresence>
        {!isDeleting ? null : (
          <ConnectDeleteDialog
            connect={connect}
            hub={props.hub}
            onClose={() => setIsDeleting(false)}
            onDone={done}
            restoreFocus={opener}
            signedIn={signedIn}
          />
        )}
      </OctantDialogPresence>
    </>
  );
}

/**
 * Says what goes, what stays and when, and what this computer may not have of
 * what goes. The person types their address, since nothing brings it back.
 */
function ConnectDeleteDialog(props: {
  readonly connect: ConnectHost;
  readonly hub: HubAdministrationBridge;
  readonly signedIn: SignedIn;
  readonly restoreFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onDone: (when: ConnectLeaveWhen, goesAt: string | undefined) => void;
}) {
  const { connect, signedIn } = props;
  const { run } = connect;
  const id = useId();
  const library = useConnectLibrary(props.hub, { for: "notice" });
  const shares = useConnectShares(props.hub, { for: "notice" });
  const [may, setMay] = useState<ConnectLeaving>();
  const [typed, setTyped] = useState("");
  const [refused, setRefused] = useState<string>();
  const [sharesUnresolved, setSharesUnresolved] = useState<string>();
  useEffect(() => {
    let isClosed = false;
    void run({ kind: "look-at-leaving" }).then((outcome) => {
      if (isClosed) return;
      setMay(outcome.leaving);
      setRefused(outcome.refused);
    });
    return () => {
      isClosed = true;
    };
  }, [run]);

  const where = connectAddressName(signedIn.address);
  const isTyped = typed.trim().toLowerCase() === signedIn.email.toLowerCase();
  const when = may === "no" ? undefined : may;
  const isRead = library?.status !== undefined || library?.unread === true;
  const notHere = isRead ? connectLibraryNotHereWords(library?.status) : undefined;
  const ownShares = shares?.status?.own ?? [];
  const otherShares = shares?.status?.others ?? [];
  const shareSummary = (() => {
    const parts: string[] = [];
    if (ownShares.length > 0) {
      const names = ownShares
        .slice(0, 5)
        .map((item) => item.title ?? "Untitled artifact")
        .join(", ");
      const rest = ownShares.length > 5 ? ` and ${String(ownShares.length - 5)} more` : "";
      parts.push(
        `People you share ${ownShares.length === 1 ? "an artifact" : `${String(ownShares.length)} artifacts`} with (${names}${rest}) will lose access.`,
      );
    }
    if (otherShares.length > 0) {
      parts.push(
        `You will leave ${otherShares.length === 1 ? "1 artifact" : `${String(otherShares.length)} artifacts`} shared with you.`,
      );
    }
    return parts.length === 0 ? undefined : parts.join(" ");
  })();
  // Enter asks as the button does, so neither comes before what would be lost is said.
  const canDelete = when !== undefined && isRead && isTyped;
  const remove = async (sharesAnyway?: true) => {
    if (!canDelete || connect.busy) return;
    setRefused(undefined);
    const outcome = await run(
      sharesAnyway === true
        ? { kind: "delete-account", when, sharesAnyway: true }
        : { kind: "delete-account", when },
    );
    if (outcome.refused === undefined) {
      setSharesUnresolved(undefined);
      props.onDone(when, outcome.status?.signedIn?.goesAt);
      return;
    }
    if (
      when === "now" &&
      (outcome.kind === "shares-incomplete" || outcome.kind === "shares-unchecked")
    ) {
      setSharesUnresolved(outcome.refused);
      return;
    }
    setRefused(whyNot(outcome));
  };
  const errorId = `${id}-error`;
  return (
    <OctantFormDialog
      confirmDisabled={!canDelete}
      confirmLabel={
        when === "later"
          ? "Delete in seven days"
          : sharesUnresolved !== undefined
            ? "Delete account anyway"
            : "Delete account"
      }
      confirmReason={
        may === undefined
          ? refused === undefined
            ? `Asking ${where}…`
            : undefined
          : when === undefined
            ? "Not from this sign-in."
            : isTyped
              ? undefined
              : "Type the address."
      }
      destructive
      details={
        <>
          {may !== "no" ? null : (
            <OctantAlert tone="warning">
              This sign-in may not delete the account. Accept this computer on another one of yours
              first, or sign in here again with a passkey. Whoever runs {where} can delete it for
              you too.
            </OctantAlert>
          )}
          {may !== "later" ? null : (
            <OctantAlert tone="neutral">
              It goes in seven days, and any of your computers can stop it until then. Your
              computers go on accepting each other on networks they share, until you sign out on
              each of them.
            </OctantAlert>
          )}
          {when === undefined || notHere === undefined ? null : (
            <OctantAlert tone="warning">{notHere}</OctantAlert>
          )}
          {when === undefined || shareSummary === undefined ? null : (
            <OctantAlert tone="warning">{shareSummary}</OctantAlert>
          )}
          {sharesUnresolved === undefined ? null : (
            <OctantAlert
              action={
                <OctantButton
                  disabled={!canDelete || connect.busy}
                  onClick={() => void remove()}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Try again
                </OctantButton>
              }
              tone="warning"
            >
              {sharesUnresolved}
            </OctantAlert>
          )}
          {when === undefined ? null : (
            <OctantField>
              <OctantFieldLabel htmlFor={`${id}-address`}>
                Type {signedIn.email} to delete it
              </OctantFieldLabel>
              <OctantInput
                {...(refused === undefined
                  ? {}
                  : { "aria-describedby": errorId, "aria-invalid": true })}
                autoComplete="off"
                autoFocus
                id={`${id}-address`}
                onChange={(event) => {
                  setTyped(event.target.value);
                  setRefused(undefined);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  void remove(sharesUnresolved !== undefined ? true : undefined);
                }}
                spellCheck={false}
                value={typed}
              />
            </OctantField>
          )}
          {refused === undefined ? null : (
            <OctantFieldError id={errorId}>{refused}</OctantFieldError>
          )}
        </>
      }
      onCancel={props.onClose}
      onConfirm={() => void remove(sharesUnresolved !== undefined ? true : undefined)}
      pending={connect.busy && when !== undefined}
      restoreFocus={props.restoreFocus}
      title="Delete your Octant Connect account"
    >
      {connectDeletionWords(signedIn.address)}
    </OctantFormDialog>
  );
}

/** Both said once in a window, whatever page is open. They stand in Settings for as long as they hold. */
export function ConnectDataNotices(props: {
  readonly connect: ConnectHost;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly putAway: ReadonlySet<string>;
  readonly onPutAway: (key: string) => void;
}) {
  const { connect, putAway } = props;
  const say = useContext(WindowNoticeContext);
  const signedIn = connect.status?.signedIn;
  if (signedIn === undefined || signedIn.contact === "ended") return null;
  const { goesAt, terms } = signedIn;
  const now = Date.now();
  const where = connectAddressName(signedIn.address);
  /** A notice has no room of its own for why it was not done, so that is another notice. */
  const act = (failed: string, command: Parameters<ConnectHost["run"]>[0]) => () => {
    if (connect.busy) return;
    void connect.run(command).then((outcome) => {
      const detail = whyNot(outcome);
      if (detail !== undefined) say?.({ title: failed, detail, tone: "danger" });
    });
  };
  const goesKey = `goes ${goesAt ?? ""}`;
  const termsKey = `terms ${terms?.from ?? ""}`;
  return (
    <>
      {goesAt === undefined || putAway.has(goesKey) ? null : (
        <OctantToast
          action={[
            {
              label: "Keep my account",
              inPlace: true,
              onSelect: act("Your account still goes", { kind: "keep-account" }),
            },
          ]}
          detail={`Somebody signed in as you asked for it. Everything ${where} keeps for you goes ${connectMoment(goesAt, now)}.`}
          key={goesKey}
          lasting
          onDismiss={() => props.onPutAway(goesKey)}
          title="Your account will be deleted"
          tone="warning"
        />
      )}
      {terms === undefined || terms.acceptedAt !== undefined || putAway.has(termsKey) ? null : (
        <OctantToast
          action={[
            {
              label: "Read",
              onSelect: () => openExternalUrl(props.externalUrlHost, terms.terms),
            },
            {
              label: "Accept",
              inPlace: true,
              onSelect: act("The terms were not accepted", {
                kind: "accept-terms",
                from: terms.from,
              }),
            },
          ]}
          detail={`They hold from ${connectCalendarDay(terms.from, now)}. Read them before you accept.`}
          key={termsKey}
          lasting
          onDismiss={() => props.onPutAway(termsKey)}
          title={`${where} has new terms`}
        />
      )}
    </>
  );
}
