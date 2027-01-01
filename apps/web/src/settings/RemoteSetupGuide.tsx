import { SettingsSetupAction } from "./SettingsSetupLink";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type { PrivateListenerPublicStatus } from "../shell/hostBridge";
import { RemoteSetupChecks } from "./RemoteSetupChecks";
import { useEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { SettingRow, SettingsFold, SettingsSection, afterSettingsReveal } from "./primitives";

export type RemoteSetupIntent = "control-host" | "server-command" | "server-folder";

const CHOICES: ReadonlyArray<{
  readonly intent: RemoteSetupIntent;
  readonly label: string;
  readonly next: string;
}> = [
  { intent: "control-host", label: "Control an Octant computer", next: "Continue to pairing" },
  {
    intent: "server-command",
    label: "Run a command on a server",
    next: "Continue to server registration",
  },
  {
    intent: "server-folder",
    label: "Work in a server folder",
    next: "Continue to server Projects",
  },
];

/** What the next step's button opens, in the row's one sentence. */
const NEXT_STEP: Readonly<Record<RemoteSetupIntent, string>> = {
  "control-host": "Turn on this computer's remote access and pair a device.",
  "server-command": "Register the server's SSH alias and login user.",
  "server-folder": "Use a folder on a server you added as a Project.",
};

/** Choosing a journey grants no access and starts no connection or command. */
export function RemoteSetupGuide(props: {
  readonly externalUrlHost?: ExternalUrlHost | undefined;
  readonly focusedSetting?: string | undefined;
  readonly canConfigureHost: boolean;
  readonly checks?: Pick<ServerProjectsClient, "check"> | undefined;
  readonly servers?: Pick<ShieldServersClient, "read"> | undefined;
  readonly readHostStatus?: (() => Promise<PrivateListenerPublicStatus>) | undefined;
  readonly onContinue: (intent: RemoteSetupIntent) => void;
  /** Absent in a paired browser, which cannot sign the computer in. */
  readonly onOpenConnect?: (() => void) | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const guide = root.current;
    if (props.focusedSetting !== "remote-setup-checks" || guide === null) return;
    return afterSettingsReveal(guide, () => {
      guide.querySelector<HTMLButtonElement>("button")?.focus();
      guide.scrollIntoView?.({ block: "center" });
    });
  }, [props.focusedSetting]);
  // A segmented control always shows one chosen segment; the first journey
  // is chosen until the person picks another. Choosing starts nothing.
  const [intent, setIntent] = useState<RemoteSetupIntent>("control-host");
  const chosen = CHOICES.find((choice) => choice.intent === intent);
  const summary =
    intent === "control-host"
      ? "Files, providers and thread history stay on that computer."
      : intent === "server-command"
        ? "The thread and its history stay on this computer; the named SSH command runs on the server."
        : "Only files and commands run on the server. The model, approvals and thread history stay on this computer.";
  // One group: the choice and what it keeps where, how it works behind a fold,
  // the read-only checks and the next step as rows, then the two network
  // guides as folds. The steps and their notes stood open as a page of text,
  // with the checks' buttons and state loose under them.
  return (
    <div ref={root}>
      <SettingsSection
        description="Choose where work runs before you connect a device or server."
        title="What do you want to do remotely?"
      >
        <div className="setgroup remote-setup">
          <div className="remote-setup__choice">
            {/* One choice of three, so a segmented control: as buttons the
                choices looked exactly like the page's section chips above them. */}
            <OctantRadioGroup<RemoteSetupIntent>
              appearance="segmented"
              aria-label="Remote workflow"
              className="remote-setup__choices"
              onValueChange={(value) => setIntent(value)}
              value={intent}
            >
              {CHOICES.map((choice) => (
                <OctantRadioGroupItem<RemoteSetupIntent>
                  appearance="segmented"
                  key={choice.intent}
                  value={choice.intent}
                >
                  {choice.label}
                </OctantRadioGroupItem>
              ))}
            </OctantRadioGroup>
            <p aria-live="polite" className="remote-setup__summary">
              {summary}
            </p>
          </div>
          <SettingsFold
            title="How it works"
            state={intent === "control-host" ? "3 steps" : "4 steps"}
          >
            {intent === "control-host" ? (
              <div className="remote-setup__details">
                <ol className="remote-setup__steps">
                  <li>Keep Octant running on that computer and turn on its remote access.</li>
                  <li>Pair this device and confirm the request on that computer.</li>
                  <li>Open a thread and read its latest message before sending a first message.</li>
                </ol>
                <p>
                  A computer that is asleep or offline takes no work. Check that it is awake and on
                  the network. Connecting again never repeats work whose result is unknown.
                  Scheduled work runs only while its computer is awake, or is set up to wake for it.
                </p>
              </div>
            ) : (
              <div className="remote-setup__details">
                <ol className="remote-setup__steps">
                  <li>
                    Add the server under Your servers, with the short name your SSH setup gives it
                    and the user you log in as. Adding it does not test the connection.
                  </li>
                  <li>
                    Connect to it once yourself in a terminal, and check that it is the right
                    server. Octant refuses a server it does not know, or whose identity (its host
                    key) has changed, and cannot accept it for you. If it has changed, ask whoever
                    runs the server before you connect again.
                  </li>
                  <li>
                    Have your SSH key loaded on this computer (in ssh-agent, the program that holds
                    keys). If it is missing, fix it there. Never paste a private key into a thread.
                  </li>
                  {intent === "server-command" ? (
                    <li>
                      Ask a thread with command access to run a read-only check such as{" "}
                      <code>pwd</code> on the server, then check which server answered and what it
                      said.
                    </li>
                  ) : (
                    <li>
                      Under Server Projects, enter the full path of a folder on the server, and turn
                      on Octant Harness, Octant's own agent, if the form says it is off. This
                      computer checks over SSH that the folder is there. Then open the Project and
                      start a thread with Octant Harness that only lists the files.
                    </li>
                  )}
                </ol>
                {intent !== "server-folder" ? null : (
                  <p>
                    Saved actions, extra folders, some panes and the Project's own protection
                    settings are not available for a server Project. What you set for a thread or an
                    account still applies. Other agents work on this computer and cannot run a
                    server Project's thread.
                  </p>
                )}
                <p>
                  If the connection drops, look at how the last run ended before you connect again.
                  Never repeat a command whose result is uncertain. Scheduled work on a server needs
                  both this computer and the server awake.
                </p>
              </div>
            )}
          </SettingsFold>
          {chosen === undefined ? null : (
            <RemoteSetupChecks
              key={chosen.intent}
              intent={chosen.intent}
              client={props.checks}
              servers={props.servers}
              readHostStatus={props.readHostStatus}
            />
          )}
          {chosen === undefined ? null : intent === "control-host" && !props.canConfigureHost ? (
            <SettingRow
              description="Open Settings › Computers & devices in the Octant desktop app on that computer."
              more="Remote access and pairing cannot be set up from here."
              label="Next step"
              scope="host"
              settingId="remote-setup-next"
            >
              {null}
            </SettingRow>
          ) : (
            <SettingRow
              description={NEXT_STEP[chosen.intent]}
              label="Next step"
              scope="host"
              settingId="remote-setup-next"
            >
              <OctantButton
                onClick={() => props.onContinue(chosen.intent)}
                size="sm"
                type="button"
                variant="secondary"
              >
                {chosen.next}
              </OctantButton>
            </SettingRow>
          )}
          {props.onOpenConnect === undefined ? null : (
            <SettingRow
              description="Reach a paired computer when you are away, through a service you run."
              label="Octant Connect"
              scope="host"
              settingId="remote-setup-connect"
            >
              <OctantButton
                onClick={props.onOpenConnect}
                size="sm"
                type="button"
                variant="secondary"
              >
                Go to Octant Connect
              </OctantButton>
            </SettingRow>
          )}
          <SettingsFold
            title="Connect with Tailscale"
            state="A private network between your own computers"
            settingId="tailscale-setup"
            focused={props.focusedSetting === "tailscale-setup"}
          >
            <ol className="remote-setup__steps">
              <li>
                Install Tailscale on both computers and sign in to the same account on each. That
                puts them on one private network, which Tailscale calls a tailnet. On a server
                without a screen, run <code>tailscale up</code> and open the sign-in address it
                prints.
                <SettingsSetupAction
                  host={props.externalUrlHost}
                  href="https://tailscale.com/download"
                >
                  Get Tailscale
                </SettingsSetupAction>
              </li>
              <li>
                In the Tailscale app, find the name of the computer you want to reach. It ends in{" "}
                <code>.ts.net</code>. On the other computer, run <code>tailscale ping</code>{" "}
                followed by that name to see that it answers. If you have set access rules in
                Tailscale, allow the port Octant’s remote access uses, or the SSH port for a server.
              </li>
              <li>
                For a server, use that name in your SSH setup and choose one of the two server ways
                above. For a computer that runs Octant, choose Control an Octant computer. To reach
                it from a browser, turn on HTTPS certificates in Tailscale, and run{" "}
                <code>tailscale cert</code> followed by its name on that computer.{" "}
                {props.canConfigureHost
                  ? "In Remote access, enter that name, choose My own certificate, and enter the certificate and key."
                  : "In Remote access in Settings on that computer, enter that name, choose My own certificate, and enter the certificate and key."}{" "}
                {props.canConfigureHost
                  ? "Then pair the device under Pair a device."
                  : "Then pair this device."}
              </li>
            </ol>
          </SettingsFold>
          <SettingsFold
            title="Set up Cloudflare private routing"
            state="For a private network you reach through your Cloudflare account"
            settingId="cloudflare-setup"
            focused={props.focusedSetting === "cloudflare-setup"}
          >
            <ol className="remote-setup__steps">
              <li>
                Open Zero Trust, the part of Cloudflare that guards private networks, and create a
                Cloudflare Tunnel. Install what it asks for on a computer in the same network as the
                one you want to reach. Wait until the tunnel shows Healthy.
                <SettingsSetupAction
                  host={props.externalUrlHost}
                  href="https://one.dash.cloudflare.com/"
                >
                  Open Cloudflare Zero Trust
                </SettingsSetupAction>
              </li>
              <li>
                Add a private route to the tunnel for that computer’s address. For one computer at
                192.168.1.20, write <code>192.168.1.20/32</code>: the ending means this address
                alone. Under Split Tunnels, the list of what goes through Cloudflare, include the
                address. Then add a network policy that lets in only the people and the port you
                mean.
              </li>
              <li>
                On the device you connect from, install the Cloudflare One Client (WARP), sign in to
                the same Zero Trust organization and turn it on. For a server, connect with SSH to
                its private address from that device, then add it under Your servers. For an Octant
                computer,
                {props.canConfigureHost
                  ? " turn on its remote access at that private address and pair under Pair a device."
                  : " turn on its remote access at that private address in Settings on that computer, then pair this device."}{" "}
                A browser also needs a certificate it trusts for that address.
              </li>
            </ol>
          </SettingsFold>
        </div>
      </SettingsSection>
    </div>
  );
}
