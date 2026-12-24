import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { connectAddressName, connectRefusalWords } from "@octant/client-runtime/connect-words";
import type { ConnectHostAccount, ConnectHostStatus } from "@octant/contracts/octant-connect";
import type { ShellSettings } from "@octant/contracts/shell";
import { useRef, useState } from "react";
import {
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
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { useConnectAcceptDialog } from "./ConnectAcceptDialog";
import { ConnectAccountSection } from "./ConnectAccountSection";
import { ConnectComputerChoices } from "./ConnectComputerChoices";
import { ConnectSetupGuide } from "./ConnectSetupGuide";
import { ConnectShareAddress } from "./ConnectShareAddress";
import { ConnectSignIn } from "./ConnectSignIn";
import {
  ConnectStandingRows,
  connectStandingIsSettled,
  connectStandingNeedsPerson,
} from "./ConnectStandingRows";
import { connectSignedOutWords } from "./connectWindowWords";
import { useConnectPage, type ConnectHost } from "./useConnectHost";

/**
 * Settings › Octant Connect: sign this computer in to a service the person
 * runs, accept their other computers and devices once, and choose which
 * computers this app shows. Rules live in docs/design/octant-connect.md.
 */
export interface OctantConnectSettingsProps {
  /** Absent in a paired browser: a computer is signed in on that computer. */
  readonly hub?: HubAdministrationBridge | undefined;
  /** How this app adds the person's other computers. Desktop app only. */
  readonly addComputerThroughConnect?: OctantHostBridge["addComputerThroughConnect"];
  readonly settings: Pick<ShellSettings, "userProfile">;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly publicLinks?:
    | Pick<CanvasClient, "publicLinkSettings" | "setPublicLinkSettings">
    | undefined;
  readonly externalUrlHost?: ExternalUrlHost | undefined;
  readonly focusedSetting?: string | undefined;
  readonly now?: () => number;
}

const INTRO =
  "A service you run yourself. Sign in once on each device, and all your computers connect wherever you are.";

export default function OctantConnectSettings(props: OctantConnectSettingsProps) {
  const { hub } = props;
  return hub === undefined ? (
    <SettingsSection description={INTRO} title="Sign in">
      <SettingsEmptyRow>
        Sign a computer in on that computer, in the Octant app or with octant connect.
      </SettingsEmptyRow>
    </SettingsSection>
  ) : (
    <ThisComputer {...props} hub={hub} />
  );
}

type ThisComputerProps = OctantConnectSettingsProps & { readonly hub: HubAdministrationBridge };

function ThisComputer(props: ThisComputerProps) {
  const connect = useConnectPage(props.hub);
  const { status } = connect;
  const [ended, setEnded] = useState<string>();
  if (status === undefined) {
    return (
      <SettingsSection description={INTRO} title="Sign in">
        <SettingsState kind={connect.unread === undefined ? "loading" : "error"}>
          {connect.unread ?? "Reading Octant Connect…"}
        </SettingsState>
      </SettingsSection>
    );
  }
  const { signedIn } = status;
  return (
    <div className="settings-section-stack" id="settings-octant-connect">
      {signedIn === undefined || signedIn.contact === "ended" ? (
        <SettingsSection description={INTRO} title="Sign in">
          <div className="setgroup">
            <ConnectSignIn
              connect={connect}
              externalUrlHost={props.externalUrlHost}
              focused={
                props.focusedSetting !== undefined && props.focusedSetting !== "connect-setup"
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
                label={signedIn.email}
                scope="host"
                settingId="connect-account"
              >
                <SignOutButton connect={connect} onSignedOut={setEnded} />
              </SettingRow>
            )}
          </div>
          {signedIn === undefined ? null : (
            <SettingsState kind="error">
              This computer's sign-in to {connectAddressName(signedIn.address)} has ended. Sign in
              again with the same address.
            </SettingsState>
          )}
        </SettingsSection>
      ) : (
        <SignedIn
          {...props}
          connect={connect}
          onSignedOut={setEnded}
          signedIn={signedIn}
          status={status}
        />
      )}
      {signedIn !== undefined || ended === undefined ? null : (
        <SettingsState kind="error">{ended}</SettingsState>
      )}
      {connect.unread === undefined ? null : (
        <SettingsState kind="error">{connect.unread}</SettingsState>
      )}
    </div>
  );
}

type SignedInStatus = NonNullable<ConnectHostStatus["signedIn"]>;

/** A link to a row that is not drawn now lands on what it depends on: being accepted, or the sign-in. */
function drawnSetting(
  wanted: string | undefined,
  now: {
    readonly needsPerson: boolean;
    readonly settled: boolean;
    readonly signedIn: SignedInStatus;
  },
): string | undefined {
  const { needsPerson, settled, signedIn } = now;
  switch (wanted) {
    case undefined:
    case "connect-address":
    case "connect-name":
      return wanted;
    case "connect-accept":
      return needsPerson ? wanted : "connect-address";
    default:
  }
  if (!settled) return needsPerson ? "connect-accept" : "connect-address";
  return wanted === "connect-setup" ||
    (wanted === "connect-provider" && signedIn.provider === undefined) ||
    (wanted === "connect-share" && signedIn.shareAddress === undefined)
    ? "connect-address"
    : wanted;
}

/** Whether the list has no computer left without this one. */
function isOnlyComputer({ accepted, entries, leftBehind }: ConnectHostAccount): boolean {
  const on = new Set(accepted.map(({ entryId }) => entryId));
  const others = entries.filter(({ current, role }) => !current && role !== "device");
  return (
    !others.some(({ entryId }) => on.has(entryId)) && !leftBehind.some((left) => left.computer)
  );
}

function SignOutButton(props: {
  readonly connect: ConnectHost;
  /** Then nobody is left to accept it again. */
  readonly onlyComputer?: boolean;
  /** What is left to say once nothing is signed in. */
  readonly onSignedOut: (reason: string | undefined) => void;
}) {
  const { connect } = props;
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  return (
    <>
      <OctantButton
        aria-haspopup="dialog"
        disabled={connect.busy}
        onClick={(event) => {
          opener.current = event.currentTarget;
          setAsking(true);
        }}
        size="sm"
        type="button"
        variant="secondary"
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
              void connect.run({ kind: "sign-out" }).then((outcome) => {
                const left = connectSignedOutWords(outcome);
                props.onSignedOut(left === undefined ? undefined : `Signed out here. ${left}`);
              });
            }}
            restoreFocus={opener}
            title="Sign this computer out?"
          >
            It leaves your computers, and the ones added through Octant Connect leave this app. What
            you paired with a code stays paired.{" "}
            {props.onlyComputer === true
              ? "This is the only computer on your list. If you sign in again, it starts a new list, and you accept your other devices again."
              : "If you sign in again, you accept it again."}
          </OctantConfirmDialog>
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
  props: ThisComputerProps & {
    readonly connect: ConnectHost;
    readonly status: ConnectHostStatus;
    readonly signedIn: SignedInStatus;
    readonly onSignedOut: (reason: string | undefined) => void;
  },
) {
  const { connect, signedIn, status } = props;
  const [name, setName] = useState(signedIn.name);
  const [problem, setProblem] = useState<string>();
  const [account, setAccount] = useState<ConnectHostAccount>();
  const change = async (command: Parameters<ConnectHost["run"]>[0]) =>
    setProblem((await connect.run(command)).refused);
  const accept = useConnectAcceptDialog(connect, { now: props.now });
  const needsPerson = connectStandingNeedsPerson(status);
  const settled = connectStandingIsSettled(status);
  const focusedSetting = drawnSetting(props.focusedSetting, { needsPerson, settled, signedIn });
  const focused = (settingId: string) => focusedSetting === settingId;
  // Another account's devices are read, and its groups chosen, anew.
  const person = `${signedIn.address} ${signedIn.email}`;
  return (
    <>
      <SettingsSection description={INTRO} title="Sign in">
        <div className="setgroup">
          <SettingRow
            description={`${connectAddressName(signedIn.address)} · ${CONTACT[signedIn.contact]}`}
            focused={focused("connect-address")}
            label={signedIn.email}
            scope="host"
            settingId="connect-address"
          >
            <SignOutButton
              connect={connect}
              onlyComputer={
                status.standing.kind === "in" && account !== undefined && isOnlyComputer(account)
              }
              onSignedOut={props.onSignedOut}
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
                onChange={(event) => setName(event.target.value)}
                value={name}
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
        </div>
        {signedIn.problem === undefined ? null : (
          <SettingsState kind="error">{connectRefusalWords(signedIn.problem)}</SettingsState>
        )}
        {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
      </SettingsSection>
      {/* Why the list was not changed is said here too while no row stands yet. */}
      {!needsPerson && status.notDone === undefined ? null : (
        <SettingsSection
          description="You accept each computer and device once, on a computer you already use."
          title="Accept"
        >
          <div className="setgroup">
            <ConnectStandingRows
              connect={connect}
              externalUrlHost={props.externalUrlHost}
              focusedSetting={focusedSetting}
              now={props.now}
              onEnterCode={accept.open}
              status={status}
            />
          </div>
        </SettingsSection>
      )}
      {accept.dialog}
      {!settled ? null : (
        <>
          <ConnectAccountSection
            addComputerThroughConnect={props.addComputerThroughConnect}
            connect={connect}
            externalUrlHost={props.externalUrlHost}
            focusedSetting={focusedSetting}
            hub={props.hub}
            key={`devices of ${person}`}
            onRead={setAccount}
            signedIn={signedIn}
            status={status}
            {...(props.now === undefined ? {} : { now: props.now })}
          />
          <SettingsSection title="This computer">
            <div className="setgroup">
              <ConnectComputerChoices
                connect={connect}
                focusedSetting={focusedSetting}
                key={`choices of ${person}`}
                onSettingsChange={props.onSettingsChange}
                profile={props.settings.userProfile}
                status={status}
              />
              {signedIn.shareAddress === undefined ? null : (
                <ConnectShareAddress
                  client={props.publicLinks}
                  focused={focused("connect-share")}
                  shareAddress={signedIn.shareAddress}
                />
              )}
            </div>
          </SettingsSection>
        </>
      )}
    </>
  );
}
