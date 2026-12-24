import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { connectAddressName, connectRefusalWords } from "@octant/client-runtime/connect-words";
import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import type { ShellSettings } from "@octant/contracts/shell";
import { useRef, useState, type ReactNode } from "react";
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
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { ConnectComputerChoices } from "./ConnectComputerChoices";
import { ConnectSetupGuide } from "./ConnectSetupGuide";
import { ConnectShareAddress } from "./ConnectShareAddress";
import { ConnectSignIn } from "./ConnectSignIn";
import { ConnectStandingRows, connectStandingNeedsPerson } from "./ConnectStandingRows";
import { useConnectAccount, type ConnectAccountParts } from "./useConnectAccount";
import { useConnectPage, type ConnectHost } from "./useConnectHost";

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
  /** The account's computers and devices; absent while signed out. */
  readonly list: ConnectAccountParts | undefined;
  /** Signing in, and what this computer lets Connect do. */
  readonly section: ReactNode;
}

const INTRO =
  "A service you run yourself. Sign in once on each device, and all your computers connect wherever you are.";

/** A paired browser signs nothing in: that is done on the computer itself. */
export function OctantConnectElsewhere() {
  return (
    <SettingAnchor settingId="connect-address">
      <SettingsSection description={INTRO} title="Octant Connect">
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
        <SettingsSection description={INTRO} title="Octant Connect">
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
        <SettingsSection description={INTRO} id="settings-octant-connect" title="Octant Connect">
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
            ) : null}
          </div>
          {signedIn === undefined ? null : (
            <SettingsState kind="error">
              This computer's sign-in to {connectAddressName(signedIn.address)} has ended. Sign in
              again with the same address.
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
  // A link to a row that is not drawn now lands on the sign-in it depends on.
  const focusedSetting =
    props.focusedSetting === "connect-setup" ||
    (props.focusedSetting === "connect-provider" && signedIn.provider === undefined) ||
    (props.focusedSetting === "connect-share" && signedIn.shareAddress === undefined) ||
    (props.focusedSetting === "connect-accept" && !connectStandingNeedsPerson(status))
      ? "connect-address"
      : props.focusedSetting;
  return props.children({
    accept: !connectStandingNeedsPerson(status) ? null : (
      <SettingsSection
        description="You accept each computer and device once, on a computer you already use."
        title="Accept"
      >
        <div className="setgroup">
          <ConnectStandingRows connect={connect} focusedSetting={focusedSetting} status={status} />
        </div>
      </SettingsSection>
    ),
    list: account,
    section: (
      <SignedIn
        account={account?.account}
        connect={connect}
        focusedSetting={focusedSetting}
        // Another sign-in is another name to edit.
        key={signedIn.entryId}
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

const CONTACT: Readonly<Record<SignedInStatus["contact"], string>> = {
  connected: "In contact",
  connecting: "Trying to get in contact",
  ended: "Signed out",
};

function SignedIn(
  props: Pick<OctantConnectOptions, "onSettingsChange" | "publicLinks" | "focusedSetting"> & {
    readonly connect: ConnectHost;
    readonly status: ConnectHostStatus;
    readonly signedIn: SignedInStatus;
    readonly profile: ShellSettings["userProfile"];
    /** The account's own rows, as a group of this section. */
    readonly account: ReactNode;
    readonly unread: ReactNode;
    /** What is left to say once nothing is signed in. */
    readonly onSignedOut: (reason: string | undefined) => void;
  },
) {
  const { connect, signedIn, status } = props;
  const [name, setName] = useState(signedIn.name);
  const [problem, setProblem] = useState<string>();
  const [leaving, setLeaving] = useState(false);
  const leaveOpener = useRef<HTMLElement | null>(null);
  const change = async (command: Parameters<ConnectHost["run"]>[0]) =>
    setProblem((await connect.run(command)).refused);
  const focused = (settingId: string) => props.focusedSetting === settingId;
  return (
    <SettingsSection description={INTRO} id="settings-octant-connect" title="Octant Connect">
      <div className="setgroup">
        <SettingRow
          description={`${connectAddressName(signedIn.address)} · ${CONTACT[signedIn.contact]}`}
          focused={focused("connect-address")}
          label={signedIn.email}
          scope="host"
          settingId="connect-address"
        >
          <OctantButton
            aria-haspopup="dialog"
            disabled={connect.busy}
            onClick={(event) => {
              leaveOpener.current = event.currentTarget;
              setLeaving(true);
            }}
            size="sm"
            type="button"
            variant="destructive"
          >
            Sign out…
          </OctantButton>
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
      {props.unread}
      <SettingGroup label="This computer">
        <ConnectComputerChoices
          connect={connect}
          focusedSetting={props.focusedSetting}
          onSettingsChange={props.onSettingsChange}
          profile={props.profile}
          status={status}
        />
        {signedIn.shareAddress === undefined ? null : (
          <ConnectShareAddress
            client={props.publicLinks}
            focused={focused("connect-share")}
            shareAddress={signedIn.shareAddress}
          />
        )}
      </SettingGroup>
      {props.account}
      <OctantDialogPresence>
        {!leaving ? null : (
          <OctantConfirmDialog
            confirmLabel="Sign out"
            destructive
            onCancel={() => setLeaving(false)}
            onConfirm={() => {
              setLeaving(false);
              void connect.run({ kind: "sign-out" }).then(({ refused }) => {
                props.onSignedOut(
                  refused === undefined
                    ? undefined
                    : "Signed out here. Octant Connect did not confirm it, so this computer may still be on your list. Take it off on another of your computers.",
                );
              });
            }}
            restoreFocus={leaveOpener}
            title="Sign this computer out?"
          >
            It leaves your computers, and the ones added through Octant Connect leave this app. What
            you paired with a code stays paired. If you sign in again, you accept it again.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </SettingsSection>
  );
}
