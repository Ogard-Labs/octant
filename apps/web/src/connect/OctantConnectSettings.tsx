import { connectAddressName } from "@octant/client-runtime/connect-words";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { connectRefusalWords } from "@octant/client-runtime/connect-words";
import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import type { ShellSettings } from "@octant/contracts/shell";
import { useRef, useState } from "react";
import {
  SettingRow,
  SettingsAddField,
  SettingsEmptyRow,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { ConnectAccountSection } from "./ConnectAccountSection";
import { ConnectComputerChoices } from "./ConnectComputerChoices";
import { ConnectSetupGuide } from "./ConnectSetupGuide";
import { ConnectShareAddress } from "./ConnectShareAddress";
import { ConnectSignIn } from "./ConnectSignIn";
import { useConnectHost, type ConnectHost } from "./useConnectHost";

/**
 * Settings › Octant Connect: sign this computer in to a service the person
 * runs, choose what it may do for this computer, and see the computers and
 * devices that are signed in. Rules live in docs/design/octant-connect.md.
 */
export interface OctantConnectSettingsProps {
  /** Absent in a paired browser: a computer is signed in on that computer. */
  readonly hub?: HubAdministrationBridge | undefined;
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
  "A service you run yourself. Sign in once to find your computers, reach them when away and carry your profile.";

export default function OctantConnectSettings(props: OctantConnectSettingsProps) {
  const connect = useConnectHost(props.hub);
  const { status } = connect;
  const [ended, setEnded] = useState<string>();
  if (props.hub === undefined) {
    return (
      <SettingsSection description={INTRO} title="Sign in">
        <SettingsEmptyRow>
          Sign a computer in on that computer, in the Octant app or with octant connect.
        </SettingsEmptyRow>
      </SettingsSection>
    );
  }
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
            ) : null}
          </div>
          {signedIn === undefined ? null : (
            <SettingsState kind="error">
              This computer's sign-in to {connectAddressName(signedIn.address)} has ended. Sign in
              again with the same address to keep what you chose here.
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

const CONTACT: Readonly<Record<SignedInStatus["contact"], string>> = {
  connected: "In contact",
  connecting: "Trying to get in contact",
  idle: "Signed in",
  ended: "Signed out",
};

function SignedIn(
  props: OctantConnectSettingsProps & {
    readonly connect: ConnectHost;
    readonly status: ConnectHostStatus;
    readonly signedIn: SignedInStatus;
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
  // A link to a row that is not drawn now lands on the sign-in it depends on.
  const focusedSetting =
    props.focusedSetting === "connect-setup" ||
    (props.focusedSetting === "connect-provider" && signedIn.provider === undefined) ||
    (props.focusedSetting === "connect-share" && signedIn.shareAddress === undefined)
      ? "connect-address"
      : props.focusedSetting;
  const focused = (settingId: string) => focusedSetting === settingId;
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
            <OctantButton
              aria-haspopup="dialog"
              disabled={connect.busy}
              onClick={(event) => {
                leaveOpener.current = event.currentTarget;
                setLeaving(true);
              }}
              size="sm"
              type="button"
              variant="secondary"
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
      </SettingsSection>
      <SettingsSection title="This computer">
        <div className="setgroup">
          <ConnectComputerChoices
            connect={connect}
            focusedSetting={focusedSetting}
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
      <ConnectAccountSection
        connect={connect}
        externalUrlHost={props.externalUrlHost}
        focusedSetting={focusedSetting}
        signedIn={signedIn}
        status={status}
        {...(props.now === undefined ? {} : { now: props.now })}
      />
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
                    : "Signed out here. Octant Connect did not confirm it, so this computer may still be on your list. Sign it out there from another device.",
                );
              });
            }}
            restoreFocus={leaveOpener}
            title="Sign this computer out?"
          >
            It leaves your list, and connections through Octant Connect close now. Devices stay
            paired with it and still connect directly.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </>
  );
}
