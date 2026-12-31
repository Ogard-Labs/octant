import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { useCallback, useEffect, useState } from "react";
import { failureMessage } from "../lib/failureMessage";
import { useNumberedNames, useSettingsDisplay } from "../privacy/displayMask";
import {
  SettingRow,
  SettingsFactList,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import type { HubAdministrationBridge, HubAdministrationOperation } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSwitch } from "../ui/base/OctantSwitch";

/**
 * What this computer and the ones linked to it ask of each other: setup offers
 * and provider sign-in, both ways, and the Tailscale certificate remote access
 * may use. Every action goes through the loopback administration, which only a
 * local window has, so a remote client never sees it.
 */
export interface HubSettingsSectionProps {
  readonly hub: HubAdministrationBridge;
  /** Changes when a computer link does, so this reads again. */
  readonly linkRevision?: number;
}

const REFUSAL_COPY: Readonly<Record<string, string>> = {
  "listener-not-running": "Remote access is off. Turn it on first under Remote access.",
  "listener-not-private":
    "Remote access is not on a private network address, so a certificate cannot be used for it.",
  "listener-has-no-pin":
    "Remote access uses a certificate Octant cannot pin, so another computer could not check that it reached this one.",
  "acknowledgement-required": "Read the certificate-transparency note and confirm it first.",
  "not-a-tailnet-name": "Remote access is not served at a Tailscale name (*.ts.net).",
  "turned-off": "The Tailscale certificate is off.",
  "daemon-not-reachable":
    "Octant could not reach Tailscale. Check that it is installed and signed in.",
  "https-not-enabled":
    "HTTPS certificates are not turned on for this tailnet in the Tailscale admin console.",
  "name-not-served": "Tailscale does not serve a certificate for this computer's name.",
  "invalid-certificate":
    "The certificate Tailscale sent did not check out (bad key, expired, wrong name, or unreadable), so nothing was installed.",
  "could-not-apply":
    "Remote access could not restart with that certificate, so it was dropped and its own is in use again.",
  "could-not-remove":
    "Remote access could not restart without the Tailscale certificate, so it is still on. Try turning it off again.",
};

/** How the last offer to a computer went, in words. */
const OFFER_RESULT_COPY: Readonly<Record<string, string>> = {
  proposed: "holds it as a proposal",
  refused: "did not take it",
  unreachable: "could not be reached",
};

/** What a proposal asks of this computer, in words, for the person who applies it. */
function proposalSummary(offer: ProposalOffer): string {
  switch (offer.kind) {
    case "update-channel":
      return `Follow the ${offer.channel} update channel${offer.mirror === true ? ", checking its sender's copy of the signed feed" : ""}.`;
    case "plugin":
      return `The plugin “${offer.entryId}” is no longer available.`;
    case "agent-profile":
      return `Add the profile “${offer.displayName}”.`;
    case "model-endpoint":
      return `Add the endpoint “${offer.displayName}” at ${offer.baseUrl}. It arrives switched off and without a key.`;
    case "routine":
      return `An automation, “${offer.displayName}”. You choose its Project and it runs under this computer's own limits.`;
  }
}

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

const SIGN_IN_KINDS: ReadonlyArray<{ readonly kind: string; readonly label: string }> = [
  { kind: "claude-subscription", label: "Claude account" },
  { kind: "codex-subscription", label: "Codex account" },
];

const signInKindLabel = (kind: string) =>
  SIGN_IN_KINDS.find((entry) => entry.kind === kind)?.label ?? "account";

/** Why a computer did not take a sign-in request, in the words the person who asked reads. */
const SIGN_IN_REFUSAL_COPY: Readonly<Record<string, string>> = {
  "unknown-member": "That computer is not linked with this one.",
  unreachable: "Octant could not reach that computer.",
  "sign-in-not-granted": "That computer's person did not allow sign-in requests.",
  "unknown-kind": "That computer has no such account to sign in to.",
  "already-signed-in": "That account is already signed in there.",
  "already-asked": "That computer already has a request for this account.",
  "rate-limited": "That computer has had enough requests this hour. Try again later.",
  "answer-refused": "That computer did not take the request.",
};

/** What stands beside a computer about its last sign-in request: one word. */
function signInResultText(result: string): string {
  switch (result) {
    case "asked":
      return "waiting for its person";
    case "signed-in":
      return "signed in";
    case "declined":
      return "declined";
    case "expired":
      return "expired";
    case "failed":
      return "failed";
    default:
      return SIGN_IN_REFUSAL_COPY[result.replace(/^refused:/, "")] ?? "not taken";
  }
}

interface LinkedComputer {
  readonly memberId: string;
  readonly name: string;
}

interface RequestsStatus {
  readonly provision?: ProvisionView;
  readonly signIn?: SignInView;
}

/** The fields of an offer a proposal shows; the host holds the rest. */
interface ProposalOffer {
  readonly kind: "update-channel" | "plugin" | "agent-profile" | "model-endpoint" | "routine";
  readonly channel?: string;
  readonly mirror?: boolean;
  readonly entryId?: string;
  readonly displayName?: string;
  readonly baseUrl?: string;
}

/** Setup offers as this window sees them: the ones sent and how each computer took them, and the ones received. */
interface ProvisionView {
  readonly targets: ReadonlyArray<LinkedComputer>;
  readonly sent: {
    readonly enabled: boolean;
    readonly offers: ReadonlyArray<{
      readonly offerId: string;
      readonly kind: string;
      readonly deliveries: ReadonlyArray<{ readonly memberId: string; readonly result: string }>;
    }>;
  };
  readonly received: {
    readonly offering: boolean;
    readonly proposals: ReadonlyArray<{
      readonly offerId: string;
      readonly from: string;
      readonly offer: ProposalOffer;
      readonly expiresAt: string;
    }>;
  };
}

/**
 * Provider sign-in between linked computers: the last request sent to each with
 * its one result word, and the requests this computer's person has yet to
 * answer. The command to run is shown only here, after Accept.
 */
interface SignInView {
  readonly targets: ReadonlyArray<LinkedComputer>;
  readonly sent: ReadonlyArray<{
    readonly memberId: string;
    readonly kind: string;
    /** `asked`, an outcome word, or `refused:<reason>`. */
    readonly result: string;
  }>;
  readonly received: {
    readonly accepting: boolean;
    readonly requests: ReadonlyArray<{
      readonly requestId: string;
      readonly kind: string;
      readonly from: string;
      readonly state: "asked" | "accepted";
      readonly expiresAt: string;
      readonly guidance?: string;
    }>;
  };
}

interface CertificateStatus {
  readonly enabled: boolean;
  readonly domain?: string;
  readonly renewal?: "current" | "due" | "expired";
}

/**
 * What an action answered. It worked unless `outcome` says otherwise: the words
 * are for the person, and nothing is read out of them.
 */
interface Answer {
  readonly text: string;
  /** What it says while names are hidden, where the words hold one. */
  readonly masked?: string;
  /** `waiting` is neither done nor failed, as a sign-in that is not finished yet. */
  readonly outcome?: "failed" | "waiting";
}

export function HubSettingsSection({ hub, linkRevision }: HubSettingsSectionProps) {
  const [status, setStatus] = useState<RequestsStatus>();
  const display = useSettingsDisplay();
  // Reapply masking at render time, including replies received after the display changed.
  const [feedback, setMessage] = useState<string | Answer>();
  const shown: Answer | undefined = typeof feedback === "string" ? { text: feedback } : feedback;
  const message = display.enabled ? (shown?.masked ?? shown?.text) : shown?.text;
  const [busy, setBusy] = useState(false);
  const [askingMemberId, setAskingMemberId] = useState<string>();
  const [certificate, setCertificate] = useState<CertificateStatus>();
  // Turning the certificate on first says, in a confirmation, that its name
  // goes into public logs; confirming is the acknowledgement the host needs.
  const [confirmingCertificate, setConfirmingCertificate] = useState(false);
  const request = useCallback(
    async (operation: HubAdministrationOperation, body?: unknown): Promise<Reply> =>
      body === undefined
        ? await hub.hubAdministrationRequest(operation)
        : await hub.hubAdministrationRequest(operation, body),
    [hub],
  );

  const refresh = useCallback(async () => {
    try {
      const reply = await request("status");
      setStatus(reply.status === 200 ? readStatus(reply.body) : undefined);
    } catch {
      setStatus(undefined);
    }
  }, [request]);

  useEffect(() => {
    void refresh();
  }, [refresh, linkRevision]);

  const refreshCertificate = useCallback(async () => {
    try {
      const reply = await request("certificate-status");
      setCertificate(reply.status === 200 ? readCertificate(reply.body) : undefined);
    } catch {
      setCertificate(undefined);
    }
  }, [request]);

  useEffect(() => {
    void refreshCertificate();
  }, [refreshCertificate]);

  const setTailscaleCertificate = async (on: boolean) => {
    if (on) {
      const enabled = await act(
        "certificate",
        { action: "enable", acknowledgedCertificateTransparency: true },
        "enabled",
        "Octant could not turn on the Tailscale certificate.",
      );
      // Turning it on only records the choice; asking now shows whether this
      // computer can get a certificate, and why not.
      if (enabled !== undefined) {
        await act(
          "certificate",
          { action: "renew" },
          "renewed",
          "Octant could not get the Tailscale certificate.",
        );
      }
    } else {
      await act(
        "certificate",
        { action: "disable" },
        "disabled",
        "Octant could not turn off the Tailscale certificate.",
      );
    }
    await refreshCertificate();
  };

  const followRequests =
    status?.provision?.received.offering === true ||
    status?.signIn?.received.accepting === true ||
    !!status?.signIn?.targets.length;
  useEffect(() => {
    if (!busy && followRequests) return scheduleVisibleInterval(() => void refresh(), 15000);
  }, [busy, followRequests, refresh]);

  // Run an act and say plainly why the server refused it.
  const act = async (
    operation: HubAdministrationOperation,
    body: unknown,
    expected: string,
    failure: string,
    refusals: Readonly<Record<string, string>> = {},
  ): Promise<Reply | undefined> => {
    setMessage(undefined);
    setBusy(true);
    try {
      const reply = await request(operation, body);
      if (reply.status === 200 && field(reply.body, "status") === expected) return reply;
      const kind = field(reply.body, "kind");
      const text =
        typeof kind === "string" && refusals[kind] !== undefined
          ? refusals[kind]
          : refusalText(reply, failure);
      setMessage({ text, masked: "That action could not be completed.", outcome: "failed" });
    } catch (error) {
      setMessage({
        text: failureMessage(error, failure),
        masked: "That action could not be completed.",
        outcome: "failed",
      });
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  const computerLabel = useNumberedNames(
    (status?.signIn?.targets ?? []).map(({ memberId }) => memberId),
    (number) => `Computer ${number}`,
  );
  const computerName = ({ memberId, name }: LinkedComputer) => computerLabel(memberId, name);

  const setOffers = async (on: boolean) => {
    const reply = await act(
      "provision",
      { enabled: on, direct: true },
      "changed",
      on ? "Octant could not turn on offers." : "Octant could not turn off offers.",
    );
    if (reply !== undefined) {
      setMessage(
        on
          ? "Setup offers are on."
          : "Setup offers are off. Sent offers and their mirrors have been removed.",
      );
    }
    await refresh();
  };

  const offerChannel = async (channel: "stable" | "preview", computerId: string) => {
    const reply = await act(
      "provision-offer",
      { offer: { kind: "update-channel", channel }, computerId },
      "offered",
      "Octant could not make that offer.",
    );
    if (reply !== undefined) {
      setMessage(
        field(reply.body, "delivered") === 1
          ? "Offer received."
          : {
              text: "Offer could not be delivered. Check the connection and setup permissions.",
              outcome: "failed",
            },
      );
    }
    await refresh();
  };

  const withdrawOffer = async (offerId: string) => {
    const reply = await act(
      "provision-withdraw",
      { offerId },
      "withdrawn",
      "Octant could not withdraw that offer.",
    );
    if (reply !== undefined)
      setMessage("Offer withdrawn. Proposals already held stay with their person.");
    await refresh();
  };

  const askToSignIn = async (member: LinkedComputer, kind: string) => {
    setAskingMemberId(undefined);
    const reply = await act(
      "sign-in-ask",
      { memberId: member.memberId, kind },
      "asked",
      `Octant could not ask ${member.name} to sign in.`,
      SIGN_IN_REFUSAL_COPY,
    );
    if (reply !== undefined) {
      setMessage({
        text: `Asked ${member.name} to sign in to its ${signInKindLabel(kind)}. Its person decides, and finishes the sign-in on that computer.`,
        masked: "Asked the computer to sign in.",
      });
    }
    await refresh();
  };

  const answerSignIn = async (
    operation: "sign-in-accept" | "sign-in-decline" | "sign-in-check",
    requestId: string,
  ) => {
    if (operation !== "sign-in-check") {
      await act(
        operation,
        { requestId },
        operation === "sign-in-accept" ? "accepted" : "declined",
        "Octant could not answer that request.",
        SIGN_IN_REFUSAL_COPY,
      );
      await refresh();
      return;
    }
    // A check can answer "not yet", which is not a failure, so it reads its own reply.
    setMessage(undefined);
    setBusy(true);
    try {
      const reply = await request(operation, { requestId });
      const answer = field(reply.body, "status");
      if (reply.status === 200 && answer === "ended") {
        setMessage(
          field(reply.body, "outcome") === "signed-in"
            ? "Signed in. The computer that asked is told the result."
            : {
                text: "Octant could not read that sign-in. The computer that asked is told it failed.",
                outcome: "failed",
              },
        );
      } else if (reply.status === 200 && answer === "pending") {
        setMessage({
          text: "Not signed in yet. Finish the sign-in in the terminal, then check again.",
          outcome: "waiting",
        });
      } else {
        setMessage({
          text: refusalText(reply, "Octant could not check that sign-in."),
          outcome: "failed",
        });
      }
    } catch (error) {
      setMessage({
        text: failureMessage(error, "Octant could not check that sign-in."),
        outcome: "failed",
      });
    } finally {
      setBusy(false);
    }
    await refresh();
  };

  const decideProposal = async (offerId: string, apply: boolean) => {
    const reply = await act(
      apply ? "provision-apply" : "provision-dismiss",
      { offerId },
      apply ? "applied" : "dismissed",
      apply ? "Octant could not apply that proposal." : "Octant could not dismiss that proposal.",
    );
    if (reply !== undefined) setMessage(apply ? "Offer applied." : "Dismissed.");
    await refresh();
  };

  const signInButtons = (member: LinkedComputer) =>
    askingMemberId === member.memberId ? (
      SIGN_IN_KINDS.map((entry) => (
        <OctantButton
          aria-label={`Ask ${computerName(member)} to sign in to its ${entry.label}`}
          disabled={busy}
          key={entry.kind}
          onClick={() => void askToSignIn(member, entry.kind)}
          size="sm"
          type="button"
          variant="secondary"
        >
          {entry.label}
        </OctantButton>
      ))
    ) : (
      <OctantButton
        aria-label={`Ask ${computerName(member)} to sign in`}
        disabled={busy}
        onClick={() => setAskingMemberId(member.memberId)}
        size="sm"
        type="button"
        variant="secondary"
      >
        Ask to sign in
      </OctantButton>
    );
  const signInResults = (memberId: string) =>
    (status?.signIn?.sent ?? [])
      .filter((entry) => entry.memberId === memberId)
      .map((entry) => (
        <span key={entry.kind}>
          {` · ${signInKindLabel(entry.kind)}: ${signInResultText(entry.result)}`}
        </span>
      ));
  const setup = status?.provision;
  const sentOffers = (offers: ProvisionView["sent"]["offers"]) =>
    offers.length === 0 ? (
      <SettingsState kind="empty">No setup offers sent.</SettingsState>
    ) : (
      <ul aria-label="Sent setup offers" className="setgroup">
        {offers.map((offer) => (
          <li className="setrow" key={offer.offerId}>
            <span className="setrow-label">
              {offer.kind === "update-channel" ? "Update channel" : offer.kind}
            </span>
            <p className="setrow-hint">
              {offer.deliveries.length === 0
                ? "Not handed to any computer."
                : offer.deliveries
                    .map(
                      (delivery) =>
                        `${setup?.targets.find((item) => item.memberId === delivery.memberId)?.name ?? delivery.memberId} ${OFFER_RESULT_COPY[delivery.result] ?? delivery.result}`,
                    )
                    .join(" · ")}
            </p>
            <OctantButton
              disabled={busy}
              onClick={() => void withdrawOffer(offer.offerId)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Withdraw
            </OctantButton>
          </li>
        ))}
      </ul>
    );
  const proposals = () => {
    const pending = setup?.received.proposals ?? [];
    return pending.length === 0 ? (
      <SettingsState kind="empty">No incoming setup offers.</SettingsState>
    ) : (
      <ul aria-label="Incoming setup offers" className="setgroup">
        {pending.map((proposal) => (
          <li className="setrow" key={proposal.offerId}>
            <span className="setrow-label">
              {`${proposal.from} · `}
              {proposalSummary(proposal.offer)}
            </span>
            <p className="setrow-hint">{`Lapses ${proposal.expiresAt}`}</p>
            {proposal.offer.kind === "routine" ? (
              <p className="setrow-hint">
                Apply it with `octant setup apply {proposal.offerId} --project &lt;project-id&gt;`.
              </p>
            ) : null}
            <div className="setrow-control">
              <div className="row">
                {proposal.offer.kind !== "routine" && proposal.offer.kind !== "plugin" && (
                  <OctantButton
                    disabled={busy}
                    onClick={() => void decideProposal(proposal.offerId, true)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Apply
                  </OctantButton>
                )}
                <OctantButton
                  disabled={busy}
                  onClick={() => void decideProposal(proposal.offerId, false)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Dismiss
                </OctantButton>
              </div>
            </div>
          </li>
        ))}
      </ul>
    );
  };
  return (
    <>
      {setup && (setup.targets.length > 0 || setup.sent.enabled) ? (
        <SettingsSection title="Setup offers">
          <div className="setgroup">
            <SettingRow
              label="Send setup offers"
              scope="host"
              settingId="direct-setup-offers"
              description="Let a linked computer choose which settings to apply."
              more="Turning this off removes your sent offers and stops serving their update feeds. Offers already received stay on the other computer."
            >
              <OctantSwitch
                checked={setup.sent.enabled}
                disabled={busy}
                label="Send setup offers"
                onCheckedChange={(on) => void setOffers(on)}
              />
            </SettingRow>
          </div>
          {setup.sent.enabled ? (
            <>
              {setup.targets.map((target) => (
                <div className="setgroup" key={target.memberId}>
                  <div className="setrow">
                    <span className="setrow-label">{target.name}</span>
                    <p className="setrow-hint">Offer an update channel</p>
                    <div className="setrow-control">
                      <div className="row">
                        {(["stable", "preview"] as const).map((channel) => (
                          <OctantButton
                            key={channel}
                            size="sm"
                            type="button"
                            variant="secondary"
                            disabled={busy}
                            aria-label={`Offer ${channel} to ${target.name}`}
                            onClick={() => void offerChannel(channel, target.memberId)}
                          >
                            {channel === "stable" ? "Stable" : "Preview"}
                          </OctantButton>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              {sentOffers(setup.sent.offers)}
            </>
          ) : null}
        </SettingsSection>
      ) : null}
      {setup?.received.offering ? (
        <SettingsSection title="Incoming setup offers">{proposals()}</SettingsSection>
      ) : null}
      {status?.signIn?.targets.length ? (
        <SettingsSection title="Provider sign-in">
          <ul aria-label="Ask another computer to sign in" className="setgroup">
            {status.signIn.targets.map((target) => (
              <li className="setrow" key={target.memberId}>
                <span className="setrow-label">{computerName(target)}</span>
                <p className="setrow-hint">
                  Finish signing in on {computerName(target)}
                  {signInResults(target.memberId)}
                </p>
                <div className="setrow-control">
                  <div className="row">{signInButtons(target)}</div>
                </div>
              </li>
            ))}
          </ul>
        </SettingsSection>
      ) : null}
      {status?.signIn?.received.accepting !== true ? null : (
        <SettingsSection title="Incoming sign-in requests">
          {status.signIn.received.requests.length === 0 ? (
            <SettingsState kind="empty">No sign-in requests.</SettingsState>
          ) : (
            <ul aria-label="Incoming sign-in requests" className="setgroup">
              {status.signIn.received.requests.map((request) => (
                <li className="setrow" key={request.requestId}>
                  <span className="setrow-label">
                    {`${request.from} asks you to sign in to your ${signInKindLabel(request.kind)} on this computer`}
                  </span>
                  <p className="setrow-hint">
                    {request.state === "asked"
                      ? `Nothing starts until you accept. Expires at ${new Date(request.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
                      : `${request.guidance ?? ""} Expires at ${new Date(request.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`}
                  </p>
                  <div className="setrow-control">
                    <div className="row">
                      {request.state === "asked" ? (
                        <OctantButton
                          disabled={busy}
                          onClick={() => void answerSignIn("sign-in-accept", request.requestId)}
                          size="sm"
                          type="button"
                          variant="default"
                        >
                          Accept
                        </OctantButton>
                      ) : (
                        <OctantButton
                          disabled={busy}
                          onClick={() => void answerSignIn("sign-in-check", request.requestId)}
                          size="sm"
                          type="button"
                          variant="default"
                        >
                          Check sign-in
                        </OctantButton>
                      )}
                      <OctantButton
                        disabled={busy}
                        onClick={() => void answerSignIn("sign-in-decline", request.requestId)}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Decline
                      </OctantButton>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SettingsSection>
      )}
      {message === undefined ? null : (
        <SettingsSection title="Result">
          {shown?.outcome === "waiting" ? (
            <div className="setgroup">
              <OctantAlert layout="row">{message}</OctantAlert>
            </div>
          ) : (
            <SettingsState kind={shown?.outcome === "failed" ? "error" : "success"}>
              {message}
            </SettingsState>
          )}
        </SettingsSection>
      )}

      {certificate === undefined ? null : (
        <SettingsSection title="Tailscale certificate">
          <div className="setgroup">
            <SettingRow
              description="A browser on your Tailscale network then opens this web app without a warning."
              more="Off by default."
              label="Use a Tailscale certificate"
              scope="host"
              settingId="hub-tailscale-certificate"
            >
              <OctantSwitch
                checked={certificate.enabled}
                disabled={busy || confirmingCertificate}
                label="Use a Tailscale certificate"
                onCheckedChange={(on) => {
                  if (on) setConfirmingCertificate(true);
                  else void setTailscaleCertificate(false);
                }}
              />
            </SettingRow>
          </div>
          {/* The transparency note is read in the confirmation the switch
              opens: as a checkbox row under the switch it was the one row of
              its kind among the page's switches. */}
          <OctantDialogPresence>
            {confirmingCertificate ? (
              <OctantConfirmDialog
                confirmLabel="Use the certificate"
                destructive={false}
                onCancel={() => setConfirmingCertificate(false)}
                onConfirm={() => {
                  setConfirmingCertificate(false);
                  void setTailscaleCertificate(true);
                }}
                pending={busy}
                title="Use a Tailscale certificate?"
              >
                Tailscale gets this certificate from a public authority, so this computer's tailnet
                name will appear in public certificate-transparency logs.
              </OctantConfirmDialog>
            ) : null}
          </OctantDialogPresence>
          {certificate.enabled ? (
            <SettingsFactList
              facts={[
                ...(certificate.domain === undefined
                  ? []
                  : [{ label: "Name", value: certificate.domain }]),
                ...(certificate.renewal === undefined
                  ? []
                  : [{ label: "Renewal", value: certificate.renewal }]),
              ]}
            />
          ) : null}
        </SettingsSection>
      )}
    </>
  );
}

/** The server's refusal as a plain sentence, else the fallback. */
function refusalText(reply: Reply, fallback: string): string {
  const kind = field(reply.body, "kind");
  if (field(reply.body, "status") === "refused" && typeof kind === "string") {
    return REFUSAL_COPY[kind] ?? fallback;
  }
  const detail = field(reply.body, "message");
  return typeof detail === "string" && detail !== "" ? detail : fallback;
}

function readStatus(body: unknown): RequestsStatus | undefined {
  const provision = readProvision(field(body, "provision"));
  const signIn = readSignIn(field(body, "signIn"));
  if (provision === undefined && signIn === undefined) return undefined;
  return {
    ...(provision === undefined ? {} : { provision }),
    ...(signIn === undefined ? {} : { signIn }),
  };
}

function readTargets(value: unknown) {
  const computers = field(value, "targets");
  return Array.isArray(computers)
    ? computers.flatMap((entry: unknown) => {
        const memberId = field(entry, "memberId");
        const name = field(entry, "name");
        return typeof memberId === "string" && typeof name === "string" ? [{ memberId, name }] : [];
      })
    : [];
}

function readSignIn(value: unknown): SignInView | undefined {
  const rawSent = field(value, "sent");
  const accepting = field(field(value, "received"), "accepting");
  const rawRequests = field(field(value, "received"), "requests");
  const targets = readTargets(value);
  if (!Array.isArray(rawSent) || typeof accepting !== "boolean" || !Array.isArray(rawRequests)) {
    return undefined;
  }
  const sent = rawSent.flatMap((entry: unknown) => {
    const memberId = field(entry, "memberId");
    const kind = field(entry, "kind");
    const result = field(entry, "result");
    const refused = field(result, "refused");
    const word =
      typeof result === "string" ? result : typeof refused === "string" ? `refused:${refused}` : "";
    return typeof memberId === "string" && typeof kind === "string" && word !== ""
      ? [{ memberId, kind, result: word }]
      : [];
  });
  const requests = rawRequests.flatMap((entry: unknown) => {
    const requestId = field(entry, "requestId");
    const kind = field(entry, "kind");
    const state = field(entry, "state");
    const expiresAt = field(entry, "expiresAt");
    const guidance = field(entry, "guidance");
    const from = field(entry, "from");
    return typeof requestId === "string" &&
      typeof kind === "string" &&
      (state === "asked" || state === "accepted") &&
      typeof expiresAt === "string" &&
      typeof from === "string"
      ? [
          {
            requestId,
            kind,
            state: state === "accepted" ? ("accepted" as const) : ("asked" as const),
            expiresAt,
            ...(typeof guidance === "string" ? { guidance } : {}),
            from,
          },
        ]
      : [];
  });
  return {
    targets,
    sent,
    received: { accepting, requests },
  };
}

function readProvision(value: unknown): ProvisionView | undefined {
  const sent = field(value, "sent");
  const received = field(value, "received");
  const enabled = field(sent, "enabled");
  const rawOffers = field(sent, "offers");
  const offering = field(received, "offering");
  const rawProposals = field(received, "proposals");
  if (
    typeof enabled !== "boolean" ||
    !Array.isArray(rawOffers) ||
    typeof offering !== "boolean" ||
    !Array.isArray(rawProposals)
  ) {
    return undefined;
  }
  const offers = rawOffers.flatMap((entry: unknown) => {
    const offerId = field(entry, "offerId");
    const kind = field(entry, "kind");
    const rawDeliveries = field(entry, "deliveries");
    if (typeof offerId !== "string" || typeof kind !== "string" || !Array.isArray(rawDeliveries)) {
      return [];
    }
    const deliveries = rawDeliveries.flatMap((delivery: unknown) => {
      const memberId = field(delivery, "memberId");
      const result = field(delivery, "result");
      return typeof memberId === "string" && typeof result === "string"
        ? [{ memberId, result }]
        : [];
    });
    return [{ offerId, kind, deliveries }];
  });
  const proposals = rawProposals.flatMap((entry: unknown) => {
    const offerId = field(entry, "offerId");
    const expiresAt = field(entry, "expiresAt");
    const from = field(entry, "from");
    const offer = readProposalOffer(field(entry, "offer"));
    return typeof offerId === "string" &&
      typeof expiresAt === "string" &&
      typeof from === "string" &&
      offer !== undefined
      ? [{ offerId, offer, expiresAt, from }]
      : [];
  });
  return {
    targets: readTargets(value),
    sent: { enabled, offers },
    received: { offering, proposals },
  };
}

function readProposalOffer(value: unknown): ProposalOffer | undefined {
  const kind = field(value, "kind");
  if (
    kind !== "update-channel" &&
    kind !== "plugin" &&
    kind !== "agent-profile" &&
    kind !== "model-endpoint" &&
    kind !== "routine"
  ) {
    return undefined;
  }
  const text = (key: string) => {
    const found = field(value, key);
    return typeof found === "string" ? { [key]: found } : {};
  };
  return {
    kind,
    ...text("channel"),
    ...text("entryId"),
    ...text("displayName"),
    ...text("baseUrl"),
    ...(field(value, "mirror") === true ? { mirror: true } : {}),
  };
}

function readCertificate(body: unknown): CertificateStatus | undefined {
  const enabled = field(body, "enabled");
  if (typeof enabled !== "boolean") return undefined;
  const domain = field(body, "domain");
  const renewal = field(body, "renewal");
  return {
    enabled,
    ...(typeof domain === "string" ? { domain } : {}),
    ...(renewal === "current" || renewal === "due" || renewal === "expired" ? { renewal } : {}),
  };
}

function field(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[key];
}
