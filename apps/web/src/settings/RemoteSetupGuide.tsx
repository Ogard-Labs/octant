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
  "control-host": "Turn on this computer's remote listener and pair a device.",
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
                  <li>
                    Keep Octant running on that computer and turn on its private HTTPS listener.
                  </li>
                  <li>Pair this device and confirm the request on that computer.</li>
                  <li>Open a thread and read its latest message before sending a first message.</li>
                </ol>
                <p>
                  An unavailable computer cannot take work. Check its network and that it is awake;
                  reconnecting never repeats an uncertain turn. Scheduled work needs its executing
                  computer awake, or separately configured wake support.
                </p>
              </div>
            ) : (
              <div className="remote-setup__details">
                <ol className="remote-setup__steps">
                  <li>
                    Register the server's SSH alias and login user under Your servers. Registration
                    does not test a connection.
                  </li>
                  <li>
                    Verify its identity with your own first SSH connection. Octant refuses unknown
                    or changed host keys; it cannot accept them for you. Resolve a changed identity
                    with the server administrator before reconnecting.
                  </li>
                  <li>
                    Have your SSH agent available on this computer. A missing agent or an
                    unavailable key needs fixing there; never paste a private key into a thread.
                  </li>
                  {intent === "server-command" ? (
                    <li>
                      Ask a thread with command access to run a read-only check such as{" "}
                      <code>pwd</code> on the registered server, then inspect the server and result.
                    </li>
                  ) : (
                    <li>
                      Bind an absolute server folder below the registry. This computer checks that
                      folder over SSH; a missing folder must be corrected there. Open the Project
                      and use Octant Harness for a first read-only thread that lists its files.
                    </li>
                  )}
                </ol>
                {intent !== "server-folder" ? null : (
                  <p>
                    Saved actions, extra folders, Project-level guardrail/reviewer settings and some
                    panes for folder threads are unavailable for server Projects. Thread and account
                    levels still apply. Other provider runtimes act on this computer and cannot run
                    a server Project's thread.
                  </p>
                )}
                <p>
                  After a dropped connection, inspect the last run's status and reconnect
                  explicitly. Never repeat a command whose result is uncertain. This computer and
                  the server must both be awake for scheduled server work.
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
              more="Listener and pairing controls are unavailable in this client."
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
            state="Over your own Tailscale network"
            settingId="tailscale-setup"
            focused={props.focusedSetting === "tailscale-setup"}
          >
            <ol className="remote-setup__steps">
              <li>
                Install Tailscale on both computers or devices. Sign in from each Tailscale app to
                join the same Tailscale network, or tailnet. On a headless devbox, run{" "}
                <code>tailscale up</code> and open the sign-in URL it prints.
                <SettingsSetupAction
                  host={props.externalUrlHost}
                  href="https://tailscale.com/download"
                >
                  Get Tailscale
                </SettingsSetupAction>
              </li>
              <li>
                Find the destination’s Tailscale IP or full MagicDNS name in the Tailscale app. From
                the connecting computer, run <code>tailscale ping</code> followed by that name.
                Allow the required SSH or Octant listener port in your tailnet access rules.
              </li>
              <li>
                For a devbox, use its tailnet address in your SSH alias and choose a server
                workflow. For an Octant computer, choose Control an Octant computer. For browser
                access, enable HTTPS certificates in the tailnet and run <code>tailscale cert</code>{" "}
                with that computer’s full MagicDNS name on that computer.{" "}
                {props.canConfigureHost
                  ? "In Remote listener, enter that name, choose My own certificate, and enter the certificate and key."
                  : "In Remote listener in Settings on that computer, enter that name, choose My own certificate, and enter the certificate and key."}{" "}
                {props.canConfigureHost
                  ? "Then pair the device under Pair a device."
                  : "Then pair this device."}
              </li>
            </ol>
          </SettingsFold>
          <SettingsFold
            title="Set up Cloudflare private routing"
            state="Through your Cloudflare account"
            settingId="cloudflare-setup"
            focused={props.focusedSetting === "cloudflare-setup"}
          >
            <ol className="remote-setup__steps">
              <li>
                In Cloudflare Zero Trust, create a Cloudflare Tunnel. Follow its connector install
                instructions on a computer that can reach the destination’s private LAN address.
                Wait for the tunnel to show Healthy.
                <SettingsSetupAction
                  host={props.externalUrlHost}
                  href="https://one.dash.cloudflare.com/"
                >
                  Open Cloudflare Zero Trust
                </SettingsSetupAction>
              </li>
              <li>
                Add a private CIDR route to the tunnel. For one devbox at 192.168.1.20, use{" "}
                <code>192.168.1.20/32</code>. Configure your device profile’s split tunnels to send
                that address through WARP and restrict access to the intended users and port with
                Gateway network policies.
              </li>
              <li>
                Enroll the connecting device in your Zero Trust organization using Cloudflare One
                Client (WARP) and enable traffic routing. For a devbox, verify SSH to its private
                address from that device, then continue to server registration. For an Octant
                computer,
                {props.canConfigureHost
                  ? " enable its HTTPS listener on the routed private address and pair under Pair a device."
                  : " enable its HTTPS listener on the routed private address in Settings on that computer, then pair this device."}{" "}
                Browser pairing needs a certificate trusted for that address.
              </li>
            </ol>
          </SettingsFold>
        </div>
      </SettingsSection>
    </div>
  );
}
