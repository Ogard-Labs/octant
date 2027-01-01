import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { connectAddressName, connectRefusalWords } from "@octant/client-runtime/connect-words";
import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import type { ShellSettings } from "@octant/contracts/shell";
import { PUBLIC_OCTANT_CONNECT } from "@octant/domain/public-octant-connect";
import { useId, useRef, useState, type ReactNode } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import {
  SettingAnchor,
  SettingGroup,
  SettingRow,
  SettingsAddField,
  SettingsEmptyRow,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import type { HubAdministrationBridge, OctantHostBridge } from "../shell/hostBridge";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { useConnectAcceptDialog } from "./ConnectAcceptDialog";
import { ConnectComputerChoices } from "./ConnectComputerChoices";
import { ConnectSetupGuide } from "./ConnectSetupGuide";
import { ConnectShareAddress } from "./ConnectShareAddress";
import { ConnectSignIn } from "./ConnectSignIn";
import {
  ConnectStandingRows,
  connectStandingIsSettled,
  connectStandingNeedsPerson,
} from "./ConnectStandingRows";
import { ConnectDataRows, ConnectGoesRow, ConnectTermsRow } from "./ConnectTermsAndData";
import { connectSignedOutWords } from "./connectWindowWords";
import { useConnectAccount, type ConnectAccountParts } from "./useConnectAccount";
import { useConnectPage, type ConnectHost } from "./useConnectHost";
import { useConnectShares } from "./useConnectShares";

/**
 * Octant Connect on Settings › Computers & devices: sign this computer in to a
 * service the person runs, accept their other computers and devices once, and
 * choose which computers this app shows. What the account holds stands in the
 * page's one list. Rules live in docs/design/octant-connect.md.
 */
export interface OctantConnectOptions {
  readonly hub: HubAdministrationBridge;
  /** How this app adds the person's other computers. Desktop app only. */
  readonly addComputerThroughConnect?: OctantHostBridge["addComputerThroughConnect"];
  readonly settings: Pick<ShellSettings, "userProfile">;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly publicLinks?:
    | Pick<CanvasClient, "publicLinkSettings" | "setPublicLinkSettings">
    | undefined;
  readonly externalUrlHost?: ExternalUrlHost | undefined;
  readonly focusedSetting?: string | undefined;
  readonly now?: (() => number) | undefined;
}

export interface OctantConnectParts {
  /** What the person must answer about being accepted, while there is something to. */
  readonly accept: ReactNode;
  /** The account's computers and devices; absent while signed out, or not accepted yet. */
  readonly list: ConnectAccountParts | undefined;
  /** Signing in, and what this computer lets Connect do. */
  readonly section: ReactNode;
}

/** With no service that Octant comes with, there is only one a person runs. */
const introduction = (): string =>
  `${PUBLIC_OCTANT_CONNECT === undefined ? "A service you run yourself. " : ""}Sign in once on each device, and all your computers connect wherever you are.`;

/** A paired browser signs nothing in: that is done on the computer itself. */
export function OctantConnectElsewhere() {
  return (
    <SettingAnchor settingId="connect-address">
      <SettingsSection description={introduction()} title="Octant Connect">
        <SettingsEmptyRow>
          Each computer signs itself in, in its own Octant app or with the{" "}
          <code>octant connect</code> command.
        </SettingsEmptyRow>
      </SettingsSection>
    </SettingAnchor>
  );
}

export function OctantConnect(
  props: OctantConnectOptions & {
    readonly children: (parts: OctantConnectParts) => ReactNode;
  },
) {
  const connect = useConnectPage(props.hub);
  const { status } = connect;
  const [ended, setEnded] = useState<string>();
  const display = useSettingsDisplay();
  const account = useConnectAccount({
    addComputerThroughConnect: props.addComputerThroughConnect,
    connect,
    externalUrlHost: props.externalUrlHost,
    focusedSetting: props.focusedSetting,
    hub: props.hub,
    now: props.now,
  });
  if (status === undefined) {
    return props.children({
      accept: null,
      list: undefined,
      section: (
        <SettingsSection description={introduction()} title="Octant Connect">
          <SettingsState kind={connect.unread === undefined ? "loading" : "error"}>
            {connect.unread ?? "Reading Octant Connect…"}
          </SettingsState>
        </SettingsSection>
      ),
    });
  }
  const { signedIn } = status;
  const unread =
    connect.unread === undefined ? null : (
      <SettingsState kind="error">{connect.unread}</SettingsState>
    );
  if (signedIn === undefined || signedIn.contact === "ended") {
    return props.children({
      accept: null,
      list: undefined,
      section: (
        <SettingsSection
          description={introduction()}
          id="settings-octant-connect"
          title="Octant Connect"
        >
          <div className="setgroup">
            <ConnectSignIn
              connect={connect}
              externalUrlHost={props.externalUrlHost}
              focused={
                props.focusedSetting?.startsWith("connect-") === true &&
                props.focusedSetting !== "connect-setup"
              }
              // A later sign-in starts from the address of the one that ended.
              key={signedIn?.entryId ?? "first"}
              startAddress={signedIn?.address}
            />
            {signedIn === undefined ? (
              <ConnectSetupGuide
                focused={props.focusedSetting === "connect-setup"}
                host={props.externalUrlHost}
              />
            ) : (
              <SettingRow
                description="To change account, sign out here first."
                label={display.text(signedIn.email, "account")}
                scope="host"
                settingId="connect-account"
              >
                <SignOutButton connect={connect} hub={props.hub} onSignedOut={setEnded} />
              </SettingRow>
            )}
          </div>
          {signedIn === undefined ? null : (
            <SettingsState kind="error">
              This computer's sign-in to{" "}
              {display.text(connectAddressName(signedIn.address), "host")} has ended. Sign in again
              with the same address.
            </SettingsState>
          )}
          {signedIn !== undefined || ended === undefined ? null : (
            <SettingsState kind="error">{ended}</SettingsState>
          )}
          {unread}
        </SettingsSection>
      ),
    });
  }
  const focusedSetting = drawnSetting(props.focusedSetting, status, signedIn);
  return props.children({
    accept: (
      <Accept
        connect={connect}
        externalUrlHost={props.externalUrlHost}
        focusedSetting={focusedSetting}
        now={props.now}
        status={status}
      />
    ),
    list: account,
    section: (
      <SignedIn
        account={account}
        connect={connect}
        externalUrlHost={props.externalUrlHost}
        focusedSetting={focusedSetting}
        hub={props.hub}
        // Another sign-in is another name to edit.
        key={signedIn.entryId}
        now={props.now}
        onSettingsChange={props.onSettingsChange}
        onSignedOut={setEnded}
        profile={props.settings.userProfile}
        publicLinks={props.publicLinks}
        signedIn={signedIn}
        status={status}
        unread={unread}
      />
    ),
  });
}

type SignedInStatus = NonNullable<ConnectHostStatus["signedIn"]>;

/**
 * A link to a row of Connect that is not drawn now lands on what it depends on:
 * being accepted, or the sign-in. The page's other rows are not Connect's to move.
 */
function drawnSetting(
  wanted: string | undefined,
  status: ConnectHostStatus,
  signedIn: SignedInStatus,
): string | undefined {
  if (wanted?.startsWith("connect-") !== true) return wanted;
  if (wanted === "connect-address" || wanted === "connect-name") return wanted;
  if (wanted === "connect-terms") return signedIn.terms === undefined ? "connect-address" : wanted;
  if (wanted === "connect-goes") return signedIn.goesAt === undefined ? "connect-address" : wanted;
  if (wanted === "connect-copy" || wanted === "connect-delete-account") {
    // Signed in from the command line, it may do neither.
    if (signedIn.role === "computer") return "connect-address";
    if (wanted === "connect-delete-account") return wanted;
  }
  const needsPerson = connectStandingNeedsPerson(status);
  if (wanted === "connect-accept") return needsPerson ? wanted : "connect-address";
  if (!connectStandingIsSettled(status)) return needsPerson ? "connect-accept" : "connect-address";
  return wanted === "connect-setup" ||
    (wanted === "connect-provider" && signedIn.provider === undefined) ||
    (wanted === "connect-share" && signedIn.shareAddress === undefined)
    ? "connect-address"
    : wanted;
}

/**
 * What the person must answer about being accepted, first on the page. The
 * dialog that takes a code stands beside the rows and outlives them, since the
 * row it was opened from goes with the request.
 */
function Accept(
  props: Pick<OctantConnectOptions, "externalUrlHost" | "focusedSetting" | "now"> & {
    readonly connect: ConnectHost;
    readonly status: ConnectHostStatus;
  },
) {
  const { connect, status } = props;
  const accept = useConnectAcceptDialog(connect, { now: props.now });
  return (
    <>
      {/* Why the list was not changed is said here too while no row stands yet. */}
      {!connectStandingNeedsPerson(status) && status.notDone === undefined ? null : (
        <SettingsSection
          description="You accept each computer and device once, on a computer you already use."
          title="Accept"
        >
          <div className="setgroup">
            <ConnectStandingRows
              connect={connect}
              externalUrlHost={props.externalUrlHost}
              focusedSetting={props.focusedSetting}
              now={props.now}
              onEnterCode={accept.open}
              status={status}
            />
          </div>
        </SettingsSection>
      )}
      {accept.dialog}
    </>
  );
}

function SignOutButton(props: {
  readonly connect: ConnectHost;
  readonly hub: HubAdministrationBridge;
  /** Then nobody is left to accept it again. */
  readonly onlyComputer?: boolean;
  /** What is left to say once nothing is signed in. */
  readonly onSignedOut: (reason: string | undefined) => void;
}) {
  const { connect } = props;
  const shares = useConnectShares(props.hub, { for: "notice" });
  const [asking, setAsking] = useState(false);
  const [confirmSharesLast, setConfirmSharesLast] = useState(false);
  const [recovery, setRecovery] = useState<"shares-incomplete" | "shares-unchecked">();
  const [recoveryRequiresConfirm, setRecoveryRequiresConfirm] = useState(false);
  const recoveryTitleId = useId();
  const recoveryDescId = useId();
  const opener = useRef<HTMLElement | null>(null);
  const openSharesCount = (shares?.status?.own.length ?? 0) + (shares?.status?.others.length ?? 0);
  // Only omit the share-closure disclosure when sharing is confirmed off with zero open shares.
  const sharesConfirmedEmpty =
    shares !== undefined &&
    shares.status?.lookedAt !== undefined &&
    shares.status.takes === false &&
    shares.status.problem === undefined &&
    openSharesCount === 0;

  const attemptSignOut = async (options?: {
    readonly sharesAnyway?: true;
    readonly confirmShares?: false;
  }) => {
    const sharesAnyway = options?.sharesAnyway === true;
    const command = sharesAnyway
      ? ({ kind: "sign-out", sharesAnyway: true } as const)
      : options?.confirmShares === false
        ? ({ kind: "sign-out", confirmShares: false } as const)
        : ({ kind: "sign-out" } as const);
    const outcome = await connect.run(command);
    if (outcome.status?.signedIn !== undefined && outcome.kind === "shares-last") {
      setRecovery(undefined);
      setRecoveryRequiresConfirm(false);
      setConfirmSharesLast(true);
      return;
    }
    if (
      outcome.status?.signedIn !== undefined &&
      (outcome.kind === "shares-incomplete" || outcome.kind === "shares-unchecked")
    ) {
      setConfirmSharesLast(false);
      setRecoveryRequiresConfirm(options?.confirmShares === false);
      setRecovery(outcome.kind);
      return;
    }
    setConfirmSharesLast(false);
    setRecoveryRequiresConfirm(false);
    setRecovery(undefined);
    const left = connectSignedOutWords(outcome);
    if (sharesAnyway) {
      const shareNote =
        "Some shared artifacts could not be closed or left first; other people may still have access until you stop sharing from another accepted computer.";
      props.onSignedOut(
        left === undefined
          ? `Signed out here. ${shareNote}`
          : `Signed out here. ${shareNote} ${left}`,
      );
      return;
    }
    props.onSignedOut(left === undefined ? undefined : `Signed out here. ${left}`);
  };

  return (
    <>
      <OctantButton
        aria-haspopup="dialog"
        disabled={connect.busy}
        onClick={(event) => {
          opener.current = event.currentTarget;
          void shares?.refresh();
          setAsking(true);
        }}
        size="sm"
        type="button"
        variant="destructive"
      >
        Sign out…
      </OctantButton>
      <OctantDialogPresence>
        {!asking ? null : (
          <OctantConfirmDialog
            confirmLabel="Sign out"
            destructive
            onCancel={() => setAsking(false)}
            onConfirm={() => {
              setAsking(false);
              void attemptSignOut(sharesConfirmedEmpty ? { confirmShares: false } : undefined);
            }}
            restoreFocus={opener}
            title="Sign this computer out?"
          >
            It leaves your computers, and the ones added through Octant Connect leave this app. What
            you paired with a code stays paired.{" "}
            {props.onlyComputer === true
              ? "This is the only computer on your list. If you sign in again, it starts a new list, and you accept your other devices again."
              : "If you sign in again, you accept it again."}
            {!sharesConfirmedEmpty
              ? " Any shared artifact where this is your only computer will be closed or left, and nobody can come back to those shares afterwards."
              : ""}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {!confirmSharesLast ? null : (
          <OctantConfirmDialog
            confirmLabel="Close shares and sign out"
            destructive
            onCancel={() => setConfirmSharesLast(false)}
            onConfirm={() => {
              setConfirmSharesLast(false);
              void attemptSignOut();
            }}
            restoreFocus={opener}
            title="Close shared artifacts and sign out?"
          >
            This is your only computer in one or more shared artifacts. Signing out here will close
            or leave them, and nobody can come back to those shares afterwards.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {recovery === undefined ? null : (
          <OctantDialog
            describedBy={recoveryDescId}
            label="Sign out without finishing shares"
            labelledBy={recoveryTitleId}
            onClose={() => setRecovery(undefined)}
            open
          >
            <OctantDialogHeader
              description="Octant could not finish closing or leaving your shared artifacts. If you sign out here, other people may still have access, and you may need another accepted computer to stop sharing."
              descriptionId={recoveryDescId}
              onClose={() => setRecovery(undefined)}
              title="Sign out without finishing shares?"
              titleId={recoveryTitleId}
            />
            <OctantDialogFooter>
              <OctantButton
                disabled={connect.busy}
                onClick={() => setRecovery(undefined)}
                type="button"
                variant="secondary"
              >
                Cancel
              </OctantButton>
              <OctantButton
                disabled={connect.busy}
                onClick={() =>
                  void attemptSignOut(
                    recoveryRequiresConfirm ? { confirmShares: false } : undefined,
                  )
                }
                type="button"
                variant="secondary"
              >
                Try again
              </OctantButton>
              <OctantButton
                disabled={connect.busy}
                onClick={() => void attemptSignOut({ sharesAnyway: true })}
                type="button"
                variant="destructive"
              >
                Sign out here anyway
              </OctantButton>
            </OctantDialogFooter>
          </OctantDialog>
        )}
      </OctantDialogPresence>
    </>
  );
}

const CONTACT: Readonly<Record<SignedInStatus["contact"], string>> = {
  connected: "In contact",
  connecting: "Trying to get in contact",
  ended: "Signed out",
};

function SignedIn(
  props: Pick<
    OctantConnectOptions,
    "externalUrlHost" | "focusedSetting" | "hub" | "now" | "onSettingsChange" | "publicLinks"
  > & {
    readonly connect: ConnectHost;
    readonly status: ConnectHostStatus;
    readonly signedIn: SignedInStatus;
    readonly profile: ShellSettings["userProfile"];
    /** What the account holds, once this computer is in. */
    readonly account: ConnectAccountParts | undefined;
    readonly unread: ReactNode;
    readonly onSignedOut: (reason: string | undefined) => void;
  },
) {
  const { connect, signedIn, status } = props;
  const display = useSettingsDisplay();
  const [name, setName] = useState(signedIn.name);
  const [problem, setProblem] = useState<string>();
  const change = async (command: Parameters<ConnectHost["run"]>[0]) =>
    setProblem((await connect.run(command)).refused);
  const focused = (settingId: string) => props.focusedSetting === settingId;
  const now = props.now?.() ?? Date.now();
  return (
    <SettingsSection
      description={introduction()}
      id="settings-octant-connect"
      title="Octant Connect"
    >
      <div className="setgroup">
        {signedIn.goesAt === undefined ? null : (
          <ConnectGoesRow
            connect={connect}
            focused={focused("connect-goes")}
            goesAt={signedIn.goesAt}
            now={now}
          />
        )}
        <SettingRow
          description={`${display.text(connectAddressName(signedIn.address), "host")} · ${CONTACT[signedIn.contact]}`}
          focused={focused("connect-address")}
          label={display.text(signedIn.email, "account")}
          scope="host"
          settingId="connect-address"
        >
          <SignOutButton
            connect={connect}
            hub={props.hub}
            onSignedOut={props.onSignedOut}
            onlyComputer={props.account?.onlyComputer === true}
          />
        </SettingRow>
        <SettingRow
          description="What your other apps call it, on Octant Connect only."
          focused={focused("connect-name")}
          htmlFor="connect-name-field"
          label="Name of this computer"
          scope="host"
          settingId="connect-name"
        >
          <SettingsAddField>
            <OctantInput
              id="connect-name-field"
              maxLength={64}
              {...display.field(name, setName, "host")}
            />
            <OctantButton
              disabled={connect.busy || name.trim() === "" || name.trim() === signedIn.name}
              onClick={() => void change({ kind: "rename", name: name.trim() })}
              size="sm"
              type="button"
              variant="secondary"
            >
              Save
            </OctantButton>
          </SettingsAddField>
        </SettingRow>
        {signedIn.terms === undefined ? null : (
          <ConnectTermsRow
            connect={connect}
            externalUrlHost={props.externalUrlHost}
            focused={focused("connect-terms")}
            now={now}
            terms={signedIn.terms}
          />
        )}
      </div>
      {signedIn.problem === undefined ? null : (
        <SettingsState kind="error">{connectRefusalWords(signedIn.problem)}</SettingsState>
      )}
      {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
      {props.unread}
      {!connectStandingIsSettled(status) ? (
        // Whoever lost every other computer has to be able to delete it from here.
        signedIn.role === "computer" ? null : (
          <SettingGroup label="Account">
            <ConnectDataRows
              connect={connect}
              focusedSetting={props.focusedSetting}
              hub={props.hub}
              now={now}
              offersCopy={false}
              signedIn={signedIn}
            />
          </SettingGroup>
        )
      ) : (
        <>
          <SettingGroup label="This computer">
            <ConnectComputerChoices
              connect={connect}
              focusedSetting={props.focusedSetting}
              // Another account's groups are chosen anew.
              key={`${signedIn.address} ${signedIn.email}`}
              onSettingsChange={props.onSettingsChange}
              profile={props.profile}
              status={status}
            />
            {signedIn.shareAddress === undefined ? null : (
              <ConnectShareAddress
                client={props.publicLinks}
                focused={focused("connect-share")}
                links={signedIn.links}
                shareAddress={signedIn.shareAddress}
              />
            )}
          </SettingGroup>
          {props.account?.account}
        </>
      )}
    </SettingsSection>
  );
}
